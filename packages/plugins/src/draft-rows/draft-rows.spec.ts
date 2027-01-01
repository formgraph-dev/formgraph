import { createFormEngineFrom, createRegistry } from "@formgraph/engine";
import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import { defineSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { draftRows } from "./index.js";

function makeRegistry() {
    const jl = createJsonLogicEvaluator();
    return createRegistry({
        evaluators: { [jl.id]: jl },
        validators: {
            uniqueSku: {
                validate: (value, _param, ctx) => {
                    const all = ctx.getValue("/items[*].sku");
                    if (!Array.isArray(all) || typeof value !== "string") {
                        return null;
                    }
                    const count = all.filter((v) => v === value).length;
                    return count > 1
                        ? { message: `Duplicate SKU: ${value}` }
                        : null;
                },
            },
        },
        plugins: [draftRows],
    });
}

describe("@formgraph/plugins/draft-rows", () => {
    it("supports typed defineSchema pluginOptions, open/edit/commit, cancel, and reactive active state", async () => {
        const registry = makeRegistry();
        const schema = defineSchema(registry, {
            schemaVersion: "1.0",
            formId: "order-draft-rows",
            nodes: [
                { kind: "field", id: "discount", fieldType: "number" },
                {
                    kind: "array",
                    id: "items",
                    pluginOptions: {
                        "draft-rows@1": {
                            surface: "sidesheet",
                            conflictPolicy: "reject",
                            summaryFields: ["sku", "qty", "total"],
                        },
                    },
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: [
                            {
                                kind: "field",
                                id: "sku",
                                fieldType: "text",
                                validations: [
                                    { type: "required" },
                                    { type: "uniqueSku" },
                                ],
                            },
                            { kind: "field", id: "qty", fieldType: "number" },
                            { kind: "field", id: "price", fieldType: "number" },
                            {
                                kind: "field",
                                id: "total",
                                fieldType: "number",
                                computed: {
                                    expr: {
                                        lang: "json-logic",
                                        expr: {
                                            "*": [
                                                {
                                                    "*": [
                                                        { var: "$row.qty" },
                                                        { var: "$row.price" },
                                                    ],
                                                },
                                                {
                                                    "-": [
                                                        1,
                                                        { var: "../discount" },
                                                    ],
                                                },
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                },
            ],
        });

        const engine = await createFormEngineFrom(schema, {
            registry,
            values: {
                discount: 0.1,
                items: [
                    { sku: "A1", qty: 2, price: 20 },
                    { sku: "B2", qty: 1, price: 50 },
                ],
            },
        });

        const ctrl = engine.draftRows();
        const activeEvents: Array<boolean> = [];
        const unsub = ctrl.active.subscribe(() => {
            activeEvents.push(ctrl.active.get() !== null);
        });

        // Open row 0 for editing.
        const handle = await ctrl.open("items", 0);
        expect(handle.surface).toBe("sidesheet");
        expect(handle.isNew).toBe(false);
        expect(ctrl.active.get()).toBe(handle);
        expect(handle.engine.getValue("total")).toBe(36);

        // Duplicate SKU fails validation and does not mutate parent.
        handle.engine.field("sku").set("B2");
        const invalidRes = await handle.commit();
        expect(invalidRes.ok).toBe(false);
        expect(invalidRes.reason).toBe("invalid");
        expect(engine.getValue("items[0].sku")).toBe("A1");

        // Fix SKU + qty, reorder parent while open, commit follows RowKey.
        const rowKey0 = handle.rowKey!;
        handle.engine.field("sku").set("C3");
        handle.engine.field("qty").set(5);
        engine.array("items").move(0, 1);

        const okRes = await handle.commit();
        expect(okRes).toEqual({ ok: true, index: 1, rowKey: rowKey0 });
        expect(ctrl.active.get()).toBeNull();
        expect(engine.array("items").keyAt(1)).toBe(rowKey0);
        expect(engine.getValue("items[1].sku")).toBe("C3");
        expect(engine.getValue("items[1].qty")).toBe(5);

        // Append a new row via editIndex = null.
        const addHandle = await ctrl.open("items", null, {
            initialValue: { sku: "D4", qty: 3, price: 10 },
        });
        expect(addHandle.isNew).toBe(true);
        const addRes = await addHandle.commit();
        expect(addRes.ok).toBe(true);
        expect(addRes.index).toBe(2);
        expect(engine.getValue("items[2].sku")).toBe("D4");

        // Cancel leaves parent untouched.
        const cancelHandle = await ctrl.open("items", 0);
        cancelHandle.engine.field("sku").set("CANCELLED");
        cancelHandle.cancel();
        expect(ctrl.active.get()).toBeNull();
        expect(engine.getValue("items[0].sku")).toBe("B2");

        expect(activeEvents).toEqual([true, false, true, false, true, false]);
        unsub();
        engine.dispose();
    });

    it("detects concurrent parent mutations (conflict & removed) and honors overwrite policy", async () => {
        const registry = makeRegistry();
        const schema = defineSchema(registry, {
            schemaVersion: "1.0",
            formId: "conflict-test",
            nodes: [
                {
                    kind: "array",
                    id: "items",
                    pluginOptions: {
                        "draft-rows@1": { conflictPolicy: "reject" },
                    },
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: [
                            { kind: "field", id: "sku", fieldType: "text" },
                        ],
                    },
                },
            ],
        });

        const engine = await createFormEngineFrom(schema, {
            registry,
            values: { items: [{ sku: "A1" }, { sku: "B2" }] },
        });

        // 1. Reject conflict when parent row changes while drafting.
        const h1 = await engine.draftRows().open("items", 0);
        h1.engine.field("sku").set("LOCAL");
        engine.field("items[0].sku").set("REMOTE");
        const conflictRes = await h1.commit();
        expect(conflictRes.ok).toBe(false);
        expect(conflictRes.reason).toBe("conflict");
        expect(engine.getValue("items[0].sku")).toBe("REMOTE");
        h1.cancel();

        // 2. Overwrite policy ignores concurrent mutation.
        const h2 = await engine.draftRows().open("items", 0, {
            conflictPolicy: "overwrite",
        });
        h2.engine.field("sku").set("FORCED");
        engine.field("items[0].sku").set("REMOTE-2");
        const overwriteRes = await h2.commit();
        expect(overwriteRes.ok).toBe(true);
        expect(engine.getValue("items[0].sku")).toBe("FORCED");

        // 3. Removed row returns reason: "removed".
        const h3 = await engine.draftRows().open("items", 1);
        h3.engine.field("sku").set("STALE");
        engine.array("items").remove(1);
        const removedRes = await h3.commit();
        expect(removedRes.ok).toBe(false);
        expect(removedRes.reason).toBe("removed");
        h3.cancel();

        engine.dispose();
    });

    it("supports scalar array items", async () => {
        const registry = makeRegistry();
        const schema = defineSchema(registry, {
            schemaVersion: "1.0",
            formId: "scalar-draft-rows",
            nodes: [
                {
                    kind: "array",
                    id: "tags",
                    pluginOptions: { "draft-rows@1": {} },
                    item: {
                        kind: "field",
                        id: "tag",
                        fieldType: "text",
                        validations: [{ type: "required" }],
                    },
                },
            ],
        });

        const engine = await createFormEngineFrom(schema, {
            registry,
            values: { tags: ["alpha", "beta"] },
        });

        const handle = await engine.draftRows().open("tags", 0);
        expect(handle.isScalar).toBe(true);
        expect(handle.scalarFieldId).toBe("tag");
        handle.engine.field("tag").set("alpha-edited");
        const res = await handle.commit();
        expect(res.ok).toBe(true);
        expect(engine.getValue("tags[0]")).toBe("alpha-edited");

        engine.dispose();
    });

    it("invalidates in-flight open() on close() and reports aborted parent commits", async () => {
        const registry = makeRegistry();
        const schema = defineSchema(registry, {
            schemaVersion: "1.0",
            formId: "race-and-abort",
            nodes: [
                {
                    kind: "array",
                    id: "items",
                    pluginOptions: { "draft-rows@1": {} },
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: [
                            { kind: "field", id: "sku", fieldType: "text" },
                        ],
                    },
                },
            ],
        });

        const engine = await createFormEngineFrom(schema, {
            registry,
            values: { items: [{ sku: "A1" }] },
        });

        // 1. Concurrent close() while open() is awaiting childEngine.ready.
        const pendingOpen = engine.draftRows().open("items", 0);
        engine.draftRows().close();
        const staleHandle = await pendingOpen;
        expect(engine.draftRows().active.get()).toBeNull();
        const staleCommit = await staleHandle.commit();
        expect(staleCommit.ok).toBe(false);
        expect(staleCommit.reason).toBe("disposed");

        // 2. Parent onBeforeCommit abort returns reason: "aborted" and keeps draft open.
        const unsubAbort = engine.store.addCommitHook({
            onBeforeCommit: () => "abort",
        });
        const handle = await engine.draftRows().open("items", 0);
        handle.engine.field("sku").set("BLOCKED");
        const abortedRes = await handle.commit();
        expect(abortedRes.ok).toBe(false);
        expect(abortedRes.reason).toBe("aborted");
        expect(engine.draftRows().active.get()).toBe(handle);
        expect(engine.getValue("items[0].sku")).toBe("A1");

        // Once abort hook is removed, the same draft can still commit cleanly.
        unsubAbort();
        const okRes = await handle.commit();
        expect(okRes.ok).toBe(true);
        expect(engine.getValue("items[0].sku")).toBe("BLOCKED");

        engine.dispose();
    });
});
