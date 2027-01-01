import { describe, expect, it } from "vitest";
import { z } from "zod";

import { compileSchema, type Evaluator } from "./compile.js";
import type { Json } from "./diagnostics.js";
import { BUILTIN_PLUGIN_NAMES, parsePluginOptionKey } from "./enums.js";
import { asSchemaPath } from "./paths.js";
import type { ArrayNode, FormSchema, Group } from "./types.js";

// Minimal JSON Logic dependency collector for compiler tests (real evaluator lands in Phase 3).
function collectJsonLogicVars(expr: Json, out: string[] = []): string[] {
    if (expr === null || typeof expr !== "object") {
        return out;
    }
    if (Array.isArray(expr)) {
        for (const item of expr) {
            collectJsonLogicVars(item, out);
        }
        return out;
    }
    if ("var" in expr) {
        const arg = expr["var"];
        if (typeof arg === "string") {
            out.push(arg);
        } else if (Array.isArray(arg) && typeof arg[0] === "string") {
            out.push(arg[0]);
        }
        return out;
    }
    for (const val of Object.values(expr)) {
        collectJsonLogicVars(val, out);
    }
    return out;
}

const stubJsonLogic: Evaluator = {
    id: "json-logic",
    compile: () => () => null,
    collectDeps: (expr) => collectJsonLogicVars(expr),
};

const baseRegistry = {
    evaluators: new Map([["json-logic", stubJsonLogic]]),
};

function makeSchema(nodes: FormSchema["nodes"]): FormSchema {
    return {
        schemaVersion: "0.1",
        formId: "test-form",
        nodes,
    };
}

describe("compileSchema — CompiledSchema, scoping, rules, limits & cycles", () => {
    it("compiles transparent vs dataScope groups, arrays, and excludes content nodes from dataPaths", () => {
        const schema = makeSchema([
            {
                kind: "content",
                id: "intro",
                label: "Welcome",
            },
            {
                kind: "group",
                id: "layoutSection",
                nodes: [{ kind: "field", id: "email", fieldType: "text" }],
            },
            {
                kind: "group",
                id: "address",
                dataScope: true,
                nodes: [{ kind: "field", id: "city", fieldType: "text" }],
            },
            {
                kind: "array",
                id: "items",
                minItems: 1,
                maxItems: 5,
                item: {
                    kind: "group",
                    id: "row",
                    nodes: [
                        {
                            kind: "field",
                            id: "qty",
                            fieldType: "number",
                            min: 1,
                        },
                        {
                            kind: "field",
                            id: "subtotal",
                            fieldType: "number",
                            computed: {
                                expr: {
                                    lang: "json-logic",
                                    expr: { "*": [{ var: "./qty" }, 10] },
                                },
                            },
                        },
                    ],
                },
            },
        ]);

        const res = compileSchema(schema, { registry: baseRegistry });
        expect(res.ok).toBe(true);
        if (!res.ok) {
            return;
        }

        expect(res.schema.dataPaths.has(asSchemaPath("email"))).toBe(true);
        expect(res.schema.dataPaths.has(asSchemaPath("address"))).toBe(true);
        expect(res.schema.dataPaths.has(asSchemaPath("address.city"))).toBe(
            true,
        );
        expect(res.schema.dataPaths.has(asSchemaPath("items[*].qty"))).toBe(
            true,
        );
        expect(
            res.schema.dataPaths.has(asSchemaPath("items[*].subtotal")),
        ).toBe(true);
        expect(res.schema.dataPaths.has(asSchemaPath("intro"))).toBe(false);

        const qtyNode = res.schema.nodes.get(asSchemaPath("items[*].qty"));
        expect(qtyNode?.rules.map((r) => r.type)).toEqual(["min"]);
        expect(qtyNode?.rules[0]?.implied).toBe(true);

        expect(res.schema.stats.nodes).toBeGreaterThan(0);
        expect(res.schema.topoOrder.length).toBeGreaterThan(0);
    });

    it("detects duplicate data keys across transparent groups", () => {
        const schema = makeSchema([
            {
                kind: "group",
                id: "sec1",
                nodes: [{ kind: "field", id: "name", fieldType: "text" }],
            },
            {
                kind: "group",
                id: "sec2",
                nodes: [{ kind: "field", id: "name", fieldType: "text" }],
            },
        ]);

        const res = compileSchema(schema);
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(
                res.diagnostics.some((d) => d.code === "E_DUPLICATE_DATA_KEY"),
            ).toBe(true);
        }
    });

    it("rejects references to content nodes with E_UNKNOWN_PATH", () => {
        const schema = makeSchema([
            { kind: "content", id: "banner", label: "Hello" },
            {
                kind: "field",
                id: "a",
                fieldType: "text",
                conditions: {
                    visible: { lang: "json-logic", expr: { var: "/banner" } },
                },
            },
        ]);

        const res = compileSchema(schema, { registry: baseRegistry });
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(
                res.diagnostics.some((d) => d.code === "E_UNKNOWN_PATH"),
            ).toBe(true);
        }
    });

    it("replaces implied rules with explicit rules of the same type", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "code",
                fieldType: "text",
                minLength: 3,
                maxLength: 10,
                validations: [
                    {
                        type: "min-length",
                        value: 3,
                        message: "Custom message",
                    },
                ],
            },
        ]);

        const res = compileSchema(schema);
        expect(res.ok).toBe(true);
        if (!res.ok) {
            return;
        }
        const node = res.schema.nodes.get(asSchemaPath("code"));
        expect(node?.rules).toHaveLength(2);
        expect(node?.rules[0]).toMatchObject({
            type: "max-length",
            implied: true,
        });
        expect(node?.rules[1]).toMatchObject({
            type: "min-length",
            implied: false,
        });
    });

    it("enforces E_MIN_MAX ordering across number, text, date-time, multi-choice, and array", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "t",
                fieldType: "text",
                minLength: 10,
                maxLength: 5,
            },
            { kind: "field", id: "n", fieldType: "number", min: 10, max: 5 },
            {
                kind: "field",
                id: "d",
                fieldType: "date-time",
                min: "2026-12-31",
                max: "2026-01-01",
            },
            {
                kind: "field",
                id: "m",
                fieldType: "multi-choice",
                minSelected: 3,
                maxSelected: 1,
                options: { source: "static", items: [] },
            },
            {
                kind: "array",
                id: "a",
                minItems: 4,
                maxItems: 2,
                item: { kind: "field", id: "x", fieldType: "text" },
            },
        ]);

        const res = compileSchema(schema);
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(
                res.diagnostics.filter((d) => d.code === "E_MIN_MAX"),
            ).toHaveLength(5);
        }
    });

    it("enforces exprDepth, exprSize, regexLength, and E_DYNAMIC_PATTERN", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "a",
                fieldType: "text",
                validations: [
                    {
                        type: "pattern",
                        value: "a".repeat(30),
                    },
                    {
                        type: "pattern",
                        value: { lang: "json-logic", expr: "^[a-z]+$" },
                    },
                ],
                conditions: {
                    visible: {
                        lang: "json-logic",
                        expr: { "!": { "!": { "!": { var: "/a" } } } },
                    },
                },
            },
        ]);

        const res = compileSchema(schema, {
            registry: baseRegistry,
            limits: { exprDepth: 3, regexLength: 10 },
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
            const codes = res.diagnostics.map((d) => d.code);
            expect(codes).toContain("E_DYNAMIC_PATTERN");
            expect(codes.filter((c) => c === "E_LIMIT_EXCEEDED")).toHaveLength(
                2,
            );
        }
    });

    it("enforces E_NOT_ALLOWED precedence over E_UNKNOWN_REGISTRY_ID and E_PROVIDER_DEPS_REQUIRED", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "unregisteredProvider",
                },
            },
        ]);

        const res = compileSchema(schema, {
            registry: {
                ...baseRegistry,
                optionsProviders: new Set(["allowedProvider"]),
            },
            allow: { optionsProviders: ["allowedProvider"] },
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
            const codes = res.diagnostics.map((d) => d.code);
            expect(codes).toContain("E_NOT_ALLOWED");
            expect(codes).not.toContain("E_UNKNOWN_REGISTRY_ID");
            expect(codes).toContain("E_PROVIDER_DEPS_REQUIRED");
        }
    });

    it("detects value-writing cycles with Tarjan SCC and exempts self-effects", () => {
        const cyclic = makeSchema([
            {
                kind: "field",
                id: "a",
                fieldType: "number",
                computed: { expr: { lang: "json-logic", expr: { var: "/b" } } },
            },
            {
                kind: "field",
                id: "b",
                fieldType: "number",
                computed: { expr: { lang: "json-logic", expr: { var: "/a" } } },
            },
        ]);
        const cyclicRes = compileSchema(cyclic, { registry: baseRegistry });
        expect(cyclicRes.ok).toBe(false);
        if (!cyclicRes.ok) {
            expect(
                cyclicRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }

        // Self-effect A -> A is exempted (04 §5.2)
        const selfEffect = makeSchema([
            {
                kind: "field",
                id: "a",
                fieldType: "text",
                effects: [
                    {
                        on: "change",
                        action: "set",
                        target: "/a",
                        value: "normalized",
                    },
                ],
            },
        ]);
        const selfRes = compileSchema(selfEffect, { registry: baseRegistry });
        expect(selfRes.ok).toBe(true);
    });

    it("permits certified onSelect reverse fill and rejects non-dependency onSelect targets", () => {
        const validReverse = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: { source: "static", items: [] },
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/country",
                    map: {},
                },
                cascade: { onChange: "clear" },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/country",
                        value: {
                            lang: "json-logic",
                            expr: { var: "$selected.value" },
                        },
                    },
                ],
            },
        ]);
        const validRes = compileSchema(validReverse, {
            registry: baseRegistry,
        });
        expect(validRes.ok).toBe(true);

        const invalidReverse = makeSchema([
            { kind: "field", id: "unrelated", fieldType: "text" },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: { source: "static", items: [] },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/unrelated",
                        value: "x",
                    },
                ],
            },
        ]);
        const invalidRes = compileSchema(invalidReverse, {
            registry: baseRegistry,
        });
        expect(invalidRes.ok).toBe(false);
        if (!invalidRes.ok) {
            expect(
                invalidRes.diagnostics.some(
                    (d) => d.code === "E_ON_SELECT_TARGET",
                ),
            ).toBe(true);
        }

        // Non-cascade return effect from target back to selecting field is still E_CYCLE
        const cyclicReverse = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: { source: "static", items: [] },
                effects: [
                    {
                        on: "change",
                        action: "set",
                        target: "/city",
                        value: "NYC",
                    },
                ],
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/country",
                    map: {},
                },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/country",
                        value: "US",
                    },
                ],
            },
        ]);
        const cyclicReverseRes = compileSchema(cyclicReverse, {
            registry: baseRegistry,
        });
        expect(cyclicReverseRes.ok).toBe(false);
        if (!cyclicReverseRes.ok) {
            expect(
                cyclicReverseRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }
    });

    it("compiles group validations, built-in expr, equals PathRef, selectedResolverId, cascade.dependsOn, and array item dataScope", () => {
        const schema = makeSchema([
            { kind: "field", id: "country", fieldType: "text" },
            { kind: "field", id: "password", fieldType: "text" },
            {
                kind: "field",
                id: "confirmPassword",
                fieldType: "text",
                validations: [
                    { type: "equals", value: "/password" },
                    {
                        type: "expr",
                        value: { lang: "json-logic", expr: true },
                    },
                ],
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: { source: "static", items: [] },
                selectedResolverId: "geo.resolve",
                cascade: { onChange: "clear", dependsOn: ["/country"] },
            },
            {
                kind: "group",
                id: "g",
                validations: [{ type: "custom-group-val" }],
                nodes: [],
            },
            {
                kind: "array",
                id: "rows",
                item: {
                    kind: "group",
                    id: "row",
                    dataScope: true,
                    nodes: [
                        {
                            kind: "field",
                            id: "code",
                            fieldType: "text",
                            conditions: {
                                visible: {
                                    lang: "json-logic",
                                    expr: { var: "../country" },
                                },
                            },
                        },
                    ],
                },
            },
        ]);

        const okRes = compileSchema(schema, {
            registry: {
                ...baseRegistry,
                selectedResolvers: new Set(["geo.resolve"]),
                validators: new Set(["custom-group-val"]),
            },
            allow: {
                selectedResolvers: ["geo.resolve"],
                validators: ["custom-group-val"],
            },
        });
        expect(okRes.ok).toBe(true);
        if (!okRes.ok) {
            return;
        }
        expect(okRes.schema.refs.selectedResolvers).toEqual(["geo.resolve"]);
        expect(okRes.schema.refs.validators).toEqual(["custom-group-val"]);
        expect(
            okRes.schema.edges.some(
                (e) =>
                    e.from === asSchemaPath("password") &&
                    e.to === asSchemaPath("confirmPassword") &&
                    e.toFacet === "validation",
            ),
        ).toBe(true);
        expect(
            okRes.schema.edges.some(
                (e) =>
                    e.from === asSchemaPath("country") &&
                    e.to === asSchemaPath("city") &&
                    e.toFacet === "options",
            ),
        ).toBe(true);
    });

    it("handles deep linear dependency chains without overflowing the call stack", () => {
        const count = 4_000;
        const fields: FormSchema["nodes"] = [];
        for (let i = 0; i < count; i++) {
            fields.push({
                kind: "field",
                id: `f${String(i)}`,
                fieldType: "number",
                ...(i > 0
                    ? {
                          computed: {
                              expr: {
                                  lang: "json-logic",
                                  expr: { var: `/f${String(i - 1)}` },
                              },
                          },
                      }
                    : {}),
            });
        }
        const res = compileSchema(makeSchema(fields), {
            registry: baseRegistry,
        });
        expect(res.ok).toBe(true);
    });

    it("records evaluators, fieldTypes, textFormatters in refs and treats revert as value-writing", () => {
        const schema = makeSchema([
            {
                kind: "content",
                id: "note",
                label: "Info",
                ui: { textFormat: "markdown" },
            },
            {
                kind: "field",
                id: "a",
                fieldType: "text",
                conditions: {
                    visible: { lang: "json-logic", expr: true },
                },
            },
        ]);

        const okRes = compileSchema(schema, {
            registry: {
                ...baseRegistry,
                textFormatters: new Set(["markdown"]),
            },
            allow: {
                evaluators: ["json-logic"],
                fieldTypes: ["text"],
                textFormatters: ["markdown"],
            },
        });
        expect(okRes.ok).toBe(true);
        if (!okRes.ok) {
            return;
        }
        expect(okRes.schema.refs.evaluators).toEqual(["json-logic"]);
        expect(okRes.schema.refs.fieldTypes).toEqual(["text"]);
        expect(okRes.schema.refs.textFormatters).toEqual(["markdown"]);

        // revert cycle detection
        const revertCycle = makeSchema([
            {
                kind: "field",
                id: "a",
                fieldType: "text",
                effects: [{ on: "change", action: "revert", target: "/b" }],
            },
            {
                kind: "field",
                id: "b",
                fieldType: "text",
                effects: [{ on: "change", action: "revert", target: "/a" }],
            },
        ]);
        const revertCycleRes = compileSchema(revertCycle, {
            registry: baseRegistry,
        });
        expect(revertCycleRes.ok).toBe(false);
        if (!revertCycleRes.ok) {
            expect(
                revertCycleRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }
    });

    it("normalizes UTC date-only bounds, reports missing evaluator, compiles all Text slots, and detects defaultValue & transitive onSelect return cycles", () => {
        // 1. Temporal bound normalization (date-only min vs UTC date-time max)
        const temporal = makeSchema([
            {
                kind: "field",
                id: "dt",
                fieldType: "date-time",
                granularity: "date-time",
                timezone: "utc",
                min: "2026-12-31",
                max: "2026-01-01T00:00:00Z",
            },
        ]);
        const temporalRes = compileSchema(temporal);
        expect(temporalRes.ok).toBe(false);
        if (!temporalRes.ok) {
            expect(
                temporalRes.diagnostics.some((d) => d.code === "E_MIN_MAX"),
            ).toBe(true);
        }

        // 2. Missing evaluator diagnostic when compiling expressions without registry
        const noEval = makeSchema([
            {
                kind: "field",
                id: "x",
                fieldType: "text",
                conditions: {
                    visible: { lang: "json-logic", expr: { var: "/missing" } },
                },
            },
        ]);
        const noEvalRes = compileSchema(noEval);
        expect(noEvalRes.ok).toBe(false);
        if (!noEvalRes.ok) {
            expect(
                noEvalRes.diagnostics.some(
                    (d) => d.code === "E_UNKNOWN_REGISTRY_ID",
                ),
            ).toBe(true);
        }

        // 3. Expression in static option label Text slot is compiled & checked
        const optText = makeSchema([
            {
                kind: "field",
                id: "c",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        {
                            value: "a",
                            label: {
                                key: "opt.a",
                                default: "Opt {x}",
                                params: {
                                    x: {
                                        lang: "json-logic",
                                        expr: { var: "/missing" },
                                    },
                                },
                            },
                        },
                    ],
                },
            },
        ]);
        const optTextRes = compileSchema(optText, { registry: baseRegistry });
        expect(optTextRes.ok).toBe(false);
        if (!optTextRes.ok) {
            expect(
                optTextRes.diagnostics.some((d) => d.code === "E_UNKNOWN_PATH"),
            ).toBe(true);
        }

        // 4. Recursive expression defaultValue cycle
        const defaultCycle = makeSchema([
            {
                kind: "field",
                id: "a",
                fieldType: "number",
                defaultValue: {
                    lang: "json-logic",
                    expr: { "+": [{ var: "/b" }, 1] },
                },
            },
            {
                kind: "field",
                id: "b",
                fieldType: "number",
                defaultValue: {
                    lang: "json-logic",
                    expr: { "+": [{ var: "/a" }, 1] },
                },
            },
        ]);
        const defaultCycleRes = compileSchema(defaultCycle, {
            registry: baseRegistry,
        });
        expect(defaultCycleRes.ok).toBe(false);
        if (!defaultCycleRes.ok) {
            expect(
                defaultCycleRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }

        // 5. Transitive cascade -> ordinary effect return path from onSelect is E_CYCLE
        const transitiveReturn = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: { source: "static", items: [] },
            },
            {
                kind: "field",
                id: "state",
                fieldType: "choice",
                options: { source: "map", key: "/country", map: {} },
                cascade: { onChange: "clear" },
                effects: [
                    {
                        on: "change",
                        action: "set",
                        target: "/city",
                        value: "NYC",
                    },
                ],
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: { source: "map", key: "/state", map: {} },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/country",
                        value: "US",
                    },
                ],
            },
        ]);
        const transitiveRes = compileSchema(transitiveReturn, {
            registry: baseRegistry,
        });
        expect(transitiveRes.ok).toBe(false);
        if (!transitiveRes.ok) {
            expect(
                transitiveRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }

        // 6. Effect targeting '$index' reports E_READ_ONLY_PATH (not E_ROOT_UNAVAILABLE)
        const writeIndex = makeSchema([
            {
                kind: "array",
                id: "items",
                item: {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    effects: [
                        {
                            on: "change",
                            action: "set",
                            target: "$index",
                            value: 0,
                        },
                    ],
                },
            },
        ]);
        const writeIndexRes = compileSchema(writeIndex);
        expect(writeIndexRes.ok).toBe(false);
        if (!writeIndexRes.ok) {
            expect(
                writeIndexRes.diagnostics.some(
                    (d) => d.code === "E_READ_ONLY_PATH",
                ),
            ).toBe(true);
        }

        // 7. Array item group with dataScope: false is rejected at compile time
        const badItemScope = makeSchema([
            {
                kind: "array",
                id: "rows",
                item: {
                    kind: "group",
                    id: "row",
                    // @ts-expect-error Array item groups disallow dataScope: false
                    dataScope: false,
                    nodes: [{ kind: "field", id: "name", fieldType: "text" }],
                },
            },
        ]);
        // Type-level check: ArrayNode<CustomGroup> preserves CustomGroup's subtype properties
        type CustomRowGroup = Group & {
            readonly id: "customRow";
            readonly "x-required": string;
        };
        const typedArray: ArrayNode<CustomRowGroup> = {
            kind: "array",
            id: "customRows",
            item: {
                kind: "group",
                id: "customRow",
                "x-required": "yes",
                nodes: [],
            },
        };
        expect(typedArray.item["x-required"]).toBe("yes");
        const badItemScopeRes = compileSchema(badItemScope);
        expect(badItemScopeRes.ok).toBe(false);
        if (!badItemScopeRes.ok) {
            expect(
                badItemScopeRes.diagnostics.some(
                    (d) =>
                        d.code === "E_SCHEMA" &&
                        d.location?.pointer === "/nodes/0/item/dataScope",
                ),
            ).toBe(true);
        }
    });

    it("reports E_AMBIGUOUS_OPTION, W_ARRAY_IN_KEY, and W_CASCADE_UNVERIFIABLE for option sources", () => {
        // 1. E_AMBIGUOUS_OPTION: duplicate option values across map keys for multi-choice parent
        const ambiguous = makeSchema([
            {
                kind: "field",
                id: "regions",
                fieldType: "multi-choice",
                options: {
                    source: "static",
                    items: [
                        { value: "eu", label: "EU" },
                        { value: "us", label: "US" },
                    ],
                },
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/regions",
                    map: {
                        eu: [{ value: "shared", label: "Shared EU" }],
                        us: [{ value: "shared", label: "Shared US" }],
                    },
                },
            },
        ]);
        const ambiguousRes = compileSchema(ambiguous, {
            registry: baseRegistry,
        });
        expect(ambiguousRes.ok).toBe(false);
        if (!ambiguousRes.ok) {
            expect(
                ambiguousRes.diagnostics.some(
                    (d) => d.code === "E_AMBIGUOUS_OPTION",
                ),
            ).toBe(true);
        }

        // 2. W_ARRAY_IN_KEY: map key expression using cat over multi-choice parent
        const arrayInKey = makeSchema([
            {
                kind: "field",
                id: "tags",
                fieldType: "multi-choice",
                options: {
                    source: "static",
                    items: [{ value: "a", label: "A" }],
                },
            },
            {
                kind: "field",
                id: "sub",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: {
                        lang: "json-logic",
                        expr: { cat: [{ var: "/tags" }, "-x"] },
                    },
                    map: { "a-x": [{ value: "1", label: "One" }] },
                },
            },
        ]);
        const arrayInKeyRes = compileSchema(arrayInKey, {
            registry: baseRegistry,
        });
        expect(arrayInKeyRes.ok).toBe(true);
        if (arrayInKeyRes.ok) {
            expect(
                arrayInKeyRes.diagnostics.some(
                    (d) => d.code === "W_ARRAY_IN_KEY",
                ),
            ).toBe(true);
        }

        // 3. W_CASCADE_UNVERIFIABLE: trigger: 'query' provider with keep-if-valid and no selectedResolverId
        const unverifiable = makeSchema([
            { kind: "field", id: "country", fieldType: "text" },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "cities",
                    trigger: "query",
                    dependsOn: ["/country"],
                },
                cascade: { onChange: "keep-if-valid" },
            },
        ]);
        const unverifiableRes = compileSchema(unverifiable, {
            registry: {
                ...baseRegistry,
                optionsProviders: new Set(["cities"]),
            },
            allow: { optionsProviders: ["cities"] },
        });
        expect(unverifiableRes.ok).toBe(true);
        if (unverifiableRes.ok) {
            expect(
                unverifiableRes.diagnostics.some(
                    (d) => d.code === "W_CASCADE_UNVERIFIABLE",
                ),
            ).toBe(true);
        }
    });

    it("compiles two independent certified reverse-fill pairs without false positives", () => {
        const twoIndependentPairs = makeSchema([
            {
                kind: "field",
                id: "country1",
                fieldType: "choice",
                options: { source: "static", items: [] },
            },
            {
                kind: "field",
                id: "city1",
                fieldType: "choice",
                options: { source: "map", key: "/country1", map: {} },
                cascade: { onChange: "clear" },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/country1",
                        value: "US",
                    },
                ],
            },
            {
                kind: "field",
                id: "country2",
                fieldType: "choice",
                options: { source: "static", items: [] },
            },
            {
                kind: "field",
                id: "city2",
                fieldType: "choice",
                options: { source: "map", key: "/country2", map: {} },
                cascade: { onChange: "clear" },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/country2",
                        value: "CA",
                    },
                ],
            },
        ]);
        const twoPairsRes = compileSchema(twoIndependentPairs);
        expect(twoPairsRes.ok).toBe(true);

        // 8. Return path crossing through another field's onSelect batch still reports E_CYCLE
        const crossBatchCycle = makeSchema([
            {
                kind: "field",
                id: "country1",
                fieldType: "choice",
                options: { source: "static", items: [] },
            },
            {
                kind: "field",
                id: "bridge",
                fieldType: "choice",
                options: { source: "map", key: "/country1", map: {} },
                cascade: { onChange: "clear" },
                effects: [
                    {
                        on: "change",
                        action: "set",
                        target: "/city2",
                        value: "TOR",
                    },
                ],
            },
            {
                kind: "field",
                id: "city1",
                fieldType: "choice",
                options: { source: "map", key: "/country1", map: {} },
                cascade: { onChange: "clear" },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/country1",
                        value: "US",
                    },
                ],
            },
            {
                kind: "field",
                id: "city2",
                fieldType: "choice",
                options: { source: "static", items: [] },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/city1",
                        value: "NYC",
                    },
                ],
            },
        ]);
        const crossBatchRes = compileSchema(crossBatchCycle);
        expect(crossBatchRes.ok).toBe(false);
        if (!crossBatchRes.ok) {
            expect(
                crossBatchRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }
    });

    it("records option-label param dependencies on the label facet and scopes W_ARRAY_IN_KEY to cat arguments", () => {
        const schema = makeSchema([
            { kind: "field", id: "tag", fieldType: "text" },
            {
                kind: "field",
                id: "tags",
                fieldType: "multi-choice",
                options: {
                    source: "static",
                    items: [{ value: "a", label: "A" }],
                },
            },
            {
                kind: "field",
                id: "labeled",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        {
                            value: "x",
                            label: {
                                key: "lbl.x",
                                default: "Item {t}",
                                params: {
                                    t: {
                                        lang: "json-logic",
                                        expr: { var: "/tag" },
                                    },
                                },
                            },
                        },
                    ],
                },
            },
            {
                kind: "field",
                id: "nonCatArrayKey",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: {
                        lang: "json-logic",
                        expr: {
                            if: [
                                { in: ["a", { var: "/tags" }] },
                                { cat: ["prefix-", { var: "/tag" }] },
                                "none",
                            ],
                        },
                    },
                    map: { "prefix-1": [{ value: "v", label: "V" }] },
                },
            },
        ]);
        const res = compileSchema(schema, { registry: baseRegistry });
        expect(res.ok).toBe(true);
        if (res.ok) {
            const edges = res.schema.edges.filter(
                (e) => e.from === "tag" && e.to === "labeled",
            );
            expect(edges.some((e) => e.toFacet === "label")).toBe(true);
            expect(edges.some((e) => e.toFacet === "options")).toBe(false);
            expect(
                res.diagnostics.some((d) => d.code === "W_ARRAY_IN_KEY"),
            ).toBe(false);
        }
    });

    describe("pluginOptions validation", () => {
        const wizardFormSchema = z.strictObject({
            allowLinearJump: z.boolean().optional(),
        });

        const wizardNodeSchema = z.strictObject({
            step: z.boolean(),
        });

        const analyticsNodeSchema = z.strictObject({
            track: z.boolean(),
        });

        const pluginRegistry = {
            ...baseRegistry,
            pluginOptions: new Map([
                [
                    "wizard@1",
                    {
                        form: wizardFormSchema,
                        node: wizardNodeSchema,
                        nodeKinds: ["group"] as const,
                    },
                ],
                [
                    "x-analytics@1",
                    {
                        node: analyticsNodeSchema,
                    },
                ],
            ]),
        };

        it("accepts valid form-level and node-level pluginOptions, including omitted nodeKinds on any node", () => {
            const schema: FormSchema = {
                schemaVersion: "1.0",
                formId: "plugin-opts-ok",
                pluginOptions: {
                    "wizard@1": { allowLinearJump: false },
                },
                nodes: [
                    {
                        kind: "group",
                        id: "step1",
                        pluginOptions: {
                            "wizard@1": { step: true },
                            "x-analytics@1": { track: true },
                        },
                        nodes: [
                            {
                                kind: "field",
                                id: "email",
                                fieldType: "text",
                                pluginOptions: {
                                    "x-analytics@1": { track: false },
                                },
                            },
                        ],
                    },
                ],
            };
            const res = compileSchema(schema, { registry: pluginRegistry });
            expect(res.ok).toBe(true);
            expect(res.diagnostics).toEqual([]);
        });

        it("emits E_UNKNOWN_PLUGIN_OPTION by default and W_UNKNOWN_PLUGIN_OPTION when onMissingPlugin is 'warning'", () => {
            const schema: FormSchema = {
                schemaVersion: "1.0",
                formId: "plugin-opts-missing",
                nodes: [
                    {
                        kind: "group",
                        id: "step1",
                        pluginOptions: { "wizard@1": { step: true } },
                        nodes: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                ],
            };
            const errRes = compileSchema(schema, { registry: baseRegistry });
            expect(errRes.ok).toBe(false);
            expect(errRes.diagnostics[0]?.code).toBe("E_UNKNOWN_PLUGIN_OPTION");
            expect(errRes.diagnostics[0]?.location?.pointer).toBe(
                "/nodes/0/pluginOptions/wizard@1",
            );

            const warnRes = compileSchema(schema, {
                registry: baseRegistry,
                onMissingPlugin: "warning",
            });
            expect(warnRes.ok).toBe(true);
            expect(warnRes.diagnostics[0]?.code).toBe(
                "W_UNKNOWN_PLUGIN_OPTION",
            );
        });

        it("emits E_UNKNOWN_PLUGIN_OPTION with registeredVersions detail on version mismatch", () => {
            const schema: FormSchema = {
                schemaVersion: "1.0",
                formId: "plugin-opts-version",
                nodes: [
                    {
                        kind: "group",
                        id: "step1",
                        pluginOptions: { "wizard@2": { step: true } },
                        nodes: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                ],
            };
            const res = compileSchema(schema, { registry: pluginRegistry });
            expect(res.ok).toBe(false);
            expect(res.diagnostics[0]?.code).toBe("E_UNKNOWN_PLUGIN_OPTION");
            expect(res.diagnostics[0]?.message).toContain("registered version");
        });

        it("emits E_PLUGIN_OPTION_KEY for malformed or non-x- custom keys", () => {
            const schema: FormSchema = {
                schemaVersion: "1.0",
                formId: "plugin-opts-key",
                pluginOptions: {
                    wizard: { allowLinearJump: true },
                    "custom@1": {},
                    "wizard@0": {},
                },
                nodes: [{ kind: "field", id: "name", fieldType: "text" }],
            };
            const res = compileSchema(schema, { registry: pluginRegistry });
            expect(res.ok).toBe(false);
            expect(res.diagnostics.map((d) => d.code)).toEqual([
                "E_PLUGIN_OPTION_KEY",
                "E_PLUGIN_OPTION_KEY",
                "E_PLUGIN_OPTION_KEY",
            ]);
        });

        it("emits E_PLUGIN_OPTION_NODE_KIND when placed on a disallowed node kind", () => {
            const schema: FormSchema = {
                schemaVersion: "1.0",
                formId: "plugin-opts-kind",
                nodes: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        pluginOptions: { "wizard@1": { step: true } },
                    },
                ],
            };
            const res = compileSchema(schema, { registry: pluginRegistry });
            expect(res.ok).toBe(false);
            expect(res.diagnostics[0]?.code).toBe("E_PLUGIN_OPTION_NODE_KIND");
            expect(res.diagnostics[0]?.location?.pointer).toBe(
                "/nodes/0/pluginOptions/wizard@1",
            );
        });

        it("emits E_PLUGIN_OPTIONS with JSON pointer for invalid payload and rejects async validators", () => {
            const schema: FormSchema = {
                schemaVersion: "1.0",
                formId: "plugin-opts-invalid",
                nodes: [
                    {
                        kind: "group",
                        id: "step1",
                        pluginOptions: { "wizard@1": { step: "yes" } },
                        nodes: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                ],
            };
            const res = compileSchema(schema, { registry: pluginRegistry });
            expect(res.ok).toBe(false);
            expect(res.diagnostics[0]?.code).toBe("E_PLUGIN_OPTIONS");
            expect(res.diagnostics[0]?.location?.pointer).toBe(
                "/nodes/0/pluginOptions/wizard@1/step",
            );

            const asyncRegistry = {
                ...baseRegistry,
                pluginOptions: new Map([
                    [
                        "x-async@1",
                        {
                            node: {
                                "~standard": {
                                    version: 1 as const,
                                    vendor: "test",
                                    validate(value: unknown) {
                                        return Promise.resolve({ value });
                                    },
                                },
                            },
                        },
                    ],
                ]),
            };
            const asyncSchema: FormSchema = {
                schemaVersion: "1.0",
                formId: "plugin-opts-async",
                nodes: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        pluginOptions: { "x-async@1": {} },
                    },
                ],
            };
            const asyncRes = compileSchema(asyncSchema, {
                registry: asyncRegistry,
            });
            expect(asyncRes.ok).toBe(false);
            expect(asyncRes.diagnostics[0]?.code).toBe("E_PLUGIN_OPTIONS");
            expect(asyncRes.diagnostics[0]?.message).toContain("synchronous");

            // Throwing and rejecting validators emit E_PLUGIN_OPTIONS without escaping or crashing
            const throwingRegistry = {
                ...baseRegistry,
                pluginOptions: new Map([
                    [
                        "x-throw@1",
                        {
                            node: {
                                "~standard": {
                                    version: 1 as const,
                                    vendor: "test",
                                    validate() {
                                        throw new Error("boom");
                                    },
                                },
                            },
                        },
                    ],
                    [
                        "x-reject@1",
                        {
                            node: {
                                "~standard": {
                                    version: 1 as const,
                                    vendor: "test",
                                    validate() {
                                        return Promise.reject(
                                            new Error("late rejection"),
                                        );
                                    },
                                },
                            },
                        },
                    ],
                ]),
            };
            const throwRes = compileSchema(
                {
                    schemaVersion: "1.0",
                    formId: "plugin-opts-throw",
                    nodes: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            pluginOptions: {
                                "x-throw@1": {},
                                "x-reject@1": {},
                            },
                        },
                    ],
                },
                { registry: throwingRegistry },
            );
            expect(throwRes.ok).toBe(false);
            expect(throwRes.diagnostics.map((d) => d.code)).toEqual([
                "E_PLUGIN_OPTIONS",
                "E_PLUGIN_OPTIONS",
            ]);
            expect(throwRes.diagnostics[0]?.message).toContain("boom");
        });

        it("preserves the macro-call pointer for pluginOptions diagnostics on macro-generated nodes", () => {
            const pluginRegistry = {
                ...baseRegistry,
                pluginOptions: new Map([
                    [
                        "wizard@1",
                        {
                            nodeKinds: ["group" as const],
                            node: {
                                "~standard": {
                                    version: 1 as const,
                                    vendor: "test",
                                    validate(value: unknown) {
                                        if (
                                            typeof value === "object" &&
                                            value !== null &&
                                            typeof (
                                                value as Record<string, unknown>
                                            )["step"] === "boolean"
                                        ) {
                                            return { value };
                                        }
                                        return {
                                            issues: [
                                                {
                                                    message:
                                                        "step must be boolean",
                                                    path: ["step"],
                                                },
                                            ],
                                        };
                                    },
                                },
                            },
                        },
                    ],
                ]),
            };
            const sources = new Map([
                [
                    "/nodes/0",
                    {
                        pointer: "/nodes/0",
                        chain: ["x-step-macro"],
                    },
                ],
            ]);
            const res = compileSchema(
                {
                    schemaVersion: "1.0",
                    formId: "macro-plugin-opts",
                    nodes: [
                        {
                            kind: "group",
                            id: "g1",
                            pluginOptions: {
                                "wizard@1": { step: "bad" },
                            },
                            nodes: [],
                        },
                    ],
                },
                { registry: pluginRegistry, sources },
            );
            expect(res.ok).toBe(false);
            expect(res.diagnostics[0]?.code).toBe("E_PLUGIN_OPTIONS");
            expect(res.diagnostics[0]?.location?.pointer).toBe("/nodes/0");
            expect(res.diagnostics[0]?.location?.source?.pointer).toBe(
                "/nodes/0",
            );
        });
    });

    describe("subtree compilation & draft-rows plugin name", () => {
        it("reserves 'draft-rows' in BUILTIN_PLUGIN_NAMES", () => {
            expect(BUILTIN_PLUGIN_NAMES.has("draft-rows")).toBe(true);
            expect(parsePluginOptionKey("draft-rows@1")).toEqual({
                name: "draft-rows",
                version: 1,
                key: "draft-rows@1",
            });
        });

        it("compiles a mounted array item subtree with externalDeps, wildcards, externalEffects, and no local name collisions", () => {
            const parentSchema: FormSchema = {
                schemaVersion: "1.0",
                formId: "order",
                nodes: [
                    { kind: "field", id: "taxRate", fieldType: "number" },
                    { kind: "field", id: "discount", fieldType: "number" },
                    { kind: "field", id: "summary", fieldType: "text" },
                    {
                        kind: "array",
                        id: "items",
                        item: {
                            kind: "group",
                            id: "row",
                            nodes: [
                                {
                                    kind: "field",
                                    id: "sku",
                                    fieldType: "text",
                                    validations: [
                                        {
                                            type: "expr",
                                            value: {
                                                lang: "json-logic",
                                                expr: {
                                                    "!=": [
                                                        { var: "$row.sku" },
                                                        {
                                                            var: "/items[*].sku",
                                                        },
                                                    ],
                                                },
                                            },
                                        },
                                    ],
                                    asyncValidations: [
                                        {
                                            sourceId: "checkSku",
                                            include: ["$row.sku", "/taxRate"],
                                        },
                                    ],
                                },
                                // Local field with the same name as parent `discount` must not collide.
                                {
                                    kind: "field",
                                    id: "discount",
                                    fieldType: "number",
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
                                            value: "dirty",
                                        },
                                        {
                                            on: "change",
                                            action: "set",
                                            target: "$row.sku",
                                            value: "auto",
                                        },
                                    ],
                                },
                                {
                                    kind: "field",
                                    id: "total",
                                    fieldType: "number",
                                    computed: {
                                        expr: {
                                            lang: "json-logic",
                                            expr: {
                                                "+": [
                                                    { var: "$row.qty" },
                                                    { var: "$index" },
                                                    { var: "../discount" },
                                                    { var: "$row.discount" },
                                                    { var: "/taxRate" },
                                                ],
                                            },
                                        },
                                    },
                                },
                                {
                                    kind: "field",
                                    id: "category",
                                    fieldType: "choice",
                                    options: {
                                        source: "provider",
                                        providerId: "cats",
                                        dependsOn: ["/taxRate", "$row.sku"],
                                    },
                                },
                            ],
                        },
                    },
                ],
            };

            const registry = {
                evaluators: new Map([["json-logic", stubJsonLogic]]),
                validationSources: new Set(["checkSku"]),
                optionsProviders: new Set(["cats"]),
            };

            const parentRes = compileSchema(parentSchema, { registry });
            expect(parentRes.ok).toBe(true);
            if (!parentRes.ok) return;

            const arrayNode = parentSchema.nodes[3] as ArrayNode;
            const itemGroup = arrayNode.item as Group;
            const childRes = compileSchema(
                {
                    schemaVersion: "1.0",
                    formId: "order:items-draft",
                    nodes: itemGroup.nodes,
                },
                {
                    registry,
                    subtree: {
                        parent: parentRes.schema,
                        mountPath: asSchemaPath("items"),
                    },
                },
            );

            expect(childRes.ok).toBe(true);
            if (!childRes.ok) return;

            expect(childRes.schema.subtreeMount).toEqual({
                mountPath: asSchemaPath("items"),
                rowScope: asSchemaPath("items[*]"),
            });
            expect(childRes.schema.externalDeps).toEqual(
                new Set([
                    asSchemaPath("items[*].sku"),
                    asSchemaPath("taxRate"),
                    asSchemaPath("discount"),
                ]),
            );
            // External effect targeting `/summary` is captured and suppressed from local edges;
            // local effect targeting `$row.sku` stays in local edges.
            expect(childRes.schema.externalEffects).toEqual([
                {
                    source: asSchemaPath("qty"),
                    target: asSchemaPath("summary"),
                    action: "set",
                    on: "change",
                    isOnSelect: false,
                },
            ]);
            expect(
                childRes.schema.edges.some(
                    (e) => e.from === "qty" && e.to === "sku",
                ),
            ).toBe(true);
            expect(childRes.schema.edges.some((e) => e.to === "summary")).toBe(
                false,
            );
            // Local `discount` edge exists for `$row.discount` while parent `../discount` is external.
            expect(
                childRes.schema.edges.some(
                    (e) =>
                        e.from === "discount" &&
                        e.to === "total" &&
                        e.toFacet === "computed",
                ),
            ).toBe(true);
            expect(
                childRes.schema.externalEdges?.some(
                    (e) =>
                        e.from === "discount" &&
                        e.to === "total" &&
                        e.toFacet === "computed",
                ),
            ).toBe(true);
        });

        it("compiles a scalar array item subtree and rejects non-array mountPath", () => {
            const parentSchema: FormSchema = {
                schemaVersion: "1.0",
                formId: "scalar-test",
                nodes: [
                    { kind: "field", id: "prefix", fieldType: "text" },
                    {
                        kind: "array",
                        id: "tags",
                        item: {
                            kind: "field",
                            id: "tag",
                            fieldType: "text",
                            validations: [
                                {
                                    type: "expr",
                                    value: {
                                        lang: "json-logic",
                                        expr: {
                                            "!=": [
                                                { var: "." },
                                                { var: "../prefix" },
                                            ],
                                        },
                                    },
                                },
                            ],
                        },
                    },
                ],
            };
            const registry = {
                evaluators: new Map([["json-logic", stubJsonLogic]]),
            };
            const parentRes = compileSchema(parentSchema, { registry });
            expect(parentRes.ok).toBe(true);
            if (!parentRes.ok) return;

            const tagsArray = parentSchema.nodes[1] as ArrayNode;
            const childRes = compileSchema(
                {
                    schemaVersion: "1.0",
                    formId: "scalar-test:tags-draft",
                    nodes: [tagsArray.item],
                },
                {
                    registry,
                    subtree: {
                        parent: parentRes.schema,
                        mountPath: asSchemaPath("tags"),
                    },
                },
            );
            expect(childRes.ok).toBe(true);
            if (!childRes.ok) return;
            expect(childRes.schema.subtreeMount).toEqual({
                mountPath: asSchemaPath("tags"),
                rowScope: asSchemaPath("tags[*]"),
                scalarItemPath: asSchemaPath("tag"),
            });
            expect(childRes.schema.externalDeps).toEqual(
                new Set([asSchemaPath("prefix")]),
            );

            const badRes = compileSchema(
                {
                    schemaVersion: "1.0",
                    formId: "bad",
                    nodes: [],
                },
                {
                    registry,
                    subtree: {
                        parent: parentRes.schema,
                        mountPath: asSchemaPath("prefix"),
                    },
                },
            );
            expect(badRes.ok).toBe(false);
            expect(badRes.diagnostics[0]?.code).toBe("E_UNKNOWN_PATH");
        });
    });
});
