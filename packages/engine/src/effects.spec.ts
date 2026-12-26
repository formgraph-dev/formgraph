import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import type { DataPath, Diagnostic, FormSchema } from "@formgraph/schema";
import { asDataPath, asSchemaPath } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import { createFormEngine, createRegistry } from "./core.js";
import { resolveEffectTargets } from "./effects.js";

function baseRegistry() {
    return createRegistry().evaluator("jsonlogic", createJsonLogicEvaluator());
}

describe("computed values and expression defaults", () => {
    it("evaluates non-overridable computed values, marks them readOnly, and rejects user writes", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "computed-basic",
            structure: [
                {
                    kind: "field",
                    id: "qty",
                    fieldType: "number",
                    defaultValue: 2,
                },
                {
                    kind: "field",
                    id: "price",
                    fieldType: "number",
                    defaultValue: 10,
                },
                {
                    kind: "field",
                    id: "total",
                    fieldType: "number",
                    computed: {
                        expr: {
                            lang: "jsonlogic",
                            expr: {
                                "*": [{ var: "/qty" }, { var: "/price" }],
                            },
                        },
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
        });
        expect(engine.getValue("total")).toBe(20);
        expect(engine.field("total").get().readOnly).toBe(true);
        expect(engine.field("total").get().dirty).toBe(false);

        engine.setValue("qty", 5);
        expect(engine.getValue("total")).toBe(50);
        expect(engine.field("total").get().dirty).toBe(false);

        // Non-overridable computed fields ignore user writes.
        engine.setValue("total", 999);
        expect(engine.getValue("total")).toBe(50);
        expect(engine.isOverridden("total")).toBe(false);
    });

    it("supports overridable computed fields with isOverridden() and revert()", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "computed-overridable",
            structure: [
                {
                    kind: "field",
                    id: "qty",
                    fieldType: "number",
                    defaultValue: 2,
                },
                {
                    kind: "field",
                    id: "price",
                    fieldType: "number",
                    defaultValue: 10,
                },
                {
                    kind: "field",
                    id: "total",
                    fieldType: "number",
                    computed: {
                        overridable: true,
                        expr: {
                            lang: "jsonlogic",
                            expr: {
                                "*": [{ var: "/qty" }, { var: "/price" }],
                            },
                        },
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
        });
        expect(engine.getValue("total")).toBe(20);
        expect(engine.field("total").get().readOnly).toBe(false);
        expect(engine.isOverridden("total")).toBe(false);

        // Tracks computed value before override.
        engine.setValue("qty", 3);
        expect(engine.getValue("total")).toBe(30);

        // User overrides total; further dependency changes do not clobber it.
        engine.setValue("total", 25);
        expect(engine.getValue("total")).toBe(25);
        expect(engine.isOverridden("total")).toBe(true);
        expect(engine.field("total").get().overridden).toBe(true);

        engine.setValue("qty", 4);
        expect(engine.getValue("total")).toBe(25);

        // Revert clears the override and restores the latest computed value.
        engine.revert("total");
        expect(engine.isOverridden("total")).toBe(false);
        expect(engine.getValue("total")).toBe(40);

        // Acknowledging an overridden computed value makes it the clean baseline.
        engine.setValue("total", 99);
        engine.store.acknowledge([asDataPath("total")]);
        expect(engine.store.getBaselineValue(asDataPath("total"))).toBe(99);
        expect(engine.store.isDirty(asDataPath("total"))).toBe(false);
    });

    it("re-evaluates expression defaultValue while untouched and freezes once edited", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "expr-default",
            structure: [
                {
                    kind: "field",
                    id: "first",
                    fieldType: "text",
                    defaultValue: "Ada",
                },
                {
                    kind: "field",
                    id: "displayName",
                    fieldType: "text",
                    defaultValue: {
                        lang: "jsonlogic",
                        expr: { cat: ["Hi ", { var: "/first" }] },
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
        });
        expect(engine.getValue("displayName")).toBe("Hi Ada");

        engine.setValue("first", "Grace");
        expect(engine.getValue("displayName")).toBe("Hi Grace");

        // User edits displayName -> freezes expression default.
        engine.setValue("displayName", "Custom");
        engine.setValue("first", "Linus");
        expect(engine.getValue("displayName")).toBe("Custom");
    });
});

describe("declarative effects", () => {
    it("runs clear, set, when guard, on:blur, runEffects:false, and custom x-* handlers", () => {
        const customSpy =
            vi.fn<
                (source: DataPath, target: DataPath, value: unknown) => void
            >();
        const registry = baseRegistry().effectHandler(
            "x-uppercase",
            (input, api) => {
                customSpy(input.source, input.target, input.value);
                const cur = api.get(input.target);
                if (typeof cur === "string") {
                    api.setValue(input.target, cur.toUpperCase());
                }
            },
        );

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "effects-suite",
            structure: [
                {
                    kind: "field",
                    id: "country",
                    fieldType: "text",
                    defaultValue: "US",
                    effects: [
                        {
                            on: "change",
                            action: "clear",
                            target: "/city",
                        },
                        {
                            on: "change",
                            action: "set",
                            target: "/currency",
                            when: {
                                lang: "jsonlogic",
                                expr: { "==": [{ var: "/country" }, "JP"] },
                            },
                            value: "JPY",
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "city",
                    fieldType: "text",
                    defaultValue: "NYC",
                },
                {
                    kind: "field",
                    id: "currency",
                    fieldType: "text",
                    defaultValue: "USD",
                },
                {
                    kind: "field",
                    id: "tag",
                    fieldType: "text",
                    defaultValue: "hello",
                    effects: [
                        {
                            on: "blur",
                            action: "x-uppercase",
                            target: "/tag",
                        },
                    ],
                },
            ],
        };

        const engine = createFormEngine({ schema, registry });
        expect(engine.getValue("city")).toBe("NYC");
        expect(engine.getValue("currency")).toBe("USD");

        // Changing country to CA clears city, does not fire JP-guarded currency effect.
        engine.setValue("country", "CA");
        expect(engine.getValue("city")).toBe("");
        expect(engine.getValue("currency")).toBe("USD");

        // Changing country to JP sets currency via guarded effect.
        engine.setValue("city", "Toronto");
        engine.setValue("country", "JP");
        expect(engine.getValue("city")).toBe("");
        expect(engine.getValue("currency")).toBe("JPY");

        // `runEffects: false` suppresses effects.
        engine.setValue("city", "Tokyo");
        engine.setValue("country", "US", { runEffects: false });
        expect(engine.getValue("city")).toBe("Tokyo");

        // `on: "blur"` fires only on onBlur(), not on setValue().
        engine.setValue("tag", "world");
        expect(engine.getValue("tag")).toBe("world");
        expect(customSpy).not.toHaveBeenCalled();

        engine.field("tag").handlers.onBlur();
        expect(engine.getValue("tag")).toBe("WORLD");
        expect(customSpy).toHaveBeenCalledWith("tag", "tag", undefined);
    });

    it("resolves row-scoped relative and root targets in array effects", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "effects-arrays",
            structure: [
                {
                    kind: "field",
                    id: "lastKind",
                    fieldType: "text",
                    defaultValue: "",
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            {
                                kind: "field",
                                id: "kind",
                                fieldType: "text",
                                effects: [
                                    {
                                        on: "change",
                                        action: "clear",
                                        target: "./note",
                                    },
                                    {
                                        on: "change",
                                        action: "set",
                                        target: "/lastKind",
                                        value: {
                                            lang: "jsonlogic",
                                            expr: { var: "./kind" },
                                        },
                                    },
                                ],
                            },
                            {
                                kind: "field",
                                id: "note",
                                fieldType: "text",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
            values: {
                lastKind: "",
                items: [
                    { kind: "a", note: "first" },
                    { kind: "b", note: "second" },
                ],
            },
        });

        // Relative target `./note` clears only row 0, and `/lastKind` updates root.
        engine.setValue("items[0].kind" as DataPath, "x");
        expect(engine.getValue("items[0].note" as DataPath)).toBe("");
        expect(engine.getValue("items[1].note" as DataPath)).toBe("second");
        expect(engine.getValue("lastKind")).toBe("x");
    });

    it("clears hidden fields when whenHidden is 'clear' and enforces limits.effectDepth", () => {
        const diagnostics: Diagnostic[] = [];
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "effects-hidden-depth",
            structure: [
                {
                    kind: "field",
                    id: "showDetails",
                    fieldType: "boolean",
                    defaultValue: true,
                },
                {
                    kind: "field",
                    id: "details",
                    fieldType: "text",
                    defaultValue: "secret",
                    whenHidden: "clear",
                    conditions: {
                        visible: {
                            lang: "jsonlogic",
                            expr: { var: "/showDetails" },
                        },
                    },
                },
                {
                    kind: "field",
                    id: "a",
                    fieldType: "number",
                    defaultValue: 0,
                    effects: [
                        {
                            on: "change",
                            action: "set",
                            target: "/b",
                            value: {
                                lang: "jsonlogic",
                                expr: { "+": [{ var: "/a" }, 1] },
                            },
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "b",
                    fieldType: "number",
                    defaultValue: 0,
                    effects: [
                        {
                            on: "change",
                            action: "set",
                            target: "/c",
                            value: {
                                lang: "jsonlogic",
                                expr: { "+": [{ var: "/b" }, 1] },
                            },
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "c",
                    fieldType: "number",
                    defaultValue: 0,
                    effects: [
                        {
                            on: "change",
                            action: "set",
                            target: "/d",
                            value: {
                                lang: "jsonlogic",
                                expr: { "+": [{ var: "/c" }, 1] },
                            },
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "d",
                    fieldType: "number",
                    defaultValue: 0,
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
            limits: { effectDepth: 1 },
        });
        engine.attachProbe((e) => {
            if (e.type === "diagnostic" && e.diagnostic) {
                diagnostics.push(e.diagnostic);
            }
        });

        // Hiding details clears its value.
        expect(engine.getValue("details")).toBe("secret");
        engine.setValue("showDetails", false);
        expect(engine.field("details").get().visible).toBe(false);
        expect(engine.getValue("details")).toBe("");

        // Effect chain exceeding limits.effectDepth halts and emits E_EFFECT_DEPTH.
        engine.setValue("a", 1);
        expect(diagnostics.some((d) => d.code === "E_EFFECT_DEPTH")).toBe(true);
        expect(engine.getValue("d")).toBe(0);
    });

    it("preserves sibling row data for array computed fields, evaluates array expression defaults on appendRow, defaults omitted effect.on to change, and scopes relative sibling-array targets", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "array-computed-defaults",
            structure: [
                {
                    kind: "field",
                    id: "country",
                    fieldType: "text",
                    defaultValue: "US",
                    effects: [{ action: "clear", target: "/city" }],
                },
                {
                    kind: "field",
                    id: "city",
                    fieldType: "text",
                    defaultValue: "NYC",
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "qty", fieldType: "number" },
                            { kind: "field", id: "price", fieldType: "number" },
                            {
                                kind: "field",
                                id: "lineTotal",
                                fieldType: "number",
                                computed: {
                                    expr: {
                                        lang: "jsonlogic",
                                        expr: {
                                            "*": [
                                                { var: "./qty" },
                                                { var: "./price" },
                                            ],
                                        },
                                    },
                                },
                            },
                            {
                                kind: "field",
                                id: "label",
                                fieldType: "text",
                                defaultValue: {
                                    lang: "jsonlogic",
                                    expr: {
                                        cat: ["qty:", { var: "./qty" }],
                                    },
                                },
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
            values: {
                items: [
                    { qty: 2, price: 10 },
                    { qty: 3, price: 5 },
                ],
            },
        });

        // Array computed fields must not shadow sibling fields or subsequent rows.
        expect(engine.getValue("items[0].qty")).toBe(2);
        expect(engine.getValue("items[0].lineTotal")).toBe(20);
        expect(engine.getValue("items[1].qty")).toBe(3);
        expect(engine.getValue("items[1].lineTotal")).toBe(15);
        expect(engine.getValue("items")).toEqual([
            { qty: 2, price: 10, lineTotal: 20, label: "qty:2" },
            { qty: 3, price: 5, lineTotal: 15, label: "qty:3" },
        ]);

        // Expression defaults inside newly appended rows must not throw E_UNKNOWN_PATH.
        engine.appendRow("items", { qty: 4, price: 7 });
        expect(engine.getValue("items[2].label")).toBe("qty:4");
        expect(engine.getValue("items[2].lineTotal")).toBe(28);

        // Removing a row prunes stale computedBaseline and defaultCells entries.
        engine.removeRow("items", 2);
        expect(engine.getValue("items[2].lineTotal")).toBeUndefined();
        expect(engine.getValue("items[2].label")).toBeUndefined();
        expect(engine.store.hasValue(asDataPath("items[2].lineTotal"))).toBe(
            false,
        );
        expect(engine.store.hasValue(asDataPath("items[2].label"))).toBe(false);

        // Omitted effect.on defaults to "change".
        engine.setValue("country", "CA");
        expect(engine.getValue("city")).toBe("");

        // Relative sibling-array targets only bind shared enclosing array indices.
        const siblingTargets = resolveEffectTargets(
            asDataPath("items[2].kind"),
            [asSchemaPath(""), asSchemaPath("items[*]")],
            "../other[*].x",
            () => 2,
        );
        expect(siblingTargets).toEqual(["other[0].x", "other[1].x"]);

        const nestedSiblingTargets = resolveEffectTargets(
            asDataPath("orders[1].lines[2].qty"),
            [
                asSchemaPath(""),
                asSchemaPath("orders[*]"),
                asSchemaPath("orders[*].lines[*]"),
            ],
            "../discounts[*].amount",
            () => 2,
        );
        expect(nestedSiblingTargets).toEqual([
            "orders[1].discounts[0].amount",
            "orders[1].discounts[1].amount",
        ]);
    });

    it("remaps overridden computed array cells on row move/remove and reverts to computedBaseline over loaded row value", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "array-overridden-remap-revert",
            structure: [
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "qty", fieldType: "number" },
                            { kind: "field", id: "price", fieldType: "number" },
                            {
                                kind: "field",
                                id: "lineTotal",
                                fieldType: "number",
                                computed: {
                                    overridable: true,
                                    expr: {
                                        lang: "jsonlogic",
                                        expr: {
                                            "*": [
                                                { var: "./qty" },
                                                { var: "./price" },
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
            values: {
                items: [
                    { qty: 2, price: 10, lineTotal: 5 },
                    { qty: 3, price: 5, lineTotal: 9 },
                ],
            },
        });

        // Override row 1's computed lineTotal, then remove row 0 so row 1 shifts to index 0.
        engine.setValue("items[1].lineTotal", 99);
        expect(engine.field("items[1].lineTotal").get().overridden).toBe(true);
        engine.removeRow("items", 0);
        expect(engine.getValue("items[0].lineTotal")).toBe(99);
        expect(engine.field("items[0].lineTotal").get().overridden).toBe(true);
        expect(
            engine.store.isOverridden(asDataPath("items[1].lineTotal")),
        ).toBe(false);

        // Reverting an overridden array computed cell falls back to computedBaseline (15), not stale loaded value (9).
        engine.revert("items[0].lineTotal");
        expect(engine.getValue("items[0].lineTotal")).toBe(15);
        expect(engine.field("items[0].lineTotal").get().overridden).toBe(false);
        expect(engine.field("items[0].lineTotal").get().dirty).toBe(false);
    });

    it("compiles and runs wildcard effect targets", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "wildcard-effect-target",
            structure: [
                {
                    kind: "field",
                    id: "clearAll",
                    fieldType: "boolean",
                    effects: [
                        {
                            on: "change",
                            action: "set",
                            target: "/items[*].discount",
                            when: {
                                lang: "jsonlogic",
                                expr: { var: "/clearAll" },
                            },
                            value: 0,
                        },
                    ],
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "item",
                        children: [
                            {
                                kind: "field",
                                id: "discount",
                                fieldType: "number",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: baseRegistry(),
            values: { items: [{ discount: 10 }, { discount: 25 }] },
        });

        engine.setValue("clearAll", true);
        expect(engine.getValue("items[0].discount")).toBe(0);
        expect(engine.getValue("items[1].discount")).toBe(0);
    });

    it("evaluates zero-dependency derived fields before dependents and materializes computed group ancestors", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "derived-topo-and-group-overlay",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "number",
                    computed: {
                        expr: {
                            lang: "jsonlogic",
                            expr: { "+": [{ var: "/b" }, 1] },
                        },
                    },
                },
                {
                    kind: "field",
                    id: "b",
                    fieldType: "number",
                    computed: {
                        expr: { lang: "jsonlogic", expr: 10 },
                    },
                },
                {
                    kind: "group",
                    id: "summary",
                    dataScope: true,
                    children: [
                        {
                            kind: "field",
                            id: "total",
                            fieldType: "number",
                            computed: {
                                expr: {
                                    lang: "jsonlogic",
                                    expr: { "*": [{ var: "/a" }, 2] },
                                },
                            },
                        },
                    ],
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: baseRegistry() });
        expect(engine.getValue("b")).toBe(10);
        expect(engine.getValue("a")).toBe(11);
        expect(engine.getValue("summary.total")).toBe(22);
        expect(engine.getValues()).toEqual({
            b: 10,
            a: 11,
            summary: { total: 22 },
        });
    });

    it("refreshes cached field state on same-value override writes and baseline-only dirty changes", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "override-state-invalidation",
            structure: [
                {
                    kind: "field",
                    id: "qty",
                    fieldType: "number",
                    defaultValue: 2,
                },
                {
                    kind: "field",
                    id: "total",
                    fieldType: "number",
                    computed: {
                        overridable: true,
                        expr: {
                            lang: "jsonlogic",
                            expr: { "*": [{ var: "/qty" }, 10] },
                        },
                    },
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: baseRegistry() });
        const totalField = engine.field("total");
        expect(totalField.get().value).toBe(20);
        expect(totalField.get().overridden).toBe(false);

        // Same-value write marks overridden and invalidates cached field state.
        engine.setValue("total", 20);
        expect(totalField.get().overridden).toBe(true);
        expect(totalField.get().dirty).toBe(false);

        // Override to 30 -> dirty=true, then change qty to 3 so computed baseline becomes 30 -> dirty=false.
        engine.setValue("total", 30);
        expect(totalField.get().dirty).toBe(true);
        engine.setValue("qty", 3);
        expect(totalField.get().value).toBe(30);
        expect(totalField.get().dirty).toBe(false);
    });

    it("runs array lifecycle defaults and computeds for effect-written arrays", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "effect-array-lifecycle",
            structure: [
                {
                    kind: "field",
                    id: "seed",
                    fieldType: "boolean",
                    effects: [
                        {
                            on: "change",
                            action: "set",
                            target: "/items",
                            when: {
                                lang: "jsonlogic",
                                expr: { var: "/seed" },
                            },
                            value: [{ qty: 4 }],
                        },
                    ],
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "item",
                        children: [
                            { kind: "field", id: "qty", fieldType: "number" },
                            {
                                kind: "field",
                                id: "unit",
                                fieldType: "number",
                                defaultValue: {
                                    lang: "jsonlogic",
                                    expr: 5,
                                },
                            },
                            {
                                kind: "field",
                                id: "total",
                                fieldType: "number",
                                computed: {
                                    expr: {
                                        lang: "jsonlogic",
                                        expr: {
                                            "*": [
                                                { var: "./qty" },
                                                { var: "./unit" },
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: baseRegistry() });
        engine.setValue("seed", true);
        expect(engine.getValue("items[0].unit")).toBe(5);
        expect(engine.getValue("items[0].total")).toBe(20);
    });

    it("preserves defaultCells across exportState and resume", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "resume-default-cells",
            structure: [
                {
                    kind: "field",
                    id: "country",
                    fieldType: "text",
                    defaultValue: "US",
                },
            ],
        };

        const engine1 = createFormEngine({ schema, registry: baseRegistry() });
        expect(engine1.getValue("country")).toBe("US");
        expect(engine1.field("country").get().dirty).toBe(false);

        const snap = engine1.exportState();
        const engine2 = createFormEngine({
            schema,
            registry: baseRegistry(),
            resume: snap,
        });
        expect(engine2.getValue("country")).toBe("US");
        expect(engine2.field("country").get().dirty).toBe(false);
    });
});
