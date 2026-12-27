import type { Field, Json } from "@formgraph/schema";

export type DateInputType = "date" | "time" | "datetime-local";

/**
 * Resolves the HTML `<input type>` for a temporal `Field` node, prioritizing
 * explicit `node.granularity` before falling back to `node.ui.variant`.
 */
export function resolveDateInputType(node: Field): DateInputType {
    const granularity = (node as { readonly granularity?: string }).granularity;
    const variant = (node.ui as { readonly variant?: string } | undefined)
        ?.variant;
    if (granularity === "date-time") return "datetime-local";
    if (granularity === "time") return "time";
    if (granularity === "date") return "date";
    if (variant === "datetime" || variant === "date-time") {
        return "datetime-local";
    }
    if (variant === "time") return "time";
    return "date";
}

export type ParsedNumberInput =
    | { readonly kind: "empty" }
    | { readonly kind: "valid"; readonly value: number }
    | { readonly kind: "invalid"; readonly message: string };

/**
 * Parses raw text from a web numeric `<input type="text">` into empty, valid
 * number, or an input validation message.
 */
export function parseNumberInput(
    text: string,
    isInteger = false,
): ParsedNumberInput {
    const trimmed = text.trim();
    if (trimmed === "") {
        return { kind: "empty" };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || (isInteger && !Number.isInteger(parsed))) {
        return {
            kind: "invalid",
            message: isInteger
                ? "Enter a valid whole number"
                : "Enter a valid number",
        };
    }
    return { kind: "valid", value: parsed };
}

/**
 * Sentinel DOM `<option value>` for the empty/placeholder option in `<select>`
 * so an option whose real value is `""` never collides with clearing the field.
 */
export const CLEAR_OPTION_TOKEN = "__fg_clear__";

/**
 * Encodes a field's selected value into an unambiguous `<select>` DOM token.
 */
export function encodeSelectOptionToken(
    value: Json | undefined,
    options: readonly { readonly value: Json }[],
): string {
    const idx = options.findIndex((opt) => Object.is(value, opt.value));
    return idx >= 0 ? String(idx) : CLEAR_OPTION_TOKEN;
}

/**
 * Decodes a `<select>` DOM token back to its typed option value or
 * `null` when the placeholder/clear option is selected.
 */
export function decodeSelectOptionToken(
    token: string,
    options: readonly { readonly value: Json }[],
):
    | { readonly matched: true; readonly value: Json | null }
    | { readonly matched: false } {
    if (token === CLEAR_OPTION_TOKEN) {
        return { matched: true, value: null };
    }
    if (!/^(?:0|[1-9]\d*)$/.test(token)) {
        return { matched: false };
    }
    const idx = Number(token);
    if (idx < options.length) {
        const opt = options[idx];
        if (opt) {
            return { matched: true, value: opt.value };
        }
    }
    return { matched: false };
}
