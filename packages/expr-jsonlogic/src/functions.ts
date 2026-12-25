// Synchronous function registry for `fn` expressions and JSON Logic custom
// operators (docs/design/05 §5, 08 §1).

import type { DataPath, EvalScope, Json } from "@formgraph/contract";
import { LogicEngine } from "json-logic-engine";

import {
    EvalBudgetError,
    FunctionRegistryError,
    FunctionRuntimeError,
} from "./errors.js";

export const RESERVED_OPERATOR_NAMES: ReadonlySet<string> = new Set<string>([
    ...Object.keys(new LogicEngine().methods),
    "var",
    "val",
    "preserve",
    "sum",
    "count",
    "min",
    "max",
]);

export type RegisteredFn = (...args: Json[]) => Json;

export interface FunctionOptions {
    /** Allows callers to memoize pure functions by their JSON arguments. */
    readonly pure?: boolean;
    /** Extra static PathRef dependencies (e.g. `["$context.locale"]`). */
    readonly deps?: readonly string[];
}

export interface RegisteredFunctionEntry {
    readonly name: string;
    readonly fn: RegisteredFn;
    readonly pure: boolean;
    readonly deps: readonly string[];
}

export interface FunctionRegistry {
    register(name: string, fn: RegisteredFn, opts?: FunctionOptions): this;
    get(name: string): RegisteredFunctionEntry | undefined;
    has(name: string): boolean;
    names(): ReadonlySet<string>;
    extend(): FunctionRegistry;
}

function isAsyncFunction(fn: unknown): boolean {
    return (
        typeof fn === "function" &&
        Object.prototype.toString.call(fn) === "[object AsyncFunction]"
    );
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
    return (
        value !== null &&
        (typeof value === "object" || typeof value === "function") &&
        typeof (value as { then?: unknown }).then === "function"
    );
}

function cloneAndFreeze<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return Object.freeze(value.map(cloneAndFreeze)) as unknown as T;
    }
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>)) {
        Object.defineProperty(copy, key, {
            value: cloneAndFreeze((value as Record<string, unknown>)[key]),
            enumerable: true,
            writable: true,
            configurable: true,
        });
    }
    return Object.freeze(copy) as T;
}

function freezeEvalScope(scope: EvalScope): EvalScope {
    const frozen: Record<string, unknown> = {
        values: cloneAndFreeze(scope.values),
        scopePath: scope.scopePath,
        context: cloneAndFreeze(scope.context),
        meta: Object.freeze({
            dirty: (p: DataPath) => scope.meta.dirty(p),
            touched: (p: DataPath) => scope.meta.touched(p),
            visible: (p: DataPath) => scope.meta.visible(p),
        }),
    };
    for (const key of ["row", "index", "option", "selected"] as const) {
        if (scope[key] !== undefined) {
            frozen[key] = cloneAndFreeze(scope[key]);
        }
    }
    return Object.freeze(frozen) as unknown as EvalScope;
}

class FunctionRegistryImpl implements FunctionRegistry {
    private readonly own = new Map<string, RegisteredFunctionEntry>();
    private readonly parent: FunctionRegistryImpl | undefined;

    constructor(parent?: FunctionRegistryImpl) {
        this.parent = parent;
    }

    register(name: string, fn: RegisteredFn, opts?: FunctionOptions): this {
        if (RESERVED_OPERATOR_NAMES.has(name)) {
            throw new FunctionRegistryError(
                "E_RESERVED_FUNCTION_NAME",
                name,
                `Reserved operator name '${name}'.`,
            );
        }
        if (isAsyncFunction(fn)) {
            throw new FunctionRegistryError(
                "E_ASYNC_FUNCTION",
                name,
                `Async function '${name}' disallowed.`,
            );
        }
        if (this.own.has(name)) {
            throw new FunctionRegistryError(
                "E_REGISTRY_DUPLICATE",
                name,
                `Duplicate function '${name}'.`,
            );
        }
        this.own.set(name, {
            name,
            fn,
            pure: opts?.pure ?? false,
            deps: Object.freeze([...(opts?.deps ?? [])]),
        });
        return this;
    }

    get(name: string): RegisteredFunctionEntry | undefined {
        return this.own.get(name) ?? this.parent?.get(name);
    }

    has(name: string): boolean {
        return this.own.has(name) || (this.parent?.has(name) ?? false);
    }

    names(): ReadonlySet<string> {
        return new Set([...(this.parent?.names() ?? []), ...this.own.keys()]);
    }

    extend(): FunctionRegistry {
        return new FunctionRegistryImpl(this);
    }
}

export function createFunctionRegistry(): FunctionRegistry {
    return new FunctionRegistryImpl();
}

/**
 * Invoke a registered synchronous function with deep-frozen arguments and a
 * read-only frozen scope copy. Rejects thenables and wraps synchronous throws
 * into `FunctionRuntimeError("W_FUNCTION_THREW")` (05 §4, §5.1).
 */
export function invokeRegisteredFunction(
    entry: RegisteredFunctionEntry,
    args: readonly Json[],
    scope: EvalScope,
): Json {
    const frozenArgs = args.map(cloneAndFreeze);
    const frozenScope = freezeEvalScope(scope);
    let result: unknown;
    try {
        result = entry.fn.apply(frozenScope, frozenArgs);
    } catch (err) {
        if (
            err instanceof EvalBudgetError ||
            err instanceof FunctionRuntimeError
        ) {
            throw err;
        }
        throw new FunctionRuntimeError(
            entry.name,
            `Function '${entry.name}' threw: ${err instanceof Error ? err.message : String(err)}`,
            { cause: err },
        );
    }
    if (isThenable(result)) {
        try {
            result.then(undefined, () => {
                // Observe rejections so returned rejected promises do not trigger unhandledRejection.
            });
        } catch {
            // Ignore synchronous throws from hostile thenable `.then` implementations.
        }
        throw new FunctionRuntimeError(
            entry.name,
            `Function '${entry.name}' returned a thenable.`,
        );
    }
    return (result === undefined ? null : result) as Json;
}
