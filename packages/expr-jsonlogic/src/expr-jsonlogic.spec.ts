import { asDataPath, type EvalScope, type Json } from "@formgraph/contract";
import { describe, expect, it } from "vitest";

import {
    createFnEvaluator,
    createFunctionRegistry,
    createJsonLogicEvaluator,
    DynamicPathError,
    EvalBudgetError,
    FunctionRegistryError,
    FunctionRuntimeError,
} from "./index.js";

function makeScope(overrides?: Partial<EvalScope>): EvalScope {
    return {
        values: {
            type: "business",
            country: "DE",
            billing: { city: "Berlin", zip: "10115" },
            items: [
                { name: "A", qty: 2, price: 10 },
                { name: "B", qty: 3, price: 25 },
                { name: "C", qty: null, price: "invalid" },
            ],
            empty: [],
        },
        scopePath: asDataPath(""),
        context: { role: "admin", vatRates: { DE: 0.19, US: 0.08 } },
        meta: {
            dirty: () => false,
            touched: () => false,
            visible: () => true,
        },
        ...overrides,
    };
}

describe("createJsonLogicEvaluator", () => {
    it("evaluates standard JSON Logic and explicit path grammar", () => {
        const evaluator = createJsonLogicEvaluator();
        const scope = makeScope();

        const eq = evaluator.compile({
            "==": [{ var: "/type" }, "business"],
        });
        expect(eq(scope)).toBe(true);

        const fallback = evaluator.compile({
            var: ["/missing", "default-val"],
        });
        expect(fallback(scope)).toBe("default-val");

        const ctx = evaluator.compile({ var: "$context.role" });
        expect(ctx(scope)).toBe("admin");

        const rowScope = makeScope({
            scopePath: asDataPath("items[1]"),
            row: { name: "B", qty: 3, price: 25 },
            index: 1,
        });
        expect(evaluator.compile({ var: "./qty" })(rowScope)).toBe(3);
        expect(evaluator.compile({ var: "$row.price" })(rowScope)).toBe(25);
        expect(evaluator.compile({ var: "$index" })(rowScope)).toBe(1);
        expect(evaluator.compile({ var: "../country" })(rowScope)).toBe("DE");
        expect(evaluator.compile({ var: "." })(rowScope)).toEqual({
            name: "B",
            qty: 3,
            price: 25,
        });

        const optScope = makeScope({
            option: { value: "de", label: "Germany", meta: { region: "EU" } },
            selected: { value: "us", label: "USA", meta: { region: "NA" } },
        });
        expect(
            evaluator.compile({ var: "$option.meta.region" })(optScope),
        ).toBe("EU");
        expect(
            evaluator.compile({ var: "$selected.meta.region" })(optScope),
        ).toBe("NA");
    });

    it("collects exact static dependencies and rejects dynamic/invalid var paths", () => {
        const evaluator = createJsonLogicEvaluator();

        expect(
            evaluator.collectDeps({
                and: [
                    { "==": [{ var: "/type" }, "business"] },
                    { ">": [{ sum: { var: "/items[*].qty" } }, 0] },
                    { var: ["/optional", { var: "$context.role" }] },
                ],
            }),
        ).toEqual(["/type", "/items[*].qty", "/optional", "$context.role"]);

        expect(() =>
            evaluator.collectDeps({ var: { cat: ["/", "type"] } }),
        ).toThrow(DynamicPathError);
        expect(() => evaluator.collectDeps({ var: "" })).toThrow(
            DynamicPathError,
        );
        expect(() => evaluator.collectDeps({ var: "type" })).toThrow(
            DynamicPathError,
        );
        expect(() => evaluator.collectDeps({ var: "/items[0].qty" })).toThrow(
            DynamicPathError,
        );
    });

    it("supports preserve without evaluating or collecting nested deps", () => {
        const evaluator = createJsonLogicEvaluator();
        const literal = {
            lang: "json-logic",
            expr: { var: "/not-a-dep" },
        };
        const expr: Json = { preserve: literal };

        expect(evaluator.collectDeps(expr)).toEqual([]);
        expect(evaluator.compile(expr)(makeScope())).toEqual(literal);
    });

    it("supports sum, count, min, max aggregates over wildcard paths and empty arrays", () => {
        const evaluator = createJsonLogicEvaluator();
        const scope = makeScope();

        expect(
            evaluator.compile({ sum: { var: "/items[*].qty" } })(scope),
        ).toBe(5);
        expect(
            evaluator.compile({ sum: [{ var: "/items[*].qty" }] })(scope),
        ).toBe(5);
        expect(
            evaluator.compile({ count: { var: "/items[*].qty" } })(scope),
        ).toBe(3);
        expect(
            evaluator.compile({ min: { var: "/items[*].price" } })(scope),
        ).toBe(10);
        expect(
            evaluator.compile({ max: { var: "/items[*].price" } })(scope),
        ).toBe(25);

        expect(
            evaluator.compile({ sum: { var: "/empty[*].qty" } })(scope),
        ).toBe(0);
        expect(
            evaluator.compile({ count: { var: "/empty[*].qty" } })(scope),
        ).toBe(0);
        expect(
            evaluator.compile({ min: { var: "/empty[*].qty" } })(scope),
        ).toBe(null);
        expect(
            evaluator.compile({ max: { var: "/empty[*].qty" } })(scope),
        ).toBe(null);
    });

    it("blocks prototype pollution property lookups", () => {
        const evaluator = createJsonLogicEvaluator();
        expect(() => evaluator.compile({ var: "/constructor" })).toThrow(
            DynamicPathError,
        );
        expect(() => evaluator.compile({ var: "/__proto__" })).toThrow(
            DynamicPathError,
        );
    });

    it("enforces deterministic evalSteps budget on operators, aggregates, and iterators", () => {
        const evaluator = createJsonLogicEvaluator({ evalSteps: 5 });
        const scope = makeScope({
            values: {
                nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
            },
        });

        expect(() =>
            evaluator.compile({ sum: { var: "/nums[*]" } })(scope),
        ).toThrow(EvalBudgetError);

        expect(() =>
            evaluator.compile({
                map: [{ var: "/nums[*]" }, 1],
            })(scope),
        ).toThrow(EvalBudgetError);

        const err = (() => {
            try {
                evaluator.compile({
                    "+": [
                        { "+": [1, 2] },
                        {
                            "+": [
                                3,
                                { "+": [4, { "+": [5, { "+": [6, 7] }] }] },
                            ],
                        },
                    ],
                })(scope);
                return null;
            } catch (e) {
                return e;
            }
        })();
        expect(err).toBeInstanceOf(EvalBudgetError);
        expect((err as EvalBudgetError).code).toBe("W_EVAL_BUDGET");
    });
});

function captureError(fn: () => unknown): unknown {
    try {
        fn();
        return undefined;
    } catch (err) {
        return err;
    }
}

describe("FunctionRegistry & createFnEvaluator", () => {
    it("rejects reserved operator names, async functions, and duplicate own registrations", () => {
        const registry = createFunctionRegistry();

        for (const reserved of [
            "var",
            "preserve",
            "sum",
            "count",
            "min",
            "max",
            "if",
            "==",
        ]) {
            expect(() => registry.register(reserved, () => 1)).toThrow(
                FunctionRegistryError,
            );
        }

        const asyncFn = (async () => 1) as unknown as () => Json;
        const asyncErr = captureError(() =>
            registry.register("asyncOp", asyncFn),
        );
        expect(asyncErr).toBeInstanceOf(FunctionRegistryError);
        expect((asyncErr as FunctionRegistryError).code).toBe(
            "E_ASYNC_FUNCTION",
        );

        registry.register("double", (n) => Number(n) * 2, { pure: true });
        const dupErr = captureError(() =>
            registry.register("double", (n) => Number(n) * 3),
        );
        expect(dupErr).toBeInstanceOf(FunctionRegistryError);
        expect((dupErr as FunctionRegistryError).code).toBe(
            "E_REGISTRY_DUPLICATE",
        );

        // extend() allows overriding parent entries without mutating parent
        const child = registry.extend();
        child.register("double", (n) => Number(n) * 3);
        expect(registry.get("double")?.fn(2)).toBe(4);
        expect(child.get("double")?.fn(2)).toBe(6);
        expect(child.names().has("double")).toBe(true);
    });

    it("exposes registered functions in both json-logic and fn evaluators with extra deps", () => {
        const functions = createFunctionRegistry();
        functions.register(
            "vatRate",
            (country, rates) => {
                const table = rates as Record<string, number>;
                const key = typeof country === "string" ? country : "";
                return table[key] ?? 0;
            },
            { pure: true, deps: ["$context.role"] },
        );

        const jl = createJsonLogicEvaluator({ functions });
        const fnEval = createFnEvaluator({ functions });
        const scope = makeScope();

        const jlExpr: Json = {
            vatRate: [{ var: "/country" }, { var: "$context.vatRates" }],
        };
        expect(jl.collectDeps(jlExpr)).toEqual([
            "$context.role",
            "/country",
            "$context.vatRates",
        ]);
        expect(jl.compile(jlExpr)(scope)).toBe(0.19);

        const fnExpr: Json = {
            name: "vatRate",
            args: [{ var: "/country" }, { var: "$context.vatRates" }],
        };
        expect(fnEval.collectDeps(fnExpr)).toEqual([
            "$context.role",
            "/country",
            "$context.vatRates",
        ]);
        expect(fnEval.compile(fnExpr)(scope)).toBe(0.19);
    });

    it("passes frozen argument copies and converts throws / thenables to W_FUNCTION_THREW", () => {
        const functions = createFunctionRegistry();
        functions.register("mutate", (obj) => {
            (obj as Record<string, unknown>)["city"] = "Hacked";
            return "ok";
        });
        functions.register("returnsThenable", () => {
            return Promise.resolve(42) as unknown as Json;
        });

        const fnEval = createFnEvaluator({ functions });
        const scope = makeScope();

        const mutateCompiled = fnEval.compile({
            name: "mutate",
            args: [{ var: "/billing" }],
        });
        const mutateErr = captureError(() => mutateCompiled(scope));
        expect(mutateErr).toBeInstanceOf(FunctionRuntimeError);
        expect((mutateErr as FunctionRuntimeError).code).toBe(
            "W_FUNCTION_THREW",
        );
        expect(
            (scope.values as { billing: { city: string } }).billing.city,
        ).toBe("Berlin");

        const thenableCompiled = fnEval.compile({
            name: "returnsThenable",
            args: [],
        });
        const thenableErr = captureError(() => thenableCompiled(scope));
        expect(thenableErr).toBeInstanceOf(FunctionRuntimeError);
        expect((thenableErr as FunctionRuntimeError).code).toBe(
            "W_FUNCTION_THREW",
        );
    });

    it("does not allow try to swallow EvalBudgetError or FunctionRuntimeError", () => {
        const functions = createFunctionRegistry();
        functions.register("boom", () => {
            throw new Error("boom");
        });
        const evaluator = createJsonLogicEvaluator({
            functions,
            evalSteps: 10,
        });
        const scope = makeScope({
            values: { nums: Array.from({ length: 50 }, () => 1) },
        });

        expect(() =>
            evaluator.compile({
                try: [{ sum: { var: "/nums[*]" } }, "bypassed"],
            })(scope),
        ).toThrow(EvalBudgetError);

        expect(() =>
            evaluator.compile({
                try: [{ boom: [] }, "swallowed"],
            })(scope),
        ).toThrow(FunctionRuntimeError);
    });

    it("enforces evalSteps on every and string iterators", () => {
        const evaluator = createJsonLogicEvaluator({ evalSteps: 10 });
        const scope = makeScope({
            values: {
                nums: Array.from({ length: 50 }, () => 1),
                longStr: "a".repeat(200),
            },
        });

        expect(() =>
            evaluator.compile({ every: [{ var: "/nums" }, true] })(scope),
        ).toThrow(EvalBudgetError);

        expect(() =>
            evaluator.compile({ all: [{ var: "/longStr" }, true] })(scope),
        ).toThrow(EvalBudgetError);
    });

    it("supports nested iterators, iterator-item var, missing/missing_some, and does not leak EvalScope via val", () => {
        const evaluator = createJsonLogicEvaluator();
        const scope = makeScope({
            values: {
                items: [{ qty: 2 }, { qty: 3 }],
                matrix: [
                    [1, 2],
                    [3, 4],
                ],
                a: 1,
                empty: "",
            },
            context: { mult: 10 },
        });

        // val at root must not leak EvalScope
        expect(evaluator.compile({ val: [] })(scope)).toBe(null);

        // iterator-item var resolution
        expect(
            evaluator.compile({
                map: [{ var: "/items" }, { var: "./qty" }],
            })(scope),
        ).toEqual([2, 3]);

        // nested iterators reading both element and outer $context
        expect(
            evaluator.compile({
                map: [
                    { var: "/matrix" },
                    {
                        map: [
                            { var: "." },
                            { "*": [{ var: "." }, { var: "$context.mult" }] },
                        ],
                    },
                ],
            })(scope),
        ).toEqual([
            [10, 20],
            [30, 40],
        ]);

        // missing & missing_some
        const missingExpr: Json = { missing: ["/a", "/empty", "/absent"] };
        expect(evaluator.collectDeps(missingExpr)).toEqual([
            "/a",
            "/empty",
            "/absent",
        ]);
        expect(evaluator.compile(missingExpr)(scope)).toEqual([
            "/empty",
            "/absent",
        ]);

        const missingSomeExpr: Json = {
            missing_some: [2, ["/a", "/empty", "/absent"]],
        };
        expect(evaluator.collectDeps(missingSomeExpr)).toEqual([
            "/a",
            "/empty",
            "/absent",
        ]);
        expect(evaluator.compile(missingSomeExpr)(scope)).toEqual([
            "/empty",
            "/absent",
        ]);
    });

    it("preserves plain object prototype when cloning JSON with an own __proto__ key", () => {
        const functions = createFunctionRegistry();
        let observedIsAdmin: unknown = "unset";
        functions.register("inspect", (obj) => {
            observedIsAdmin = (obj as { isAdmin?: unknown }).isAdmin;
            return Object.getPrototypeOf(obj) === Object.prototype;
        });
        const fnEval = createFnEvaluator({ functions });
        const malicious = JSON.parse('{"__proto__":{"isAdmin":true}}') as Json;
        const scope = makeScope({
            values: { payload: malicious },
        });
        const res = fnEval.compile({
            name: "inspect",
            args: [{ var: "/payload" }],
        })(scope);
        expect(res).toBe(true);
        expect(observedIsAdmin).toBeUndefined();
    });
});
