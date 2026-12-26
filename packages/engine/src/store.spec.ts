import { asDataPath, ROOT_DATA_PATH } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import type { CoreProbeEvent } from "./inspection.js";
import { EngineDiagnosticError } from "./origins.js";
import { FormStore } from "./store.js";

function createPrng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        return s / 0x100000000;
    };
}

describe("FormStore", () => {
    it("resolves layers by key presence (current > loaded > default), never nullishness", () => {
        const store = new FormStore({
            defaultValues: {
                a: "default-a",
                b: "default-b",
                nested: { x: 1, y: 2 },
                items: [{ name: "d", extra: true }],
            },
            loadedValues: {
                a: "loaded-a",
                nested: { x: 10 },
            },
        });

        expect(store.getValue(asDataPath("a"))).toBe("loaded-a");
        expect(store.getValue(asDataPath("b"))).toBe("default-b");
        expect(store.getValue(asDataPath("nested"))).toEqual({ x: 10, y: 2 });

        // null in current shadows non-null in loaded/default.
        store.setValue(asDataPath("a"), null);
        expect(store.getValue(asDataPath("a"))).toBeNull();
        expect(store.hasValue(asDataPath("a"))).toBe(true);

        // Atomic array in current shadows lower-layer array fields.
        store.setValue(asDataPath("items"), [{ name: "c" }]);
        expect(store.getValue(asDataPath("items[0].name"))).toBe("c");
        expect(store.getValue(asDataPath("items[0].extra"))).toBeUndefined();

        // Higher-layer plain object over lower-layer non-plain-object (null) does not crash.
        const nullBase = new FormStore({ loadedValues: { a: null } });
        nullBase.setValue(asDataPath("a.b"), 1);
        expect(nullBase.getValue(asDataPath("a"))).toEqual({ b: 1 });

        // undefined is rejected with E_UNDEFINED_VALUE.
        let undefinedErrCode: string | undefined;
        try {
            store.setValue(asDataPath("a"), undefined);
        } catch (err) {
            if (err instanceof EngineDiagnosticError) {
                undefinedErrCode = err.diagnostic.code;
            }
        }
        expect(undefinedErrCode).toBe("E_UNDEFINED_VALUE");
    });

    it("tracks per-leaf dirty bits and O(1) ancestor dirty counts against baseline", () => {
        const store = new FormStore({
            defaultValues: { user: { name: "Ada", age: 30 } },
        });
        expect(store.isDirty()).toBe(false);
        expect(store.isDirty(asDataPath("user"))).toBe(false);

        store.setValue(asDataPath("user.name"), "Grace");
        expect(store.isDirty(asDataPath("user.name"))).toBe(true);
        expect(store.isDirty(asDataPath("user"))).toBe(true);
        expect(store.isDirty(ROOT_DATA_PATH)).toBe(true);
        expect(store.isDirty(asDataPath("user.age"))).toBe(false);

        // Editing back to baseline clears dirty at leaf and ancestors.
        store.setValue(asDataPath("user.name"), "Ada");
        expect(store.isDirty(asDataPath("user.name"))).toBe(false);
        expect(store.isDirty(asDataPath("user"))).toBe(false);
        expect(store.isDirty()).toBe(false);

        // Acknowledge promotes current value to baseline.
        store.setValue(asDataPath("user.name"), "Grace");
        expect(store.isDirty()).toBe(true);
        store.acknowledge([asDataPath("user.name")]);
        expect(store.isDirty(asDataPath("user.name"))).toBe(false);
        expect(store.isDirty()).toBe(false);
    });

    it("supports nested transactions, atomic rollback on throw, and abort via onBeforeCommit", () => {
        const store = new FormStore({
            defaultValues: { a: 1, b: 2 },
        });

        // Rollback on throw.
        expect(() => {
            store.transact("user", () => {
                store.setValue(asDataPath("a"), 10);
                store.transact("host", () => {
                    store.setValue(asDataPath("b"), 20);
                    throw new Error("boom");
                });
            });
        }).toThrow("boom");

        expect(store.getValue(asDataPath("a"))).toBe(1);
        expect(store.getValue(asDataPath("b"))).toBe(2);
        expect(store.getVersion()).toBe(0);
        expect(store.getRevision()).toBe(0);

        // Abort via onBeforeCommit.
        const unhook = store.addCommitHook({
            onBeforeCommit: () => "abort",
        });
        store.setValue(asDataPath("a"), 99);
        expect(store.getValue(asDataPath("a"))).toBe(1);
        expect(store.getVersion()).toBe(0);
        unhook();
    });

    it("queues re-entrant writes from listeners/hooks after notification completes", () => {
        const store = new FormStore({ defaultValues: { a: 0, b: 0 } });
        const observed: number[] = [];
        const a$ = store.valueReadable(asDataPath("a"));

        a$.subscribe(() => {
            const val = a$.get() as number;
            observed.push(val);
            if (val === 1) {
                store.setValue(asDataPath("b"), 100, "effect");
            }
        });

        store.setValue(asDataPath("a"), 1);
        expect(observed).toEqual([1]);
        expect(store.getValue(asDataPath("b"))).toBe(100);
    });

    it("bumps revision only on current/rows/stash diffs and never resets revision on reset()", () => {
        const store = new FormStore({ defaultValues: { a: 1 } });
        expect(store.getRevision()).toBe(0);

        store.setTouched(asDataPath("a"), true);
        expect(store.getVersion()).toBe(1);
        expect(store.getRevision()).toBe(0);

        store.setValue(asDataPath("a"), 2);
        expect(store.getRevision()).toBe(1);

        store.setStash("draftKey", "abc");
        expect(store.getRevision()).toBe(2);

        store.reset();
        expect(store.getValue(asDataPath("a"))).toBe(1);
        expect(store.isTouched(asDataPath("a"))).toBe(false);
        expect(store.getRevision()).toBe(3);
    });

    it("exposes inspection probe host with disabled fast path and fault isolation", () => {
        const store = new FormStore({ defaultValues: { a: 1 } });
        expect(store.inspection.hasActiveProbes()).toBe(false);
        store.setValue(asDataPath("a"), 2);

        const events: CoreProbeEvent[] = [];
        const detach1 = store.inspection.attachProbe((e) => events.push(e));
        const detach2 = store.inspection.attachProbe(() => {
            throw new Error("faulty probe");
        });
        expect(store.inspection.hasActiveProbes()).toBe(true);

        store.setValue(asDataPath("a"), 3);
        expect(events).toHaveLength(1);
        expect(events[0]?.type).toBe("commit");
        expect(events[0]?.origin).toBe("user");

        detach1();
        detach2();
        expect(store.inspection.hasActiveProbes()).toBe(false);
        store.setValue(asDataPath("a"), 4);
        expect(events).toHaveLength(1);
    });

    it("satisfies layer precedence & revert invariants under randomized writes (property test)", () => {
        const rand = createPrng(0xabcdef01);
        const keys = ["a", "b", "c", "nested.x", "nested.y"] as const;
        const defaults: Record<string, unknown> = {
            a: 0,
            b: "init",
            nested: { x: 1, y: 2 },
        };
        const loaded: Record<string, unknown> = {
            a: 10,
            nested: { x: 100 },
        };
        const store = new FormStore({
            defaultValues: defaults,
            loadedValues: loaded,
        });

        const baseMap: Record<string, unknown> = {
            a: 10,
            b: "init",
            c: undefined,
            "nested.x": 100,
            "nested.y": 2,
        };
        const currentOverrides = new Map<string, unknown>();

        for (let step = 0; step < 200; step++) {
            const key = keys[Math.floor(rand() * keys.length)]!;
            const path = asDataPath(key);
            const action = Math.floor(rand() * 3);
            if (action === 0) {
                const val = rand() < 0.2 ? null : Math.floor(rand() * 50);
                store.setValue(path, val);
                currentOverrides.set(key, val);
            } else if (action === 1) {
                store.revert(path);
                currentOverrides.delete(key);
            } else {
                store.reset();
                currentOverrides.clear();
            }

            let anyDirty = false;
            for (const k of keys) {
                const expected = currentOverrides.has(k)
                    ? currentOverrides.get(k)
                    : baseMap[k];
                const actual = store.getValue(asDataPath(k));
                expect(actual).toEqual(expected);
                const expectedDirty = !Object.is(actual, baseMap[k]);
                expect(store.isDirty(asDataPath(k))).toBe(expectedDirty);
                if (expectedDirty) {
                    anyDirty = true;
                }
            }
            expect(store.isDirty()).toBe(anyDirty);
        }
    });

    it("clears array dirty state when descendant edits restore array to baseline", () => {
        const store = new FormStore({
            loadedValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        store.array(asDataPath("items")).move(0, 1);
        expect(store.isDirty(asDataPath("items"))).toBe(true);

        store.setValue(asDataPath("items[0].name"), "a");
        store.setValue(asDataPath("items[1].name"), "b");
        expect(store.isDirty(asDataPath("items"))).toBe(false);
        expect(store.isDirty()).toBe(false);
    });

    it("reconciles meta.rows when deleting an array override via deleteValue", () => {
        const store = new FormStore({ loadedValues: { items: [10] } });
        store.array(asDataPath("items")).insert(1, 20);
        expect(store.getRows(asDataPath("items"))).toHaveLength(2);

        store.deleteValue(asDataPath("items"), "user");
        expect(store.getValue(asDataPath("items"))).toEqual([10]);
        expect(store.getRows(asDataPath("items"))).toHaveLength(1);
    });

    it("exposes uncommitted state to onBeforeCommit without poisoning Readable caches on abort", () => {
        const store = new FormStore({ defaultValues: { a: "initial" } });
        // Prime cachedSnapshot before transaction.
        expect(store.snapshot().values.default["a"]).toBe("initial");
        const a$ = store.valueReadable(asDataPath("a"));

        let seenInHook: unknown;
        let snapInHook: unknown;
        const unhook = store.addCommitHook({
            onBeforeCommit: () => {
                seenInHook = a$.get();
                snapInHook = store.snapshot().values.current["a"];
                return "abort";
            },
        });

        store.setValue(asDataPath("a"), "aborted");
        unhook();

        expect(seenInHook).toBe("aborted");
        expect(snapInHook).toBe("aborted");
        expect(store.getValue(asDataPath("a"))).toBe("initial");
        expect(a$.get()).toBe("initial");
    });

    it("preserves active meta.rows when lower-layer external write is shadowed by current", () => {
        const store = new FormStore({ loadedValues: { items: ["a"] } });
        store.array(asDataPath("items")).insert(1, "b");
        expect(store.getRows(asDataPath("items"))).toHaveLength(2);

        store.setValue(asDataPath("items"), ["x", "y", "z"], "external");
        expect(store.getValue(asDataPath("items"))).toEqual(["a", "b"]);
        expect(store.getRows(asDataPath("items"))).toHaveLength(2);

        store.setValue(asDataPath("items"), null, "external");
        expect(store.getValue(asDataPath("items"))).toEqual(["a", "b"]);
        expect(store.getRows(asDataPath("items"))).toHaveLength(2);
    });

    it("reconciles meta.rows for root external writes, merged plain objects, and dropped arrays", () => {
        const rootStore = new FormStore();
        rootStore.setValue(ROOT_DATA_PATH, { items: ["a", "b"] }, "external");
        expect(rootStore.getRows(asDataPath("items"))).toHaveLength(2);

        const mergedStore = new FormStore({
            loadedValues: { section: { title: "old" } },
        });
        mergedStore.setValue(asDataPath("section.title"), "edited", "user");
        mergedStore.setValue(
            asDataPath("section"),
            { title: "old", items: ["a", "b"] },
            "external",
        );
        expect(mergedStore.getValue(asDataPath("section.title"))).toBe(
            "edited",
        );
        expect(mergedStore.getRows(asDataPath("section.items"))).toHaveLength(
            2,
        );

        const dropStore = new FormStore();
        dropStore.setValue(asDataPath("section"), { items: ["a", "b"] });
        expect(dropStore.getRows(asDataPath("section.items"))).toHaveLength(2);
        dropStore.setValue(asDataPath("section"), { title: "only" });
        expect(dropStore.getRows(asDataPath("section.items"))).toHaveLength(0);
    });

    it("recomputes dirty state for nested writes performed inside onBeforeCommit", () => {
        const store = new FormStore({ defaultValues: { a: 1, b: 2 } });
        const unhook = store.addCommitHook({
            onBeforeCommit: (entries) => {
                if (entries.some((e) => e.path === "a")) {
                    store.setValue(asDataPath("b"), 20, "effect");
                }
            },
        });
        store.setValue(asDataPath("a"), 10, "user");
        unhook();

        expect(store.getValue(asDataPath("b"))).toBe(20);
        expect(store.isDirty(asDataPath("b"))).toBe(true);
    });

    it("reconciles meta.rows on revert/delete of plain objects, nested arrays, array elements, and shadowed lower layers", () => {
        // 1. revert plain object containing an overridden array
        const s1 = new FormStore({ loadedValues: { group: { items: [1] } } });
        s1.setValue(asDataPath("group.items"), [1, 2, 3]);
        s1.revert(asDataPath("group"));
        expect(s1.getValue(asDataPath("group.items"))).toEqual([1]);
        expect(s1.getRows(asDataPath("group.items"))).toHaveLength(1);

        // 2. revert array with nested arrays + revert array descendant cell that is an array
        const s2 = new FormStore({
            loadedValues: { groups: [{ tags: ["a"] }] },
        });
        s2.setValue(asDataPath("groups[0].tags"), ["a", "b", "c"]);
        s2.array(asDataPath("groups")).insert(1, { tags: ["d"] });
        s2.revert(asDataPath("groups[0].tags"));
        expect(s2.getValue(asDataPath("groups[0].tags"))).toEqual(["a"]);
        expect(s2.getRows(asDataPath("groups[0].tags"))).toHaveLength(1);
        s2.revert(asDataPath("groups"));
        expect(s2.getRows(asDataPath("groups[0].tags"))).toHaveLength(1);
        expect(s2.getRows(asDataPath("groups[1].tags"))).toHaveLength(0);

        // 3. deleteValue on an array element shrinks enclosing meta.rows
        const s3 = new FormStore();
        s3.setValue(asDataPath("items"), ["a", "b"]);
        s3.deleteValue(asDataPath("items[0]"));
        expect(s3.getValue(asDataPath("items"))).toEqual(["b"]);
        expect(s3.getRows(asDataPath("items"))).toHaveLength(1);

        // 4. deleteValue on lower layer shadowed by current preserves active rows and prunes baselineRows
        const s4 = new FormStore({
            loadedValues: { group: { items: [1, 2] } },
        });
        s4.setValue(asDataPath("group.items"), [1, 2, 3], "user");
        const activeKeys = s4.getRows(asDataPath("group.items"));
        s4.deleteValue(asDataPath("group"), "external");
        expect(s4.getRows(asDataPath("group.items"))).toEqual(activeKeys);
        expect(s4.getBaselineRows(asDataPath("group.items"))).toBeUndefined();
    });

    it("preserves row-key invariants for nested array mutations, moved-row reverts, array-element deletes, object merges, and preserveCurrent load", () => {
        // 1. Nested array mutation materializes enclosing array from loadedLayer without dropping siblings
        const s1 = new FormStore({
            loadedValues: {
                groups: [
                    { name: "g0", tags: ["a"] },
                    { name: "g1", tags: ["c"] },
                ],
            },
        });
        s1.array(asDataPath("groups[0].tags")).insert(1, "b");
        expect(s1.getValue(asDataPath("groups"))).toEqual([
            { name: "g0", tags: ["a", "b"] },
            { name: "g1", tags: ["c"] },
        ]);
        expect(s1.getRows(asDataPath("groups"))).toHaveLength(2);

        // 2. Reverting nested array inside a moved row uses baselineIndex, avoiding duplicate live RowKeys
        const s2 = new FormStore({
            loadedValues: {
                groups: [
                    { name: "g0", tags: ["a", "b"] },
                    { name: "g1", tags: ["c", "d"] },
                ],
            },
        });
        const origG0TagKeys = s2.getRows(asDataPath("groups[0].tags"));
        const origG1TagKeys = s2.getRows(asDataPath("groups[1].tags"));
        s2.array(asDataPath("groups")).move(0, 1);
        s2.setValue(asDataPath("groups[1].tags"), ["x", "y", "z"]);
        s2.revert(asDataPath("groups[1].tags"));
        expect(s2.getRows(asDataPath("groups[0].tags"))).toEqual(origG1TagKeys);
        expect(s2.getRows(asDataPath("groups[1].tags"))).toEqual(origG0TagKeys);

        // 3. deleteValue on current array element preserves surviving row keys instead of reassigning baseline keys
        const s3 = new FormStore({ loadedValues: { items: [{ name: "a" }] } });
        s3.array(asDataPath("items")).insert(1, { name: "b" });
        const [, secondKey] = s3.getRows(asDataPath("items"));
        s3.deleteValue(asDataPath("items[0]"), "host");
        expect(s3.getValue(asDataPath("items"))).toEqual([{ name: "b" }]);
        expect(s3.getRows(asDataPath("items"))).toEqual([secondKey]);

        // 4. setValue on plain object leaves untouched lower-layer arrays' RowKeys intact
        const s4 = new FormStore({
            loadedValues: { group: { items: [{ name: "a" }] } },
        });
        const origItemKeys = s4.getRows(asDataPath("group.items"));
        s4.setValue(asDataPath("group"), { title: "hello" }, "user");
        expect(s4.getRows(asDataPath("group.items"))).toEqual(origItemKeys);
        s4.setValue(asDataPath("group.items[0].name"), "modified", "user");
        s4.revert(asDataPath("group.items[0].name"));
        expect(s4.getValue(asDataPath("group.items[0].name"))).toBe("a");

        // 5. load(..., { preserveCurrent: true }) builds baselineRows from baseline and keeps preserved meta.rows
        const s5 = new FormStore({ loadedValues: { items: ["l0"] } });
        s5.array(asDataPath("items")).insert(1, "u1");
        s5.array(asDataPath("items")).insert(2, "u2");
        const preservedKeys = s5.getRows(asDataPath("items"));
        s5.load({ items: ["new-l0"] }, { preserveCurrent: true });
        expect(s5.getRows(asDataPath("items"))).toEqual(preservedKeys);
        expect(s5.getBaselineRows(asDataPath("items"))?.keys).toHaveLength(1);
        expect(s5.getBaselineRows(asDataPath("items"))?.unresolved).toBe(true);

        // 6. deleteValue on baseline-updating array element keeps meta.rows and meta.baselineRows in sync
        const s6 = new FormStore({
            loadedValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        s6.deleteValue(asDataPath("items[0]"), "external");
        expect(s6.getBaselineRows(asDataPath("items"))?.keys).toEqual(
            s6.getRows(asDataPath("items")),
        );
        s6.setValue(asDataPath("items[0].name"), "edited", "user");
        s6.revert(asDataPath("items[0].name"));
        expect(s6.getValue(asDataPath("items[0].name"))).toBe("b");
    });

    it("notifies onAfterCommit with committed entries", () => {
        const afterSpy = vi.fn<() => void>();
        const store = new FormStore({
            defaultValues: { a: 1 },
            hooks: [{ onAfterCommit: afterSpy }],
        });
        store.setValue(asDataPath("a"), 2);
        expect(afterSpy).toHaveBeenCalledTimes(1);
    });

    it("preserves snapshot metadata Sets and resolved object identity across unrelated commits", () => {
        const store = new FormStore({
            defaultValues: { group: { a: 1, b: 2 } },
            loadedValues: { group: { b: 3 } },
        });
        const snap0 = store.snapshot();
        const group$ = store.valueReadable(asDataPath("group"));
        const touched$ = store.selectForm((s) => s.meta.touched);
        const groupBefore = group$.get();
        const groupListener = vi.fn<() => void>();
        const touchedListener = vi.fn<() => void>();
        group$.subscribe(groupListener);
        touched$.subscribe(touchedListener);

        store.setTouched(asDataPath("group.a"), true);
        expect(snap0.meta.touched.has(asDataPath("group.a"))).toBe(false);
        expect(store.snapshot().meta.touched.has(asDataPath("group.a"))).toBe(
            true,
        );
        expect(touchedListener).toHaveBeenCalledTimes(1);
        expect(group$.get()).toBe(groupBefore);
        expect(groupListener).toHaveBeenCalledTimes(0);

        const snap1 = store.snapshot();
        store.setValue(asDataPath("group.a"), 10, "user");
        expect(snap1.meta.dirty.has(asDataPath("group.a"))).toBe(false);
        expect(snap1.meta.overridden.has(asDataPath("group.a"))).toBe(false);
        expect(store.snapshot().meta.dirty.has(asDataPath("group.a"))).toBe(
            true,
        );
        expect(
            store.snapshot().meta.overridden.has(asDataPath("group.a")),
        ).toBe(true);
    });

    it("refreshes dirty state between onBeforeCommit hooks performing nested writes", () => {
        let sawDirtyInSecondHook = false;
        const store = new FormStore({
            defaultValues: { a: 1, b: 2 },
            hooks: [
                {
                    onBeforeCommit: () => {
                        store.setValue(asDataPath("b"), 20, "user");
                    },
                },
                {
                    onBeforeCommit: () => {
                        sawDirtyInSecondHook = store.isDirty(asDataPath("b"));
                    },
                },
            ],
        });
        store.setValue(asDataPath("a"), 10, "user");
        expect(sawDirtyInSecondHook).toBe(true);
    });

    it("clears overridden markers throughout reverted subtrees and clears stash on whole-form reset", () => {
        const store = new FormStore({
            defaultValues: { group: { a: 1, b: 2 } },
        });
        store.setValue(asDataPath("group.a"), 10, "user");
        store.setValue(asDataPath("group.b"), 20, "user");
        expect(store.isOverridden(asDataPath("group.a"))).toBe(true);
        expect(store.isOverridden(asDataPath("group.b"))).toBe(true);

        store.revert(asDataPath("group"));
        expect(store.isOverridden(asDataPath("group.a"))).toBe(false);
        expect(store.isOverridden(asDataPath("group.b"))).toBe(false);

        store.setStash("draft[", { x: 1 });
        store.setStash("__proto__", { safe: true });
        store.setStash("keep", 42);
        expect(store.getStash("draft[")).toEqual({ x: 1 });
        expect(store.getStash("__proto__")).toEqual({ safe: true });
        store.deleteStash("keep");
        expect(store.getStash("__proto__")).toEqual({ safe: true });
        store.setPluginSlice("plugin[invalid", { ok: true });
        expect(store.getPluginSlice("plugin[invalid")).toEqual({ ok: true });

        store.reset();
        expect(store.getStash("draft[")).toBeUndefined();
        expect(store.getStash("__proto__")).toBeUndefined();
    });

    it("only bumps revision when the final revision slice actually changes", () => {
        const store = new FormStore({ defaultValues: { a: 1 } });
        const rev0 = store.getRevision();
        store.transact("user", () => {
            store.setValue(asDataPath("a"), 2, "user");
            store.revert(asDataPath("a"));
        });
        expect(store.getRevision()).toBe(rev0);

        store.setValue(asDataPath("a"), 3, "user");
        const rev1 = store.getRevision();
        expect(rev1).toBe(rev0 + 1);
        store.setValue(asDataPath("a"), 3, "user");
        expect(store.getRevision()).toBe(rev1);
    });

    it("updates baselineRows on acknowledge and materializes lower-layer arrays for external cell writes", () => {
        const store = new FormStore({
            defaultValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        store.array(asDataPath("items")).move(0, 1);
        store.acknowledge([asDataPath("items")]);
        expect(store.getBaselineRows(asDataPath("items"))?.keys).toEqual(
            store.getRows(asDataPath("items")),
        );

        const s2 = new FormStore({
            defaultValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        s2.setValue(asDataPath("items[0].name"), "ext-a", "external");
        expect(s2.getValue(asDataPath("items"))).toEqual([
            { name: "ext-a" },
            { name: "b" },
        ]);
        expect(s2.isDirty(asDataPath("items"))).toBe(false);

        // Cell-level acknowledge preserves unacknowledged sibling cells and rows.
        const s3 = new FormStore({
            loadedValues: {
                items: [
                    { name: "a", qty: 1 },
                    { name: "b", qty: 2 },
                ],
            },
        });
        s3.setValue(asDataPath("items[0].name"), "a2", "user");
        s3.acknowledge([asDataPath("items[0].name")]);
        expect(s3.getBaselineValue(asDataPath("items"))).toEqual([
            { name: "a2", qty: 1 },
            { name: "b", qty: 2 },
        ]);
        expect(s3.isDirty(asDataPath("items[0].name"))).toBe(false);
        expect(s3.isDirty(asDataPath("items[1].qty"))).toBe(false);
    });

    it("isolates exceptions thrown by onAfterCommit hooks so later hooks, subscribers, and queued writes still run", () => {
        const g = globalThis as {
            console?: { error?: (...args: unknown[]) => void };
        };
        const errorSpy = g.console?.error
            ? vi
                  .spyOn(
                      g.console as { error: (...args: unknown[]) => void },
                      "error",
                  )
                  .mockImplementation(() => undefined)
            : undefined;
        const secondHook = vi.fn<() => void>();
        const subscriber = vi.fn<() => void>();

        const store = new FormStore({
            defaultValues: { a: 0, b: 0 },
            hooks: [
                {
                    onAfterCommit: () => {
                        throw new Error("after-commit failure");
                    },
                },
                {
                    onAfterCommit: () => {
                        secondHook();
                        if (store.getValue(asDataPath("b")) === 0) {
                            store.setValue(asDataPath("b"), 1, "host");
                        }
                    },
                },
            ],
        });
        const a$ = store.valueReadable(asDataPath("a"));
        a$.subscribe(subscriber);

        store.setValue(asDataPath("a"), 1, "user");
        expect(secondHook).toHaveBeenCalled();
        expect(subscriber).toHaveBeenCalledTimes(1);
        expect(store.getValue(asDataPath("b"))).toBe(1);
        errorSpy?.mockRestore();
    });

    it("restores DirtyTracker state on aborted transactions (single-field and clear/reset) without cloning per transaction", () => {
        let shouldAbort = false;
        const store = new FormStore({
            defaultValues: { a: 0, b: 0, c: 0 },
            hooks: [
                {
                    onBeforeCommit: () => (shouldAbort ? "abort" : undefined),
                },
            ],
        });
        store.setValue(asDataPath("a"), 1, "user");
        const snapBefore = store.snapshot();
        expect(store.isDirty(asDataPath("a"))).toBe(true);
        expect(store.isDirty(asDataPath("b"))).toBe(false);

        shouldAbort = true;
        store.setValue(asDataPath("b"), 2, "user");
        expect(store.isDirty(asDataPath("a"))).toBe(true);
        expect(store.isDirty(asDataPath("b"))).toBe(false);
        expect(store.snapshot().meta.dirty.has(asDataPath("a"))).toBe(true);
        expect(store.snapshot().meta.dirty.has(asDataPath("b"))).toBe(false);

        // Aborted transaction that flips a leaf and then resets restores pre-tx dirty state.
        store.transact("user", () => {
            store.setValue(asDataPath("b"), 2, "user");
            store.reset();
        });
        expect(store.isDirty(asDataPath("a"))).toBe(true);
        expect(store.isDirty(asDataPath("b"))).toBe(false);
        expect(store.isDirty(ROOT_DATA_PATH)).toBe(true);
        expect(snapBefore.meta.dirty.has(asDataPath("a"))).toBe(true);
        expect(snapBefore.meta.dirty.has(asDataPath("b"))).toBe(false);
    });

    it("pads intermediate slots with null when acknowledging a cell past the baseline array length", () => {
        const store = new FormStore({
            defaultValues: { items: [{ name: "a", qty: 1 }] },
        });
        const items = store.array(asDataPath("items"));
        items.insert(1, { name: "b", qty: 2 }, "user");
        items.insert(2, { name: "c", qty: 3 }, "user");

        store.acknowledge([asDataPath("items[2].name")]);

        const baseItems = store.getBaselineValue(
            asDataPath("items"),
        ) as unknown[];
        expect(Array.isArray(baseItems)).toBe(true);
        expect(baseItems.length).toBe(3);
        expect(0 in baseItems).toBe(true);
        expect(1 in baseItems).toBe(true);
        expect(2 in baseItems).toBe(true);
        expect(baseItems[0]).toEqual({ name: "a", qty: 1 });
        expect(baseItems[1]).toBeNull();
        expect(baseItems[2]).toEqual({ name: "c" });
        expect(store.isDirty(asDataPath("items"))).toBe(true);
        expect(store.isDirty(asDataPath("items[1]"))).toBe(true);

        // Padded null slots that match a current null value also recompute dirty state.
        const storeWithNull = new FormStore({
            defaultValues: { items: [{ name: "a", qty: 1 }] },
        });
        const itemsWithNull = storeWithNull.array(asDataPath("items"));
        itemsWithNull.insert(1, null, "user");
        itemsWithNull.insert(2, { name: "c" }, "user");
        storeWithNull.acknowledge([asDataPath("items[2].name")]);
        expect(storeWithNull.isDirty(asDataPath("items[1]"))).toBe(false);
        expect(storeWithNull.isDirty(asDataPath("items"))).toBe(false);
    });

    it("clears overridden markers when reverting an array cell absent from both current and baseline", () => {
        const store = new FormStore({ defaultValues: { items: [{}] } });
        const path = asDataPath("items[0].name");

        store.setValue(path, "edited");
        store.deleteValue(path);
        expect(store.isOverridden(path)).toBe(true);

        store.revert(path);
        expect(store.isOverridden(path)).toBe(false);

        // Out-of-bounds array descendant after shrinking the array also clears stale markers.
        const shrinkStore = new FormStore({
            defaultValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        const oobPath = asDataPath("items[1].name");
        shrinkStore.setValue(oobPath, "edited");
        shrinkStore.setValue(asDataPath("items"), [{ name: "a" }]);
        shrinkStore.revert(oobPath);
        expect(shrinkStore.isOverridden(oobPath)).toBe(false);
    });

    it("isolates throwing queued writes so later queued writes still drain in FIFO order", () => {
        const g = globalThis as {
            console?: { error?: (...args: unknown[]) => void };
        };
        const errorSpy = g.console?.error
            ? vi
                  .spyOn(
                      g.console as { error: (...args: unknown[]) => void },
                      "error",
                  )
                  .mockImplementation(() => undefined)
            : undefined;

        const store = new FormStore({ defaultValues: { a: 0, b: 0 } });
        const a$ = store.valueReadable(asDataPath("a"));

        a$.subscribe(() => {
            store.transact("host", () => {
                throw new Error("queued failure");
            });
        });
        a$.subscribe(() => {
            store.setValue(asDataPath("b"), 2, "host");
        });

        expect(() => store.setValue(asDataPath("a"), 1, "user")).not.toThrow();
        expect(store.getValue(asDataPath("a"))).toBe(1);
        expect(store.getValue(asDataPath("b"))).toBe(2);
        errorSpy?.mockRestore();
    });

    it("replaces affected acknowledgements on external baseline writes, deletions, and array mutations while keeping unrelated acknowledgements", () => {
        const store = new FormStore({
            loadedValues: {
                a: 0,
                b: 0,
                items: [{ name: "a" }, { name: "b" }],
            },
        });
        store.setValue(asDataPath("a"), 1, "user");
        store.setValue(asDataPath("b"), 1, "user");
        store.setValue(asDataPath("items[0].name"), "a1", "user");
        store.acknowledge();

        expect(store.isDirty(asDataPath("a"))).toBe(false);
        expect(store.isDirty(asDataPath("b"))).toBe(false);

        // External write to `a` replaces its acknowledgement without disturbing `b`.
        store.setValue(asDataPath("a"), 2, "external");
        expect(store.getBaselineValue(asDataPath("a"))).toBe(2);
        expect(store.isDirty(asDataPath("a"))).toBe(true);
        expect(store.getBaselineValue(asDataPath("b"))).toBe(1);
        expect(store.isDirty(asDataPath("b"))).toBe(false);

        // External array mutation replaces acknowledged array baseline.
        store.array(asDataPath("items")).insert(0, { name: "ext" }, "external");
        expect(store.getBaselineValue(asDataPath("items"))).toEqual([
            { name: "ext" },
            { name: "a" },
            { name: "b" },
        ]);
        expect(store.isDirty(asDataPath("items"))).toBe(true);
        expect(store.isDirty(asDataPath("b"))).toBe(false);

        // External delete replaces acknowledged scalar.
        store.acknowledge([asDataPath("b")]);
        store.deleteValue(asDataPath("b"), "external");
        expect(store.getBaselineValue(asDataPath("b"))).toBeUndefined();
        expect(store.isDirty(asDataPath("b"))).toBe(true);

        // External ArrayHandle mutation on nested array inside acknowledged outer array updates baseline in place.
        const nestedStore = new FormStore({
            loadedValues: {
                groups: [
                    { name: "g0", tags: ["t0"] },
                    { name: "g1", tags: ["t1"] },
                ],
            },
        });
        nestedStore.acknowledge();
        nestedStore
            .array(asDataPath("groups[0].tags"))
            .insert(0, "ext", "external");
        expect(
            nestedStore.getBaselineValue(asDataPath("groups[0].tags")),
        ).toEqual(["ext", "t0"]);
        expect(
            nestedStore.getBaselineValue(asDataPath("groups[1].tags")),
        ).toEqual(["t1"]);

        // External write beneath a null/scalar acknowledged ancestor clears the shadowing ancestor.
        const scalarAncStore = new FormStore({
            loadedValues: { user: { name: "a", age: 1 } },
        });
        scalarAncStore.setValue(asDataPath("user"), null, "user");
        scalarAncStore.acknowledge();
        scalarAncStore.setValue(asDataPath("user.name"), "b", "external");
        expect(scalarAncStore.getBaselineValue(asDataPath("user.name"))).toBe(
            "b",
        );
        expect(scalarAncStore.isDirty(asDataPath("user.age"))).toBe(true);

        // External array-element delete keeps baselineRows synchronized with baseline array length.
        const delStore = new FormStore({
            loadedValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        delStore.array(asDataPath("items")).insert(0, { name: "x" }, "user");
        delStore.acknowledge();
        delStore.deleteValue(asDataPath("items[0]"), "external");
        const baseItems = delStore.getBaselineValue(asDataPath("items"));
        expect(Array.isArray(baseItems)).toBe(true);
        expect(delStore.getBaselineRows(asDataPath("items"))?.keys.length).toBe(
            (baseItems as unknown[]).length,
        );

        // External setValue / deleteValue on nested array inside acknowledged outer array keeps baselineRows in sync.
        const nestedSetStore = new FormStore({
            loadedValues: { groups: [{ name: "g0", tags: ["t0"] }] },
        });
        nestedSetStore.acknowledge();
        nestedSetStore.setValue(
            asDataPath("groups[0].tags"),
            ["a", "b", "c"],
            "external",
        );
        expect(
            nestedSetStore.getBaselineRows(asDataPath("groups[0].tags"))?.keys
                .length,
        ).toBe(3);
        nestedSetStore.deleteValue(asDataPath("groups[0].tags"), "external");
        expect(
            nestedSetStore.getBaselineValue(asDataPath("groups[0].tags")),
        ).toBeUndefined();
        expect(
            nestedSetStore.getBaselineRows(asDataPath("groups[0].tags")),
        ).toBeUndefined();

        // Out-of-range external write clears shorter acknowledged array and avoids sparse nested arrays.
        const shortAckStore = new FormStore({
            loadedValues: {
                groups: [
                    { name: "g0", tags: ["t0", "t1", "t2"] },
                    { name: "g1", tags: [] },
                ],
            },
        });
        shortAckStore.array(asDataPath("groups")).remove(1, "user");
        shortAckStore.acknowledge();
        shortAckStore.setValue(
            asDataPath("groups[1].name"),
            "g1-ext",
            "external",
        );
        expect(
            shortAckStore.getBaselineValue(asDataPath("groups[1].name")),
        ).toBe("g1-ext");
        expect(
            shortAckStore.getBaselineRows(asDataPath("groups"))?.keys.length,
        ).toBe(2);

        const shortNestedStore = new FormStore({
            loadedValues: {
                groups: [{ name: "g0", tags: ["t0", "t1", "t2"] }],
            },
        });
        shortNestedStore.setValue(asDataPath("groups[0].tags"), ["t0"], "user");
        shortNestedStore.acknowledge();
        shortNestedStore.setValue(
            asDataPath("groups[0].tags[2]"),
            "t2-ext",
            "external",
        );
        const baseTags = shortNestedStore.getBaselineValue(
            asDataPath("groups[0].tags"),
        ) as unknown[];
        expect(baseTags).toEqual(["t0", "t1", "t2-ext"]);
        expect(1 in baseTags).toBe(true);
        expect(
            shortNestedStore.getBaselineRows(asDataPath("groups[0].tags"))?.keys
                .length,
        ).toBe(3);
        expect(shortNestedStore.isDirty(asDataPath("groups[0].tags[1]"))).toBe(
            true,
        );

        // External element delete on nested array inside acknowledged outer array keeps baseline and baselineRows synchronized.
        const nestedDelStore = new FormStore({
            loadedValues: { groups: [{ name: "g0", tags: ["t0", "t1"] }] },
        });
        nestedDelStore
            .array(asDataPath("groups[0].tags"))
            .insert(0, "x", "user");
        nestedDelStore.acknowledge();
        nestedDelStore.revert(asDataPath("groups"));
        nestedDelStore.deleteValue(asDataPath("groups[0].tags[0]"), "external");
        const nestedBase = nestedDelStore.getBaselineValue(
            asDataPath("groups[0].tags"),
        ) as unknown[];
        expect(nestedBase).toEqual(["t1"]);
        expect(
            nestedDelStore.getBaselineRows(asDataPath("groups[0].tags"))?.keys
                .length,
        ).toBe(nestedBase.length);

        // Mismatched container types (array vs object vs null) in acknowledged never leave sparse arrays or stale shadows.
        const missingPropStore = new FormStore({
            loadedValues: {
                groups: [{ name: "g0", tags: ["t0", "t1", "t2"] }],
            },
        });
        missingPropStore.setValue(
            asDataPath("groups[0]"),
            { name: "g0" },
            "user",
        );
        missingPropStore.acknowledge();
        missingPropStore.setValue(
            asDataPath("groups[0].tags[2]"),
            "t2-ext",
            "external",
        );
        const denseTags = missingPropStore.getBaselineValue(
            asDataPath("groups[0].tags"),
        ) as unknown[];
        expect(denseTags).toEqual(["t0", "t1", "t2-ext"]);
        expect(0 in denseTags && 1 in denseTags).toBe(true);

        const objForArrStore = new FormStore({
            loadedValues: { tags: ["t0", "t1", "t2"] },
        });
        objForArrStore.setValue(asDataPath("tags"), {}, "user");
        objForArrStore.acknowledge();
        objForArrStore.setValue(asDataPath("tags[2]"), "t2-ext", "external");
        expect(objForArrStore.getBaselineValue(asDataPath("tags[2]"))).toBe(
            "t2-ext",
        );
        expect(
            objForArrStore.getBaselineRows(asDataPath("tags"))?.keys.length,
        ).toBe(3);

        const nullNestedDelStore = new FormStore({
            loadedValues: { groups: [{ meta: { a: 1, b: 2 } }] },
        });
        nullNestedDelStore.setValue(asDataPath("groups[0].meta"), null, "user");
        nullNestedDelStore.acknowledge();
        nullNestedDelStore.deleteValue(
            asDataPath("groups[0].meta.a"),
            "external",
        );
        expect(
            nullNestedDelStore.getBaselineValue(asDataPath("groups[0].meta")),
        ).toEqual({ b: 2 });

        const arrForObjDelStore = new FormStore({
            loadedValues: { user: { name: "a", age: 1 } },
        });
        arrForObjDelStore.setValue(asDataPath("user"), [], "user");
        arrForObjDelStore.acknowledge();
        arrForObjDelStore.deleteValue(asDataPath("user.name"), "external");
        expect(arrForObjDelStore.getBaselineValue(asDataPath("user"))).toEqual({
            age: 1,
        });
        expect(arrForObjDelStore.isDirty(asDataPath("user"))).toBe(true);
        expect(arrForObjDelStore.isDirty(asDataPath("user.age"))).toBe(true);
        expect(
            arrForObjDelStore.getBaselineRows(asDataPath("user")),
        ).toBeUndefined();
    });

    it("clears row-descendant conflicts on whole-array replacement while preserving unrelated conflicts", () => {
        const store = new FormStore({
            loadedValues: {
                title: "t0",
                items: [{ name: "a" }, { name: "b" }],
            },
        });
        store.setConflict(
            asDataPath("items[0].name"),
            {
                path: asDataPath("items[0].name"),
                base: "a",
                local: "a-local",
                external: "a-ext",
            },
            "load",
        );
        store.setConflict(
            asDataPath("items[1].name"),
            {
                path: asDataPath("items[1].name"),
                base: "b",
                local: "b-local",
                external: "b-ext",
            },
            "load",
        );
        store.setConflict(
            asDataPath("title"),
            {
                path: asDataPath("title"),
                base: "t0",
                local: "t1",
                external: "t2",
            },
            "load",
        );
        store.setConflict(
            asDataPath("items"),
            {
                path: asDataPath("items"),
                base: [{ name: "a" }, { name: "b" }],
                local: [],
                external: [{ name: "a-ext" }],
            },
            "load",
        );
        expect(store.getConflictCount()).toBe(4);

        store.setValue(asDataPath("items"), [], "user");
        expect(store.getConflict(asDataPath("items[0].name"))).toBeNull();
        expect(store.getConflict(asDataPath("items[1].name"))).toBeNull();
        expect(store.getConflict(asDataPath("items"))).not.toBeNull();
        expect(store.getConflict(asDataPath("title"))).not.toBeNull();
        expect(store.getConflictCount()).toBe(2);
    });
});
