// Platform-agnostic BCP 47 tag validation/normalization (10 §3.2) via `bcp-47`,
// and core `{name}` message syntax checking (10 §2.1).
// Never uses `Intl` so it works on ES2020 runtimes without Intl (D24).

import { parse as parseBcp47, stringify as stringifyBcp47 } from "bcp-47";

const ICU_ARGUMENT_KEYWORDS = new Set([
    "plural",
    "select",
    "selectordinal",
    "number",
    "date",
    "time",
]);

const SIMPLE_PLACEHOLDER_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isValidBcp47Tag(tag: string): boolean {
    if (tag.length === 0) {
        return false;
    }
    const parsed = parseBcp47(tag, { forgiving: false });
    return parsed !== undefined && parsed.type === "language";
}

/**
 * Normalizes BCP 47 tag casing: language lowercase, script TitleCase, region UPPERCASE,
 * variants/extensions lowercase (10 §3.2).
 */
export function normalizeBcp47Tag(tag: string): string {
    const parsed = parseBcp47(tag, { forgiving: false, normalize: true });
    if (parsed === undefined) {
        return tag;
    }
    return stringifyBcp47(parsed);
}

export type MessageCheckResult =
    | { readonly ok: true }
    | {
          readonly ok: false;
          readonly kind: "invalid" | "icu-required";
          readonly reason: string;
      };

/**
 * Core `{name}` syntax checker (10 §2.1).
 * Rejects malformed braces as `invalid` (`E_INVALID_MESSAGE`) and ICU constructs
 * (`plural`, `select`, `selectordinal`, `number`, `date`, `time`) as `icu-required` (`E_PLUGIN_MISSING`).
 */
export function checkCoreMessageSyntax(message: string): MessageCheckResult {
    let i = 0;
    while (i < message.length) {
        const ch = message.charAt(i);

        // Escaped literal braces: {{ or }}
        if (ch === "{" && message.charAt(i + 1) === "{") {
            i += 2;
            continue;
        }
        if (ch === "}" && message.charAt(i + 1) === "}") {
            i += 2;
            continue;
        }
        if (ch === "}") {
            return {
                ok: false,
                kind: "invalid",
                reason: `Unmatched closing brace '}' at index ${String(i)}.`,
            };
        }
        if (ch === "{") {
            const start = i;
            let depth = 1;
            i++;
            while (i < message.length && depth > 0) {
                const inner = message.charAt(i);
                if (inner === "{") {
                    depth++;
                } else if (inner === "}") {
                    depth--;
                }
                i++;
            }
            if (depth !== 0) {
                return {
                    ok: false,
                    kind: "invalid",
                    reason: `Unclosed opening brace '{' at index ${String(start)}.`,
                };
            }
            const body = message.slice(start + 1, i - 1).trim();
            if (body.length === 0) {
                return {
                    ok: false,
                    kind: "invalid",
                    reason: `Empty placeholder '{}' at index ${String(start)}.`,
                };
            }
            const commaIdx = body.indexOf(",");
            if (commaIdx !== -1) {
                const rest = body.slice(commaIdx + 1).trim();
                const typeMatch = /^([A-Za-z]+)/.exec(rest);
                const argType = typeMatch?.[1]?.toLowerCase() ?? "";
                if (ICU_ARGUMENT_KEYWORDS.has(argType)) {
                    return {
                        ok: false,
                        kind: "icu-required",
                        reason: `Message uses ICU '${argType}' syntax, which requires the '@formgraph/engine/icu' plugin.`,
                    };
                }
                return {
                    ok: false,
                    kind: "invalid",
                    reason: `Unsupported placeholder format '{${body}}' at index ${String(start)}.`,
                };
            }
            if (!SIMPLE_PLACEHOLDER_NAME.test(body)) {
                return {
                    ok: false,
                    kind: "invalid",
                    reason: `Invalid placeholder name '{${body}}' at index ${String(start)}.`,
                };
            }
            continue;
        }
        i++;
    }

    return { ok: true };
}
