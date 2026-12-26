import {
    createMacroRegistry,
    expandContract,
    hasErrors,
    type ArrayNode,
    type FieldOf,
    type FormSchemaInput,
} from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { registerStandardMacros, standardMacros } from "./index.js";

function expand(structure: FormSchemaInput["structure"]) {
    const reg = registerStandardMacros(createMacroRegistry());
    return expandContract(
        {
            schemaVersion: "1.0",
            formId: "std-macros-unit",
            structure,
        },
        { macros: reg },
    );
}

describe("@formgraph/macros unit tests", () => {
    it("exports all 8 standard macros with builtin unprefixed ids", () => {
        expect(standardMacros.map((m) => m.id)).toEqual([
            "choice-with-other",
            "multi-choice-with-none",
            "carry-forward",
            "variable",
            "yes-no",
            "list",
            "reset-when",
            "hierarchy",
        ]);
    });

    it("expands choice-with-other to cookbook §3 long form", () => {
        const res = expand([
            {
                macro: "choice-with-other",
                id: "source",
                label: "How did you hear about us?",
                options: [{ value: "search", label: "Search" }],
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        expect(res.schema.structure).toHaveLength(2);
        const choice = res.schema.structure[0] as FieldOf<"choice">;
        const other = res.schema.structure[1] as FieldOf<"text">;
        expect(choice.id).toBe("source");
        expect(choice.options).toEqual({
            source: "static",
            items: [
                { value: "search", label: { default: "Search" } },
                { value: "other", label: { default: "Other" } },
            ],
        });
        expect(other.id).toBe("source__other");
        expect(other.whenHidden).toBe("clear");
        expect(other.conditions?.visible).toEqual({
            lang: "json-logic",
            expr: { "===": [{ var: "./source" }, "other"] },
        });
        expect(other.conditions?.required).toEqual({
            lang: "json-logic",
            expr: { "===": [{ var: "./source" }, "other"] },
        });
    });

    it("expands multi-choice-with-none to cookbook §4 long form", () => {
        const res = expand([
            {
                macro: "multi-choice-with-none",
                id: "allergies",
                options: [
                    { value: "peanuts", label: "Peanuts" },
                    { value: "dairy", label: "Dairy" },
                ],
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        const field = res.schema.structure[0] as FieldOf<"multi-choice">;
        expect(field.fieldType).toBe("multi-choice");
        expect(field.options).toEqual({
            source: "static",
            items: [
                { value: "peanuts", label: { default: "Peanuts" } },
                { value: "dairy", label: { default: "Dairy" } },
                { value: "none", label: { default: "None of the above" } },
            ],
        });
        expect(field.effects).toEqual([
            {
                target: "./allergies",
                action: "set",
                value: ["none"],
                when: {
                    lang: "json-logic",
                    expr: {
                        and: [
                            { in: ["none", { var: "./allergies" }] },
                            { ">": [{ count: { var: "./allergies" } }, 1] },
                        ],
                    },
                },
            },
        ]);
    });

    it("expands carry-forward to cookbook §5 long form", () => {
        const res = expand([
            {
                macro: "carry-forward",
                id: "favourite",
                from: "./interests",
                options: [
                    { value: "music", label: "Music" },
                    { value: "sports", label: "Sports" },
                ],
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        const field = res.schema.structure[0] as FieldOf<"choice">;
        expect(field.options).toEqual({
            source: "static",
            items: [
                { value: "music", label: { default: "Music" } },
                { value: "sports", label: { default: "Sports" } },
            ],
            filter: {
                lang: "json-logic",
                expr: {
                    in: [{ var: "$option.value" }, { var: "./interests" }],
                },
            },
        });
    });

    it("expands variable to cookbook §2 hidden computed field", () => {
        const res = expand([
            {
                macro: "variable",
                id: "riskScore",
                expr: {
                    lang: "json-logic",
                    expr: { "+": [{ var: "/age" }, 10] },
                },
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        const field = res.schema.structure[0] as FieldOf<"number">;
        expect(field.conditions?.visible).toBe(false);
        expect(field.whenHidden).toBe("exclude");
        expect(field.computed?.expr).toEqual({
            lang: "json-logic",
            expr: { "+": [{ var: "/age" }, 10] },
        });
    });

    it("expands yes-no with boolean true/false defaults and custom value overrides", () => {
        const res = expand([
            { macro: "yes-no", id: "consent", label: "Do you agree?" },
            {
                macro: "yes-no",
                id: "active",
                yesValue: "yes",
                noValue: "no",
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        const f1 = res.schema.structure[0] as FieldOf<"choice">;
        const f2 = res.schema.structure[1] as FieldOf<"choice">;
        expect(f1.ui?.variant).toBe("radio");
        expect(f1.options).toEqual({
            source: "static",
            items: [
                { value: true, label: { default: "Yes" } },
                { value: false, label: { default: "No" } },
            ],
        });
        expect(f2.options).toEqual({
            source: "static",
            items: [
                { value: "yes", label: { default: "Yes" } },
                { value: "no", label: { default: "No" } },
            ],
        });
    });

    it("expands list to cookbook §11 scalar array", () => {
        const res = expand([
            {
                macro: "list",
                id: "emails",
                itemId: "email",
                itemValidations: [{ type: "email" }],
                minItems: 1,
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        const arr = res.schema.structure[0] as ArrayNode;
        expect(arr.kind).toBe("array");
        expect(arr.minItems).toBe(1);
        expect(arr.item.kind).toBe("field");
        expect(arr.item.id).toBe("email");
    });

    it("expands reset-when to source fields with plain effects + target field", () => {
        const res = expand([
            {
                macro: "reset-when",
                id: "plan-addons",
                sources: [
                    {
                        kind: "field",
                        id: "plan",
                        fieldType: "choice",
                        options: [
                            { value: "basic", label: "Basic" },
                            { value: "pro", label: "Pro" },
                        ],
                    },
                ],
                target: {
                    kind: "field",
                    id: "addons",
                    fieldType: "text",
                    defaultValue: "none",
                },
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        expect(res.schema.structure).toHaveLength(2);
        const plan = res.schema.structure[0] as FieldOf<"choice">;
        const target = res.schema.structure[1] as FieldOf<"text">;
        expect(plan.id).toBe("plan");
        expect(plan.effects).toEqual([{ target: "./addons", action: "reset" }]);
        expect(target.id).toBe("addons");
        expect(target.defaultValue).toBe("none");
    });

    it("expands hierarchy to 15-macros §7.1 static + map cascading fields and validates tree errors", () => {
        const res = expand([
            {
                macro: "hierarchy",
                id: "location",
                levels: [
                    { id: "country", label: "Country" },
                    { id: "state", label: "State" },
                    { id: "city", label: "City", ui: { variant: "combobox" } },
                ],
                tree: [
                    {
                        value: "US",
                        label: "United States",
                        children: [
                            {
                                value: "IL",
                                label: "Illinois",
                                children: [
                                    {
                                        value: "springfield",
                                        label: "Springfield",
                                    },
                                ],
                            },
                            {
                                value: "WA",
                                label: "Washington",
                                children: [
                                    { value: "seattle", label: "Seattle" },
                                ],
                            },
                        ],
                    },
                    {
                        value: "AU",
                        label: "Australia",
                        children: [
                            {
                                value: "WA",
                                label: "Western Australia",
                                children: [{ value: "perth", label: "Perth" }],
                            },
                        ],
                    },
                ],
                cascade: { onChange: "clear" },
            },
        ]);
        expect(hasErrors(res.diagnostics)).toBe(false);
        expect(res.schema.structure).toHaveLength(3);
        const country = res.schema.structure[0] as FieldOf<"choice">;
        const state = res.schema.structure[1] as FieldOf<"choice">;
        const city = res.schema.structure[2] as FieldOf<"choice">;

        expect(country.options).toEqual({
            source: "static",
            items: [
                { value: "US", label: { default: "United States" } },
                { value: "AU", label: { default: "Australia" } },
            ],
        });
        expect(state.cascade).toEqual({ onChange: "clear" });
        expect(state.options).toEqual({
            source: "map",
            key: "./country",
            map: {
                US: [
                    { value: "IL", label: { default: "Illinois" } },
                    { value: "WA", label: { default: "Washington" } },
                ],
                AU: [{ value: "WA", label: { default: "Western Australia" } }],
            },
        });
        expect(city.ui?.variant).toBe("combobox");
        expect(city.options).toEqual({
            source: "map",
            key: {
                lang: "json-logic",
                expr: { cat: [{ var: "./country" }, "/", { var: "./state" }] },
            },
            map: {
                "US/IL": [
                    { value: "springfield", label: { default: "Springfield" } },
                ],
                "US/WA": [{ value: "seattle", label: { default: "Seattle" } }],
                "AU/WA": [{ value: "perth", label: { default: "Perth" } }],
            },
        });

        // Error codes: E_MACRO_TREE_DEPTH, E_MACRO_SEPARATOR, E_MACRO_DUPLICATE_VALUE
        const depthErr = expand([
            {
                macro: "hierarchy",
                id: "too-deep",
                levels: [{ id: "a" }],
                tree: [
                    {
                        value: "x",
                        label: "X",
                        children: [{ value: "y", label: "Y" }],
                    },
                ],
            },
        ]);
        expect(
            depthErr.diagnostics.some((d) => d.code === "E_MACRO_TREE_DEPTH"),
        ).toBe(true);

        const sepErr = expand([
            {
                macro: "hierarchy",
                id: "bad-sep",
                levels: [{ id: "a" }, { id: "b" }],
                tree: [{ value: "a/b", label: "Bad" }],
            },
        ]);
        expect(
            sepErr.diagnostics.some((d) => d.code === "E_MACRO_SEPARATOR"),
        ).toBe(true);

        const dupErr = expand([
            {
                macro: "hierarchy",
                id: "dup",
                levels: [{ id: "a" }],
                tree: [
                    { value: "x", label: "X1" },
                    { value: "x", label: "X2" },
                ],
            },
        ]);
        expect(
            dupErr.diagnostics.some(
                (d) => d.code === "E_MACRO_DUPLICATE_VALUE",
            ),
        ).toBe(true);
    });

    it("emits E_MACRO_ARGS when required arguments are missing", () => {
        const res = expand([{ macro: "choice-with-other", id: "bad" }]);
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics.some((d) => d.code === "E_MACRO_ARGS")).toBe(
            true,
        );
    });

    it("preserves option meta and handles hierarchy edge cases", () => {
        const metaRes = expand([
            {
                macro: "choice-with-other",
                id: "src",
                options: [{ value: "a", label: "A", meta: { icon: "star" } }],
            },
        ]);
        expect(hasErrors(metaRes.diagnostics)).toBe(false);
        const srcChoice = metaRes.schema.structure[0] as FieldOf<"choice">;
        const srcOpts = srcChoice.options;
        expect(
            srcOpts && !Array.isArray(srcOpts) && srcOpts.source === "static"
                ? srcOpts.items[0]?.meta
                : undefined,
        ).toEqual({ icon: "star" });

        // Multi-char separator ambiguity ("a:" + "b" vs "a" + ":b" with "::")
        const sepAmb = expand([
            {
                macro: "hierarchy",
                id: "amb",
                keySeparator: "::",
                levels: [{ id: "l1" }, { id: "l2" }, { id: "l3" }],
                tree: [
                    {
                        value: "a:",
                        label: "A:",
                        children: [
                            {
                                value: "b",
                                label: "B",
                                children: [{ value: "c1", label: "C1" }],
                            },
                        ],
                    },
                    {
                        value: "a",
                        label: "A",
                        children: [
                            {
                                value: ":b",
                                label: ":B",
                                children: [{ value: "c2", label: "C2" }],
                            },
                        ],
                    },
                ],
            },
        ]);
        expect(
            sepAmb.diagnostics.some((d) => d.code === "E_MACRO_SEPARATOR"),
        ).toBe(true);

        // Single-choice above multi-choice allows duplicate values at the multi-choice level itself
        const multiAtLeaf = expand([
            {
                macro: "hierarchy",
                id: "loc",
                levels: [{ id: "country" }, { id: "city", multi: true }],
                tree: [
                    {
                        value: "us",
                        label: "US",
                        children: [{ value: "paris", label: "Paris, TX" }],
                    },
                    {
                        value: "fr",
                        label: "FR",
                        children: [{ value: "paris", label: "Paris, FR" }],
                    },
                ],
            },
        ]);
        expect(hasErrors(multiAtLeaf.diagnostics)).toBe(false);

        // __proto__ as parent key survives as an own property on options.map
        const protoRes = expand([
            {
                macro: "hierarchy",
                id: "proto",
                levels: [{ id: "p" }, { id: "c" }],
                tree: [
                    {
                        value: "__proto__",
                        label: "Proto",
                        children: [{ value: "child", label: "Child" }],
                    },
                ],
            },
        ]);
        expect(hasErrors(protoRes.diagnostics)).toBe(false);
        const childField = protoRes.schema.structure[1] as FieldOf<"choice">;
        const childOpts = childField.options;
        expect(
            childOpts &&
                !Array.isArray(childOpts) &&
                childOpts.source === "map" &&
                Object.prototype.hasOwnProperty.call(
                    childOpts.map,
                    "__proto__",
                ),
        ).toBe(true);
    });
});
