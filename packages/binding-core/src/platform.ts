import {
    createFormEngine,
    type CreateFormEngineOptions,
    type FormEngine,
    type SubmitResult,
} from "@formgraph/engine";
import { asSchemaPath, type DataPath } from "@formgraph/schema";

import { resolveDataPath } from "./paths.js";

const FOCUSABLE_REASONS = new Set<string>([
    "invalid",
    "errors",
    "external",
    "conflicts",
    "schema",
]);

function extractRowIndices(path: string): number[] {
    const out: number[] = [];
    for (const m of path.matchAll(/\[(\d+)\]/g)) {
        out.push(Number(m[1]));
    }
    return out;
}

async function focusFirstChild(
    engine: FormEngine,
    containerPath: DataPath,
    containerSchemaPath: string,
    rowIndices: readonly number[],
): Promise<boolean> {
    const live =
        engine.resolveNode(containerPath) ??
        engine.graph.getNode(asSchemaPath(containerSchemaPath));
    if (!live) return false;

    if (live.kind === "array") {
        const rows = engine.array(containerPath).get().rows;
        for (const row of rows) {
            const nextIndices = [...rowIndices, row.index];
            for (const childSp of live.children) {
                const childDp = resolveDataPath(childSp, nextIndices);
                if (
                    await focusDescendant(engine, childDp, childSp, nextIndices)
                ) {
                    return true;
                }
            }
        }
        return false;
    }

    const childPaths =
        live.kind === "dynamic-group"
            ? engine.dynamicGroup(containerPath).state.get().rootChildPaths
            : live.children;

    for (const childSp of childPaths) {
        const childDp = resolveDataPath(childSp, rowIndices);
        if (await focusDescendant(engine, childDp, childSp, rowIndices)) {
            return true;
        }
    }
    return false;
}

async function focusDescendant(
    engine: FormEngine,
    dp: DataPath,
    sp: string,
    rowIndices: readonly number[],
): Promise<boolean> {
    const child =
        engine.resolveNode(dp) ?? engine.graph.getNode(asSchemaPath(sp));
    if (!child) return false;

    if (child.kind === "field") {
        const state = engine.field(dp).get();
        if (!state.visible || state.disabled) return false;
        return engine.field(dp).focus();
    }
    if (
        child.kind === "group" ||
        child.kind === "dynamic-group" ||
        child.kind === "array"
    ) {
        if (child.isDataNode) {
            const scope = engine.scope(dp).get();
            if (!scope.visible || scope.disabled) return false;
        }
        if (await focusFirstChild(engine, dp, sp, rowIndices)) return true;
        if (!child.isDataNode) return false;
        return child.kind === "array"
            ? engine.array(dp).focus()
            : engine.scope(dp).focus();
    }
    return false;
}

/**
 * Creates the adapter default `onSubmitFailed` handler per `docs/design/11-rendering-and-adapters.md` §8.
 *
 * - For `errors`, `external`, `conflicts`, `schema` (and structured external
 *   validation errors returned as `{ status: "error", notices }`): focuses
 *   `engine.firstInvalid()` — the field itself, or for a group/array its first
 *   focusable child before falling back to the container's own element.
 * - For `gated`, `validating`, `assets-pending`, `load`, `transform`, `target`,
 *   `cancelled`, `timeout`, `reconcile-pending`, `x-*`: no-op.
 */
export function createDefaultOnSubmitFailed(
    getEngine: () => FormEngine | null,
): (result: SubmitResult) => void {
    return (result: SubmitResult) => {
        if (result.status === "ok") return;
        const reason =
            "reason" in result && typeof result.reason === "string"
                ? result.reason
                : result.status;
        const isExternalValidationError =
            result.status === "error" &&
            "notices" in result &&
            Array.isArray(result.notices) &&
            result.notices.length > 0;
        if (!isExternalValidationError && !FOCUSABLE_REASONS.has(reason)) {
            return;
        }

        const engine = getEngine();
        if (!engine) return;
        const first = engine.firstInvalid();
        if (!first) return;

        const schemaPath = first.replace(/\[\d+\]/g, "[*]");
        const rowIndices = extractRowIndices(first);
        const node =
            engine.resolveNode(first) ??
            engine.graph.getNode(asSchemaPath(schemaPath));
        if (node?.kind === "array") {
            void (async () => {
                if (
                    !(await focusFirstChild(
                        engine,
                        first,
                        schemaPath,
                        rowIndices,
                    ))
                ) {
                    await engine.array(first).focus();
                }
            })();
        } else if (node?.kind === "group" || node?.kind === "dynamic-group") {
            void (async () => {
                if (
                    !(await focusFirstChild(
                        engine,
                        first,
                        schemaPath,
                        rowIndices,
                    ))
                ) {
                    await engine.scope(first).focus();
                }
            })();
        } else {
            void engine.field(first).focus();
        }
    };
}

/**
 * Platform-agnostic convenience wrapper around `createFormEngine` that
 * installs the default `onSubmitFailed` handler unless overridden.
 * Platform bindings (such as `@formgraph/binding-web`) wrap this helper to
 * supply a platform-specific default `focusDriver`.
 */
export function createAdapterFormEngine(
    options: CreateFormEngineOptions,
): FormEngine {
    let engineRef: FormEngine | null = null;
    const merged = {
        ...options,
        onSubmitFailed:
            options.onSubmitFailed ??
            createDefaultOnSubmitFailed(() => engineRef),
    };
    const engine = createFormEngine(
        merged as Parameters<typeof createFormEngine>[0],
    ) as unknown as FormEngine;
    engineRef = engine;
    return engine;
}
