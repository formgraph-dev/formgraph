// Core text resolution and {name} formatter (docs/design/10-localization.md).

import {
    checkCoreMessageSyntax,
    type EvalScope,
    type Expression,
    type Json,
    type LocaleBundle,
    type LocaleTag,
    type LocalizableString,
    type Text,
} from "@formgraph/schema";

import { EngineDiagnosticError } from "./origins.js";

export type TextResolver = (
    text: LocalizableString,
    params: Readonly<Record<string, Json>>,
) => string | undefined;

export type I18nResolver = (
    text: {
        readonly key?: string;
        readonly default: string;
        readonly params: Readonly<Record<string, Json>>;
    },
    locale: LocaleTag,
) => string | undefined;

export type TextFormatFn = ((
    message: string,
    params: Readonly<Record<string, Json>>,
    locale: LocaleTag,
) => string) & {
    readonly id?: string;
    validate(message: string): void;
};

export interface TextFormatObject {
    readonly id?: string;
    format(
        template: string,
        params: Readonly<Record<string, Json>>,
        locale?: LocaleTag,
    ): string;
    validate?(template: string): string | null | void;
}

export type TextFormat = TextFormatFn | TextFormatObject;

export interface I18nOptions {
    readonly locale?: LocaleTag;
    readonly fallbackLocales?: readonly LocaleTag[];
    readonly resolve?: I18nResolver;
    readonly format?: TextFormat;
}

export type LocaleStatus = "loading" | "ready" | "error";

export interface LocaleSourceSignal {
    readonly aborted: boolean;
}

export interface LocaleSourceCtx {
    readonly signal: LocaleSourceSignal;
    readonly formId: string;
    readonly locale: LocaleTag;
    readonly context: Readonly<Record<string, unknown>>;
}

export type LocaleSource = (
    input: { readonly locale: LocaleTag },
    ctx: LocaleSourceCtx,
) => Promise<LocaleBundle | null> | LocaleBundle | null;

export type ExprEvaluator = (expr: Expression, scope: EvalScope) => Json;

export type TextBundleLookup = (
    key: string,
    defaultText: string,
    params: Readonly<Record<string, Json>>,
) => { readonly template: string; readonly locale: LocaleTag } | undefined;

function isExpr(value: unknown): value is Expression {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const rec = value as Record<string, unknown>;
    return (
        typeof rec["lang"] === "string" &&
        Object.prototype.hasOwnProperty.call(rec, "expr") &&
        Object.keys(rec).length === 2
    );
}

export function interpolateTemplate(
    template: string,
    params?: Readonly<Record<string, Json>>,
): string {
    if (!template.includes("{") && !template.includes("}")) {
        return template;
    }
    let out = "";
    let i = 0;
    while (i < template.length) {
        const ch = template.charAt(i);
        if (ch === "{" && template.charAt(i + 1) === "{") {
            out += "{";
            i += 2;
            continue;
        }
        if (ch === "}" && template.charAt(i + 1) === "}") {
            out += "}";
            i += 2;
            continue;
        }
        if (ch === "{") {
            const end = template.indexOf("}", i + 1);
            if (end !== -1) {
                const name = template.slice(i + 1, end);
                if (
                    params &&
                    Object.prototype.hasOwnProperty.call(params, name)
                ) {
                    const value = params[name];
                    out +=
                        value === null || value === undefined
                            ? ""
                            : Array.isArray(value)
                              ? value.join(",")
                              : typeof value === "object"
                                ? JSON.stringify(value)
                                : String(value);
                } else {
                    out += template.slice(i, end + 1);
                }
                i = end + 1;
                continue;
            }
        }
        out += ch;
        i += 1;
    }
    return out;
}

const coreFormatImpl = (
    message: string,
    params: Readonly<Record<string, Json>>,
    _locale: LocaleTag,
): string => interpolateTemplate(message, params);

export const coreTextFormat: TextFormatFn = Object.assign(coreFormatImpl, {
    id: "core",
    validate(message: string): void {
        const res = checkCoreMessageSyntax(message);
        if (!res.ok) {
            if (res.kind === "icu-required") {
                throw new EngineDiagnosticError(
                    "E_PLUGIN_MISSING",
                    res.reason,
                    {
                        plugin: "icu",
                        import: "@formgraph/engine/plugins/icu",
                    },
                );
            }
            throw new EngineDiagnosticError("E_INVALID_MESSAGE", res.reason);
        }
    },
});

export function isTextFormat(value: unknown): value is TextFormat {
    if (typeof value === "function") {
        return typeof (value as { validate?: unknown }).validate === "function";
    }
    return (
        typeof value === "object" &&
        value !== null &&
        typeof (value as { format?: unknown }).format === "function"
    );
}

export function invokeTextFormat(
    fmt: TextFormat | undefined,
    template: string,
    params: Readonly<Record<string, Json>>,
    locale: LocaleTag,
): string {
    if (!fmt) {
        return interpolateTemplate(template, params);
    }
    if (typeof fmt === "function") {
        return fmt(template, params, locale);
    }
    return fmt.format(template, params, locale);
}

export function validateTextMessage(fmt: TextFormat, message: string): void {
    try {
        if (typeof fmt === "function") {
            fmt.validate(message);
            return;
        }
        const res = fmt.validate?.(message);
        if (typeof res === "string" && res.length > 0) {
            throw new EngineDiagnosticError("E_INVALID_MESSAGE", res);
        }
    } catch (err) {
        if (err instanceof EngineDiagnosticError) {
            throw err;
        }
        throw new EngineDiagnosticError(
            "E_INVALID_MESSAGE",
            err instanceof Error ? err.message : String(err),
        );
    }
}

export function toTextFormatChecker(fmt: TextFormat): {
    readonly id?: string;
    validate(template: string): void;
} {
    return {
        ...(fmt.id !== undefined ? { id: fmt.id } : {}),
        validate(template: string): void {
            if (typeof fmt === "function") {
                fmt.validate(template);
                return;
            }
            const res = fmt.validate?.(template);
            if (typeof res === "string" && res.length > 0) {
                throw new Error(res);
            }
        },
    };
}

export interface ResolvedTextDetails {
    readonly text: string;
    readonly template?: Text;
    readonly params?: Readonly<Record<string, Json>>;
}

export interface ResolveTextOptions {
    readonly params?: Readonly<Record<string, Json>>;
    readonly scope?: EvalScope;
    readonly resolver?: TextResolver;
    readonly lookup?: TextBundleLookup;
    readonly format?: TextFormat;
    readonly locale?: LocaleTag;
    readonly evalExpr?: ExprEvaluator;
}

export function resolveTextDetailed(
    text: Text | undefined,
    options?: ResolveTextOptions,
): ResolvedTextDetails {
    if (text === undefined) {
        return { text: "" };
    }
    const locale = options?.locale ?? "en";
    if (typeof text === "string") {
        const params = options?.params ?? {};
        const formatted = invokeTextFormat(
            options?.format,
            text,
            params,
            locale,
        );
        return {
            text: formatted,
            template: text,
            ...(options?.params !== undefined
                ? { params: options.params }
                : {}),
        };
    }

    const evaluatedParams: Record<string, Json> = {
        ...options?.params,
    };
    if (text.params) {
        for (const key of Object.keys(text.params)) {
            const raw = text.params[key];
            if (isExpr(raw) && options?.evalExpr && options.scope) {
                evaluatedParams[key] = options.evalExpr(raw, options.scope);
            } else if (raw !== undefined) {
                evaluatedParams[key] = raw as Json;
            }
        }
    }

    const defaultText = text.default ?? text.key ?? "";

    if (text.key && options?.lookup) {
        const hit = options.lookup(text.key, defaultText, evaluatedParams);
        if (hit !== undefined) {
            return {
                text: invokeTextFormat(
                    options.format,
                    hit.template,
                    evaluatedParams,
                    hit.locale,
                ),
                template: text,
                params: evaluatedParams,
            };
        }
    }
    if (options?.resolver) {
        const resolved = options.resolver(text, evaluatedParams);
        if (resolved !== undefined) {
            return {
                text: invokeTextFormat(
                    options.format,
                    resolved,
                    evaluatedParams,
                    locale,
                ),
                template: text,
                params: evaluatedParams,
            };
        }
    }

    return {
        text: invokeTextFormat(
            options?.format,
            defaultText,
            evaluatedParams,
            locale,
        ),
        template: text,
        params: evaluatedParams,
    };
}

export function resolveText(
    text: Text | undefined,
    options?: ResolveTextOptions,
): string {
    return resolveTextDetailed(text, options).text;
}
