// Synchronous, pure JSON Logic evaluator built on json-logic-engine's
// interpreter (`run()`, zero `new Function`), with exact static dependency
// inference, step budgeting, custom aggregates, and registered functions
// (docs/design/05, 07 §3.2).

import {
    DEFAULT_LIMITS,
    type CompiledExpr,
    type EvalScope,
    type Evaluator,
    type Json,
    type ParsedPathRef,
} from "@formgraph/contract";
import { LogicEngine } from "json-logic-engine";

import {
    DynamicPathError,
    EvalBudgetError,
    FunctionRuntimeError,
} from "./errors.js";
import {
    invokeRegisteredFunction,
    RESERVED_OPERATOR_NAMES,
    type FunctionRegistry,
} from "./functions.js";
import { parseVarPath, resolveParsedVar } from "./path-resolve.js";

export interface JsonLogicEvaluatorOptions {
    /** Optional function registry whose functions are exposed as operators. */
    readonly functions?: FunctionRegistry;
    /** Deterministic step budget per evaluation (`limits.evalSteps`, default 10,000). */
    readonly evalSteps?: number;
}

interface ParsedVarSpec {
    readonly rawPath: string;
    readonly parsed: ParsedPathRef;
    readonly hasDefault: boolean;
    readonly defaultExpr?: Json;
}

interface ParsedMissingEntry {
    readonly rawPath: string;
    readonly parsed: ParsedPathRef;
}

function parseMissingPaths(raw: unknown): ParsedMissingEntry[] {
    const list = Array.isArray(raw) ? raw : [raw];
    return list.map((item) => {
        if (typeof item !== "string") {
            throw new DynamicPathError(
                `'missing' paths must be literal PathRef strings.`,
            );
        }
        return { rawPath: item, parsed: parseVarPath(item) };
    });
}

function parseVarArg(raw: unknown): ParsedVarSpec {
    if (typeof raw === "string") {
        return {
            rawPath: raw,
            parsed: parseVarPath(raw),
            hasDefault: false,
        };
    }
    if (Array.isArray(raw) && raw.length >= 1 && raw.length <= 2) {
        const first = raw[0];
        if (typeof first !== "string") {
            throw new DynamicPathError(`'var' path must be a literal string.`);
        }
        return {
            rawPath: first,
            parsed: parseVarPath(first),
            hasDefault: raw.length === 2,
            ...(raw.length === 2 ? { defaultExpr: raw[1] as Json } : {}),
        };
    }
    throw new DynamicPathError(
        `'var' expects a PathRef string or [PathRef, default].`,
    );
}

function evalAggregateInput(
    raw: unknown,
    context: unknown,
    above: unknown[],
    engine: BudgetedLogicEngine,
): unknown[] {
    if (Array.isArray(raw)) {
        const v = raw.map((item) => engine.run(item, context, { above }));
        return v.length === 1 && Array.isArray(v[0]) ? (v[0] as unknown[]) : v;
    }
    const v = engine.run(raw, context, { above });
    return Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
}

class BudgetedLogicEngine extends LogicEngine {
    private steps = 0;
    private readonly budget: number;
    private activeScope: EvalScope | undefined;

    constructor(
        budget: number,
        functions?: FunctionRegistry,
        parsedVars?: ReadonlyMap<unknown, ParsedVarSpec>,
        parsedMissing?: ReadonlyMap<unknown, ParsedMissingEntry[]>,
    ) {
        super(undefined, {
            disableInline: true,
            disableInterpretedOptimization: true,
        });
        this.budget = budget;

        const addLazy = (
            name: string,
            method: (
                raw: unknown,
                context: unknown,
                above: unknown[],
                engine: LogicEngine,
            ) => unknown,
            deterministic?: boolean,
        ): void => {
            this.addMethod(
                name,
                { lazy: true, method },
                deterministic === undefined ? undefined : { deterministic },
            );
        };

        addLazy("preserve", (raw) => raw, true);

        // Fail-closed `try`: never swallow budget exhaustion or function throws.
        addLazy("try", (raw, context, above, engine) => {
            const list = Array.isArray(raw) ? raw : [raw];
            let lastErr: unknown;
            for (const item of list) {
                try {
                    return engine.run(item, context, { above });
                } catch (err) {
                    if (
                        err instanceof EvalBudgetError ||
                        err instanceof FunctionRuntimeError
                    ) {
                        throw err;
                    }
                    lastErr = err;
                }
            }
            throw lastErr;
        });

        addLazy(
            "var",
            (raw, context, above, engine) => {
                const spec = parsedVars?.get(raw) ?? parseVarArg(raw);
                const value = resolveParsedVar(
                    spec.parsed,
                    this.getScope(),
                    above.length > 0,
                    context,
                );
                if (value === undefined && spec.hasDefault) {
                    return engine.run(spec.defaultExpr, context, { above });
                }
                return value === undefined ? null : value;
            },
            false,
        );

        const checkMissing = (
            entries: readonly ParsedMissingEntry[],
            context: unknown,
            above: unknown[],
        ): [string[], number] => {
            const scope = this.getScope();
            const inIter = above.length > 0;
            const missing: string[] = [];
            let present = 0;
            for (const entry of entries) {
                const val = resolveParsedVar(
                    entry.parsed,
                    scope,
                    inIter,
                    context,
                );
                if (val === undefined || val === null || val === "") {
                    missing.push(entry.rawPath);
                } else {
                    present += 1;
                }
            }
            return [missing, present];
        };

        addLazy(
            "missing",
            (raw, context, above) =>
                checkMissing(
                    parsedMissing?.get(raw) ?? parseMissingPaths(raw),
                    context,
                    above,
                )[0],
            false,
        );

        addLazy(
            "missing_some",
            (raw, context, above, engine) => {
                if (!Array.isArray(raw) || raw.length < 2) {
                    return [];
                }
                const minRequired = Number(
                    engine.run(raw[0], context, { above }),
                );
                const [missing, present] = checkMissing(
                    parsedMissing?.get(raw[1]) ?? parseMissingPaths(raw[1]),
                    context,
                    above,
                );
                return present >= minRequired ? [] : missing;
            },
            false,
        );

        const addAgg = (
            name: string,
            reduce: (items: unknown[]) => unknown,
        ): void => {
            addLazy(
                name,
                (raw, context, above) => {
                    const items = evalAggregateInput(raw, context, above, this);
                    this.consumeSteps(items.length);
                    return reduce(items);
                },
                true,
            );
        };

        addAgg("sum", (items) => {
            let total = 0;
            for (const item of items) {
                if (typeof item === "number" && !Number.isNaN(item)) {
                    total += item;
                }
            }
            return total;
        });

        addAgg("count", (items) => items.length);

        for (const isMax of [false, true]) {
            addAgg(isMax ? "max" : "min", (items) => {
                let best: number | null = null;
                for (const item of items) {
                    if (
                        typeof item === "number" &&
                        !Number.isNaN(item) &&
                        (best === null || (isMax ? item > best : item < best))
                    ) {
                        best = item;
                    }
                }
                return best;
            });
        }

        // Wrap array iterators so each iteration charges a step even when the
        // inner expression is a literal (05 §4).
        for (const iterOp of [
            "map",
            "filter",
            "reduce",
            "all",
            "some",
            "none",
            "every",
        ] as const) {
            const orig = this.methods[iterOp];
            if (!orig) {
                continue;
            }
            const origMethod = typeof orig === "function" ? orig : orig.method;
            addLazy(iterOp, (raw, context, above, engine) => {
                if (Array.isArray(raw) && raw.length >= 1) {
                    const arr = engine.run(raw[0], context, { above });
                    if (Array.isArray(arr) || typeof arr === "string") {
                        this.consumeSteps(arr.length);
                    }
                    return origMethod(
                        [{ preserve: arr }, ...raw.slice(1)],
                        context,
                        above,
                        engine,
                    );
                }
                return origMethod(raw, context, above, engine);
            });
        }

        if (functions) {
            for (const name of functions.names()) {
                const entry = functions.get(name);
                if (!entry) {
                    continue;
                }
                this.addMethod(
                    name,
                    (args: unknown) => {
                        const argList = Array.isArray(args)
                            ? (args as Json[])
                            : ([args] as Json[]);
                        return invokeRegisteredFunction(
                            entry,
                            argList,
                            this.getScope(),
                        );
                    },
                    { deterministic: entry.pure },
                );
            }
        }
    }

    private getScope(): EvalScope {
        if (!this.activeScope) {
            throw new Error(
                "Missing EvalScope in JSON Logic evaluation context.",
            );
        }
        return this.activeScope;
    }

    runWithScope(expr: unknown, scope: EvalScope): unknown {
        const prev = this.activeScope;
        this.activeScope = scope;
        try {
            return this.run(expr, null, { above: [] });
        } finally {
            this.activeScope = prev;
        }
    }

    resetSteps(): void {
        this.steps = 0;
    }

    consumeSteps(count: number): void {
        if (count <= 0) {
            return;
        }
        this.steps += count;
        if (this.steps > this.budget) {
            throw new EvalBudgetError(this.budget);
        }
    }

    override _parse(
        logic: unknown,
        context: unknown,
        above: unknown[],
        func: string,
        length: number,
    ): { result: unknown; func: string } {
        this.consumeSteps(1);
        return super._parse(logic, context, above, func, length);
    }
}

function analyzeExpression(
    expr: Json,
    functions: FunctionRegistry | undefined,
    depsOut: Set<string>,
    parsedVarsOut?: Map<unknown, ParsedVarSpec>,
    parsedMissingOut?: Map<unknown, ParsedMissingEntry[]>,
): void {
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
            for (const item of node) {
                walk(item);
            }
            return;
        }
        if (node === null || typeof node !== "object") {
            return;
        }
        const record = node as Record<string, unknown>;
        const keys = Object.keys(record);
        if (keys.length === 0) {
            return;
        }
        if (keys.length > 1) {
            throw new Error(
                `Multiple operator keys (${keys.join(", ")}); wrap literal objects in 'preserve'.`,
            );
        }
        const op = keys[0]!;
        const arg = record[op];

        if (op === "preserve") {
            return;
        }

        if (op === "var") {
            const spec = parseVarArg(arg);
            depsOut.add(spec.rawPath);
            parsedVarsOut?.set(arg, spec);
            if (spec.hasDefault) {
                walk(spec.defaultExpr);
            }
            return;
        }

        if (op === "missing" || op === "missing_some") {
            let pathsRaw = arg;
            if (op === "missing_some") {
                if (!Array.isArray(arg) || arg.length < 2) {
                    throw new DynamicPathError(
                        `'missing_some' requires [min, paths].`,
                    );
                }
                walk(arg[0]);
                pathsRaw = arg[1];
            }
            const entries = parseMissingPaths(pathsRaw);
            for (const entry of entries) {
                depsOut.add(entry.rawPath);
            }
            parsedMissingOut?.set(pathsRaw, entries);
            return;
        }

        if (RESERVED_OPERATOR_NAMES.has(op)) {
            walk(arg);
            return;
        }

        const fnEntry = functions?.get(op);
        if (fnEntry) {
            for (const dep of fnEntry.deps) {
                depsOut.add(dep);
            }
            walk(arg);
            return;
        }

        throw new Error(`Unknown JSON Logic operator '${op}'.`);
    };

    walk(expr);
}

/**
 * Create the built-in `json-logic` Evaluator (docs/design/05 §2).
 * Uses `json-logic-engine`'s synchronous interpreter (`run()`, zero `new Function`),
 * exact static `collectDeps`, step budget (`evalSteps`), custom aggregates, and
 * registered functions.
 */
export function createJsonLogicEvaluator(
    options?: JsonLogicEvaluatorOptions,
): Evaluator {
    const functions = options?.functions;
    const budget = options?.evalSteps ?? DEFAULT_LIMITS.evalSteps;

    return {
        id: "json-logic",
        collectDeps(expr: Json): string[] {
            const deps = new Set<string>();
            analyzeExpression(expr, functions, deps);
            return [...deps];
        },
        compile(expr: Json): CompiledExpr {
            const deps = new Set<string>();
            const parsedVars = new Map<unknown, ParsedVarSpec>();
            const parsedMissing = new Map<unknown, ParsedMissingEntry[]>();
            analyzeExpression(expr, functions, deps, parsedVars, parsedMissing);

            const engine = new BudgetedLogicEngine(
                budget,
                functions,
                parsedVars,
                parsedMissing,
            );

            return (scope: EvalScope): Json => {
                engine.resetSteps();
                const result = engine.runWithScope(expr, scope);
                return (result === undefined ? null : result) as Json;
            };
        },
    };
}
