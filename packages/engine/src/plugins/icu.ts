// Built-in ICU MessageFormat subset plugin (@formgraph/engine/plugins/icu, docs/design/10 §2.1, §3.4).

import type { Json, LocaleTag, Text } from "@formgraph/schema";

import { definePlugin } from "../plugin-def.js";
import type { PluginFactory } from "../plugins.js";
import type { TextFormatFn } from "../text.js";

type AstNode =
    | { readonly kind: "lit"; readonly v: string }
    | { readonly kind: "pound" }
    | { readonly kind: "arg"; readonly name: string }
    | {
          readonly kind: "num";
          readonly name: string;
          readonly style?: "integer" | "percent";
      }
    | {
          readonly kind: "date";
          readonly name: string;
          readonly style: "short" | "medium" | "long";
      }
    | {
          readonly kind: "time";
          readonly name: string;
          readonly style: "short" | "medium";
      }
    | {
          readonly kind: "plural";
          readonly name: string;
          readonly ordinal: boolean;
          readonly offset: number;
          readonly branches: ReadonlyMap<string, readonly AstNode[]>;
      }
    | {
          readonly kind: "select";
          readonly name: string;
          readonly branches: ReadonlyMap<string, readonly AstNode[]>;
      };

const PLURAL_CATS = new Set(["zero", "one", "two", "few", "many", "other"]);
const ARG_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const RICH_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9_-]*(?:\s[^>]*)?\/?>/;
const MAX_CACHE = 256;

const astCache = new Map<string, readonly AstNode[]>();

function fail(msg: string): never {
    throw new Error(msg);
}

function parseMessage(src: string): readonly AstNode[] {
    let pos = 0;
    const len = src.length;

    const skipWs = (): void => {
        while (pos < len && /\s/.test(src.charAt(pos))) pos++;
    };

    const readIdent = (): string => {
        const start = pos;
        while (pos < len && !/[\s,{}]/.test(src.charAt(pos))) pos++;
        return src.slice(start, pos);
    };

    const parseNodes = (inPlural: boolean, nested: boolean): AstNode[] => {
        const out: AstNode[] = [];
        let lit = "";
        const flush = (): void => {
            if (lit.length > 0) {
                if (RICH_TAG_RE.test(lit)) {
                    fail("Rich-text tags are not supported in ICU messages.");
                }
                out.push({ kind: "lit", v: lit });
                lit = "";
            }
        };

        while (pos < len) {
            const ch = src.charAt(pos);
            if (ch === "'") {
                const next = src.charAt(pos + 1);
                if (next === "'") {
                    lit += "'";
                    pos += 2;
                    continue;
                }
                if (
                    next === "{" ||
                    next === "}" ||
                    (inPlural && next === "#")
                ) {
                    pos++;
                    while (pos < len) {
                        const q = src.charAt(pos);
                        if (q === "'") {
                            if (src.charAt(pos + 1) === "'") {
                                lit += "'";
                                pos += 2;
                                continue;
                            }
                            pos++;
                            break;
                        }
                        lit += q;
                        pos++;
                    }
                    continue;
                }
                lit += "'";
                pos++;
                continue;
            }
            if (ch === "}") {
                if (!nested) fail(`Unmatched '}' at index ${String(pos)}.`);
                break;
            }
            if (ch === "#" && inPlural) {
                flush();
                out.push({ kind: "pound" });
                pos++;
                continue;
            }
            if (ch === "{") {
                flush();
                out.push(parseArg());
                continue;
            }
            lit += ch;
            pos++;
        }
        flush();
        return out;
    };

    const parseBranches = (
        isPlural: boolean,
    ): { offset: number; branches: Map<string, readonly AstNode[]> } => {
        let offset = 0;
        const branches = new Map<string, readonly AstNode[]>();
        skipWs();
        if (isPlural && src.startsWith("offset:", pos)) {
            pos += 7;
            const raw = readIdent();
            if (!/^\d+(?:\.\d+)?$/.test(raw)) {
                fail(`Invalid plural offset '${raw}'.`);
            }
            offset = Number(raw);
            skipWs();
        }
        while (pos < len && src.charAt(pos) !== "}") {
            const sel = readIdent();
            if (!sel) fail(`Expected selector at index ${String(pos)}.`);
            let selectorKey = sel;
            if (isPlural) {
                const exact = /^=-?\d+(?:\.\d+)?$/.test(sel);
                if (!exact && !PLURAL_CATS.has(sel)) {
                    fail(`Unsupported plural selector '${sel}'.`);
                }
                if (exact) {
                    const num = Number(sel.slice(1));
                    selectorKey = `=${String(num === 0 ? 0 : num)}`;
                }
            }
            if (branches.has(selectorKey)) {
                fail(`Duplicate selector '${sel}'.`);
            }
            skipWs();
            if (src.charAt(pos) !== "{") {
                fail(`Expected '{' after selector '${sel}'.`);
            }
            pos++;
            const body = parseNodes(isPlural, true);
            if (src.charAt(pos) !== "}") {
                fail(`Unclosed branch for selector '${sel}'.`);
            }
            pos++;
            branches.set(selectorKey, body);
            skipWs();
        }
        if (!branches.has("other")) {
            fail("Missing required 'other' branch.");
        }
        return { offset, branches };
    };

    const parseArg = (): AstNode => {
        const start = pos;
        pos++; // '{'
        skipWs();
        const name = readIdent();
        if (!ARG_NAME_RE.test(name)) {
            fail(
                `Invalid placeholder name '${name}' at index ${String(start)}.`,
            );
        }
        skipWs();
        if (src.charAt(pos) === "}") {
            pos++;
            return { kind: "arg", name };
        }
        if (src.charAt(pos) !== ",") {
            fail(`Expected ',' or '}' after '${name}'.`);
        }
        pos++;
        skipWs();
        const type = readIdent();
        skipWs();

        if (type === "plural" || type === "selectordinal") {
            if (src.charAt(pos) !== ",") fail(`Expected ',' after '${type}'.`);
            pos++;
            const { offset, branches } = parseBranches(true);
            if (src.charAt(pos) !== "}") fail(`Unclosed '${type}' argument.`);
            pos++;
            return {
                kind: "plural",
                name,
                ordinal: type === "selectordinal",
                offset,
                branches,
            };
        }

        if (type === "select") {
            if (src.charAt(pos) !== ",") fail("Expected ',' after 'select'.");
            pos++;
            const { branches } = parseBranches(false);
            if (src.charAt(pos) !== "}") fail("Unclosed 'select' argument.");
            pos++;
            return { kind: "select", name, branches };
        }

        if (type === "number") {
            if (src.charAt(pos) === "}") {
                pos++;
                return { kind: "num", name };
            }
            if (src.charAt(pos) !== ",")
                fail("Expected ',' or '}' after 'number'.");
            pos++;
            skipWs();
            const style = readIdent();
            skipWs();
            if (src.charAt(pos) !== "}") fail("Unclosed 'number' argument.");
            pos++;
            if (style !== "integer" && style !== "percent") {
                fail(`Unsupported number style '${style}'.`);
            }
            return { kind: "num", name, style };
        }

        if (type === "date") {
            if (src.charAt(pos) !== ",") fail("Expected ',' after 'date'.");
            pos++;
            skipWs();
            const style = readIdent();
            skipWs();
            if (src.charAt(pos) !== "}") fail("Unclosed 'date' argument.");
            pos++;
            if (style !== "short" && style !== "medium" && style !== "long") {
                fail(`Unsupported date style '${style}'.`);
            }
            return { kind: "date", name, style };
        }

        if (type === "time") {
            if (src.charAt(pos) !== ",") fail("Expected ',' after 'time'.");
            pos++;
            skipWs();
            const style = readIdent();
            skipWs();
            if (src.charAt(pos) !== "}") fail("Unclosed 'time' argument.");
            pos++;
            if (style !== "short" && style !== "medium") {
                fail(`Unsupported time style '${style}'.`);
            }
            return { kind: "time", name, style };
        }

        fail(`Unsupported ICU argument type '${type}'.`);
    };

    const nodes = parseNodes(false, false);
    if (pos !== len) {
        fail(
            `Unexpected character '${src.charAt(pos)}' at index ${String(pos)}.`,
        );
    }
    return nodes;
}

function getAst(message: string): readonly AstNode[] {
    const cached = astCache.get(message);
    if (cached) return cached;
    const parsed = parseMessage(message);
    if (astCache.size >= MAX_CACHE) {
        const first = astCache.keys().next().value;
        if (first !== undefined) astCache.delete(first);
    }
    astCache.set(message, parsed);
    return parsed;
}

function formatNumber(
    n: number,
    locale: LocaleTag,
    style?: "integer" | "percent",
): string {
    try {
        if (
            typeof Intl !== "undefined" &&
            typeof Intl.NumberFormat === "function"
        ) {
            const opts: Intl.NumberFormatOptions | undefined =
                style === "integer"
                    ? { maximumFractionDigits: 0 }
                    : style === "percent"
                      ? { style: "percent" }
                      : undefined;
            return new Intl.NumberFormat(locale, opts).format(n);
        }
    } catch {
        // Fallback when Intl or locale is unavailable.
    }
    if (style === "integer") return String(Math.round(n));
    if (style === "percent") return `${String(Math.round(n * 100))}%`;
    return String(n);
}

function selectPluralCategory(
    n: number,
    locale: LocaleTag,
    ordinal: boolean,
): string {
    try {
        if (
            typeof Intl !== "undefined" &&
            typeof Intl.PluralRules === "function"
        ) {
            return new Intl.PluralRules(locale, {
                type: ordinal ? "ordinal" : "cardinal",
            }).select(n);
        }
    } catch {
        // Fallback when Intl.PluralRules is unavailable.
    }
    return !ordinal && n === 1 ? "one" : "other";
}

function formatDateTime(
    raw: Json | undefined,
    locale: LocaleTag,
    kind: "date" | "time",
    style: "short" | "medium" | "long",
): string {
    if (raw === null || raw === undefined) return "";
    const d =
        typeof raw === "number" || typeof raw === "string"
            ? new Date(raw)
            : new Date(NaN);
    if (Number.isNaN(d.getTime())) {
        return Array.isArray(raw)
            ? raw.join(",")
            : typeof raw === "object"
              ? JSON.stringify(raw)
              : String(raw);
    }
    try {
        if (
            typeof Intl !== "undefined" &&
            typeof Intl.DateTimeFormat === "function"
        ) {
            const opts: Intl.DateTimeFormatOptions =
                kind === "date"
                    ? { dateStyle: style }
                    : { timeStyle: style as "short" | "medium" };
            return new Intl.DateTimeFormat(locale, opts).format(d);
        }
    } catch {
        // Fallback when Intl.DateTimeFormat is unavailable.
    }
    return d.toISOString();
}

function toFiniteNumber(raw: unknown): number {
    if (
        raw === null ||
        raw === undefined ||
        raw === "" ||
        typeof raw === "boolean"
    ) {
        return Number.NaN;
    }
    return typeof raw === "number" ? raw : Number(raw);
}

function evalNodes(
    nodes: readonly AstNode[],
    params: Readonly<Record<string, Json>>,
    locale: LocaleTag,
    poundVal?: number,
): string {
    let out = "";
    for (const node of nodes) {
        switch (node.kind) {
            case "lit":
                out += node.v;
                break;
            case "pound":
                out +=
                    poundVal !== undefined
                        ? formatNumber(poundVal, locale)
                        : "#";
                break;
            case "arg": {
                if (!Object.prototype.hasOwnProperty.call(params, node.name)) {
                    out += `{${node.name}}`;
                } else {
                    const v = params[node.name];
                    out +=
                        v === null || v === undefined
                            ? ""
                            : Array.isArray(v)
                              ? v.join(",")
                              : typeof v === "object"
                                ? JSON.stringify(v)
                                : String(v);
                }
                break;
            }
            case "num": {
                const raw = params[node.name];
                const n = toFiniteNumber(raw);
                out += Number.isFinite(n)
                    ? formatNumber(n, locale, node.style)
                    : raw === null || raw === undefined
                      ? ""
                      : Array.isArray(raw)
                        ? raw.join(",")
                        : typeof raw === "object"
                          ? JSON.stringify(raw)
                          : String(raw);
                break;
            }
            case "date":
                out += formatDateTime(
                    params[node.name],
                    locale,
                    "date",
                    node.style,
                );
                break;
            case "time":
                out += formatDateTime(
                    params[node.name],
                    locale,
                    "time",
                    node.style,
                );
                break;
            case "plural": {
                const raw = params[node.name];
                const n = toFiniteNumber(raw);
                const exact = Number.isFinite(n)
                    ? node.branches.get(`=${String(n)}`)
                    : undefined;
                const adjusted = Number.isFinite(n) ? n - node.offset : 0;
                const branch =
                    exact ??
                    (Number.isFinite(n)
                        ? node.branches.get(
                              selectPluralCategory(
                                  adjusted,
                                  locale,
                                  node.ordinal,
                              ),
                          )
                        : undefined) ??
                    node.branches.get("other")!;
                out += evalNodes(
                    branch,
                    params,
                    locale,
                    Number.isFinite(n) ? adjusted : undefined,
                );
                break;
            }
            case "select": {
                const raw = params[node.name];
                const key =
                    raw === null || raw === undefined
                        ? "other"
                        : Array.isArray(raw)
                          ? raw.join(",")
                          : typeof raw === "object"
                            ? JSON.stringify(raw)
                            : String(raw);
                const branch =
                    node.branches.get(key) ?? node.branches.get("other")!;
                out += evalNodes(branch, params, locale, poundVal);
                break;
            }
        }
    }
    return out;
}

export function validateIcuMessage(message: string): void {
    getAst(message);
}

export function formatIcuMessage(
    message: string,
    params: Readonly<Record<string, Json>>,
    locale: LocaleTag,
): string {
    if (
        !message.includes("{") &&
        !message.includes("'") &&
        !message.includes("}")
    ) {
        return message;
    }
    return evalNodes(getAst(message), params, locale);
}

export const icuFormat: TextFormatFn = Object.assign(formatIcuMessage, {
    id: "icu",
    validate: validateIcuMessage,
});

export const ICU_VALIDATOR_MESSAGES: Readonly<Record<string, Text>> = {
    "min-length":
        "{min, plural, one {Enter at least # character} other {Enter at least # characters}}",
    "max-length":
        "{max, plural, one {Enter at most # character} other {Enter at most # characters}}",
    "min-items":
        "{count, plural, one {Add at least # item} other {Add at least # items}}",
    "max-items":
        "{count, plural, one {Allow at most # item} other {Allow at most # items}}",
};

export type IcuPluginFactory = PluginFactory<
    "icu",
    void,
    Record<never, never>,
    Record<never, never>,
    Record<never, never>
> & {
    readonly textFormat: TextFormatFn;
};

const baseIcuPlugin = definePlugin("icu", {
    setup(ctx) {
        ctx.text.setFormat(icuFormat);
        ctx.text.messages(ICU_VALIDATOR_MESSAGES);
    },
});

export const icu: IcuPluginFactory = Object.assign(baseIcuPlugin, {
    textFormat: icuFormat,
});

export const icuPlugin: IcuPluginFactory = icu;
