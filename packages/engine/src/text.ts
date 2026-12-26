// Passthrough text resolver with {name} interpolation (docs/design/10 §2, 11 §2).

import type {
    EvalScope,
    Expression,
    Json,
    LocalizableString,
    Text,
} from "@formgraph/schema";

export type TextResolver = (
    text: LocalizableString,
    params: Readonly<Record<string, Json>>,
) => string | undefined;

export interface TextFormat {
    readonly id: string;
    format(
        template: string,
        params: Readonly<Record<string, Json>>,
        locale?: string,
    ): string;
    validate?(template: string): string | null;
}

export type ExprEvaluator = (expr: Expression, scope: EvalScope) => Json;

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
    if (!params) {
        return template;
    }
    return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, name: string) => {
        if (!Object.prototype.hasOwnProperty.call(params, name)) {
            return match;
        }
        const value = params[name];
        return value === null || value === undefined ? "" : String(value);
    });
}

export interface ResolvedTextDetails {
    readonly text: string;
    readonly template?: Text;
    readonly params?: Readonly<Record<string, Json>>;
}

export function resolveTextDetailed(
    text: Text | undefined,
    options?: {
        readonly params?: Readonly<Record<string, Json>>;
        readonly scope?: EvalScope;
        readonly resolver?: TextResolver;
        readonly evalExpr?: ExprEvaluator;
    },
): ResolvedTextDetails {
    if (text === undefined) {
        return { text: "" };
    }
    if (typeof text === "string") {
        return {
            text: interpolateTemplate(text, options?.params),
            template: text,
            ...(options?.params !== undefined
                ? { params: options.params }
                : {}),
        };
    }

    const evaluatedParams: Record<string, Json> = {
        ...(options?.params ?? {}),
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

    if (options?.resolver) {
        const resolved = options.resolver(text, evaluatedParams);
        if (resolved !== undefined) {
            return {
                text: interpolateTemplate(resolved, evaluatedParams),
                template: text,
                params: evaluatedParams,
            };
        }
    }

    const fallback = text.default ?? text.key;
    return {
        text: interpolateTemplate(fallback, evaluatedParams),
        template: text,
        params: evaluatedParams,
    };
}

export function resolveText(
    text: Text | undefined,
    options?: {
        readonly params?: Readonly<Record<string, Json>>;
        readonly scope?: EvalScope;
        readonly resolver?: TextResolver;
        readonly evalExpr?: ExprEvaluator;
    },
): string {
    return resolveTextDetailed(text, options).text;
}
