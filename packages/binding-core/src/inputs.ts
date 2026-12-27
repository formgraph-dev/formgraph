export type ParsedNumberInput =
    | { readonly kind: "empty" }
    | { readonly kind: "valid"; readonly value: number }
    | { readonly kind: "invalid"; readonly message: string };

/**
 * Parses raw text from a text-backed numeric input (Web `<input type="text">`,
 * React Native `TextInput`, TUI, etc.) into empty, valid number, or an input
 * validation message.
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
