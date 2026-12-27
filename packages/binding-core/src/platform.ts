import {
    createFormEngine,
    type CreateFormEngineOptions,
    type FormEngine,
    type SubmitResult,
} from "@formgraph/engine";
import { asSchemaPath } from "@formgraph/schema";

const FOCUSABLE_REASONS = new Set<string>([
    "invalid",
    "errors",
    "external",
    "conflicts",
    "schema",
]);

/**
 * Creates the adapter default `onSubmitFailed` handler per `docs/design/11-rendering-and-adapters.md` §8.
 *
 * - For `errors`, `external`, `conflicts`, `schema`: focuses `engine.firstInvalid()`.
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
        if (!FOCUSABLE_REASONS.has(reason)) return;

        const engine = getEngine();
        if (!engine) return;
        const first = engine.firstInvalid();
        if (!first) return;

        const node = engine.graph.getNode(
            asSchemaPath(first.replace(/\[\d+\]/g, "[*]")),
        );
        if (node?.kind === "array") {
            void engine.array(first).focus();
        } else if (node?.kind === "group" || node?.kind === "dynamic-group") {
            void engine.scope(first).focus();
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
