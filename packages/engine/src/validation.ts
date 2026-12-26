// Sync validation pipeline, built-in validators, and Standard Schema v1 registry
// (docs/design/06 §2–§3, §5).

import {
    createDiagnostic,
    DEFAULT_LIMITS,
    type CompiledNode,
    type CompiledRule,
    type DataPath,
    type Diagnostic,
    type EvalScope,
    type Json,
    type PathRef,
    type RegexEngine,
    type SchemaPath,
    type Text,
    type ValidationTrigger,
} from "@formgraph/schema";

import {
    attachNoticeConfirmationMeta,
    type Notice,
    type NoticeInput,
    type Severity,
} from "./notices.js";
import { compileSafeRegex, type CompiledRegex } from "./regex.js";
import {
    resolveTextDetailed,
    type ExprEvaluator,
    type TextBundleLookup,
    type TextFormat,
    type TextResolver,
} from "./text.js";

export interface ValidatorContext {
    readonly dataPath: DataPath;
    readonly schemaPath: SchemaPath;
    readonly scope: EvalScope;
    readonly trigger: ValidationTrigger | "validate";
    readonly fieldType?: string;
    readonly isContainer?: boolean;
    readonly getValue: (ref: PathRef) => Json;
    readonly getOptions?: () =>
        | ReadonlyArray<{ readonly value: Json }>
        | undefined;
}

export type ValidatorReturn =
    | boolean
    | Text
    | NoticeInput
    | readonly NoticeInput[]
    | null
    | undefined;

export type ValidatorValidateFn = (
    value: Json,
    param: Json | undefined,
    ctx: ValidatorContext,
) => ValidatorReturn;

export interface ValidatorRegistration {
    readonly validate: ValidatorValidateFn;
    readonly message?: Text;
}

export interface StandardSchemaIssue {
    readonly message: string;
    readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

export type StandardSchemaResult<T = unknown> =
    | { readonly value: T; readonly issues?: undefined }
    | { readonly issues: readonly StandardSchemaIssue[] };

export interface StandardSchemaV1<T = unknown> {
    readonly "~standard": {
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (
            value: unknown,
        ) => StandardSchemaResult<T> | Promise<StandardSchemaResult<T>>;
    };
}

function escapePointerSegment(seg: string): string {
    return seg.replace(/~/g, "~0").replace(/\//g, "~1");
}

function formatStandardPath(
    path:
        | ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
        | undefined,
): string | undefined {
    if (!path || path.length === 0) {
        return undefined;
    }
    const parts: string[] = [];
    for (const seg of path) {
        const key =
            typeof seg === "object" && seg !== null && "key" in seg
                ? seg.key
                : seg;
        parts.push(escapePointerSegment(String(key)));
    }
    return `/${parts.join("/")}`;
}

function formatStandardRelativePath(
    path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>,
): PathRef {
    let out = ".";
    for (const seg of path) {
        const key =
            typeof seg === "object" && seg !== null && "key" in seg
                ? seg.key
                : seg;
        if (typeof key === "number" && Number.isInteger(key) && key >= 0) {
            out += `[${String(key)}]`;
        } else {
            const s = String(key);
            if (/^\d+$/.test(s)) {
                out += `[${s}]`;
            } else {
                out += out === "." ? `/${s}` : `.${s}`;
            }
        }
    }
    return (out.startsWith(".[") ? `./${out.slice(1)}` : out) as PathRef;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
    return (
        value !== null &&
        (typeof value === "object" || typeof value === "function") &&
        typeof (value as { then?: unknown }).then === "function"
    );
}

export class ValidatorRegistry {
    private readonly _validators = new Map<string, ValidatorRegistration>();

    register(
        name: string,
        validator: ValidatorRegistration | ValidatorValidateFn,
    ): void {
        if (typeof validator === "function") {
            this._validators.set(name, { validate: validator });
        } else {
            this._validators.set(name, validator);
        }
    }

    registerSchema(
        name: string,
        schema: StandardSchemaV1,
        options?: { readonly message?: Text },
    ): void {
        const validate: ValidatorValidateFn = (value, _param, ctx) => {
            const res = schema["~standard"].validate(value);
            if (isPromiseLike(res)) {
                // Prevent unhandled rejection when a sync pass rejects an async schema.
                res.then(undefined, () => {});
                throw new Error(
                    `Standard Schema validator '${name}' returned a Promise during sync validation.`,
                );
            }
            if (!res.issues || res.issues.length === 0) {
                return true;
            }
            return res.issues.map((issue) => {
                if (ctx.isContainer && issue.path && issue.path.length > 0) {
                    return {
                        message: options?.message ?? issue.message,
                        path: formatStandardRelativePath(issue.path),
                    };
                }
                const subPath = formatStandardPath(issue.path);
                return {
                    message: options?.message ?? issue.message,
                    ...(subPath !== undefined ? { subPath } : {}),
                };
            });
        };
        this._validators.set(name, {
            validate,
            ...(options?.message !== undefined
                ? { message: options.message }
                : {}),
        });
    }

    get(name: string): ValidatorRegistration | undefined {
        return this._validators.get(name);
    }

    has(name: string): boolean {
        return this._validators.has(name);
    }

    names(): ReadonlySet<string> {
        return new Set(this._validators.keys());
    }

    clone(): ValidatorRegistry {
        const copy = new ValidatorRegistry();
        for (const [k, v] of this._validators) {
            copy._validators.set(k, v);
        }
        return copy;
    }
}

const TRIGGER_RANK: Readonly<Record<ValidationTrigger, number>> = {
    change: 0,
    blur: 1,
    submit: 2,
};

export function ruleAppliesToPass(
    ruleTrigger: ValidationTrigger | undefined,
    passTrigger: ValidationTrigger | "validate",
): boolean {
    if (passTrigger === "submit" || passTrigger === "validate") {
        return true;
    }
    const requiredRank = TRIGGER_RANK[ruleTrigger ?? "change"];
    return TRIGGER_RANK[passTrigger] >= requiredRank;
}

function isEmail(value: string): boolean {
    if (value.length === 0 || /\s/.test(value)) {
        return false;
    }
    const at = value.indexOf("@");
    if (at <= 0 || value.indexOf("@", at + 1) !== -1) {
        return false;
    }
    const domain = value.slice(at + 1);
    const dot = domain.indexOf(".");
    if (dot <= 0 || domain.endsWith(".")) {
        return false;
    }
    return true;
}

function isEmptyValue(value: Json): boolean {
    return value === undefined || value === null || value === "";
}

function isUrl(value: string): boolean {
    try {
        // Basic RFC-style scheme check without relying on host-specific URL quirks.
        const colon = value.indexOf(":");
        if (colon <= 0) return false;
        const scheme = value.slice(0, colon);
        if (!/^[A-Za-z][A-Za-z0-9+.-]*$/.test(scheme)) return false;
        const rest = value.slice(colon + 1);
        if (scheme === "http" || scheme === "https") {
            return rest.startsWith("//") && rest.length > 2 && !/\s/.test(rest);
        }
        return rest.length > 0 && !/\s/.test(rest);
    } catch {
        return false;
    }
}

const HAS_TZ_OFFSET_RE = /(?:[Zz]|[+-]\d{2}:?\d{2})$/;

function parseTimeSeconds(value: string): number | undefined {
    const m = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/.exec(value);
    if (!m) return undefined;
    const h = Number(m[1]);
    const min = Number(m[2]);
    const sec = m[3] !== undefined ? Number(m[3]) : 0;
    const frac = m[4] !== undefined ? Number(`0.${m[4]}`) : 0;
    return h * 3600 + min * 60 + sec + frac;
}

function compareValues(
    value: Json,
    bound: Json,
    fieldType?: string,
): number | undefined {
    if (
        typeof value === "number" &&
        typeof bound === "number" &&
        !Number.isNaN(value) &&
        !Number.isNaN(bound)
    ) {
        return value - bound;
    }
    if (
        typeof value === "string" &&
        typeof bound === "string" &&
        value.length > 0 &&
        bound.length > 0
    ) {
        if (fieldType === "date-time" || fieldType === "time") {
            const tv = parseTimeSeconds(value);
            const tb = parseTimeSeconds(bound);
            if (tv !== undefined && tb !== undefined) {
                return tv - tb;
            }
        }
        if (fieldType === "date") {
            return value < bound ? -1 : value > bound ? 1 : 0;
        }
        if (fieldType === "date-time") {
            if (HAS_TZ_OFFSET_RE.test(value) && HAS_TZ_OFFSET_RE.test(bound)) {
                const tv = Date.parse(value);
                const tb = Date.parse(bound);
                if (!Number.isNaN(tv) && !Number.isNaN(tb)) {
                    return tv - tb;
                }
            }
            if (
                !HAS_TZ_OFFSET_RE.test(value) &&
                !HAS_TZ_OFFSET_RE.test(bound)
            ) {
                return value < bound ? -1 : value > bound ? 1 : 0;
            }
        }
        const tv = Date.parse(value);
        const tb = Date.parse(bound);
        if (!Number.isNaN(tv) && !Number.isNaN(tb)) {
            return tv - tb;
        }
    }
    return undefined;
}

const DEFAULT_MESSAGES: Readonly<Record<string, string>> = {
    required: "This field is required",
    pattern: "Invalid format",
    min: "Minimum value: {min}",
    max: "Maximum value: {max}",
    step: "Value must be a multiple of {step}",
    "min-length": "Minimum length: {min}",
    "max-length": "Maximum length: {max}",
    "min-items": "Minimum items: {count}",
    "max-items": "Maximum items: {count}",
    email: "Invalid email address",
    url: "Invalid URL",
    equals: "Values do not match",
    expr: "Invalid value",
    "in-options": "Value is not in allowed options",
};

export interface SyncValidationRunOptions {
    readonly node: CompiledNode;
    readonly dataPath: DataPath;
    readonly value: Json;
    readonly required: boolean;
    readonly scope: EvalScope;
    readonly passTrigger: ValidationTrigger | "validate";
    readonly bail: boolean;
    readonly validators: ValidatorRegistry;
    readonly regexEngine?: RegexEngine;
    readonly regexCache: Map<string, CompiledRegex>;
    readonly regexLengthLimit?: number;
    readonly regexInputLengthLimit?: number;
    readonly textResolver?: TextResolver;
    readonly textLookup?: TextBundleLookup;
    readonly textFormat?: TextFormat;
    readonly locale?: string;
    readonly pluginMessages?: Readonly<Record<string, Text>>;
    readonly evalExpr?: ExprEvaluator;
    readonly getValue: (ref: PathRef) => Json;
    readonly getOptions?: () =>
        | ReadonlyArray<{ readonly value: Json; readonly disabled?: boolean }>
        | undefined;
    readonly checkInOptions?: (value: Json) => {
        readonly valid: boolean;
        readonly skip: boolean;
    };
    readonly onDiagnostic?: (diag: Diagnostic) => void;
    readonly severityBase: (sev: Severity) => "error" | "warning" | "info";
    readonly isEmpty?: (value: unknown) => boolean;
}

export interface SyncValidationResult {
    readonly notices: readonly Notice[];
    readonly childNotices: ReadonlyArray<{
        readonly targetRef: PathRef;
        readonly notice: Notice;
    }>;
    readonly hasError: boolean;
}

function isNoticeInput(v: unknown): v is NoticeInput {
    return (
        v !== null &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.prototype.hasOwnProperty.call(v, "message")
    );
}

function isLocalizableString(
    v: unknown,
): v is { readonly default: string; readonly key?: string } {
    return (
        v !== null &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        typeof (v as { default?: unknown }).default === "string" &&
        !Object.prototype.hasOwnProperty.call(v, "message")
    );
}

export function runSyncValidation(
    opts: SyncValidationRunOptions,
): SyncValidationResult {
    const {
        node,
        dataPath,
        value,
        required,
        scope,
        passTrigger,
        bail,
        validators,
        regexEngine,
        regexCache,
        textResolver,
        textLookup,
        textFormat,
        locale,
        pluginMessages,
        evalExpr,
        getValue,
        getOptions,
        checkInOptions,
        onDiagnostic,
        severityBase,
        isEmpty: customIsEmpty,
    } = opts;
    const checkEmpty = (v: Json): boolean =>
        customIsEmpty ? customIsEmpty(v) : isEmptyValue(v);
    const regexLengthLimit =
        opts.regexLengthLimit ?? DEFAULT_LIMITS.regexLength;
    const regexInputLengthLimit =
        opts.regexInputLengthLimit ?? DEFAULT_LIMITS.regexInputLength;

    const notices: Notice[] = [];
    const childNotices: Array<{
        readonly targetRef: PathRef;
        readonly notice: Notice;
    }> = [];
    let hasError = false;

    const isContainer = node.kind === "group" || node.kind === "array";
    const defaultSource: "sync" | "group" = isContainer ? "group" : "sync";

    const pushNotice = (
        ruleType: string,
        rawMessage: Text | undefined,
        severity: Severity,
        params?: Readonly<Record<string, Json>>,
        extra?: {
            readonly code?: string;
            readonly subPath?: string;
            readonly path?: PathRef;
        },
    ): void => {
        const defaultTemplate =
            pluginMessages?.[ruleType] ??
            DEFAULT_MESSAGES[ruleType] ??
            "Invalid value";
        const template: Text =
            rawMessage ??
            (typeof defaultTemplate === "string"
                ? {
                      key: `validation.${ruleType}`,
                      default: defaultTemplate,
                  }
                : defaultTemplate);
        const resolved = resolveTextDetailed(template, {
            ...(params ? { params } : {}),
            scope,
            ...(textResolver ? { resolver: textResolver } : {}),
            ...(textLookup ? { lookup: textLookup } : {}),
            ...(textFormat ? { format: textFormat } : {}),
            ...(locale ? { locale } : {}),
            ...(evalExpr ? { evalExpr } : {}),
        });
        const notice: Notice = {
            source: defaultSource,
            rule: ruleType,
            message: resolved.text,
            severity,
            ...(extra?.code !== undefined ? { code: extra.code } : {}),
            ...(extra?.subPath !== undefined ? { subPath: extra.subPath } : {}),
        };
        attachNoticeConfirmationMeta(notice, {
            ...(resolved.template !== undefined
                ? { template: resolved.template }
                : {}),
            ...(resolved.params !== undefined
                ? { params: resolved.params }
                : {}),
        });
        if (severityBase(severity) === "error") {
            hasError = true;
        }
        if (extra?.path !== undefined && isContainer) {
            childNotices.push({ targetRef: extra.path, notice });
        } else {
            notices.push(notice);
        }
    };

    const failClosed = (ruleType: string, err: unknown): void => {
        const msg = err instanceof Error ? err.message : "Validation failed";
        onDiagnostic?.(
            createDiagnostic(
                "W_FUNCTION_THREW",
                "runtime",
                `Rule '${ruleType}' at '${dataPath}' threw: ${msg}`,
                {
                    location: {
                        pointer: node.pointer,
                        schemaPath: node.schemaPath,
                    },
                },
            ),
        );
        pushNotice(ruleType, "Validation failed", "error");
    };

    // Dynamic `conditions.required` (when no explicit/implied required rule already exists).
    const hasRequiredRule = node.rules.some((r) => r.type === "required");
    if (required && !hasRequiredRule) {
        const missing = customIsEmpty
            ? customIsEmpty(value)
            : node.fieldType === "boolean"
              ? value !== true
              : Array.isArray(value)
                ? value.length === 0
                : isEmptyValue(value);
        if (missing) {
            pushNotice("required", DEFAULT_MESSAGES["required"], "error");
        }
    }

    for (const compiledRule of node.rules) {
        if (!ruleAppliesToPass(compiledRule.rule.trigger, passTrigger)) {
            continue;
        }
        if (compiledRule.rule.when === false) {
            continue;
        }
        const severity: Severity =
            (compiledRule.rule.severity as Severity | undefined) ?? "error";
        if (bail && hasError && severityBase(severity) === "error") {
            continue;
        }

        // Evaluate `when` guard (fail closed on throw).
        if (compiledRule.when) {
            try {
                if (!Boolean(compiledRule.when(scope))) {
                    continue;
                }
            } catch (err) {
                failClosed(compiledRule.type, err);
                continue;
            }
        }

        // Resolve rule parameter (fail closed on throw).
        let param: Json | undefined;
        try {
            if (typeof compiledRule.param === "function") {
                param = compiledRule.param(scope);
            } else {
                param = compiledRule.param;
            }
        } catch (err) {
            failClosed(compiledRule.type, err);
            continue;
        }

        const ruleType = compiledRule.type;
        const customReg = validators.get(ruleType);

        if (customReg) {
            // Skip custom validators on empty values unless rule is `required`.
            if (checkEmpty(value) && ruleType !== "required") {
                continue;
            }
            try {
                const res = customReg.validate(value, param, {
                    dataPath,
                    schemaPath: node.schemaPath,
                    scope,
                    trigger: passTrigger,
                    ...(node.fieldType !== undefined
                        ? { fieldType: node.fieldType }
                        : {}),
                    isContainer,
                    getValue,
                    ...(getOptions ? { getOptions } : {}),
                });
                if (res === true || res === null || res === undefined) {
                    continue;
                }
                if (res === false) {
                    pushNotice(
                        ruleType,
                        compiledRule.rule.message ?? customReg.message,
                        severity,
                    );
                } else if (
                    typeof res === "string" ||
                    isLocalizableString(res)
                ) {
                    pushNotice(ruleType, res, severity);
                } else if (Array.isArray(res)) {
                    for (const item of res) {
                        if (isNoticeInput(item)) {
                            pushNotice(
                                ruleType,
                                item.message ??
                                    compiledRule.rule.message ??
                                    customReg.message,
                                item.severity ?? severity,
                                undefined,
                                {
                                    ...(item.code !== undefined
                                        ? { code: item.code }
                                        : {}),
                                    ...(item.subPath !== undefined
                                        ? { subPath: item.subPath }
                                        : {}),
                                    ...(item.path !== undefined
                                        ? { path: item.path }
                                        : {}),
                                },
                            );
                        }
                    }
                } else if (isNoticeInput(res)) {
                    pushNotice(
                        ruleType,
                        res.message ??
                            compiledRule.rule.message ??
                            customReg.message,
                        res.severity ?? severity,
                        undefined,
                        {
                            ...(res.code !== undefined
                                ? { code: res.code }
                                : {}),
                            ...(res.subPath !== undefined
                                ? { subPath: res.subPath }
                                : {}),
                            ...(res.path !== undefined
                                ? { path: res.path }
                                : {}),
                        },
                    );
                }
            } catch (err) {
                failClosed(ruleType, err);
            }
            continue;
        }

        // Built-in validators.
        if (ruleType === "required") {
            if (param === false) {
                continue;
            }
            const missing = customIsEmpty
                ? customIsEmpty(value)
                : node.fieldType === "boolean"
                  ? value !== true
                  : Array.isArray(value)
                    ? value.length === 0
                    : isEmptyValue(value);
            if (missing) {
                pushNotice("required", compiledRule.rule.message, severity);
            }
            continue;
        }
        let failed: {
            readonly params?: Readonly<Record<string, Json>>;
            readonly forceError?: boolean;
        } | null = null;
        try {
            failed = evalBuiltinRule(
                compiledRule,
                value,
                param,
                node,
                scope,
                getValue,
                getOptions,
                checkInOptions,
                regexEngine,
                regexCache,
                regexLengthLimit,
                regexInputLengthLimit,
                onDiagnostic,
            );
        } catch (err) {
            failClosed(ruleType, err);
            continue;
        }

        if (failed !== null) {
            pushNotice(
                ruleType,
                compiledRule.rule.message,
                failed.forceError ? "error" : severity,
                failed.params,
            );
        }
    }

    return { notices, childNotices, hasError };
}

function evalBuiltinRule(
    compiledRule: CompiledRule,
    value: Json,
    param: Json | undefined,
    node: CompiledNode,
    _scope: EvalScope,
    getValue: (ref: PathRef) => Json,
    getOptions:
        | (() =>
              | ReadonlyArray<{
                    readonly value: Json;
                    readonly disabled?: boolean;
                }>
              | undefined)
        | undefined,
    checkInOptions:
        | ((value: Json) => { readonly valid: boolean; readonly skip: boolean })
        | undefined,
    regexEngine: RegexEngine | undefined,
    regexCache: Map<string, CompiledRegex>,
    regexLengthLimit: number,
    regexInputLengthLimit: number,
    onDiagnostic: ((diag: Diagnostic) => void) | undefined,
): {
    readonly params?: Readonly<Record<string, Json>>;
    readonly forceError?: boolean;
} | null {
    const type = compiledRule.type;

    if (type === "required") {
        if (param === false) {
            return null;
        }
        const missing =
            node.fieldType === "boolean"
                ? value !== true
                : Array.isArray(value)
                  ? value.length === 0
                  : isEmptyValue(value);
        return missing ? {} : null;
    }

    if (type === "expr") {
        // `param` was already evaluated from the expression.
        return Boolean(param) ? null : {};
    }

    if (type === "min-items") {
        if (!Array.isArray(value) || typeof param !== "number") return null;
        return value.length < param
            ? { params: { count: param, actual: value.length } }
            : null;
    }

    if (type === "max-items") {
        if (!Array.isArray(value) || typeof param !== "number") return null;
        return value.length > param
            ? { params: { count: param, actual: value.length } }
            : null;
    }

    if (type === "equals") {
        if (isEmptyValue(value)) return null;
        const rawRef = (compiledRule.rule as { readonly value?: unknown })
            .value;
        const other =
            typeof rawRef === "string"
                ? getValue(rawRef as PathRef)
                : typeof param === "string"
                  ? getValue(
                        (param.startsWith("/") ||
                        param.startsWith(".") ||
                        param.startsWith("$")
                            ? param
                            : `/${param}`) as PathRef,
                    )
                  : param;
        return value === other ? null : {};
    }

    // Remaining built-in validators skip empty values.
    if (isEmptyValue(value)) {
        return null;
    }

    if (type === "pattern") {
        if (typeof value !== "string" || typeof param !== "string") {
            return null;
        }
        if (value.length > regexInputLengthLimit) {
            onDiagnostic?.(
                createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    "runtime",
                    `Input length (${String(value.length)}) exceeds regexInputLength limit ${String(regexInputLengthLimit)}.`,
                    {
                        detail: {
                            limit: "regexInputLength",
                            max: regexInputLengthLimit,
                            actual: value.length,
                        },
                    },
                ),
            );
            return { forceError: true };
        }
        let compiled = regexCache.get(param);
        if (!compiled) {
            try {
                compiled = compileSafeRegex(param, {
                    ...(regexEngine ? { engine: regexEngine } : {}),
                    maxLength: regexLengthLimit,
                });
                regexCache.set(param, compiled);
            } catch {
                return { forceError: true };
            }
        }
        return compiled.test(value) ? null : {};
    }

    if (type === "min") {
        const cmp = compareValues(value, param ?? null, node.fieldType);
        if (cmp === undefined) return null;
        return cmp < 0 ? { params: { min: param ?? null } } : null;
    }

    if (type === "max") {
        const cmp = compareValues(value, param ?? null, node.fieldType);
        if (cmp === undefined) return null;
        return cmp > 0 ? { params: { max: param ?? null } } : null;
    }

    if (type === "step") {
        if (
            typeof value !== "number" ||
            typeof param !== "number" ||
            param <= 0
        ) {
            return null;
        }
        const remainder = Math.abs(value % param);
        const eps = 1e-9;
        const aligned = remainder < eps || Math.abs(remainder - param) < eps;
        return aligned ? null : { params: { step: param } };
    }

    if (type === "min-length") {
        if (typeof value !== "string" || typeof param !== "number") return null;
        return value.length < param
            ? { params: { min: param, actual: value.length } }
            : null;
    }

    if (type === "max-length") {
        if (typeof value !== "string" || typeof param !== "number") return null;
        return value.length > param
            ? { params: { max: param, actual: value.length } }
            : null;
    }

    if (type === "email") {
        if (typeof value !== "string") return null;
        return isEmail(value) ? null : {};
    }

    if (type === "url") {
        if (typeof value !== "string") return null;
        return isUrl(value) ? null : {};
    }

    if (type === "in-options") {
        if (checkInOptions) {
            const res = checkInOptions(value);
            if (res.skip) return null;
            return res.valid ? null : {};
        }
        const options = getOptions?.();
        if (!options) return null;
        const allowed = new Set(
            options
                .filter((o) => o.disabled !== true)
                .map((o) => JSON.stringify(o.value)),
        );
        if (Array.isArray(value)) {
            for (const item of value) {
                if (!allowed.has(JSON.stringify(item))) {
                    return {};
                }
            }
            return null;
        }
        return allowed.has(JSON.stringify(value)) ? null : {};
    }

    return null;
}
