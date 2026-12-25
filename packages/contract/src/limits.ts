import { createDiagnostic, type Diagnostic, type Json } from "./diagnostics.js";
import {
    ALLOWABLE_REGISTRIES,
    DEFAULT_LIMITS,
    type AllowableRegistry,
    type DiagnosticPhase,
} from "./enums.js";
import type { SchemaPath } from "./paths.js";
import type { AllowList, Limits } from "./types.js";

/**
 * Maxima recorded on a CompiledSchema so `createFormEngine` can recheck
 * a precompiled contract against its own limits without recompiling (01 §7.4).
 */
export interface CompiledStats {
    readonly nodes: number;
    readonly exprDepth: number;
    readonly exprSize: number;
    readonly regexLength: number;
}

/**
 * Contract-referenced registry ids recorded on a CompiledSchema so
 * `createFormEngine` can recheck against its own `allow` policy (05 §4).
 */
export type CompiledRefs = Partial<
    Record<AllowableRegistry, readonly string[]>
>;

export interface ResolvedLimits {
    readonly contractBytes: number;
    readonly nodes: number;
    readonly exprDepth: number;
    readonly exprSize: number;
    readonly macroOutputNodes: number;
    readonly regexLength: number;
    readonly regexInputLength: number;
    readonly evalSteps: number;
    readonly effectDepth: number;
    readonly macroCallDepth: number;
    readonly tickSteps: number;
    readonly jsonDepth: number;
}

/**
 * Merge partial limits with DEFAULT_LIMITS.
 */
export function resolveLimits(limits?: Limits): ResolvedLimits {
    return {
        contractBytes: limits?.contractBytes ?? DEFAULT_LIMITS.contractBytes,
        nodes: limits?.nodes ?? DEFAULT_LIMITS.nodes,
        exprDepth: limits?.exprDepth ?? DEFAULT_LIMITS.exprDepth,
        exprSize: limits?.exprSize ?? DEFAULT_LIMITS.exprSize,
        macroOutputNodes:
            limits?.macroOutputNodes ?? DEFAULT_LIMITS.macroOutputNodes,
        regexLength: limits?.regexLength ?? DEFAULT_LIMITS.regexLength,
        regexInputLength:
            limits?.regexInputLength ?? DEFAULT_LIMITS.regexInputLength,
        evalSteps: limits?.evalSteps ?? DEFAULT_LIMITS.evalSteps,
        effectDepth: limits?.effectDepth ?? DEFAULT_LIMITS.effectDepth,
        macroCallDepth: limits?.macroCallDepth ?? DEFAULT_LIMITS.macroCallDepth,
        tickSteps: limits?.tickSteps ?? DEFAULT_LIMITS.tickSteps,
        jsonDepth: limits?.jsonDepth ?? DEFAULT_LIMITS.jsonDepth,
    };
}

/**
 * Check a single registry id reference against an AllowList (05 §4).
 * Returns an `E_NOT_ALLOWED` diagnostic if the registry kind is listed in `allow`
 * and does not include `id`.
 */
export function checkAllowId(
    kind: AllowableRegistry,
    id: string,
    allow: AllowList | undefined,
    phase: DiagnosticPhase,
    pointer: string,
    schemaPath?: SchemaPath,
): Diagnostic | null {
    const allowed = allow?.[kind];
    if (allowed === undefined) {
        return null;
    }
    if (allowed.includes(id)) {
        return null;
    }
    return createDiagnostic(
        "E_NOT_ALLOWED",
        phase,
        `${kind} id '${id}' is not allowed by the contract allow list.`,
        {
            location: {
                pointer,
                ...(schemaPath !== undefined ? { schemaPath } : {}),
            },
            detail: { kind, id },
        },
    );
}

/**
 * Recheck a CompiledSchema's recorded `stats` against `limits` (01 §7.4).
 * Used at `createFormEngine` (phase: `"call"`) or during compilation.
 */
export function checkCompiledLimits(
    stats: CompiledStats,
    limits?: Limits,
    phase: DiagnosticPhase = "call",
): Diagnostic[] {
    const resolved = resolveLimits(limits);
    const diagnostics: Diagnostic[] = [];

    const checks: ReadonlyArray<{
        readonly limit: keyof CompiledStats;
        readonly max: number;
        readonly actual: number;
    }> = [
        { limit: "nodes", max: resolved.nodes, actual: stats.nodes },
        {
            limit: "exprDepth",
            max: resolved.exprDepth,
            actual: stats.exprDepth,
        },
        { limit: "exprSize", max: resolved.exprSize, actual: stats.exprSize },
        {
            limit: "regexLength",
            max: resolved.regexLength,
            actual: stats.regexLength,
        },
    ];

    for (const check of checks) {
        if (check.actual > check.max) {
            diagnostics.push(
                createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    phase,
                    `Compiled contract '${check.limit}' (${String(check.actual)}) exceeds limit ${String(check.max)}.`,
                    {
                        location: { pointer: "" },
                        detail: {
                            limit: check.limit,
                            max: check.max,
                            actual: check.actual,
                        },
                    },
                ),
            );
        }
    }

    return diagnostics;
}

/**
 * Recheck a CompiledSchema's recorded `refs` against `allow` (05 §4).
 * Used at `createFormEngine` (phase: `"call"`).
 */
export function checkCompiledAllow(
    refs: CompiledRefs,
    allow?: AllowList,
    phase: DiagnosticPhase = "call",
): Diagnostic[] {
    if (!allow) {
        return [];
    }
    const diagnostics: Diagnostic[] = [];
    for (const kind of ALLOWABLE_REGISTRIES) {
        const ids = refs[kind];
        if (!ids || ids.length === 0) {
            continue;
        }
        const allowed = allow[kind];
        if (allowed === undefined) {
            continue;
        }
        const allowedSet = new Set(allowed);
        for (const id of ids) {
            if (!allowedSet.has(id)) {
                diagnostics.push(
                    createDiagnostic(
                        "E_NOT_ALLOWED",
                        phase,
                        `${kind} id '${id}' is not allowed by the engine allow list.`,
                        {
                            location: { pointer: "" },
                            detail: { kind, id },
                        },
                    ),
                );
            }
        }
    }
    return diagnostics;
}

export interface ExpressionStats {
    readonly depth: number;
    readonly size: number;
}

/**
 * Iteratively measure an expression's nesting depth and operator/operand count
 * for `limits.exprDepth` and `limits.exprSize` enforcement (01 §7.4).
 */
export function measureExpressionStats(expr: Json): ExpressionStats {
    let maxDepth = 0;
    let size = 0;
    const stack: Array<{ readonly value: Json; readonly depth: number }> = [
        { value: expr, depth: 1 },
    ];

    while (stack.length > 0) {
        const frame = stack.pop();
        if (!frame) {
            continue;
        }
        const { value, depth } = frame;
        if (depth > maxDepth) {
            maxDepth = depth;
        }

        if (value === null || typeof value !== "object") {
            size += 1;
            continue;
        }

        if (Array.isArray(value)) {
            if (value.length === 0) {
                size += 1;
            } else {
                for (let i = value.length - 1; i >= 0; i--) {
                    const item = value[i];
                    if (item !== undefined) {
                        stack.push({ value: item, depth: depth + 1 });
                    }
                }
            }
            continue;
        }

        const keys = Object.keys(value);
        if (keys.length === 0) {
            size += 1;
            continue;
        }
        // Each object key (operator / named arg) counts as an operator/node.
        size += keys.length;
        for (let i = keys.length - 1; i >= 0; i--) {
            const key = keys[i];
            if (key !== undefined) {
                const child = value[key];
                if (child !== undefined) {
                    stack.push({ value: child, depth: depth + 1 });
                }
            }
        }
    }

    return { depth: maxDepth, size };
}
