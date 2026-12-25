// Built-in `fn` evaluator: `{ lang: "fn", expr: { name, args } }` (docs/design/05 §2, §5).

import type { CompiledExpr, Evaluator, Json } from "@formgraph/contract";
import {
    createJsonLogicEvaluator,
    FunctionRegistryError,
    invokeRegisteredFunction,
    type FunctionRegistry,
} from "@formgraph/expr-jsonlogic";

export interface FnEvaluatorOptions {
    /** Function registry to resolve `expr.name`. */
    readonly functions: FunctionRegistry;
    /**
     * Evaluator used for each entry in `expr.args`.
     * Defaults to `createJsonLogicEvaluator({ functions, evalSteps })`.
     */
    readonly argEvaluator?: Evaluator;
    /** Deterministic step budget for the default JSON Logic arg evaluator (default 10,000). */
    readonly evalSteps?: number;
}

interface ParsedFnExpr {
    readonly name: string;
    readonly args: readonly Json[];
}

function parseFnExpr(expr: Json): ParsedFnExpr {
    const rec =
        expr && typeof expr === "object" && !Array.isArray(expr)
            ? (expr as Record<string, unknown>)
            : null;
    const name = rec?.["name"];
    const args = rec?.["args"];
    if (
        typeof name !== "string" ||
        !name ||
        (args !== undefined && !Array.isArray(args))
    ) {
        throw new Error(
            `'fn' expression must be { name: string, args?: Json[] }.`,
        );
    }
    return { name, args: (args ?? []) as Json[] };
}

/**
 * Create the built-in `fn` Evaluator (docs/design/05 §2).
 * Evaluates each entry in `expr.args` via `argEvaluator` (defaulting to the
 * built-in JSON Logic evaluator under a shared step budget) and invokes the
 * registered synchronous function with deep-frozen arguments.
 */
export function createFnEvaluator(options: FnEvaluatorOptions): Evaluator {
    const { functions, argEvaluator } = options;

    if (argEvaluator) {
        return {
            id: "fn",
            collectDeps(expr: Json): string[] {
                const parsed = parseFnExpr(expr);
                const deps = new Set<string>(
                    functions.get(parsed.name)?.deps ?? [],
                );
                for (const arg of parsed.args) {
                    for (const dep of argEvaluator.collectDeps(arg)) {
                        deps.add(dep);
                    }
                }
                return [...deps];
            },
            compile(expr: Json): CompiledExpr {
                const parsed = parseFnExpr(expr);
                const entry = functions.get(parsed.name);
                if (!entry) {
                    throw new FunctionRegistryError(
                        "E_UNKNOWN_REGISTRY_ID",
                        parsed.name,
                        `Unknown registered function '${parsed.name}'.`,
                    );
                }
                const compiledArgs = parsed.args.map((arg) =>
                    argEvaluator.compile(arg),
                );
                return (scope) => {
                    const evalArgs = compiledArgs.map(
                        (fn) => fn(scope) as Json,
                    );
                    return invokeRegisteredFunction(entry, evalArgs, scope);
                };
            },
        };
    }

    const jl = createJsonLogicEvaluator({
        functions,
        ...(options.evalSteps !== undefined
            ? { evalSteps: options.evalSteps }
            : {}),
    });

    return {
        id: "fn",
        collectDeps(expr: Json): string[] {
            const parsed = parseFnExpr(expr);
            if (functions.has(parsed.name)) {
                return jl.collectDeps({ [parsed.name]: [...parsed.args] });
            }
            const deps = new Set<string>();
            for (const arg of parsed.args) {
                for (const dep of jl.collectDeps(arg)) {
                    deps.add(dep);
                }
            }
            return [...deps];
        },
        compile(expr: Json): CompiledExpr {
            const parsed = parseFnExpr(expr);
            if (!functions.has(parsed.name)) {
                throw new FunctionRegistryError(
                    "E_UNKNOWN_REGISTRY_ID",
                    parsed.name,
                    `Unknown registered function '${parsed.name}'.`,
                );
            }
            return jl.compile({ [parsed.name]: [...parsed.args] });
        },
    };
}
