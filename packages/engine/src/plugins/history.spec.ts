import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import {
    createFormEngine as createCoreEngine,
    createRegistry as createCoreRegistry,
} from "../core.js";
import { createFormEngine, createRegistry } from "../index.js";
import { history } from "./history.js";

function makeSchema(): FormSchema {
    return {
        formId: "history-test",
        schemaVersion: "1.0.0",
        structure: [
            { kind: "field", id: "name", fieldType: "text", defaultValue: "" },
            { kind: "field", id: "email", fieldType: "text", defaultValue: "" },
            {
                kind: "array",
                id: "items",
                item: {
                    kind: "group",
                    id: "itemRow",
                    children: [
                        {
                            kind: "field",
                            id: "label",
                            fieldType: "text",
                            defaultValue: "",
                        },
                    ],
                },
            },
        ],
    };
}

describe("history plugin", () => {
    it("throws E_PLUGIN_MISSING on slim core without history plugin", () => {
        const engine = createCoreEngine({ schema: makeSchema() });
        expect(
            () => (engine as unknown as { history: unknown }).history,
        ).toThrow(/E_PLUGIN_MISSING|not registered/);
        try {
            void (engine as unknown as { history: unknown }).history;
        } catch (err) {
            expect(
                (err as { diagnostic?: { code?: string } }).diagnostic?.code,
            ).toBe("E_PLUGIN_MISSING");
        }
        engine.dispose();
    });

    it("records user edits, supports undo/redo/clear, and notifies canUndo/canRedo", () => {
        const reg = createCoreRegistry().plugin(history);
        const engine = createCoreEngine({
            schema: makeSchema(),
            registry: reg,
            plugins: { history: { coalesceMs: 0 } },
        });

        const undoEvents: boolean[] = [];
        const redoEvents: boolean[] = [];
        const unsubUndo = engine.history.canUndo.subscribe(() => {
            undoEvents.push(engine.history.canUndo.get());
        });
        const unsubRedo = engine.history.canRedo.subscribe(() => {
            redoEvents.push(engine.history.canRedo.get());
        });

        expect(engine.history.canUndo.get()).toBe(false);
        expect(engine.history.canRedo.get()).toBe(false);

        engine.field("name").set("Alice");
        engine.field("name").set("Bob");

        expect(engine.history.canUndo.get()).toBe(true);
        expect(engine.field("name").get().value).toBe("Bob");

        expect(engine.history.undo()).toBe(true);
        expect(engine.field("name").get().value).toBe("Alice");
        expect(engine.history.canRedo.get()).toBe(true);

        expect(engine.history.undo()).toBe(true);
        expect(engine.field("name").get().value).toBe("");
        expect(engine.history.canUndo.get()).toBe(false);
        expect(engine.history.undo()).toBe(false);

        expect(engine.history.redo()).toBe(true);
        expect(engine.field("name").get().value).toBe("Alice");

        // New edit clears redo stack.
        engine.field("email").set("a@b.com");
        expect(engine.history.canRedo.get()).toBe(false);

        engine.history.clear();
        expect(engine.history.canUndo.get()).toBe(false);
        expect(engine.history.canRedo.get()).toBe(false);
        expect(undoEvents.length).toBeGreaterThan(0);
        expect(redoEvents.length).toBeGreaterThan(0);

        unsubUndo();
        unsubRedo();
        engine.dispose();
    });

    it("coalesces rapid edits on the same path within coalesceMs", () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(1000);
            const reg = createCoreRegistry().plugin(history);
            const engine = createCoreEngine({
                schema: makeSchema(),
                registry: reg,
                plugins: { history: { coalesceMs: 300 } },
            });

            engine.field("name").set("A");
            vi.setSystemTime(1100);
            engine.field("name").set("Al");
            vi.setSystemTime(1200);
            engine.field("name").set("Alice");

            // All three within 300ms coalesce into a single undo step.
            expect(engine.history.undo()).toBe(true);
            expect(engine.field("name").get().value).toBe("");
            expect(engine.history.canUndo.get()).toBe(false);

            // Edits separated by > coalesceMs produce distinct entries.
            engine.field("name").set("First");
            vi.setSystemTime(2000);
            engine.field("name").set("Second");
            expect(engine.history.undo()).toBe(true);
            expect(engine.field("name").get().value).toBe("First");
            expect(engine.history.undo()).toBe(true);
            expect(engine.field("name").get().value).toBe("");

            engine.dispose();
        } finally {
            vi.useRealTimers();
        }
    });

    it("enforces history limit and restores array row identity on undo/redo", () => {
        const reg = createCoreRegistry().plugin(history);
        const engine = createCoreEngine({
            schema: makeSchema(),
            registry: reg,
            plugins: { history: { limit: 2, coalesceMs: 0 } },
        });

        engine.field("name").set("1");
        engine.field("name").set("2");
        engine.field("name").set("3");

        // Limit is 2, so only 2 undos are available.
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("name").get().value).toBe("2");
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("name").get().value).toBe("1");
        expect(engine.history.undo()).toBe(false);

        // Array rows are restored on undo/redo.
        engine.history.clear();
        const arr = engine.array("items");
        arr.append({ label: "row-1" });
        expect(arr.get().rows.length).toBe(1);
        expect(engine.history.undo()).toBe(true);
        expect(arr.get().rows.length).toBe(0);
        expect(engine.history.redo()).toBe(true);
        expect(arr.get().rows.length).toBe(1);

        engine.dispose();
    });

    it("clears history on reset and on overlapping external updates", () => {
        const engine = createFormEngine({
            schema: makeSchema(),
            plugins: { history: { coalesceMs: 0 } },
        });

        engine.field("name").set("Alice");
        expect(engine.history.canUndo.get()).toBe(true);

        // Non-overlapping external update preserves history.
        engine.applyExternal([{ path: "email", value: "ext@example.com" }]);
        expect(engine.history.canUndo.get()).toBe(true);

        // Overlapping external update clears history.
        engine.applyExternal([{ path: "name", value: "ServerAlice" }]);
        expect(engine.history.canUndo.get()).toBe(false);

        engine.field("name").set("Bob");
        expect(engine.history.canUndo.get()).toBe(true);
        engine.reset();
        expect(engine.history.canUndo.get()).toBe(false);

        engine.dispose();
    });

    it("re-runs sync validation on undo/redo and throws E_SUBMIT_BUSY during in-flight submit", async () => {
        const schema: FormSchema = {
            formId: "history-validate-test",
            schemaVersion: "1.0.0",
            submission: { targetId: "save" },
            structure: [
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    defaultValue: "",
                    conditions: { required: true },
                },
            ],
        };

        let resolveSubmit!: () => void;
        const submitPromise = new Promise<void>((resolve) => {
            resolveSubmit = resolve;
        });

        const engine = createFormEngine({
            schema,
            registry: createRegistry().submitTarget("save", async () => {
                await submitPromise;
                return { ok: true as const };
            }),
            plugins: { history: { coalesceMs: 0 } },
        });
        await engine.ready;

        engine.field("name").set("Alice");
        expect(engine.field("name").get().notices.length).toBe(0);

        engine.history.undo();
        expect(engine.field("name").get().value).toBe("");
        expect(
            engine
                .field("name")
                .get()
                .notices.some((n) => n.severity === "error"),
        ).toBe(true);

        engine.history.redo();
        expect(engine.field("name").get().value).toBe("Alice");
        expect(engine.field("name").get().notices.length).toBe(0);

        const submitting = engine.submit();

        let caught: unknown;
        try {
            engine.history.undo();
        } catch (err) {
            caught = err;
        }
        expect(
            (caught as { diagnostic?: { code?: string } })?.diagnostic?.code,
        ).toBe("E_SUBMIT_BUSY");

        resolveSubmit();
        await submitting;
        engine.dispose();
    });

    it("preserves live rows of unrelated arrays updated via applyExternal when undoing another field", async () => {
        const engine = createFormEngine({
            schema: {
                formId: "history-external-array-test",
                schemaVersion: "1.0.0",
                structure: [
                    { kind: "field", id: "a", fieldType: "text" },
                    {
                        kind: "array",
                        id: "items",
                        item: { kind: "field", id: "item", fieldType: "text" },
                    },
                ],
            },
            values: { a: "1", items: ["x"] },
            plugins: { history: { coalesceMs: 0 } },
        });
        await engine.ready;

        engine.field("a").set("2");
        engine.applyExternal([{ path: "items", value: ["x", "y", "z"] }]);
        expect(engine.history.canUndo.get()).toBe(true);
        expect(engine.array("items").get().rows.length).toBe(3);

        engine.history.undo();
        expect(engine.field("a").get().value).toBe("1");
        expect(engine.array("items").get().rows.length).toBe(3);

        engine.dispose();
    });

    it("closes coalescing after undo, preserves unrelated applyExternal values, and remaps row metadata on undo", async () => {
        const engine = createFormEngine({
            schema: {
                formId: "history-edge-cases",
                schemaVersion: "1.0.0",
                structure: [
                    { kind: "field", id: "a", fieldType: "text" },
                    { kind: "field", id: "b", fieldType: "text" },
                    {
                        kind: "array",
                        id: "rows",
                        item: { kind: "field", id: "val", fieldType: "text" },
                    },
                ],
            },
            values: { a: "0", b: "init", rows: ["r0", "r1"] },
            plugins: { history: { coalesceMs: 5000 } },
        });
        await engine.ready;

        // Undo closes coalescing window so next edit creates a distinct entry.
        engine.field("a").set("1");
        engine.history.undo();
        engine.field("a").set("2");
        expect(engine.history.canUndo.get()).toBe(true);
        engine.history.undo();
        expect(engine.field("a").get().value).toBe("0");

        // Unrelated applyExternal field update survives undo of `a`.
        engine.field("a").set("3");
        engine.applyExternal([{ path: "b", value: "from-server" }]);
        engine.history.undo();
        expect(engine.field("a").get().value).toBe("0");
        expect(engine.field("b").get().value).toBe("from-server");

        // Editing an element of a loaded array and undoing restores the loaded array intact.
        engine.field("rows[0]").set("edited-r0");
        expect(engine.field("rows[0]").get().value).toBe("edited-r0");
        engine.history.undo();
        expect(engine.getValues()).toMatchObject({ rows: ["r0", "r1"] });

        // Row reordering remaps `touched` metadata on undo.
        engine.field("rows[0]").handlers.onBlur();
        expect(engine.field("rows[0]").get().touched).toBe(true);
        expect(engine.field("rows[1]").get().touched).toBe(false);
        engine.array("rows").move(0, 1);
        expect(engine.field("rows[1]").get().touched).toBe(true);
        engine.history.undo();
        expect(engine.field("rows[0]").get().touched).toBe(true);
        expect(engine.field("rows[1]").get().touched).toBe(false);

        engine.dispose();
    });

    it("preserves the undo entry when an onBeforeCommit hook throws", () => {
        let shouldThrow = false;
        const engine = createFormEngine({
            schema: makeSchema(),
            plugins: { history: { coalesceMs: 0 } },
        });
        const unhook = engine.store.addCommitHook({
            onBeforeCommit() {
                if (shouldThrow) {
                    shouldThrow = false;
                    throw new Error("boom");
                }
            },
        });
        engine.field("name").set("first");
        expect(engine.history.canUndo.get()).toBe(true);
        shouldThrow = true;
        expect(() => engine.history.undo()).toThrow("boom");
        // Entry was not popped when commit failed, so undo still works.
        expect(engine.history.canUndo.get()).toBe(true);
        expect(engine.field("name").get().value).toBe("first");
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("name").get().value).toBe("");
        expect(engine.history.canUndo.get()).toBe(false);
        unhook();
        engine.dispose();
    });

    it("invalidates snapshot caches before subscriber reads and refreshes dependent options on undo and redo", async () => {
        const providerCalls: unknown[] = [];
        const optSchema: FormSchema = {
            formId: "history-options-sub",
            schemaVersion: "1.0",
            structure: [
                { kind: "field", id: "country", fieldType: "text" },
                {
                    kind: "field",
                    id: "region",
                    fieldType: "choice",
                    options: {
                        source: "provider",
                        providerId: "regions",
                        trigger: "mount",
                        dependsOn: ["/country"],
                    },
                },
            ],
        };
        const optReg = createCoreRegistry().provider("regions", (req) => {
            const country = (req as { deps?: Record<string, unknown> }).deps?.[
                "/country"
            ];
            providerCalls.push(country);
            return country === "CA"
                ? [{ value: "ON", label: "Ontario" }]
                : [{ value: "NY", label: "New York" }];
        });
        const engine = createFormEngine({
            schema: optSchema,
            registry: optReg,
            values: { country: "US", region: "NY" },
            plugins: { history: { coalesceMs: 0 } },
        });
        await engine.ready;

        engine.field("country").set("CA");
        engine.field("region").set("ON");
        await Promise.resolve();
        providerCalls.length = 0;

        const observed: unknown[] = [];
        const observedRegionOpts: (readonly unknown[])[] = [];
        const observedCountryInOptsSub: unknown[] = [];
        // Prime field & options caches so a missing invalidation would serve stale "CA"/"ON".
        expect(engine.field("country").get().value).toBe("CA");
        expect(
            engine
                .field("region")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["ON"]);
        const unsubCountry = engine.field("country").subscribe(() => {
            observed.push(engine.field("country").get().value);
        });
        const unsubRegionOpts = engine
            .field("region")
            .options!.subscribe(() => {
                observedCountryInOptsSub.push(
                    engine.field("country").get().value,
                );
                observedRegionOpts.push(
                    engine
                        .field("region")
                        .options!.get()
                        .items.map((o) => o.value),
                );
            });

        // Undo `region` ("ON" -> "NY") then `country` ("CA" -> "US").
        expect(engine.history.undo()).toBe(true);
        observed.length = 0;
        observedRegionOpts.length = 0;
        observedCountryInOptsSub.length = 0;
        expect(engine.history.undo()).toBe(true);
        await Promise.resolve();
        expect(observed.length).toBeGreaterThan(0);
        expect(observed.every((v) => v === "US")).toBe(true);
        expect(observedCountryInOptsSub.length).toBeGreaterThan(0);
        expect(observedCountryInOptsSub.every((v) => v === "US")).toBe(true);
        expect(observedRegionOpts).toContainEqual(["NY"]);
        expect(providerCalls).toContain("US");
        expect(
            engine
                .field("region")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["NY"]);
        expect(engine.field("region").get().value).toBe("NY");
        expect(engine.field("region").get().errors).toEqual([]);

        providerCalls.length = 0;
        observed.length = 0;
        observedRegionOpts.length = 0;
        observedCountryInOptsSub.length = 0;
        expect(engine.history.redo()).toBe(true);
        await Promise.resolve();
        expect(observed.length).toBeGreaterThan(0);
        expect(observed.every((v) => v === "CA")).toBe(true);
        expect(observedCountryInOptsSub.length).toBeGreaterThan(0);
        expect(observedCountryInOptsSub.every((v) => v === "CA")).toBe(true);
        expect(observedRegionOpts).toContainEqual(["ON"]);
        expect(providerCalls).toContain("CA");
        expect(
            engine
                .field("region")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["ON"]);
        expect(engine.history.redo()).toBe(true);
        await Promise.resolve();
        expect(engine.field("region").get().value).toBe("ON");
        expect(engine.field("region").get().errors).toEqual([]);

        unsubCountry();
        unsubRegionOpts();
        engine.dispose();
    });

    it("preserves unrelated array cells updated externally during undo and redo", async () => {
        const arraySchema: FormSchema = {
            formId: "history-array-cell-preserve",
            schemaVersion: "1.0",
            structure: [
                {
                    kind: "array",
                    id: "rows",
                    item: {
                        kind: "group",
                        id: "row",
                        dataScope: true,
                        children: [
                            { kind: "field", id: "a", fieldType: "text" },
                            { kind: "field", id: "b", fieldType: "text" },
                        ],
                    },
                },
            ],
        };
        const engine = createFormEngine({
            schema: arraySchema,
            values: { rows: [{ a: "a0", b: "old" }] },
            plugins: { history: { coalesceMs: 0 } },
        });
        await engine.ready;
        engine.history.clear();

        // Recorded edit to rows[0].a
        engine.field("rows[0].a").set("a1");

        // External (unrecorded) update to rows[0].b
        engine.applyExternal([{ path: "rows[0].b", value: "new" }]);
        expect(engine.field("rows[0].b").get().value).toBe("new");

        // Undo edit to `a` must preserve external update to `b`.
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("rows[0].a").get().value).toBe("a0");
        expect(engine.field("rows[0].b").get().value).toBe("new");

        // Redo edit to `a` must still preserve `b`.
        expect(engine.history.redo()).toBe(true);
        expect(engine.field("rows[0].a").get().value).toBe("a1");
        expect(engine.field("rows[0].b").get().value).toBe("new");

        engine.dispose();

        // Nested array structural mutation keeps `meta.rows` synchronized on undo.
        const nestedSchema: FormSchema = {
            formId: "history-nested-array-undo",
            schemaVersion: "1.0",
            structure: [
                {
                    kind: "array",
                    id: "groups",
                    item: {
                        kind: "group",
                        id: "group",
                        dataScope: true,
                        children: [
                            {
                                kind: "array",
                                id: "items",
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
        const nestedEngine = createFormEngine({
            schema: nestedSchema,
            values: { groups: [{ items: ["a"] }] },
            plugins: { history: { coalesceMs: 0 } },
        });
        await nestedEngine.ready;
        nestedEngine.array("groups[0].items").append("b");
        expect(nestedEngine.array("groups[0].items").get().rows).toHaveLength(
            2,
        );
        expect(nestedEngine.history.undo()).toBe(true);
        expect(nestedEngine.array("groups[0].items").get().rows).toHaveLength(
            1,
        );
        const snapAfterUndo = nestedEngine.snapshot();
        await expect(
            nestedEngine.restore(snapAfterUndo, { onStale: "keep-draft" }),
        ).resolves.toMatchObject({ restored: true });
        nestedEngine.dispose();
    });

    it("finishes undo/redo stack transfer before re-entrant onAfterCommit writes drain", async () => {
        let triggered = false;
        const engine = createFormEngine({
            schema: {
                formId: "history-reentrant",
                schemaVersion: "1.0",
                structure: [
                    { kind: "field", id: "a", fieldType: "text" },
                    { kind: "field", id: "b", fieldType: "text" },
                    { kind: "field", id: "c", fieldType: "text" },
                ],
            },
            values: { a: "a0", b: "b0", c: "c0" },
            plugins: { history: { coalesceMs: 0 } },
        });
        await engine.ready;
        engine.use({
            onAfterCommit(_entries, origin) {
                if (!triggered && (origin as string) === "history") {
                    triggered = true;
                    engine.field("c").set("c1");
                }
            },
        });
        engine.field("a").set("a1");
        engine.field("b").set("b1");
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("b").get().value).toBe("b0");
        expect(engine.field("c").get().value).toBe("c1");
        // Undoing again must undo the re-entrant c1 write (not b1 a second time), then a1.
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("c").get().value).toBe("c0");
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("a").get().value).toBe("a0");
        engine.dispose();
    });

    it("prevents overlapping deferred undo() and redo() calls in onAfterCommit from selecting the same entry", () => {
        const schema: FormSchema = {
            formId: "history-overlapping-deferred",
            schemaVersion: "1.0",
            structure: [
                { kind: "field", id: "a", fieldType: "text" },
                { kind: "field", id: "b", fieldType: "text" },
                { kind: "field", id: "c", fieldType: "text" },
                { kind: "field", id: "d", fieldType: "text" },
            ],
        };
        const engine = createFormEngine({
            schema,
            values: { a: "a0", b: "b0", c: "c0", d: "d0" },
            plugins: { history: { coalesceMs: 0 } },
        });
        engine.field("a").set("a1");
        engine.field("b").set("b1");

        let firedUndo = false;
        const undoResults: boolean[] = [];
        const unhookUndo = engine.store.addCommitHook({
            onAfterCommit(entries) {
                if (
                    !firedUndo &&
                    entries.some((e) => e.path === "c" && e.next === "c1")
                ) {
                    firedUndo = true;
                    undoResults.push(engine.history.undo());
                    undoResults.push(engine.history.undo());
                }
            },
        });
        engine.field("c").set("c1");
        unhookUndo();

        expect(undoResults).toEqual([true, false]);
        expect(engine.field("c").get().value).toBe("c0");
        expect(engine.field("b").get().value).toBe("b1");
        // b's undo entry must still be intact.
        expect(engine.history.undo()).toBe(true);
        expect(engine.field("b").get().value).toBe("b0");

        // Now test overlapping deferred redo() calls inside onAfterCommit.
        let firedRedo = false;
        const redoResults: boolean[] = [];
        const unhookRedo = engine.store.addCommitHook({
            onAfterCommit(entries) {
                if (
                    !firedRedo &&
                    entries.some((e) => e.path === "d" && e.next === "d1")
                ) {
                    firedRedo = true;
                    redoResults.push(engine.history.redo());
                    redoResults.push(engine.history.redo());
                }
            },
        });
        // Trigger an unrelated external write (which preserves redoStack) to fire onAfterCommit.
        engine.applyExternal([{ path: "d", value: "d1" }]);
        unhookRedo();

        expect(redoResults).toEqual([true, false]);
        expect(engine.field("b").get().value).toBe("b1");
        expect(engine.field("c").get().value).toBe("c0");
        // c's redo entry must still be intact.
        expect(engine.history.redo()).toBe(true);
        expect(engine.field("c").get().value).toBe("c1");
        engine.dispose();
    });
});
