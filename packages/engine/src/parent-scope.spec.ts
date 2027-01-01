import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import type { FormSchema, Json } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { createFormEngine } from "./engine.js";
import { createRegistry } from "./registry.js";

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
            withinBudget: {
                validate: (value, _param, ctx) => {
                    const budget = ctx.getValue("/budget");
                    if (
                        typeof value !== "number" ||
                        typeof budget !== "number"
                    ) {
                        return null;
                    }
                    return value > budget
                        ? { message: `Exceeds budget ${String(budget)}` }
                        : null;
                },
            },
        },
    });
}

describe("FormEngine parentScope overlay", () => {
    it("evaluates $row, $index, ../, /, wildcards, custom validators, and targeted parent commit sync", () => {
        const registry = makeRegistry();
        const itemNodes: FormSchema["nodes"] = [
            {
                kind: "field",
                id: "sku",
                fieldType: "text",
                validations: [{ type: "required" }, { type: "uniqueSku" }],
            },
            {
                kind: "field",
                id: "qty",
                fieldType: "number",
                effects: [
                    {
                        on: "change",
                        action: "set",
                        target: "/summary",
                        value: "mutated-by-draft",
                    },
                    {
                        on: "change",
                        action: "set",
                        target: "$row.note",
                        value: "qty-changed",
                    },
                ],
            },
            { kind: "field", id: "price", fieldType: "number" },
            { kind: "field", id: "note", fieldType: "text" },
            {
                kind: "field",
                id: "lineTotal",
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
                                    "-": [1, { var: "../discount" }],
                                },
                            ],
                        },
                    },
                },
                validations: [{ type: "withinBudget" }],
            },
            {
                kind: "field",
                id: "rowNum",
                fieldType: "number",
                computed: {
                    expr: {
                        lang: "json-logic",
                        expr: { "+": [{ var: "$index" }, 1] },
                    },
                },
            },
        ];

        const parentSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "order",
            nodes: [
                { kind: "field", id: "discount", fieldType: "number" },
                { kind: "field", id: "budget", fieldType: "number" },
                { kind: "field", id: "summary", fieldType: "text" },
                { kind: "field", id: "unrelated", fieldType: "text" },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: itemNodes,
                    },
                },
            ],
        };

        const parent = createFormEngine({
            schema: parentSchema,
            registry,
            values: {
                discount: 0.1,
                budget: 100,
                summary: "original",
                unrelated: "a",
                items: [
                    { sku: "A1", qty: 2, price: 20, note: "" },
                    { sku: "B2", qty: 1, price: 50, note: "" },
                ],
            },
        });

        const rowKey0 = parent.array("items").keyAt(0)!;
        const draft = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "order:items-draft",
                nodes: itemNodes,
            },
            registry,
            values: parent.getValue("items[0]") as Record<string, Json>,
            parentScope: {
                parent,
                arrayPath: "items",
                rowKey: rowKey0,
            },
        });

        // Initial computed values see parent discount and $index.
        expect(draft.getValue("lineTotal")).toBe(36);
        expect(draft.getValue("rowNum")).toBe(1);

        // Local effect runs on draft; external effect targeting `/summary` is suppressed on parent.
        draft.field("qty").set(5);
        expect(draft.getValue("note")).toBe("qty-changed");
        expect(draft.getValue("lineTotal")).toBe(90);
        expect(parent.getValue("summary")).toBe("original");
        expect(parent.getValue("items[0].qty")).toBe(2);

        // Wildcard uniqueSku validator catches collision with sibling row B2.
        draft.field("sku").set("B2");
        expect(draft.validate().valid).toBe(false);
        expect(draft.field("sku").get().errors[0]?.message).toContain(
            "Duplicate SKU: B2",
        );

        // Fix SKU -> valid.
        draft.field("sku").set("C3");
        expect(draft.validate().valid).toBe(true);

        // Live parent `discount` update propagates into draft computed `lineTotal`.
        parent.field("discount").set(0);
        expect(draft.getValue("lineTotal")).toBe(100);

        // Live parent `budget` update triggers withinBudget failure on validate.
        parent.field("budget").set(80);
        expect(draft.validate().valid).toBe(false);
        expect(draft.field("lineTotal").get().errors[0]?.message).toContain(
            "Exceeds budget 80",
        );

        // Parent reorder moves rowKey0 from index 0 to index 1 -> draft's $index updates on eval.
        parent.array("items").move(0, 1);
        expect(parent.array("items").indexOf(rowKey0)).toBe(1);
        draft.field("qty").set(2);
        expect(draft.getValue("lineTotal")).toBe(40);
        expect(draft.validate().valid).toBe(true);

        // Commit back to parent by RowKey -> parent row 1 updates atomically, preserving RowKey.
        parent.array("items").set(rowKey0, draft.getValues() as Json);
        expect(parent.array("items").keyAt(1)).toBe(rowKey0);
        expect(parent.getValue("items[1].sku")).toBe("C3");
        expect(parent.getValue("items[1].qty")).toBe(2);

        draft.dispose();
        parent.dispose();
    });

    it("supports scalar array items, dataScope: true nested groups, and 2-level recursive nested drafts", () => {
        const registry = makeRegistry();
        const tagItem = {
            kind: "field" as const,
            id: "tag",
            fieldType: "text" as const,
            validations: [
                {
                    type: "expr" as const,
                    value: {
                        lang: "json-logic" as const,
                        expr: { "!=": [{ var: "." }, { var: "../forbidden" }] },
                    },
                    message: "Cannot match forbidden prefix",
                },
            ],
        };

        const subItemNodes: FormSchema["nodes"] = [
            {
                kind: "field",
                id: "label",
                fieldType: "text",
                validations: [
                    {
                        type: "expr",
                        value: {
                            lang: "json-logic",
                            expr: {
                                "!=": [
                                    { var: "$row.label" },
                                    { var: "../../forbidden" },
                                ],
                            },
                        },
                        message: "Nested label forbidden",
                    },
                ],
            },
        ];

        const groupItemNodes: FormSchema["nodes"] = [
            {
                kind: "group",
                id: "meta",
                dataScope: true,
                nodes: [
                    {
                        kind: "field",
                        id: "code",
                        fieldType: "text",
                        validations: [
                            {
                                type: "expr",
                                value: {
                                    lang: "json-logic",
                                    expr: {
                                        "!=": [
                                            { var: "./code" },
                                            { var: "../../forbidden" },
                                        ],
                                    },
                                },
                                message: "Meta code forbidden",
                            },
                        ],
                    },
                ],
            },
            {
                kind: "array",
                id: "sub",
                item: {
                    kind: "group",
                    id: "subRow",
                    nodes: subItemNodes,
                },
            },
        ];

        const parentSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "matrix",
            nodes: [
                { kind: "field", id: "forbidden", fieldType: "text" },
                { kind: "array", id: "tags", item: tagItem },
                {
                    kind: "array",
                    id: "groups",
                    item: {
                        kind: "group",
                        id: "gRow",
                        nodes: groupItemNodes,
                    },
                },
            ],
        };

        const parent = createFormEngine({
            schema: parentSchema,
            registry,
            values: {
                forbidden: "BAD",
                tags: ["ok", "fine"],
                groups: [{ meta: { code: "X1" }, sub: [{ label: "L1" }] }],
            },
        });

        // 1. Scalar array item draft
        const tagKey = parent.array("tags").keyAt(0)!;
        const tagDraft = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "matrix:tags-draft",
                nodes: [tagItem],
            },
            registry,
            values: { tag: parent.getValue("tags[0]") ?? "" },
            parentScope: { parent, arrayPath: "tags", rowKey: tagKey },
        });
        tagDraft.field("tag").set("BAD");
        expect(tagDraft.validate().valid).toBe(false);
        tagDraft.field("tag").set("GOOD");
        expect(tagDraft.validate().valid).toBe(true);
        tagDraft.dispose();

        // 2. Group with `dataScope: true` + 2-level nested array draft
        const groupKey = parent.array("groups").keyAt(0)!;
        const groupDraft = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "matrix:groups-draft",
                nodes: groupItemNodes,
            },
            registry,
            values: parent.getValue("groups[0]") as Record<string, Json>,
            parentScope: { parent, arrayPath: "groups", rowKey: groupKey },
        });

        groupDraft.field("meta.code").set("BAD");
        expect(groupDraft.validate().valid).toBe(false);
        groupDraft.field("meta.code").set("OK");
        expect(groupDraft.validate().valid).toBe(true);

        // 2-level recursive nested draft on `sub` inside `groupDraft`!
        const subKey = groupDraft.array("sub").keyAt(0)!;
        const subDraft = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "matrix:groups-sub-draft",
                nodes: subItemNodes,
            },
            registry,
            values: groupDraft.getValue("sub[0]") as Record<string, Json>,
            parentScope: {
                parent: groupDraft,
                arrayPath: "sub",
                rowKey: subKey,
            },
        });
        subDraft.field("label").set("BAD");
        expect(subDraft.validate().valid).toBe(false);
        subDraft.field("label").set("OK-SUB");
        expect(subDraft.validate().valid).toBe(true);

        subDraft.dispose();
        groupDraft.dispose();
        parent.dispose();
    });

    it("keeps shallow-copy overlay fast on a 500-row parent array", () => {
        const registry = makeRegistry();
        const itemNodes: FormSchema["nodes"] = [
            { kind: "field", id: "sku", fieldType: "text" },
            { kind: "field", id: "qty", fieldType: "number" },
            {
                kind: "field",
                id: "total",
                fieldType: "number",
                computed: {
                    expr: {
                        lang: "json-logic",
                        expr: {
                            "*": [{ var: "$row.qty" }, { var: "/multiplier" }],
                        },
                    },
                },
            },
        ];
        const parentSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "perf",
            nodes: [
                { kind: "field", id: "multiplier", fieldType: "number" },
                {
                    kind: "array",
                    id: "items",
                    item: { kind: "group", id: "row", nodes: itemNodes },
                },
            ],
        };

        const rows = Array.from({ length: 500 }, (_, i) => ({
            sku: `SKU-${String(i)}`,
            qty: i + 1,
        }));
        const parent = createFormEngine({
            schema: parentSchema,
            registry,
            values: { multiplier: 3, items: rows },
        });

        const rowKey = parent.array("items").keyAt(250)!;
        const draft = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "perf:draft",
                nodes: itemNodes,
            },
            registry,
            values: parent.getValue("items[250]") as Record<string, Json>,
            parentScope: { parent, arrayPath: "items", rowKey },
        });

        const start = Date.now();
        for (let i = 0; i < 50; i++) {
            draft.field("qty").set(i + 10);
        }
        const elapsedMs = Date.now() - start;
        expect(draft.getValue("total")).toBe(59 * 3);
        // 50 keystrokes on a 500-row parent should stay well under 250ms even on slow CI.
        expect(elapsedMs).toBeLessThan(250);

        draft.dispose();
        parent.dispose();
    });

    it("inherits parent registry and gates, enforces item-group rules, and syncs $index and ancestor mutations", () => {
        const registry = makeRegistry();
        const subItemNodes: FormSchema["nodes"] = [
            {
                kind: "field",
                id: "label",
                fieldType: "text",
                computed: {
                    expr: {
                        lang: "json-logic",
                        expr: { var: "../../prefix" },
                    },
                },
            },
        ];
        const itemNodes: FormSchema["nodes"] = [
            { kind: "field", id: "minVal", fieldType: "number" },
            { kind: "field", id: "maxVal", fieldType: "number" },
            {
                kind: "field",
                id: "posLabel",
                fieldType: "number",
                computed: {
                    expr: {
                        lang: "json-logic",
                        expr: { "+": [{ var: "$index" }, 1] },
                    },
                },
            },
            {
                kind: "array",
                id: "sub",
                item: { kind: "group", id: "subRow", nodes: subItemNodes },
            },
        ];

        const parentSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "inherit-sync",
            nodes: [
                { kind: "field", id: "prefix", fieldType: "text" },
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
                        validations: [
                            {
                                type: "expr",
                                value: {
                                    lang: "json-logic",
                                    expr: {
                                        "<=": [
                                            { var: "$row.minVal" },
                                            { var: "$row.maxVal" },
                                        ],
                                    },
                                },
                                message: "minVal must be <= maxVal",
                            },
                        ],
                        nodes: itemNodes,
                    },
                },
            ],
        };

        const parent = createFormEngine({
            schema: parentSchema,
            registry,
            gates: { warning: "block" },
            values: {
                prefix: "P1",
                tags: ["a"],
                items: [
                    { minVal: 1, maxVal: 5, sub: [{ label: "" }] },
                    { minVal: 2, maxVal: 6, sub: [{ label: "" }] },
                ],
            },
        });

        // Omit registry and gates on child — both inherit from parent.
        const rowKey0 = parent.array("items").keyAt(0)!;
        const draft = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "inherit-sync:draft",
                nodes: itemNodes,
            },
            values: parent.getValue("items[0]") as Record<string, Json>,
            parentScope: { parent, arrayPath: "items", rowKey: rowKey0 },
        });

        // 1. Item-group validation rule runs on draft.validate().
        expect(draft.validate().valid).toBe(true);
        draft.field("minVal").set(10);
        const invalidRes = draft.validate();
        expect(invalidRes.valid).toBe(false);
        expect(
            invalidRes.notices.some(
                (n) => n.message === "minVal must be <= maxVal",
            ),
        ).toBe(true);
        draft.field("minVal").set(1);
        expect(draft.validate().valid).toBe(true);

        // 2. $index computed updates reactively when parent reorders rows.
        expect(draft.getValue("posLabel")).toBe(1);
        parent.array("items").move(0, 1);
        expect(draft.getValue("posLabel")).toBe(2);

        // 3. 2-level nested draft reacts to root ancestor mutation.
        const subKey = draft.array("sub").keyAt(0)!;
        const subDraft = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "inherit-sync:sub-draft",
                nodes: subItemNodes,
            },
            values: draft.getValue("sub[0]") as Record<string, Json>,
            parentScope: { parent: draft, arrayPath: "sub", rowKey: subKey },
        });
        expect(subDraft.getValue("label")).toBe("P1");
        parent.field("prefix").set("P2");
        expect(subDraft.getValue("label")).toBe("P2");

        // 4. appendRow(null) / insertRow(null) preserve explicit null on scalar arrays.
        parent.array("tags").append(null);
        expect(parent.getValue("tags[1]")).toBeNull();
        parent.array("tags").insert(0, null);
        expect(parent.getValue("tags[0]")).toBeNull();

        subDraft.dispose();
        draft.dispose();
        parent.dispose();
    });
});
