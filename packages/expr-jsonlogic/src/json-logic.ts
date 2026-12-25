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
    readonly defaultExpr: Json | undefined;
}

interface ParsedMissingEntry {
    readonly rawPath: string;
    readonly parsed: ParsedPathRef;
}

function parseMissingPaths(
    raw: unknown,
    cache?: Map<string, ParsedPathRef>,
): ParsedMissingEntry[] {
    const list = Array.isArray(raw) ? raw : [raw];
    return list.map((item) => {
        if (typeof item !== "string") {
            throw new DynamicPathError(`'missing' path must be a string.`);
        }
        return { rawPath: item, parsed: cachedParsePath(item, cache) };
    });
}

function cachedParsePath(
    rawPath: string,
    cache?: Map<string, ParsedPathRef>,
): ParsedPathRef {
    const hit = cache?.get(rawPath);
    if (hit) {
        return hit;
    }
    const parsed = parseVarPath(rawPath);
    cache?.set(rawPath, parsed);
    return parsed;
}

function parseVarArg(
    raw: unknown,
    cache?: Map<string, ParsedPathRef>,
): ParsedVarSpec {
    const isArr = Array.isArray(raw);
    const first = isArr
        ? raw.length >= 1 && raw.length <= 2
            ? raw[0]
            : null
        : raw;
    if (typeof first !== "string") {
        throw new DynamicPathError(
            `'var' expects PathRef or [PathRef, default].`,
        );
    }
    const hasDefault = isArr && raw.length === 2;
    return {
        rawPath: first,
        parsed: cachedParsePath(first, cache),
        hasDefault,
        defaultExpr: hasDefault ? (raw[1] as Json) : undefined,
    };
}

function evalAggregateInput(
    raw: unknown,
    context: unknown,
    above: unknown[],
    engine: BudgetedLogicEngine,
): unknown[] {
    const isArr = Array.isArray(raw);
    const v = isArr
        ? raw.map((item) => engine.run(item, context, { above }))
        : engine.run(raw, context, { above });
    if (Array.isArray(v)) {
        return isArr && v.length === 1 && Array.isArray(v[0])
            ? (v[0] as unknown[])
            : v;
    }
    return v == null ? [] : [v];
}

const ITER_OPS = new Set([
    "map",
    "filter",
    "reduce",
    "all",
    "some",
    "none",
    "every",
]);

class BudgetedLogicEngine extends LogicEngine {
    private steps = 0;
    private depth = 0;
    private readonly budget: number;
    private activeScope: EvalScope | undefined;

    constructor(
        budget: number,
        functions?: FunctionRegistry,
        pathCache?: Map<string, ParsedPathRef>,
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
                const spec = parseVarArg(raw, pathCache);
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
            raw: unknown,
            context: unknown,
            above: unknown[],
        ): [string[], number] => {
            const scope = this.getScope();
            const inIter = above.length > 0;
            const missing: string[] = [];
            let present = 0;
            for (const entry of parseMissingPaths(raw, pathCache)) {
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
            (raw, context, above) => checkMissing(raw, context, above)[0],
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
                const [missing, present] = checkMissing(raw[1], context, above);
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

        // Internal wrapper used by short-circuit iterators so each executed
        // iteration charges a step via `_parse` even when the predicate is a literal.
        addLazy("\0step", (raw, context, above, engine) =>
            engine.run(raw, context, { above }),
        );

        // Wrap full-traversal iterators to charge `arr.length` steps, and
        // short-circuit predicates to charge only executed iterations (05 §4).
        for (const iterOp of ITER_OPS) {
            const orig = this.methods[iterOp];
            if (!orig) {
                continue;
            }
            const origMethod = typeof orig === "function" ? orig : orig.method;
            const full =
                iterOp === "map" || iterOp === "filter" || iterOp === "reduce";
            addLazy(iterOp, (raw, context, above, engine) => {
                if (Array.isArray(raw) && raw.length >= (full ? 1 : 2)) {
                    const arr = engine.run(raw[0], context, { above });
                    const rest = raw.slice(1);
                    if (full) {
                        if (Array.isArray(arr) || typeof arr === "string") {
                            this.consumeSteps(arr.length);
                        }
                    } else {
                        rest[0] = { "\0step": rest[0] };
                    }
                    return origMethod(
                        [{ preserve: arr }, ...rest],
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
            throw new Error("Missing EvalScope.");
        }
        return this.activeScope;
    }

    runWithScope(expr: unknown, scope: EvalScope): unknown {
        const prev = this.activeScope;
        if (this.depth++ === 0) {
            this.steps = 0;
        }
        this.activeScope = scope;
        try {
            return this.run(expr, null, { above: [] });
        } finally {
            this.depth--;
            this.activeScope = prev;
        }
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

type IterBinding = readonly [boolean, string | null]; // [isReduce, basePath]

function formatPathSuffix(
    leadingWildcards: number,
    segments: ParsedPathRef["segments"],
): string {
    return (
        "[*]".repeat(leadingWildcards) +
        segments.map((s) => `.${s.key}${"[*]".repeat(s.wildcards)}`).join("")
    );
}

function resolveDepPath(
    parsed: ParsedPathRef,
    rawPath: string,
    iter: IterBinding | null,
): string | null {
    if (
        !iter ||
        (parsed.kind !== "self" &&
            parsed.kind !== "row" &&
            !(parsed.kind === "relative" && parsed.upLevels === 0))
    ) {
        return rawPath;
    }
    const [isReduce, base] = iter;
    if (base === null) {
        return null;
    }
    if (!isReduce) {
        return (
            base + formatPathSuffix(parsed.leadingWildcards, parsed.segments)
        );
    }
    const head = parsed.segments[0];
    if (!head) {
        return base + "[*]".repeat(parsed.leadingWildcards);
    }
    return head.key === "current"
        ? base +
              "[*]".repeat(head.wildcards) +
              formatPathSuffix(0, parsed.segments.slice(1))
        : null;
}

function inferIterSourceBase(
    node: unknown,
    iter: IterBinding | null,
): string | null {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
        return null;
    }
    const keys = Object.keys(node);
    if (keys.length !== 1) {
        return null;
    }
    const op = keys[0]!;
    const arg = (node as Record<string, unknown>)[op];
    if (op === "var") {
        const spec = parseVarArg(arg);
        const resolved = resolveDepPath(spec.parsed, spec.rawPath, iter);
        return resolved === null ? null : `${resolved}[*]`;
    }
    return op === "filter" && Array.isArray(arg) && arg.length >= 1
        ? inferIterSourceBase(arg[0], iter)
        : null;
}

function analyzeExpression(
    expr: Json,
    functions: FunctionRegistry | undefined,
    depsOut: Set<string>,
    pathCache?: Map<string, ParsedPathRef>,
): void {
    const walk = (node: unknown, iterBinding: IterBinding | null): void => {
        if (Array.isArray(node)) {
            for (const item of node) {
                walk(item, iterBinding);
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
            throw new Error(`Multiple operator keys: ${keys.join(", ")}.`);
        }
        const op = keys[0]!;
        const arg = record[op];

        if (op === "preserve") {
            return;
        }

        if (op === "var") {
            const spec = parseVarArg(arg, pathCache);
            const dep = resolveDepPath(spec.parsed, spec.rawPath, iterBinding);
            if (dep !== null) {
                depsOut.add(dep);
            }
            if (spec.hasDefault) {
                walk(spec.defaultExpr, iterBinding);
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
                walk(arg[0], iterBinding);
                pathsRaw = arg[1];
            }
            for (const entry of parseMissingPaths(pathsRaw, pathCache)) {
                const dep = resolveDepPath(
                    entry.parsed,
                    entry.rawPath,
                    iterBinding,
                );
                if (dep !== null) {
                    depsOut.add(dep);
                }
            }
            return;
        }

        if (ITER_OPS.has(op) && Array.isArray(arg) && arg.length >= 2) {
            walk(arg[0], iterBinding);
            walk(arg[1], [
                op === "reduce",
                inferIterSourceBase(arg[0], iterBinding),
            ]);
            for (let i = 2; i < arg.length; i++) {
                walk(arg[i], iterBinding);
            }
            return;
        }

        if (RESERVED_OPERATOR_NAMES.has(op)) {
            walk(arg, iterBinding);
            return;
        }

        const fnEntry = functions?.get(op);
        if (fnEntry) {
            for (const dep of fnEntry.deps) {
                depsOut.add(dep);
            }
            walk(arg, iterBinding);
            return;
        }

        throw new Error(`Unknown operator '${op}'.`);
    };

    walk(expr, null);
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
            const pathCache = new Map<string, ParsedPathRef>();
            analyzeExpression(expr, functions, new Set(), pathCache);
            const engine = new BudgetedLogicEngine(
                budget,
                functions,
                pathCache,
            );
            return (scope: EvalScope): Json =>
                (engine.runWithScope(expr, scope) ?? null) as Json;
        },
    };
}
