// Platform-agnostic BCP 47 tag validation/normalization (10 §3.2) via `bcp-47`,
// and core `{name}` message syntax checking (10 §2.1).
// Never uses `Intl` so it works on ESNext runtimes without Intl (D24).

import { parse as parseBcp47, stringify as stringifyBcp47 } from "bcp-47";

import type { FormSchema, Node, Text } from "./types.js";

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
                        reason: `Message uses ICU '${argType}' syntax, which requires the '@formgraph/engine/plugins/icu' plugin.`,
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

/**
 * Builds the deduplicated BCP 47 fallback chain for `locale` followed by
 * `fallbackLocales` (10 §3.2): drops one subtag at a time from `locale`
 * (`zh-Hant-TW` → `zh-Hant` → `zh`), then appends each fallback locale
 * (with its own subtag truncation chain) in order.
 */
export function getLocaleFallbackChain(
    locale: string,
    fallbackLocales?: readonly string[],
): string[] {
    const chain: string[] = [];
    const seen = new Set<string>();

    const pushChain = (raw: string): void => {
        let cur = isValidBcp47Tag(raw) ? normalizeBcp47Tag(raw) : raw;
        while (cur.length > 0) {
            if (!seen.has(cur)) {
                seen.add(cur);
                chain.push(cur);
            }
            const dash = cur.lastIndexOf("-");
            if (dash === -1) {
                break;
            }
            cur = cur.slice(0, dash);
            // Strip any trailing BCP 47 extension/private-use singleton (e.g. "en-x" -> "en").
            while (true) {
                const prevDash = cur.lastIndexOf("-");
                if (prevDash === -1) break;
                const lastSubtag = cur.slice(prevDash + 1);
                if (lastSubtag.length === 1) {
                    cur = cur.slice(0, prevDash);
                } else {
                    break;
                }
            }
        }
    };

    pushChain(locale);
    if (fallbackLocales) {
        for (const fb of fallbackLocales) {
            pushChain(fb);
        }
    }
    return chain;
}

export interface SchemaMessageEntry {
    readonly message: string;
    readonly pointer: string;
}

export interface CollectedSchemaMessages {
    readonly messages: readonly SchemaMessageEntry[];
    readonly referencedKeys: ReadonlySet<string>;
}

/**
 * Collects all schema/default/inline-bundle message templates and referenced
 * translation keys from a normalized `FormSchema` for formatter revalidation
 * (`10 §2.1`) and runtime `LocaleSource` bundle checks (`10 §3.4`).
 */
export function collectSchemaMessages(
    schema: FormSchema,
): CollectedSchemaMessages {
    const messages: SchemaMessageEntry[] = [];
    const referencedKeys = new Set<string>();

    const recordText = (text: Text | undefined, pointer: string): void => {
        if (text === undefined) {
            return;
        }
        if (typeof text === "string") {
            messages.push({ message: text, pointer });
            return;
        }
        if (typeof text.key === "string" && text.key.length > 0) {
            referencedKeys.add(text.key);
        }
        if (typeof text.default === "string") {
            messages.push({
                message: text.default,
                pointer: `${pointer}/default`,
            });
        }
    };

    const escapePtr = (segment: string): string =>
        segment.replace(/~/g, "~0").replace(/\//g, "~1");

    const recordOptionList = (items: unknown, basePtr: string): void => {
        if (!Array.isArray(items)) return;
        for (let j = 0; j < items.length; j++) {
            const opt = items[j] as {
                readonly label?: Text;
                readonly group?: { readonly label?: Text };
            };
            recordText(opt.label, `${basePtr}/${String(j)}/label`);
            if (opt.group && typeof opt.group === "object") {
                recordText(
                    opt.group.label,
                    `${basePtr}/${String(j)}/group/label`,
                );
            }
        }
    };

    const recordOptionsField = (
        fieldOptions: unknown,
        basePtr: string,
    ): void => {
        if (Array.isArray(fieldOptions)) {
            recordOptionList(fieldOptions, basePtr);
        } else if (fieldOptions && typeof fieldOptions === "object") {
            const src = fieldOptions as {
                readonly source?: string;
                readonly items?: unknown;
                readonly map?: Readonly<Record<string, unknown>>;
                readonly fallback?: unknown;
            };
            if (src.source === "static") {
                recordOptionList(src.items, `${basePtr}/items`);
            } else if (src.source === "map") {
                if (src.map && typeof src.map === "object") {
                    for (const [mapKey, opts] of Object.entries(src.map)) {
                        recordOptionList(
                            opts,
                            `${basePtr}/map/${escapePtr(mapKey)}`,
                        );
                    }
                }
                if (src.fallback) {
                    recordOptionList(src.fallback, `${basePtr}/fallback`);
                }
            }
        }
    };

    const recordFieldUi = (ui: unknown, basePtr: string): void => {
        if (!ui || typeof ui !== "object") return;
        const u = ui as {
            readonly prefix?: Text;
            readonly suffix?: Text;
        };
        recordText(u.prefix, `${basePtr}/prefix`);
        recordText(u.suffix, `${basePtr}/suffix`);
    };

    const visitNode = (node: Node, nodePtr: string): void => {
        if ("label" in node) {
            recordText(node.label, `${nodePtr}/label`);
        }
        if ("description" in node) {
            recordText(node.description, `${nodePtr}/description`);
        }
        if (node.kind === "field") {
            recordText(node.placeholder, `${nodePtr}/placeholder`);
            if (node.validations) {
                for (let j = 0; j < node.validations.length; j++) {
                    recordText(
                        node.validations[j]!.message,
                        `${nodePtr}/validations/${String(j)}/message`,
                    );
                }
            }
            if ("options" in node) {
                recordOptionsField(node.options, `${nodePtr}/options`);
            }
            if ("ui" in node) {
                recordFieldUi(node.ui, `${nodePtr}/ui`);
            }
            if (
                "fallback" in node &&
                node.fallback &&
                typeof node.fallback === "object"
            ) {
                const fb = node.fallback as {
                    readonly options?: unknown;
                    readonly ui?: unknown;
                };
                if (fb.options !== undefined) {
                    recordOptionsField(
                        fb.options,
                        `${nodePtr}/fallback/options`,
                    );
                }
                if (fb.ui !== undefined) {
                    recordFieldUi(fb.ui, `${nodePtr}/fallback/ui`);
                }
            }
            if (node.asyncValidations) {
                for (let j = 0; j < node.asyncValidations.length; j++) {
                    recordText(
                        node.asyncValidations[j]!.pendingMessage,
                        `${nodePtr}/asyncValidations/${String(j)}/pendingMessage`,
                    );
                }
            }
        } else if (node.kind === "group") {
            if (node.children) {
                visitNodes(node.children, `${nodePtr}/children`);
            }
            if (node.validations) {
                for (let j = 0; j < node.validations.length; j++) {
                    recordText(
                        node.validations[j]!.message,
                        `${nodePtr}/validations/${String(j)}/message`,
                    );
                }
            }
        } else if (node.kind === "dynamic-group") {
            if (node.validations) {
                for (let j = 0; j < node.validations.length; j++) {
                    recordText(
                        node.validations[j]!.message,
                        `${nodePtr}/validations/${String(j)}/message`,
                    );
                }
            }
        } else if (node.kind === "array") {
            if (node.ui && typeof node.ui === "object") {
                const u = node.ui as {
                    readonly addLabel?: Text;
                    readonly emptyText?: Text;
                };
                recordText(u.addLabel, `${nodePtr}/ui/addLabel`);
                recordText(u.emptyText, `${nodePtr}/ui/emptyText`);
            }
            if (node.item) {
                visitNode(node.item, `${nodePtr}/item`);
            }
            if (node.validations) {
                for (let j = 0; j < node.validations.length; j++) {
                    recordText(
                        node.validations[j]!.message,
                        `${nodePtr}/validations/${String(j)}/message`,
                    );
                }
            }
        }
    };

    const visitNodes = (nodes: readonly Node[], basePointer: string): void => {
        for (let i = 0; i < nodes.length; i++) {
            visitNode(nodes[i]!, `${basePointer}/${String(i)}`);
        }
    };

    recordText(schema.title, "/title");
    visitNodes(schema.structure, "/structure");

    if (schema.locales) {
        for (const [tag, bundle] of Object.entries(schema.locales)) {
            if (bundle.translations) {
                for (const [k, v] of Object.entries(bundle.translations)) {
                    messages.push({
                        message: v,
                        pointer: `/locales/${escapePtr(tag)}/translations/${escapePtr(k)}`,
                    });
                }
            }
        }
    }

    return { messages, referencedKeys };
}
