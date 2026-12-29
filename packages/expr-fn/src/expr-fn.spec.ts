import {
    asDataPath,
    type EvalScope,
    type Evaluator,
    type Json,
} from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    createFnEvaluator,
    createFunctionRegistry,
    EvalBudgetError,
    FunctionRegistryError,
    FunctionRuntimeError,
} from "./index.js";

function makeScope(overrides: Partial<EvalScope> = {}): EvalScope {
    return {
        values: {
            country: "DE",
            billing: { city: "Berlin" },
            nums: Array.from({ length: 50 }, () => 1),
        },
        scopePath: asDataPath(""),
        context: {
            vatRates: { DE: 0.19, US: 0.08 },
        },
        meta: {
            dirty: () => false,
            touched: () => false,
            visible: () => true,
        },
        ...overrides,
    };
}

function captureError(fn: () => unknown): unknown {
    try {
        fn();
        return undefined;
    } catch (err) {
        return err;
    }
}

describe("createFnEvaluator", () => {
    it("evaluates JSON Logic args, includes extra function deps, and invokes the registered function", () => {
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

        const fnEval = createFnEvaluator({ functions });
        const scope = makeScope();
        const expr: Json = {
            name: "vatRate",
            args: [{ var: "/country" }, { var: "$context.vatRates" }],
        };

        expect(fnEval.id).toBe("fn");
        expect(fnEval.collectDeps(expr)).toEqual([
            "$context.role",
            "/country",
            "$context.vatRates",
        ]);
        expect(fnEval.compile(expr)(scope)).toBe(0.19);
    });

    it("throws E_UNKNOWN_REGISTRY_ID when compiling an unregistered function and still collects arg deps", () => {
        const functions = createFunctionRegistry();
        const fnEval = createFnEvaluator({ functions });
        const expr: Json = {
            name: "missingFn",
            args: [{ var: "/country" }],
        };

        expect(fnEval.collectDeps(expr)).toEqual(["/country"]);

        const err = captureError(() => fnEval.compile(expr));
        expect(err).toBeInstanceOf(FunctionRegistryError);
        expect((err as FunctionRegistryError).code).toBe(
            "E_UNKNOWN_REGISTRY_ID",
        );
    });

    it("rejects malformed fn expressions", () => {
        const functions = createFunctionRegistry();
        const fnEval = createFnEvaluator({ functions });

        expect(() => fnEval.compile("not-an-object")).toThrow(
            "'fn' expression must be { name: string, args?: Json[] }.",
        );
        expect(() => fnEval.compile({ name: "" })).toThrow(
            "'fn' expression must be { name: string, args?: Json[] }.",
        );
        expect(() =>
            fnEval.compile({ name: "ok", args: "not-an-array" }),
        ).toThrow("'fn' expression must be { name: string, args?: Json[] }.");
    });

    it("passes deep-frozen arg copies and converts throws / thenables to W_FUNCTION_THREW", () => {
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

        const mutateErr = captureError(() =>
            fnEval.compile({
                name: "mutate",
                args: [{ var: "/billing" }],
            })(scope),
        );
        expect(mutateErr).toBeInstanceOf(FunctionRuntimeError);
        expect((mutateErr as FunctionRuntimeError).code).toBe(
            "W_FUNCTION_THREW",
        );
        expect(
            (scope.values as { billing: { city: string } }).billing.city,
        ).toBe("Berlin");

        const thenableErr = captureError(() =>
            fnEval.compile({
                name: "returnsThenable",
                args: [],
            })(scope),
        );
        expect(thenableErr).toBeInstanceOf(FunctionRuntimeError);
        expect((thenableErr as FunctionRuntimeError).code).toBe(
            "W_FUNCTION_THREW",
        );
    });

    it("enforces evalSteps across arg evaluation and function call", () => {
        const functions = createFunctionRegistry();
        functions.register("identity", (x) => x);

        const fnEval = createFnEvaluator({ functions, evalSteps: 10 });
        const scope = makeScope();

        expect(() =>
            fnEval.compile({
                name: "identity",
                args: [{ sum: { var: "/nums[*]" } }],
            })(scope),
        ).toThrow(EvalBudgetError);
    });

    it("supports a custom argEvaluator while preserving deps, frozen args, and W_FUNCTION_THREW", () => {
        const functions = createFunctionRegistry();
        functions.register(
            "greet",
            (name, suffix) =>
                `${typeof name === "string" ? name : ""}${typeof suffix === "string" ? suffix : ""}`,
            {
                pure: true,
                deps: ["$context.locale"],
            },
        );
        functions.register("mutate", (obj) => {
            (obj as Record<string, unknown>)["city"] = "Hacked";
            return "ok";
        });

        const customArgEvaluator: Evaluator = {
            id: "custom-arg",
            collectDeps(expr: Json): string[] {
                if (typeof expr === "string" && expr.startsWith("/")) {
                    return [expr];
                }
                return [];
            },
            compile(expr: Json) {
                if (expr === "/country") {
                    return (scope: EvalScope) =>
                        (scope.values as Record<string, Json>)["country"] ??
                        null;
                }
                if (expr === "/billing") {
                    return (scope: EvalScope) =>
                        (scope.values as Record<string, Json>)["billing"] ??
                        null;
                }
                return () => expr;
            },
        };

        const fnEval = createFnEvaluator({
            functions,
            argEvaluator: customArgEvaluator,
        });
        const scope = makeScope();

        const expr: Json = { name: "greet", args: ["/country", "!"] };
        expect(fnEval.collectDeps(expr)).toEqual([
            "$context.locale",
            "/country",
        ]);
        expect(fnEval.compile(expr)(scope)).toBe("DE!");

        const mutateErr = captureError(() =>
            fnEval.compile({ name: "mutate", args: ["/billing"] })(scope),
        );
        expect(mutateErr).toBeInstanceOf(FunctionRuntimeError);
        expect((mutateErr as FunctionRuntimeError).code).toBe(
            "W_FUNCTION_THREW",
        );
        expect(
            (scope.values as { billing: { city: string } }).billing.city,
        ).toBe("Berlin");
    });
});
