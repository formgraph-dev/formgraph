import {
    asDataPath,
    type FormSchemaInput,
    type RowKey,
} from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { createFormEngine } from "./engine.js";
import { EngineDiagnosticError } from "./origins.js";
import { FormStore } from "./store.js";

function createPrng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        return s / 0x100000000;
    };
}

describe("ArrayHandle and atomic array row keys", () => {
    it("keeps values and meta.rows in lockstep across insert, move, set, remove, and replace", () => {
        const store = new FormStore({
            loadedValues: {
                items: [
                    { name: "a", qty: 1 },
                    { name: "b", qty: 2 },
                ],
            },
        });
        const itemsPath = asDataPath("items");
        const arr = store.array(itemsPath);

        const initialKeys = arr.rows();
        expect(initialKeys).toHaveLength(2);
        expect(initialKeys[0]).toBe("#k1");
        expect(initialKeys[1]).toBe("#k2");

        const k3 = arr.insert(1, { name: "mid", qty: 9 });
        expect(k3).toBe("#k3");
        expect(arr.rows()).toEqual(["#k1", "#k3", "#k2"]);
        expect(store.getValue(asDataPath("items[1].name"))).toBe("mid");

        arr.move(0, 2);
        expect(arr.rows()).toEqual(["#k3", "#k2", "#k1"]);
        expect(arr.indexOf("#k1")).toBe(2);
        expect(store.getValue(asDataPath("items[2].name"))).toBe("a");

        arr.set(0, { name: "mid-updated", qty: 10 });
        expect(arr.keyAt(0)).toBe("#k3");
        expect(store.getValue(asDataPath("items[0].name"))).toBe("mid-updated");

        arr.remove(1);
        expect(arr.rows()).toEqual(["#k3", "#k1"]);
        expect(store.getValue(itemsPath)).toHaveLength(2);

        const replaced = arr.replace([{ name: "fresh", qty: 0 }]);
        expect(replaced).toEqual(["#k4"]);
        expect(arr.rows()).toEqual(["#k4"]);
    });

    it("reverts a single descendant cell inside an overridden/moved array without losing sibling edits", () => {
        const store = new FormStore({
            loadedValues: {
                items: [
                    { name: "alpha", qty: 1 },
                    { name: "beta", qty: 2 },
                ],
            },
        });
        const arr = store.array(asDataPath("items"));
        store.setValue(asDataPath("items[0].name"), "ALPHA");
        store.setValue(asDataPath("items[0].qty"), 99);
        arr.move(0, 1);

        // Row #k1 is now at index 1; revert only its `name` cell back to baseline ("alpha").
        store.revert(asDataPath("items[1].name"));
        expect(store.getValue(asDataPath("items[1].name"))).toBe("alpha");
        expect(store.getValue(asDataPath("items[1].qty"))).toBe(99);
        expect(store.getValue(asDataPath("items[0].name"))).toBe("beta");
        expect(arr.rows()).toEqual(["#k2", "#k1"]);
    });

    it("never reuses RowKeys across reset() and load()", () => {
        const store = new FormStore({
            loadedValues: { items: ["x", "y"] },
        });
        const arr = store.array(asDataPath("items"));
        const k3 = arr.insert(2, "z");
        expect(k3).toBe("#k3");

        store.reset();
        expect(arr.rows()).toEqual(["#k1", "#k2"]);

        const k4 = arr.insert(0, "w");
        expect(k4).toBe("#k4");

        store.load({ items: ["p"] });
        expect(arr.rows()).toEqual(["#k5"]);
    });

    it("reconciles nested array meta.rows across parent array mutations", () => {
        const store = new FormStore({
            loadedValues: {
                groups: [{ tags: ["a", "b"] }, { tags: ["c"] }],
            },
        });
        const secondRowTagKeys = store.getRows(asDataPath("groups[1].tags"));
        store.array(asDataPath("groups")).remove(0);

        expect(store.getValue(asDataPath("groups[0].tags"))).toEqual(["c"]);
        expect(store.getRows(asDataPath("groups[0].tags"))).toEqual(
            secondRowTagKeys,
        );
        expect(store.getRows(asDataPath("groups[1].tags"))).toHaveLength(0);
    });

    it("satisfies atomic array invariants under randomized operations (property test)", () => {
        const rand = createPrng(0x5eed1234);
        const store = new FormStore({ loadedValues: { items: [1, 2, 3] } });
        const path = asDataPath("items");
        const arr = store.array(path);
        const seenKeys = new Set<RowKey>(arr.rows());
        let expected: number[] = [1, 2, 3];

        for (let step = 0; step < 200; step++) {
            const op = Math.floor(rand() * 5);
            let movedKeyCheck: {
                expected: RowKey | undefined;
                actual: RowKey | undefined;
            } = { expected: undefined, actual: undefined };
            let newKeys: RowKey[] = [];
            if (op === 0 || expected.length === 0) {
                const idx = Math.floor(rand() * (expected.length + 1));
                const val = step + 100;
                const key = arr.insert(idx, val);
                newKeys = [key];
                expected.splice(idx, 0, val);
            } else if (op === 1) {
                const idx = Math.floor(rand() * expected.length);
                arr.remove(idx);
                expected.splice(idx, 1);
            } else if (op === 2 && expected.length >= 2) {
                const from = Math.floor(rand() * expected.length);
                const to = Math.floor(rand() * expected.length);
                const prevKey = arr.keyAt(from);
                arr.move(from, to);
                const [item] = expected.splice(from, 1);
                expected.splice(to, 0, item!);
                movedKeyCheck = { expected: prevKey, actual: arr.keyAt(to) };
            } else if (op === 3) {
                const idx = Math.floor(rand() * expected.length);
                const prevKey = arr.keyAt(idx);
                const val = step + 1000;
                arr.set(idx, val);
                expected[idx] = val;
                movedKeyCheck = { expected: prevKey, actual: arr.keyAt(idx) };
            } else {
                const len = Math.floor(rand() * 4);
                const next = Array.from(
                    { length: len },
                    (_, i) => step * 10 + i,
                );
                newKeys = [...arr.replace(next)];
                expected = next;
            }

            const duplicateKeys = newKeys.filter((k) => seenKeys.has(k));
            expect(duplicateKeys).toEqual([]);
            for (const k of newKeys) {
                seenKeys.add(k);
            }
            expect(movedKeyCheck.actual).toBe(movedKeyCheck.expected);

            const actual = store.getValue(path) as number[];
            expect(actual).toEqual(expected);
            expect(arr.rows()).toHaveLength(expected.length);
            expect(new Set(arr.rows()).size).toBe(expected.length);
        }
    });

    it("validates integer indices and rejects out-of-bounds indexed setValue", () => {
        const store = new FormStore({ defaultValues: { items: ["a"] } });
        const arr = store.array(asDataPath("items"));

        expect(() => arr.insert(1.5, "x")).toThrow(EngineDiagnosticError);
        expect(() => arr.remove(Number.NaN)).toThrow(EngineDiagnosticError);
        expect(() => arr.move(0, 0.5)).toThrow(EngineDiagnosticError);
        expect(() => arr.set(0.2, "x")).toThrow(EngineDiagnosticError);

        expect(() =>
            store.setValue(asDataPath("items[1]"), "out-of-bounds"),
        ).toThrow(EngineDiagnosticError);
        expect(() =>
            store.setValue(asDataPath("items[2]"), "sparse-hole"),
        ).toThrow(EngineDiagnosticError);
        expect(store.getValue(asDataPath("items"))).toEqual(["a"]);
    });

    it("pre-allocates row keys for re-entrant insert/replace during notification", () => {
        const store = new FormStore({
            defaultValues: { trigger: 0, items: ["a"] },
        });
        const arr = store.array(asDataPath("items"));
        let queuedKey: string | undefined;
        let queuedReplaceKeys: readonly string[] | undefined;

        const trigger$ = store.valueReadable(asDataPath("trigger"));
        const unsub = trigger$.subscribe(() => {
            if (store.getValue(asDataPath("trigger")) === 1) {
                queuedKey = arr.insert(1, "b");
            } else if (store.getValue(asDataPath("trigger")) === 2) {
                queuedReplaceKeys = arr.replace(["x", "y"]);
            }
        });

        store.setValue(asDataPath("trigger"), 1);
        expect(queuedKey).toBeDefined();
        expect(arr.rows()[1]).toBe(queuedKey);

        store.setValue(asDataPath("trigger"), 2);
        expect(queuedReplaceKeys).toHaveLength(2);
        expect(arr.rows()).toEqual(queuedReplaceKeys);
        unsub();
    });

    it("applies origin targetLayer to ArrayHandle mutations and maintains default-origin baselineRows", () => {
        const store = new FormStore({
            loadedValues: { items: ["l0"] },
        });
        const arr = store.array(asDataPath("items"));
        arr.set(0, "u0", "user");
        expect(store.snapshot().values.current["items"]).toEqual(["u0"]);

        arr.replace(["s0", "s1"], "external");
        expect(store.snapshot().values.loaded["items"]).toEqual(["s0", "s1"]);
        expect(store.snapshot().values.current["items"]).toEqual(["u0"]);
        expect(store.getBaselineRows(asDataPath("items"))?.unresolved).toBe(
            true,
        );

        // Descendant revert under unresolved baseline throws E_ROW_BASELINE_UNKNOWN.
        expect(() => store.revert(asDataPath("items[0]"))).toThrow(
            EngineDiagnosticError,
        );

        // Whole-array revert re-establishes baseline associations and clears unresolved.
        store.revert(asDataPath("items"));
        expect(store.getValue(asDataPath("items"))).toEqual(["s0", "s1"]);
        expect(
            store.getBaselineRows(asDataPath("items"))?.unresolved,
        ).toBeUndefined();
        expect(store.getBaselineRows(asDataPath("items"))?.keys).toEqual(
            store.getRows(asDataPath("items")),
        );

        // Default-origin array writes maintain baselineRows when unshadowed.
        const s2 = new FormStore({});
        s2.setValue(asDataPath("tags"), ["t0", "t1"], "default");
        expect(s2.getBaselineRows(asDataPath("tags"))?.keys).toEqual(
            s2.getRows(asDataPath("tags")),
        );
    });

    it("resolves row identity at every enclosing array boundary on nested array revert", () => {
        const store = new FormStore({
            loadedValues: {
                groups: [
                    { tags: [{ name: "g0-t0" }, { name: "g0-t1" }] },
                    { tags: [{ name: "g1-t0" }, { name: "g1-t1" }] },
                ],
            },
        });
        store.array(asDataPath("groups")).move(0, 1);
        store.array(asDataPath("groups[0].tags")).move(0, 1);
        store.setValue(asDataPath("groups[0].tags[0].name"), "edited", "user");

        store.revert(asDataPath("groups[0].tags[0].name"));
        expect(store.getValue(asDataPath("groups[0].tags[0].name"))).toBe(
            "g1-t1",
        );
    });

    it("marks baselineRows unresolved when external write is shadowed by current", () => {
        const store = new FormStore({
            loadedValues: { items: ["l0"] },
        });
        store.setValue(asDataPath("items"), ["u0"], "user");
        store.setValue(asDataPath("items"), ["e0", "e1"], "external");
        expect(store.getBaselineRows(asDataPath("items"))?.unresolved).toBe(
            true,
        );

        const s2 = new FormStore({
            loadedValues: { items: ["l0"] },
        });
        s2.setValue(asDataPath("items"), null, "user");
        s2.setValue(asDataPath("items"), ["e0", "e1"], "external");
        expect(s2.getBaselineRows(asDataPath("items"))?.unresolved).toBe(true);
    });

    it("preserves resolved acknowledged baselineRows on revert and resolves nested unresolved whole-array reverts", () => {
        const s1 = new FormStore({ loadedValues: { items: ["a", "b"] } });
        s1.array(asDataPath("items")).insert(0, "x", "user");
        s1.acknowledge();
        const ackKeys = s1.getBaselineRows(asDataPath("items"))?.keys;
        expect(ackKeys).toHaveLength(3);

        s1.revert(asDataPath("items"));
        expect(s1.getValue(asDataPath("items"))).toEqual(["a", "b"]);
        expect(s1.getBaselineRows(asDataPath("items"))?.keys).toEqual(ackKeys);

        const s2 = new FormStore({
            loadedValues: { groups: [{ items: ["a", "b"] }] },
        });
        s2.setValue(asDataPath("groups[0].items[0]"), "u", "user");
        s2.setValue(asDataPath("groups[0].items"), ["x", "y"], "external");
        expect(
            s2.getBaselineRows(asDataPath("groups[0].items"))?.unresolved,
        ).toBe(true);

        s2.revert(asDataPath("groups[0].items"));
        expect(
            s2.getBaselineRows(asDataPath("groups[0].items"))?.unresolved,
        ).toBeUndefined();
        s2.setValue(asDataPath("groups[0].items[0]"), "z", "user");
        s2.revert(asDataPath("groups[0].items[0]"));
        expect(s2.getValue(asDataPath("groups[0].items[0]"))).toBe("x");
    });

    it("validates enclosing row indices before ArrayHandle writes while allowing missing nested arrays in existing rows", () => {
        const store = new FormStore({
            loadedValues: { groups: [{ name: "g0" }, { name: "g1" }] },
        });
        expect(() =>
            store.array(asDataPath("groups[3].tags")).insert(0, "x", "user"),
        ).toThrow(/out of bounds/i);
        expect(() =>
            store.array(asDataPath("groups[3].tags")).replace(["x"], "user"),
        ).toThrow(/out of bounds/i);
        expect(store.getRows(asDataPath("groups"))).toHaveLength(2);

        // Creating a missing nested array inside an existing row still works.
        store.array(asDataPath("groups[0].tags")).insert(0, "x", "user");
        expect(store.getValue(asDataPath("groups[0].tags"))).toEqual(["x"]);
    });

    it("reverts array cells to loaded values (not acknowledged values) and preserves loaded-row provenance after acknowledged-array reverts", () => {
        const store = new FormStore({
            loadedValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        store.setValue(asDataPath("items[0].name"), "b-ack", "user");
        store.acknowledge([asDataPath("items[0].name")]);
        store.setValue(asDataPath("items[0].name"), "c-cur", "user");

        // Descendant revert restores loaded "a", keeping acknowledged "b-ack" dirty baseline.
        store.revert(asDataPath("items[0].name"));
        expect(store.getValue(asDataPath("items[0].name"))).toBe("a");
        expect(store.getBaselineValue(asDataPath("items[0].name"))).toBe(
            "b-ack",
        );
        expect(store.isDirty(asDataPath("items[0].name"))).toBe(true);

        // Inserting a row, acknowledging, reverting the whole array, then editing and reverting a cell restores loaded "a".
        const s2 = new FormStore({
            loadedValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        s2.array(asDataPath("items")).insert(0, { name: "x" }, "user");
        s2.acknowledge();
        const ackKeys = s2.getBaselineRows(asDataPath("items"))?.keys;
        expect(ackKeys).toHaveLength(3);

        s2.revert(asDataPath("items"));
        expect(s2.getValue(asDataPath("items"))).toEqual([
            { name: "a" },
            { name: "b" },
        ]);
        expect(s2.getBaselineRows(asDataPath("items"))?.keys).toEqual(ackKeys);

        s2.setValue(asDataPath("items[0].name"), "edited", "user");
        s2.revert(asDataPath("items[0].name"));
        expect(s2.getValue(asDataPath("items[0].name"))).toBe("a");
    });

    it("retains unresolved provenance after shadowed external or default baseline array element deletions", () => {
        const store = new FormStore({
            loadedValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        store.setValue(asDataPath("items[0].name"), "a-edit", "user");
        store.deleteValue(asDataPath("items[0]"), "external");

        expect(store.getBaselineRows(asDataPath("items"))?.unresolved).toBe(
            true,
        );
        expect(() => store.revert(asDataPath("items[0].name"))).toThrow(
            /unresolved/i,
        );

        const defStore = new FormStore({
            defaultValues: { items: [{ name: "a" }, { name: "b" }] },
        });
        defStore.setValue(asDataPath("items[0].name"), "a-edit", "user");
        defStore.deleteValue(asDataPath("items[0]"), "default");

        expect(defStore.getBaselineRows(asDataPath("items"))?.unresolved).toBe(
            true,
        );
        expect(() => defStore.revert(asDataPath("items[0].name"))).toThrow(
            /unresolved/i,
        );
    });

    it("clears stale unresolved baselineRows when reverting to known loaded rows (subtree and root)", () => {
        for (const revertTarget of [asDataPath("items"), asDataPath("")]) {
            const store = new FormStore({
                loadedValues: { items: [{ name: "a" }, { name: "b" }] },
            });
            const loadedKeys = store.getRows(asDataPath("items"));
            store.array(asDataPath("items")).remove(1, "user");
            store.acknowledge();
            store.setValue(asDataPath("items[1].name"), "b-ext", "external");
            expect(store.getBaselineRows(asDataPath("items"))?.unresolved).toBe(
                true,
            );

            store.revert(revertTarget);
            expect(store.getRows(asDataPath("items"))).toEqual(loadedKeys);
            expect(store.getBaselineRows(asDataPath("items"))).toEqual({
                keys: loadedKeys,
            });
            expect(
                store.snapshot().meta.baselineRows[asDataPath("items")]
                    ?.unresolved,
            ).toBeUndefined();
        }
    });

    it("invalidates cached snapshots and notifies readables when revert only clears baselineRows.unresolved", () => {
        for (const revertTarget of [asDataPath("items"), asDataPath("")]) {
            const store = new FormStore({
                loadedValues: { items: [{ name: "a" }, { name: "b" }] },
            });
            const loadedKeys = store.getRows(asDataPath("items"));
            store.array(asDataPath("items")).remove(1, "user");
            store.acknowledge();
            store.setValue(asDataPath("items[1].name"), "b-ext", "external");
            // Delete the current override without resolving baselineRows so active row keys already match loaded rows.
            store.deleteValue(asDataPath("items"), "host");

            // Warm snapshot cache and subscribe to baselineRows.
            expect(
                store.snapshot().meta.baselineRows[asDataPath("items")]
                    ?.unresolved,
            ).toBe(true);
            const baselineReadable = store.selectForm(
                (s) => s.meta.baselineRows,
            );
            let notifications = 0;
            const unsub = baselineReadable.subscribe(() => {
                notifications++;
            });

            store.revert(revertTarget);
            expect(notifications).toBe(1);
            expect(
                store.snapshot().meta.baselineRows[asDataPath("items")],
            ).toEqual({ keys: loadedKeys });
            expect(baselineReadable.get()[asDataPath("items")]).toEqual({
                keys: loadedKeys,
            });

            // A subsequent no-op revert must not notify or replace meta.rows identity.
            const rowsBeforeNoop = store.snapshot().meta.rows;
            const rowsReadable = store.selectForm((s) => s.meta.rows);
            let rowsNotifications = 0;
            const unsubRows = rowsReadable.subscribe(() => {
                rowsNotifications++;
            });
            store.revert(revertTarget);
            expect(notifications).toBe(1);
            store.setValue(asDataPath("other"), "x", "user");
            expect(store.snapshot().meta.rows).toBe(rowsBeforeNoop);
            expect(rowsNotifications).toBe(0);
            unsubRows();
            unsub();
        }
    });
});

describe("ArrayController keyAt, indexOf, and set", () => {
    it("exposes keyAt, indexOf, and atomic set preserving RowKey across scalar, group, and nested-array rows", () => {
        const schema: FormSchemaInput = {
            formId: "array-ctrl-test",
            schemaVersion: "1.0",
            nodes: [
                {
                    kind: "array",
                    id: "tags",
                    item: { kind: "field", id: "tag", fieldType: "text" },
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: [
                            { kind: "field", id: "name", fieldType: "text" },
                            { kind: "field", id: "qty", fieldType: "number" },
                            {
                                kind: "array",
                                id: "sub",
                                item: {
                                    kind: "field",
                                    id: "label",
                                    fieldType: "text",
                                },
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            values: {
                tags: ["alpha", "beta"],
                items: [
                    { name: "Widget", qty: 2, sub: ["a", "b"] },
                    { name: "Gadget", qty: 5, sub: ["c"] },
                ],
            },
        });

        const tagsCtrl = engine.array("tags");
        const tagKey0 = tagsCtrl.keyAt(0);
        expect(tagKey0).toBeDefined();
        expect(tagsCtrl.indexOf(tagKey0!)).toBe(0);
        expect(tagsCtrl.keyAt(99)).toBeUndefined();
        expect(tagsCtrl.indexOf("#k99999" as RowKey)).toBe(-1);

        tagsCtrl.set(0, "alpha-updated");
        expect(engine.getValue("tags[0]")).toBe("alpha-updated");
        expect(tagsCtrl.keyAt(0)).toBe(tagKey0);

        const itemsCtrl = engine.array("items");
        const rowKey0 = itemsCtrl.keyAt(0)!;
        const rowKey1 = itemsCtrl.keyAt(1)!;
        expect(itemsCtrl.indexOf(rowKey0)).toBe(0);
        expect(itemsCtrl.indexOf(rowKey1)).toBe(1);

        // Move row 0 to index 1, then replace it by RowKey.
        itemsCtrl.move(0, 1);
        expect(itemsCtrl.indexOf(rowKey0)).toBe(1);
        itemsCtrl.set(rowKey0, {
            name: "Widget Pro",
            qty: 10,
            sub: ["x", "y", "z"],
        });

        expect(itemsCtrl.keyAt(1)).toBe(rowKey0);
        expect(engine.getValue("items[1]")).toEqual({
            name: "Widget Pro",
            qty: 10,
            sub: ["x", "y", "z"],
        });
        expect(engine.getValue("items[0].name")).toBe("Gadget");

        // Unknown RowKey and out-of-bounds index throw E_UNKNOWN_PATH.
        expect(() =>
            itemsCtrl.set("#k99999" as RowKey, { name: "x", qty: 1, sub: [] }),
        ).toThrow(EngineDiagnosticError);
        expect(() => itemsCtrl.set(99, { name: "x", qty: 1, sub: [] })).toThrow(
            EngineDiagnosticError,
        );

        engine.dispose();
    });
});
