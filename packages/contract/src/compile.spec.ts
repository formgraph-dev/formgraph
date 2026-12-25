import { describe, expect, it } from "vitest";

import { compileContract, type Evaluator } from "./compile.js";
import type { Json } from "./diagnostics.js";
import { asSchemaPath } from "./paths.js";
import type { FormContract } from "./types.js";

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

function makeContract(structure: FormContract["structure"]): FormContract {
    return {
        schemaVersion: "0.1",
        formId: "test-form",
        structure,
    };
}

describe("compileContract — CompiledSchema, scoping, rules, limits & cycles", () => {
    it("compiles transparent vs dataScope groups, arrays, and excludes content nodes from dataPaths", () => {
        const contract = makeContract([
            {
                kind: "content",
                id: "intro",
                label: "Welcome",
            },
            {
                kind: "group",
                id: "layoutSection",
                children: [{ kind: "field", id: "email", fieldType: "text" }],
            },
            {
                kind: "group",
                id: "address",
                dataScope: true,
                children: [{ kind: "field", id: "city", fieldType: "text" }],
            },
            {
                kind: "array",
                id: "items",
                minItems: 1,
                maxItems: 5,
                item: {
                    kind: "group",
                    id: "row",
                    children: [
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

        const res = compileContract(contract, { registry: baseRegistry });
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
        const contract = makeContract([
            {
                kind: "group",
                id: "sec1",
                children: [{ kind: "field", id: "name", fieldType: "text" }],
            },
            {
                kind: "group",
                id: "sec2",
                children: [{ kind: "field", id: "name", fieldType: "text" }],
            },
        ]);

        const res = compileContract(contract);
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(
                res.diagnostics.some((d) => d.code === "E_DUPLICATE_DATA_KEY"),
            ).toBe(true);
        }
    });

    it("rejects references to content nodes with E_UNKNOWN_PATH", () => {
        const contract = makeContract([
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

        const res = compileContract(contract, { registry: baseRegistry });
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(
                res.diagnostics.some((d) => d.code === "E_UNKNOWN_PATH"),
            ).toBe(true);
        }
    });

    it("replaces implied rules with explicit rules of the same type", () => {
        const contract = makeContract([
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

        const res = compileContract(contract);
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
        const contract = makeContract([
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

        const res = compileContract(contract);
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(
                res.diagnostics.filter((d) => d.code === "E_MIN_MAX"),
            ).toHaveLength(5);
        }
    });

    it("enforces exprDepth, exprSize, regexLength, and E_DYNAMIC_PATTERN", () => {
        const contract = makeContract([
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

        const res = compileContract(contract, {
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
        const contract = makeContract([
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

        const res = compileContract(contract, {
            registry: {
                ...baseRegistry,
                providers: new Set(["allowedProvider"]),
            },
            allow: { providers: ["allowedProvider"] },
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
        const cyclic = makeContract([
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
        const cyclicRes = compileContract(cyclic, { registry: baseRegistry });
        expect(cyclicRes.ok).toBe(false);
        if (!cyclicRes.ok) {
            expect(
                cyclicRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }

        // Self-effect A -> A is exempted (04 §5.2)
        const selfEffect = makeContract([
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
        const selfRes = compileContract(selfEffect, { registry: baseRegistry });
        expect(selfRes.ok).toBe(true);
    });

    it("permits certified onSelect reverse fill and rejects non-dependency onSelect targets", () => {
        const validReverse = makeContract([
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
        const validRes = compileContract(validReverse, {
            registry: baseRegistry,
        });
        expect(validRes.ok).toBe(true);

        const invalidReverse = makeContract([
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
        const invalidRes = compileContract(invalidReverse, {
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
        const cyclicReverse = makeContract([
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
        const cyclicReverseRes = compileContract(cyclicReverse, {
            registry: baseRegistry,
        });
        expect(cyclicReverseRes.ok).toBe(false);
        if (!cyclicReverseRes.ok) {
            expect(
                cyclicReverseRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }
    });

    it("compiles group validations, built-in expr, equals PathRef, resolveSelectedSourceId, cascade.dependsOn, and array item dataScope", () => {
        const contract = makeContract([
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
                resolveSelectedSourceId: "geo.resolve",
                cascade: { onChange: "clear", dependsOn: ["/country"] },
            },
            {
                kind: "group",
                id: "g",
                validations: [{ type: "custom-group-val" }],
                children: [],
            },
            {
                kind: "array",
                id: "rows",
                item: {
                    kind: "group",
                    id: "row",
                    dataScope: true,
                    children: [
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

        const okRes = compileContract(contract, {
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
        const fields: FormContract["structure"] = [];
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
        const res = compileContract(makeContract(fields), {
            registry: baseRegistry,
        });
        expect(res.ok).toBe(true);
    });

    it("records evaluators, fieldTypes, textFormatters in refs and treats revert as value-writing", () => {
        const contract = makeContract([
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

        const okRes = compileContract(contract, {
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
        const revertCycle = makeContract([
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
        const revertCycleRes = compileContract(revertCycle, {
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
        const temporal = makeContract([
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
        const temporalRes = compileContract(temporal);
        expect(temporalRes.ok).toBe(false);
        if (!temporalRes.ok) {
            expect(
                temporalRes.diagnostics.some((d) => d.code === "E_MIN_MAX"),
            ).toBe(true);
        }

        // 2. Missing evaluator diagnostic when compiling expressions without registry
        const noEval = makeContract([
            {
                kind: "field",
                id: "x",
                fieldType: "text",
                conditions: {
                    visible: { lang: "json-logic", expr: { var: "/missing" } },
                },
            },
        ]);
        const noEvalRes = compileContract(noEval);
        expect(noEvalRes.ok).toBe(false);
        if (!noEvalRes.ok) {
            expect(
                noEvalRes.diagnostics.some(
                    (d) => d.code === "E_UNKNOWN_REGISTRY_ID",
                ),
            ).toBe(true);
        }

        // 3. Expression in static option label Text slot is compiled & checked
        const optText = makeContract([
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
        const optTextRes = compileContract(optText, { registry: baseRegistry });
        expect(optTextRes.ok).toBe(false);
        if (!optTextRes.ok) {
            expect(
                optTextRes.diagnostics.some((d) => d.code === "E_UNKNOWN_PATH"),
            ).toBe(true);
        }

        // 4. Recursive expression defaultValue cycle
        const defaultCycle = makeContract([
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
        const defaultCycleRes = compileContract(defaultCycle, {
            registry: baseRegistry,
        });
        expect(defaultCycleRes.ok).toBe(false);
        if (!defaultCycleRes.ok) {
            expect(
                defaultCycleRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }

        // 5. Transitive cascade -> ordinary effect return path from onSelect is E_CYCLE
        const transitiveReturn = makeContract([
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
        const transitiveRes = compileContract(transitiveReturn, {
            registry: baseRegistry,
        });
        expect(transitiveRes.ok).toBe(false);
        if (!transitiveRes.ok) {
            expect(
                transitiveRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }

        // 6. Effect targeting '$index' reports E_READ_ONLY_PATH (not E_ROOT_UNAVAILABLE)
        const writeIndex = makeContract([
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
        const writeIndexRes = compileContract(writeIndex);
        expect(writeIndexRes.ok).toBe(false);
        if (!writeIndexRes.ok) {
            expect(
                writeIndexRes.diagnostics.some(
                    (d) => d.code === "E_READ_ONLY_PATH",
                ),
            ).toBe(true);
        }

        // 7. Two independent certified reverse-fill pairs compile cleanly without false positives
        const twoIndependentPairs = makeContract([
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
        const twoPairsRes = compileContract(twoIndependentPairs);
        expect(twoPairsRes.ok).toBe(true);

        // 8. Return path crossing through another field's onSelect batch still reports E_CYCLE
        const crossBatchCycle = makeContract([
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
        const crossBatchRes = compileContract(crossBatchCycle);
        expect(crossBatchRes.ok).toBe(false);
        if (!crossBatchRes.ok) {
            expect(
                crossBatchRes.diagnostics.some((d) => d.code === "E_CYCLE"),
            ).toBe(true);
        }
    });
});
