import type { FieldState } from "@formgraph/engine/core";
import type { CompiledNode, DataPath, Field } from "@formgraph/schema";

/**
 * Serializes a value to JSON and truncates to `maxLen` characters for diagnostic fallbacks.
 */
export function truncateJson(value: unknown, maxLen = 200): string {
    try {
        const json = JSON.stringify(value);
        if (json === undefined) return "undefined";
        return json.length > maxLen ? `${json.slice(0, maxLen)}…` : json;
    } catch {
        return String(value);
    }
}

/**
 * Formats a field's value for a read-only fallback display (`docs/design/11-rendering-and-adapters.md` §4.2).
 */
export function formatReadOnlyFallbackValue(
    state: FieldState,
    unsupportedText = "Not available on this device",
): string {
    const val = state.value;
    if (val === null || val === undefined || val === "") {
        return unsupportedText;
    }
    if (state.options && state.options.length > 0) {
        const match = state.options.find((opt) => Object.is(opt.value, val));
        if (match) return match.label;
    }
    if (
        typeof val === "string" ||
        typeof val === "number" ||
        typeof val === "boolean"
    ) {
        return String(val);
    }
    return unsupportedText;
}

/**
 * Builds an `aria-describedby` attribute string from active description/feedback IDs.
 */
export function describeBy(
    hasDescription: boolean,
    hasFeedback: boolean,
    ids: { readonly description: string; readonly feedback: string },
): string | undefined {
    const parts: string[] = [];
    if (hasDescription) parts.push(ids.description);
    if (hasFeedback) parts.push(ids.feedback);
    return parts.length > 0 ? parts.join(" ") : undefined;
}

/**
 * Detects whether the current runtime is a development build (`11 §6`).
 * Unknown environments default to `false` (production).
 */
export function isDevRuntime(): boolean {
    try {
        const g = globalThis as {
            __DEV__?: unknown;
            process?: { env?: { NODE_ENV?: string } };
        };
        if (g.__DEV__ === true) return true;
        if (g.process?.env?.NODE_ENV === "development") return true;
    } catch {
        // Unknown means production (§6).
    }
    return false;
}

/**
 * Emits `W_NO_RENDERER` synchronously on first fallback render for a given
 * `fieldType`, deduplicated per `warnedFieldTypes` set (safe in SSR).
 */
export function emitMissingRendererWarning(
    compiled: CompiledNode<Field>,
    dataPath: DataPath,
    warnedFieldTypes: Set<string>,
    onWarning?: (code: string, path: string) => void,
): void {
    const fieldType = compiled.fieldType ?? compiled.node.fieldType;
    if (!warnedFieldTypes.has(fieldType)) {
        warnedFieldTypes.add(fieldType);
        onWarning?.("W_NO_RENDERER", dataPath);
    }
}
