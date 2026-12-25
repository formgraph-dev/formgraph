import {
    createDiagnostic,
    type Diagnostic,
    type DiagnosticCode,
    type Json,
} from "./diagnostics";
import {
    ARRAY_UI_VARIANTS,
    ASSET_FIELD_TYPES,
    ASSET_UI_VARIANTS,
    BOOLEAN_UI_VARIANTS,
    BUILTIN_FIELD_TYPES,
    CASCADE_ON_CHANGE,
    CASCADE_WHEN_EMPTY,
    CHOICE_UI_VARIANTS,
    CONFLICT_POLICIES,
    CONTENT_CALLOUT_TONES,
    CONTENT_UI_VARIANTS,
    CORE_EFFECT_ACTIONS,
    CORE_FIELD_TYPES,
    CORE_SEVERITIES,
    DATE_TIME_UI_VARIANTS,
    DEFAULT_LIMITS,
    DISABLED_POLICIES,
    EFFECT_EVENTS,
    GATE_POLICIES,
    GRANULARITIES,
    GROUP_UI_VARIANTS,
    HIDDEN_POLICIES,
    LAYOUT_BREAKPOINTS,
    LOADING_BEHAVIORS,
    LOAD_MISSING_POLICIES,
    NODE_KINDS,
    NUMBER_FORMATS,
    NUMBER_UI_VARIANTS,
    OPTION_SOURCE_KINDS,
    ORPHAN_POLICIES,
    PROVIDER_CACHE_KEYS,
    PROVIDER_TRIGGERS,
    RELOAD_POLICIES,
    RESERVED_KEYS,
    REVALIDATION_MODES,
    SUBMISSION_MODES,
    TEXT_INPUT_MODES,
    TEXT_UI_VARIANTS,
    VALIDATION_MODES,
    VALIDATION_TRIGGERS,
} from "./enums";
import {
    checkCoreMessageSyntax,
    isValidBcp47Tag,
    normalizeBcp47Tag,
} from "./locales";
import {
    formatStandardPath,
    type StandardSchemaV1,
    type StandardSchemaV1Issue,
} from "./standard-schema";
import type {
    AllowList,
    ContractPipelineRegistry,
    FormContract,
    FormContractInput,
    Limits,
    TextFormatChecker,
} from "./types";

const NODE_ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const X_KEBAB_PATTERN = /^x-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SCHEMA_VERSION_PATTERN = /^\d+\.\d+$/;
const PATH_REF_PATTERN = /^(?:\.|\/|\.\/|\.\.\/|\$)/;

const RESERVED_KEY_SET = new Set<string>(RESERVED_KEYS);
const BUILTIN_FIELD_TYPE_SET = new Set<string>(BUILTIN_FIELD_TYPES);
const CORE_FIELD_TYPE_SET = new Set<string>(CORE_FIELD_TYPES);
const ASSET_FIELD_TYPE_SET = new Set<string>(ASSET_FIELD_TYPES);
const CORE_SEVERITY_SET = new Set<string>(CORE_SEVERITIES);

const DEFAULT_EVALUATORS = new Set<string>(["json-logic", "fn"]);

const FIELD_POLICY_KEYS = new Set([
    "whenHidden",
    "whenDisabled",
    "validateHidden",
    "validateDisabled",
]);

const NODE_BASE_KEYS = new Set([
    ...FIELD_POLICY_KEYS,
    "id",
    "label",
    "description",
    "layout",
    "conditions",
]);

const FIELD_BASE_KEYS = new Set([
    ...NODE_BASE_KEYS,
    "kind",
    "fieldType",
    "placeholder",
    "defaultValue",
    "validations",
    "asyncValidations",
    "effects",
    "computed",
    "serializeAs",
    "ui",
    "fallback",
]);

const FIELD_CONFIG_KEYS: Record<string, ReadonlySet<string>> = {
    text: new Set(["minLength", "maxLength"]),
    number: new Set(["min", "max", "step", "precision"]),
    boolean: new Set([]),
    "date-time": new Set(["granularity", "timezone", "min", "max"]),
    choice: new Set([
        "options",
        "cascade",
        "autoSelectSingle",
        "onSelect",
        "resolveSelectedSourceId",
        "validateInOptions",
    ]),
    "multi-choice": new Set([
        "options",
        "cascade",
        "autoSelectSingle",
        "onSelect",
        "resolveSelectedSourceId",
        "validateInOptions",
        "minSelected",
        "maxSelected",
    ]),
    asset: new Set(["accept", "maxBytes", "storeId", "concurrency"]),
    "multi-asset": new Set([
        "accept",
        "maxBytes",
        "storeId",
        "concurrency",
        "maxFiles",
    ]),
};

const FIELD_UI_KEYS: Record<string, ReadonlySet<string>> = {
    text: new Set([
        "textFormat",
        "variant",
        "rows",
        "inputMode",
        "mask",
        "autocomplete",
        "prefix",
        "suffix",
    ]),
    number: new Set([
        "textFormat",
        "variant",
        "format",
        "currency",
        "stepper",
        "prefix",
        "suffix",
    ]),
    boolean: new Set(["textFormat", "variant"]),
    "date-time": new Set(["textFormat", "variant", "displayFormat"]),
    choice: new Set(["textFormat", "variant", "columns", "clearable"]),
    "multi-choice": new Set(["textFormat", "variant", "columns", "clearable"]),
    asset: new Set(["textFormat", "variant", "showPreview"]),
    "multi-asset": new Set(["textFormat", "variant", "showPreview"]),
};

const GROUP_KEYS = new Set([
    ...NODE_BASE_KEYS,
    "kind",
    "step",
    "dataScope",
    "children",
    "validations",
    "serializeAs",
    "ui",
]);

const ARRAY_KEYS = new Set([
    ...NODE_BASE_KEYS,
    "kind",
    "item",
    "defaultValue",
    "newItem",
    "minItems",
    "maxItems",
    "reorderable",
    "identityKey",
    "validations",
    "serializeAs",
    "ui",
]);

const DYNAMIC_GROUP_KEYS = new Set([
    ...NODE_BASE_KEYS,
    "kind",
    "discriminator",
    "schemaSourceId",
    "dataScope",
    "orphanPolicy",
    "loadingBehavior",
    "schemaCache",
    "validations",
    "serializeAs",
    "ui",
]);

const CONTENT_KEYS = new Set([
    "kind",
    "id",
    "label",
    "description",
    "layout",
    "conditions",
    "ui",
]);

const CONTRACT_ROOT_KEYS = new Set([
    "$schema",
    "schemaVersion",
    "formId",
    "title",
    "meta",
    "policies",
    "validation",
    "load",
    "submission",
    "locales",
    "localeSourceId",
    "structure",
]);

const GROUP_UI_KEYS = new Set([
    "textFormat",
    "variant",
    "collapsible",
    "defaultCollapsed",
    "columns",
]);
const ARRAY_UI_KEYS = new Set([
    "textFormat",
    "variant",
    "addLabel",
    "removeConfirm",
    "emptyText",
]);
const CONTENT_UI_KEYS = new Set(["textFormat", "variant", "level", "tone"]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapePointer(segment: string): string {
    return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function ptr(base: string, segment: string | number): string {
    return `${base}/${escapePointer(String(segment))}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function isJsonValue(value: unknown): boolean {
    const active = new Set<object>();
    const verified = new WeakSet<object>();
    const stack: Array<{ val: unknown; exit?: object }> = [{ val: value }];

    while (stack.length > 0) {
        const frame = stack.pop();
        if (!frame) {
            continue;
        }
        if (frame.exit) {
            active.delete(frame.exit);
            verified.add(frame.exit);
            continue;
        }
        const cur = frame.val;
        if (
            cur === null ||
            typeof cur === "string" ||
            typeof cur === "boolean"
        ) {
            continue;
        }
        if (typeof cur === "number") {
            if (!Number.isFinite(cur)) {
                return false;
            }
            continue;
        }
        if (Array.isArray(cur)) {
            if (verified.has(cur)) {
                continue;
            }
            if (active.has(cur)) {
                return false;
            }
            active.add(cur);
            stack.push({ val: null, exit: cur });
            for (const item of cur) {
                stack.push({ val: item });
            }
            continue;
        }
        if (isPlainObject(cur)) {
            if (verified.has(cur)) {
                continue;
            }
            if (active.has(cur)) {
                return false;
            }
            active.add(cur);
            stack.push({ val: null, exit: cur });
            for (const [k, v] of Object.entries(cur)) {
                if (RESERVED_KEY_SET.has(k)) {
                    return false;
                }
                stack.push({ val: v });
            }
            continue;
        }
        return false;
    }
    return true;
}

function isScalar(value: unknown): boolean {
    return (
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
    );
}

function isEnumValue(
    value: unknown,
    allowed: readonly string[],
): value is string {
    return typeof value === "string" && allowed.includes(value);
}

function isOpenEnumValue(
    value: unknown,
    allowed: readonly string[],
): value is string {
    return (
        typeof value === "string" &&
        (allowed.includes(value) || X_KEBAB_PATTERN.test(value))
    );
}

function isExpressionLike(value: unknown): value is Record<string, unknown> {
    if (!isPlainObject(value)) {
        return false;
    }
    const keys = Object.keys(value);
    return (
        keys.length === 2 &&
        typeof value["lang"] === "string" &&
        "expr" in value
    );
}

interface InputValidationCtx {
    readonly diagnostics: Diagnostic[];
    readonly newerMinor: boolean;
    readonly textFormat?: TextFormatChecker;
    readonly referencedTextKeys: Set<string>;
}

function pushInput(
    ctx: InputValidationCtx,
    code: DiagnosticCode,
    message: string,
    pointer: string,
    extra?: { detail?: Json; hint?: string },
): void {
    ctx.diagnostics.push(
        createDiagnostic(code, "validate-input", message, {
            location: { pointer },
            ...extra,
        }),
    );
}

function safeDescribe(value: unknown): string {
    if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean" ||
        value === null ||
        value === undefined
    ) {
        return String(value);
    }
    return Array.isArray(value) ? "[array]" : `[${typeof value}]`;
}

function checkUnknownKeys(
    ctx: InputValidationCtx,
    obj: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    pointer: string,
    allowExtensions = true,
): Record<string, unknown> {
    const out: Record<string, unknown> = Object.create(null) as Record<
        string,
        unknown
    >;
    for (const [key, val] of Object.entries(obj)) {
        const keyPtr = ptr(pointer, key);
        if (RESERVED_KEY_SET.has(key)) {
            pushInput(
                ctx,
                "E_RESERVED_KEY",
                `Reserved key '${key}' is not allowed.`,
                keyPtr,
            );
            continue;
        }
        if (allowExtensions && key.startsWith("x-")) {
            if (!isJsonValue(val)) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    `Extension property '${key}' must be a valid JSON value.`,
                    keyPtr,
                );
            }
            out[key] = val;
            continue;
        }
        if (allowed.has(key)) {
            out[key] = val;
            continue;
        }
        if (ctx.newerMinor) {
            pushInput(
                ctx,
                "W_UNKNOWN_PROPERTY_NEWER_MINOR",
                `Unknown property '${key}' from a newer minor schema version was dropped.`,
                keyPtr,
            );
        } else {
            pushInput(
                ctx,
                "E_UNKNOWN_PROPERTY",
                `Unknown property '${key}'.`,
                keyPtr,
            );
            out[key] = val;
        }
    }
    return { ...out };
}

function checkMessageSyntax(
    ctx: InputValidationCtx,
    message: string,
    pointer: string,
): void {
    if (ctx.textFormat) {
        try {
            ctx.textFormat.validate(message);
        } catch (err) {
            const msg =
                err instanceof Error ? err.message : "Invalid message syntax.";
            pushInput(ctx, "E_INVALID_MESSAGE", msg, pointer);
        }
        return;
    }
    const res = checkCoreMessageSyntax(message);
    if (!res.ok) {
        if (res.kind === "icu-required") {
            pushInput(ctx, "E_PLUGIN_MISSING", res.reason, pointer, {
                detail: { plugin: "icu", import: "@formgraph/engine/icu" },
            });
        } else {
            pushInput(ctx, "E_INVALID_MESSAGE", res.reason, pointer);
        }
    }
}

function validateExpression(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (!isRecord(value)) {
        pushInput(ctx, "E_SCHEMA", "Expression must be an object.", pointer);
        return value;
    }
    const sanitized = checkUnknownKeys(
        ctx,
        value,
        new Set(["lang", "expr"]),
        pointer,
        false,
    );
    if (
        typeof sanitized["lang"] !== "string" ||
        sanitized["lang"].length === 0
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "Expression 'lang' must be a non-empty string.",
            ptr(pointer, "lang"),
        );
    }
    if (!("expr" in sanitized) || !isJsonValue(sanitized["expr"])) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "Expression 'expr' must be valid JSON.",
            ptr(pointer, "expr"),
        );
    }
    return sanitized;
}

function validateCondition(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (typeof value === "boolean") {
        return value;
    }
    return validateExpression(ctx, value, pointer);
}

function validatePathRef(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): void {
    if (typeof value !== "string" || !PATH_REF_PATTERN.test(value)) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "PathRef must be '.', or start with '/', './', '../', or '$'.",
            pointer,
        );
    }
}

function validateText(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (typeof value === "string") {
        checkMessageSyntax(ctx, value, pointer);
        return value;
    }
    if (!isRecord(value)) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "Text must be a string or LocalizableString object.",
            pointer,
        );
        return value;
    }
    const sanitized = checkUnknownKeys(
        ctx,
        value,
        new Set(["key", "default", "params"]),
        pointer,
    );
    if (sanitized["key"] !== undefined) {
        if (
            typeof sanitized["key"] !== "string" ||
            sanitized["key"].length === 0
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "LocalizableString 'key' must be a non-empty string.",
                ptr(pointer, "key"),
            );
        } else {
            ctx.referencedTextKeys.add(sanitized["key"]);
        }
    }
    if (typeof sanitized["default"] !== "string") {
        pushInput(
            ctx,
            "E_SCHEMA",
            "LocalizableString 'default' must be a string.",
            ptr(pointer, "default"),
        );
    } else {
        checkMessageSyntax(ctx, sanitized["default"], ptr(pointer, "default"));
    }
    if (sanitized["params"] !== undefined) {
        if (!isRecord(sanitized["params"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "LocalizableString 'params' must be an object.",
                ptr(pointer, "params"),
            );
        } else {
            const cleanParams: Record<string, unknown> = Object.create(
                null,
            ) as Record<string, unknown>;
            for (const [k, v] of Object.entries(sanitized["params"])) {
                const pPtr = ptr(ptr(pointer, "params"), k);
                if (isExpressionLike(v)) {
                    cleanParams[k] = validateExpression(ctx, v, pPtr);
                } else {
                    if (!isJsonValue(v)) {
                        pushInput(
                            ctx,
                            "E_SCHEMA",
                            "LocalizableString param value must be JSON or Expression.",
                            pPtr,
                        );
                    }
                    cleanParams[k] = v;
                }
            }
            sanitized["params"] = { ...cleanParams };
        }
    }
    return sanitized;
}

function validateNodeId(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): void {
    if (typeof value !== "string" || value.length === 0) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "Node 'id' must be a non-empty string.",
            pointer,
        );
        return;
    }
    if (RESERVED_KEY_SET.has(value)) {
        pushInput(
            ctx,
            "E_RESERVED_KEY",
            `Reserved key '${value}' cannot be used as a node id.`,
            pointer,
        );
        return;
    }
    if (!NODE_ID_PATTERN.test(value)) {
        pushInput(
            ctx,
            "E_INVALID_ID",
            `Invalid node id '${value}': must match ^[A-Za-z_][A-Za-z0-9_-]*$.`,
            pointer,
        );
    }
}

function validateSerializeAs(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): void {
    if (typeof value !== "string" || value.length === 0) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'serializeAs' must be a non-empty string.",
            pointer,
        );
        return;
    }
    for (const seg of value.split(".")) {
        if (RESERVED_KEY_SET.has(seg)) {
            pushInput(
                ctx,
                "E_RESERVED_KEY",
                `Reserved key '${seg}' cannot be used in 'serializeAs'.`,
                pointer,
            );
        }
    }
}

function validatePolicies(
    ctx: InputValidationCtx,
    obj: Record<string, unknown>,
    pointer: string,
): void {
    if (
        obj["whenHidden"] !== undefined &&
        !isEnumValue(obj["whenHidden"], HIDDEN_POLICIES)
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            `Invalid 'whenHidden' policy.`,
            ptr(pointer, "whenHidden"),
        );
    }
    if (
        obj["whenDisabled"] !== undefined &&
        !isEnumValue(obj["whenDisabled"], DISABLED_POLICIES)
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            `Invalid 'whenDisabled' policy.`,
            ptr(pointer, "whenDisabled"),
        );
    }
    if (
        obj["validateHidden"] !== undefined &&
        typeof obj["validateHidden"] !== "boolean"
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'validateHidden' must be a boolean.",
            ptr(pointer, "validateHidden"),
        );
    }
    if (
        obj["validateDisabled"] !== undefined &&
        typeof obj["validateDisabled"] !== "boolean"
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'validateDisabled' must be a boolean.",
            ptr(pointer, "validateDisabled"),
        );
    }
}

function validateLayout(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (!isRecord(value)) {
        pushInput(ctx, "E_SCHEMA", "'layout' must be an object.", pointer);
        return value;
    }
    const sanitized = checkUnknownKeys(
        ctx,
        value,
        new Set(["span", "order"]),
        pointer,
    );
    if (
        sanitized["order"] !== undefined &&
        (typeof sanitized["order"] !== "number" ||
            !Number.isFinite(sanitized["order"]))
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'layout.order' must be a finite number.",
            ptr(pointer, "order"),
        );
    }
    if (sanitized["span"] !== undefined) {
        const spanPtr = ptr(pointer, "span");
        if (!isRecord(sanitized["span"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "'layout.span' must be an object.",
                spanPtr,
            );
        } else {
            const allowedBp = new Set<string>(LAYOUT_BREAKPOINTS);
            const cleanSpan = checkUnknownKeys(
                ctx,
                sanitized["span"],
                allowedBp,
                spanPtr,
            );
            for (const [k, v] of Object.entries(cleanSpan)) {
                if (!allowedBp.has(k)) {
                    continue;
                }
                const bpPtr = ptr(spanPtr, k);
                if (
                    typeof v !== "number" ||
                    !Number.isInteger(v) ||
                    v < 1 ||
                    v > 12
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        `Layout span '${k}' must be an integer between 1 and 12.`,
                        bpPtr,
                    );
                }
            }
            sanitized["span"] = cleanSpan;
        }
    }
    return sanitized;
}

function validateConditions(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
    visibleOnly: boolean,
): unknown {
    if (!isRecord(value)) {
        pushInput(ctx, "E_SCHEMA", "'conditions' must be an object.", pointer);
        return value;
    }
    const allowed = visibleOnly
        ? new Set(["visible"])
        : new Set(["visible", "disabled", "readOnly", "required"]);
    const sanitized = checkUnknownKeys(ctx, value, allowed, pointer);
    for (const key of allowed) {
        if (sanitized[key] !== undefined) {
            sanitized[key] = validateCondition(
                ctx,
                sanitized[key],
                ptr(pointer, key),
            );
        }
    }
    return sanitized;
}

function validateSelectOption(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (!isRecord(value)) {
        pushInput(ctx, "E_SCHEMA", "SelectOption must be an object.", pointer);
        return value;
    }
    const sanitized = checkUnknownKeys(
        ctx,
        value,
        new Set(["label", "value", "disabled", "meta", "group"]),
        pointer,
    );
    if (sanitized["label"] === undefined) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "SelectOption requires 'label'.",
            ptr(pointer, "label"),
        );
    } else {
        sanitized["label"] = validateText(
            ctx,
            sanitized["label"],
            ptr(pointer, "label"),
        );
    }
    if (!isScalar(sanitized["value"])) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "SelectOption 'value' must be a string, number, or boolean.",
            ptr(pointer, "value"),
        );
    }
    if (
        sanitized["disabled"] !== undefined &&
        typeof sanitized["disabled"] !== "boolean"
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "SelectOption 'disabled' must be a boolean.",
            ptr(pointer, "disabled"),
        );
    }
    if (sanitized["meta"] !== undefined) {
        if (!isRecord(sanitized["meta"]) || !isJsonValue(sanitized["meta"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "SelectOption 'meta' must be a JSON object.",
                ptr(pointer, "meta"),
            );
        }
    }
    if (sanitized["group"] !== undefined) {
        const gPtr = ptr(pointer, "group");
        if (!isRecord(sanitized["group"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "SelectOption 'group' must be an object.",
                gPtr,
            );
        } else {
            const cleanGroup = checkUnknownKeys(
                ctx,
                sanitized["group"],
                new Set(["value", "label"]),
                gPtr,
            );
            if (!isScalar(cleanGroup["value"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "SelectOption 'group.value' must be a scalar.",
                    ptr(gPtr, "value"),
                );
            }
            if (cleanGroup["label"] === undefined) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "SelectOption 'group.label' is required.",
                    ptr(gPtr, "label"),
                );
            } else {
                cleanGroup["label"] = validateText(
                    ctx,
                    cleanGroup["label"],
                    ptr(gPtr, "label"),
                );
            }
            sanitized["group"] = cleanGroup;
        }
    }
    return sanitized;
}

function validateOptions(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (Array.isArray(value)) {
        return value.map((item, i) =>
            validateSelectOption(ctx, item, ptr(pointer, i)),
        );
    }
    if (!isRecord(value)) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'options' must be an OptionsSource object or SelectOption array.",
            pointer,
        );
        return value;
    }
    const source = value["source"];
    if (!isEnumValue(source, OPTION_SOURCE_KINDS)) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'options.source' must be 'static', 'map', or 'provider'.",
            ptr(pointer, "source"),
        );
        return value;
    }
    if (source === "static") {
        const sanitized = checkUnknownKeys(
            ctx,
            value,
            new Set(["source", "items", "filter", "disableWhen"]),
            pointer,
        );
        if (!Array.isArray(sanitized["items"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Static options require an 'items' array.",
                ptr(pointer, "items"),
            );
        } else {
            sanitized["items"] = sanitized["items"].map((item, i) =>
                validateSelectOption(ctx, item, ptr(ptr(pointer, "items"), i)),
            );
        }
        if (sanitized["filter"] !== undefined) {
            sanitized["filter"] = validateExpression(
                ctx,
                sanitized["filter"],
                ptr(pointer, "filter"),
            );
        }
        if (sanitized["disableWhen"] !== undefined) {
            sanitized["disableWhen"] = validateExpression(
                ctx,
                sanitized["disableWhen"],
                ptr(pointer, "disableWhen"),
            );
        }
        return sanitized;
    } else if (source === "map") {
        const sanitized = checkUnknownKeys(
            ctx,
            value,
            new Set([
                "source",
                "key",
                "map",
                "fallback",
                "disableWhen",
                "groupBy",
            ]),
            pointer,
        );
        if (typeof sanitized["key"] === "string") {
            validatePathRef(ctx, sanitized["key"], ptr(pointer, "key"));
        } else {
            sanitized["key"] = validateExpression(
                ctx,
                sanitized["key"],
                ptr(pointer, "key"),
            );
        }
        if (!isRecord(sanitized["map"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Map options require a 'map' object.",
                ptr(pointer, "map"),
            );
        } else {
            const cleanMap: Record<string, unknown> = Object.create(
                null,
            ) as Record<string, unknown>;
            for (const [k, list] of Object.entries(sanitized["map"])) {
                const lPtr = ptr(ptr(pointer, "map"), k);
                if (RESERVED_KEY_SET.has(k)) {
                    pushInput(
                        ctx,
                        "E_RESERVED_KEY",
                        `Reserved key '${k}' is not allowed in options 'map'.`,
                        lPtr,
                    );
                    continue;
                }
                if (!Array.isArray(list)) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        `Map entry '${k}' must be an array of SelectOptions.`,
                        lPtr,
                    );
                    cleanMap[k] = list;
                } else {
                    cleanMap[k] = list.map((opt, i) =>
                        validateSelectOption(ctx, opt, ptr(lPtr, i)),
                    );
                }
            }
            sanitized["map"] = cleanMap;
        }
        if (sanitized["fallback"] !== undefined) {
            if (!Array.isArray(sanitized["fallback"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Map 'fallback' must be an array of SelectOptions.",
                    ptr(pointer, "fallback"),
                );
            } else {
                sanitized["fallback"] = sanitized["fallback"].map((opt, i) =>
                    validateSelectOption(
                        ctx,
                        opt,
                        ptr(ptr(pointer, "fallback"), i),
                    ),
                );
            }
        }
        if (
            sanitized["groupBy"] !== undefined &&
            sanitized["groupBy"] !== "parent"
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Map 'groupBy' must be 'parent'.",
                ptr(pointer, "groupBy"),
            );
        }
        if (sanitized["disableWhen"] !== undefined) {
            sanitized["disableWhen"] = validateExpression(
                ctx,
                sanitized["disableWhen"],
                ptr(pointer, "disableWhen"),
            );
        }
        return sanitized;
    } else {
        const sanitized = checkUnknownKeys(
            ctx,
            value,
            new Set([
                "source",
                "providerId",
                "queryTransformerId",
                "resultTransformerId",
                "initialState",
                "dependsOn",
                "trigger",
                "queryDebounceMs",
                "cache",
                "disableWhen",
            ]),
            pointer,
        );
        if (
            typeof sanitized["providerId"] !== "string" ||
            sanitized["providerId"].length === 0
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Provider options require a non-empty 'providerId'.",
                ptr(pointer, "providerId"),
            );
        }
        if (
            sanitized["queryTransformerId"] !== undefined &&
            (typeof sanitized["queryTransformerId"] !== "string" ||
                sanitized["queryTransformerId"].length === 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Provider 'queryTransformerId' must be a non-empty string.",
                ptr(pointer, "queryTransformerId"),
            );
        }
        if (
            sanitized["resultTransformerId"] !== undefined &&
            (typeof sanitized["resultTransformerId"] !== "string" ||
                sanitized["resultTransformerId"].length === 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Provider 'resultTransformerId' must be a non-empty string.",
                ptr(pointer, "resultTransformerId"),
            );
        }
        if (
            sanitized["queryDebounceMs"] !== undefined &&
            (typeof sanitized["queryDebounceMs"] !== "number" ||
                !Number.isFinite(sanitized["queryDebounceMs"]) ||
                sanitized["queryDebounceMs"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Provider 'queryDebounceMs' must be a non-negative finite number.",
                ptr(pointer, "queryDebounceMs"),
            );
        }
        if (
            sanitized["initialState"] !== undefined &&
            !isJsonValue(sanitized["initialState"])
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Provider 'initialState' must be a valid JSON value.",
                ptr(pointer, "initialState"),
            );
        }
        if (sanitized["dependsOn"] !== undefined) {
            if (!Array.isArray(sanitized["dependsOn"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'dependsOn' must be an array of PathRefs.",
                    ptr(pointer, "dependsOn"),
                );
            } else {
                sanitized["dependsOn"].forEach((dep, i) =>
                    validatePathRef(
                        ctx,
                        dep,
                        ptr(ptr(pointer, "dependsOn"), i),
                    ),
                );
            }
        }
        if (
            sanitized["trigger"] !== undefined &&
            !isEnumValue(sanitized["trigger"], PROVIDER_TRIGGERS)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Invalid provider 'trigger'.",
                ptr(pointer, "trigger"),
            );
        }
        if (sanitized["cache"] !== undefined) {
            const cPtr = ptr(pointer, "cache");
            if (!isRecord(sanitized["cache"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Provider 'cache' must be an object.",
                    cPtr,
                );
            } else {
                const cleanCache = checkUnknownKeys(
                    ctx,
                    sanitized["cache"],
                    new Set(["ttlMs", "key"]),
                    cPtr,
                );
                if (
                    cleanCache["ttlMs"] !== undefined &&
                    (typeof cleanCache["ttlMs"] !== "number" ||
                        !Number.isFinite(cleanCache["ttlMs"]) ||
                        cleanCache["ttlMs"] < 0)
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "Provider 'cache.ttlMs' must be a non-negative finite number.",
                        ptr(cPtr, "ttlMs"),
                    );
                }
                if (
                    cleanCache["key"] !== undefined &&
                    !isEnumValue(cleanCache["key"], PROVIDER_CACHE_KEYS)
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "Invalid provider 'cache.key'.",
                        ptr(cPtr, "key"),
                    );
                }
                sanitized["cache"] = cleanCache;
            }
        }
        if (sanitized["disableWhen"] !== undefined) {
            sanitized["disableWhen"] = validateExpression(
                ctx,
                sanitized["disableWhen"],
                ptr(pointer, "disableWhen"),
            );
        }
        return sanitized;
    }
}

function validateValidationRules(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (!Array.isArray(value)) {
        pushInput(ctx, "E_SCHEMA", "'validations' must be an array.", pointer);
        return value;
    }
    const allowed = new Set([
        "type",
        "value",
        "when",
        "dependsOn",
        "message",
        "severity",
        "trigger",
    ]);
    return value.map((rule, idx) => {
        const rPtr = ptr(pointer, idx);
        if (!isRecord(rule)) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "ValidationRule must be an object.",
                rPtr,
            );
            return rule;
        }
        const sanitized = checkUnknownKeys(ctx, rule, allowed, rPtr);
        if (
            typeof sanitized["type"] !== "string" ||
            sanitized["type"].length === 0
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "ValidationRule requires a non-empty 'type'.",
                ptr(rPtr, "type"),
            );
        }
        if (
            sanitized["value"] !== undefined &&
            !isJsonValue(sanitized["value"])
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "ValidationRule 'value' must be a valid JSON value.",
                ptr(rPtr, "value"),
            );
        }
        if (sanitized["when"] !== undefined) {
            sanitized["when"] = validateCondition(
                ctx,
                sanitized["when"],
                ptr(rPtr, "when"),
            );
        }
        if (sanitized["dependsOn"] !== undefined) {
            if (!Array.isArray(sanitized["dependsOn"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "ValidationRule 'dependsOn' must be an array.",
                    ptr(rPtr, "dependsOn"),
                );
            } else {
                sanitized["dependsOn"].forEach((dep, j) =>
                    validatePathRef(ctx, dep, ptr(ptr(rPtr, "dependsOn"), j)),
                );
            }
        }
        if (sanitized["message"] !== undefined) {
            sanitized["message"] = validateText(
                ctx,
                sanitized["message"],
                ptr(rPtr, "message"),
            );
        }
        if (
            sanitized["severity"] !== undefined &&
            !isOpenEnumValue(sanitized["severity"], CORE_SEVERITIES)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "ValidationRule 'severity' must be a core severity or 'x-' kebab-case name.",
                ptr(rPtr, "severity"),
            );
        }
        if (
            sanitized["trigger"] !== undefined &&
            !isEnumValue(sanitized["trigger"], VALIDATION_TRIGGERS)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Invalid ValidationRule 'trigger'.",
                ptr(rPtr, "trigger"),
            );
        }
        return sanitized;
    });
}

function validateAsyncValidationRules(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (!Array.isArray(value)) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'asyncValidations' must be an array.",
            pointer,
        );
        return value;
    }
    const allowed = new Set([
        "sourceId",
        "include",
        "debounceMs",
        "trigger",
        "when",
        "pendingMessage",
        "severity",
    ]);
    return value.map((rule, idx) => {
        const rPtr = ptr(pointer, idx);
        if (!isRecord(rule)) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "AsyncValidationRule must be an object.",
                rPtr,
            );
            return rule;
        }
        const sanitized = checkUnknownKeys(ctx, rule, allowed, rPtr);
        if (
            typeof sanitized["sourceId"] !== "string" ||
            sanitized["sourceId"].length === 0
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "AsyncValidationRule requires a non-empty 'sourceId'.",
                ptr(rPtr, "sourceId"),
            );
        }
        if (sanitized["include"] !== undefined) {
            if (!Array.isArray(sanitized["include"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "AsyncValidationRule 'include' must be an array of PathRefs.",
                    ptr(rPtr, "include"),
                );
            } else {
                sanitized["include"].forEach((inc, j) =>
                    validatePathRef(ctx, inc, ptr(ptr(rPtr, "include"), j)),
                );
            }
        }
        if (
            sanitized["debounceMs"] !== undefined &&
            (typeof sanitized["debounceMs"] !== "number" ||
                !Number.isFinite(sanitized["debounceMs"]) ||
                sanitized["debounceMs"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "AsyncValidationRule 'debounceMs' must be a non-negative finite number.",
                ptr(rPtr, "debounceMs"),
            );
        }
        if (sanitized["when"] !== undefined) {
            sanitized["when"] = validateCondition(
                ctx,
                sanitized["when"],
                ptr(rPtr, "when"),
            );
        }
        if (sanitized["pendingMessage"] !== undefined) {
            sanitized["pendingMessage"] = validateText(
                ctx,
                sanitized["pendingMessage"],
                ptr(rPtr, "pendingMessage"),
            );
        }
        if (
            sanitized["trigger"] !== undefined &&
            !isEnumValue(sanitized["trigger"], VALIDATION_TRIGGERS)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Invalid AsyncValidationRule 'trigger'.",
                ptr(rPtr, "trigger"),
            );
        }
        if (
            sanitized["severity"] !== undefined &&
            !isOpenEnumValue(sanitized["severity"], CORE_SEVERITIES)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Invalid AsyncValidationRule 'severity'.",
                ptr(rPtr, "severity"),
            );
        }
        return sanitized;
    });
}

function validateEffects(
    ctx: InputValidationCtx,
    value: unknown,
    pointer: string,
): unknown {
    if (!Array.isArray(value)) {
        pushInput(ctx, "E_SCHEMA", "'effects' must be an array.", pointer);
        return value;
    }
    const allowed = new Set(["on", "when", "target", "action", "value"]);
    return value.map((eff, idx) => {
        const ePtr = ptr(pointer, idx);
        if (!isRecord(eff)) {
            pushInput(ctx, "E_SCHEMA", "Effect must be an object.", ePtr);
            return eff;
        }
        const sanitized = checkUnknownKeys(ctx, eff, allowed, ePtr);
        if (
            sanitized["on"] !== undefined &&
            !isEnumValue(sanitized["on"], EFFECT_EVENTS)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Invalid Effect 'on' event.",
                ptr(ePtr, "on"),
            );
        }
        if (sanitized["when"] !== undefined) {
            sanitized["when"] = validateCondition(
                ctx,
                sanitized["when"],
                ptr(ePtr, "when"),
            );
        }
        validatePathRef(ctx, sanitized["target"], ptr(ePtr, "target"));
        if (!isOpenEnumValue(sanitized["action"], CORE_EFFECT_ACTIONS)) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Invalid Effect 'action'.",
                ptr(ePtr, "action"),
            );
        }
        if (
            sanitized["value"] !== undefined &&
            !isJsonValue(sanitized["value"])
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Effect 'value' must be a valid JSON value.",
                ptr(ePtr, "value"),
            );
        }
        return sanitized;
    });
}

function validateUiObject(
    ctx: InputValidationCtx,
    ui: unknown,
    allowedKeys: ReadonlySet<string>,
    allowedVariants: readonly string[] | null,
    textSlots: readonly string[],
    pointer: string,
): unknown {
    if (!isRecord(ui)) {
        pushInput(ctx, "E_SCHEMA", "'ui' must be an object.", pointer);
        return ui;
    }
    const out: Record<string, unknown> = Object.create(null) as Record<
        string,
        unknown
    >;
    const stringUiKeys = new Set([
        "textFormat",
        "mask",
        "autocomplete",
        "displayFormat",
        "currency",
    ]);
    const booleanUiKeys = new Set([
        "stepper",
        "clearable",
        "showPreview",
        "collapsible",
        "defaultCollapsed",
        "removeConfirm",
    ]);
    const posIntUiKeys = new Set(["rows", "columns"]);

    for (const [k, v] of Object.entries(ui)) {
        const kPtr = ptr(pointer, k);
        if (RESERVED_KEY_SET.has(k)) {
            pushInput(
                ctx,
                "E_RESERVED_KEY",
                `Reserved key '${k}' is not allowed in 'ui'.`,
                kPtr,
            );
            continue;
        }
        if (k.startsWith("x-")) {
            if (!isJsonValue(v)) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    `UI extension property '${k}' must be a valid JSON value.`,
                    kPtr,
                );
            }
            out[k] = v;
            continue;
        }
        if (!allowedKeys.has(k)) {
            if (!isJsonValue(v)) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    `UI property '${k}' must be a valid JSON value.`,
                    kPtr,
                );
            }
            pushInput(
                ctx,
                "W_UNKNOWN_UI_PROPERTY",
                `Unknown UI property '${k}'.`,
                kPtr,
            );
            out[k] = v;
            continue;
        }
        if (
            k === "variant" &&
            allowedVariants !== null &&
            !isOpenEnumValue(v, allowedVariants)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `Invalid UI variant '${safeDescribe(v)}'.`,
                ptr(pointer, "variant"),
            );
        } else if (textSlots.includes(k)) {
            out[k] = validateText(ctx, v, kPtr);
            continue;
        } else if (k === "textFormat") {
            if (typeof v !== "string" || v.length === 0) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "UI 'textFormat' must be a non-empty string.",
                    kPtr,
                );
            }
        } else if (stringUiKeys.has(k)) {
            if (typeof v !== "string") {
                pushInput(ctx, "E_SCHEMA", `UI '${k}' must be a string.`, kPtr);
            }
        } else if (booleanUiKeys.has(k)) {
            if (typeof v !== "boolean") {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    `UI '${k}' must be a boolean.`,
                    kPtr,
                );
            }
        } else if (posIntUiKeys.has(k)) {
            if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    `UI '${k}' must be a positive integer.`,
                    kPtr,
                );
            }
        } else if (!isJsonValue(v)) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `UI '${k}' must be a valid JSON value.`,
                kPtr,
            );
        }
        out[k] = v;
    }
    return { ...out };
}

function validateBuiltinFieldConfig(
    ctx: InputValidationCtx,
    fieldType: string,
    sanitized: Record<string, unknown>,
    pointer: string,
): void {
    if (fieldType === "text") {
        if (
            sanitized["minLength"] !== undefined &&
            (typeof sanitized["minLength"] !== "number" ||
                !Number.isInteger(sanitized["minLength"]) ||
                sanitized["minLength"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Text field 'minLength' must be a non-negative integer.",
                ptr(pointer, "minLength"),
            );
        }
        if (
            sanitized["maxLength"] !== undefined &&
            (typeof sanitized["maxLength"] !== "number" ||
                !Number.isInteger(sanitized["maxLength"]) ||
                sanitized["maxLength"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Text field 'maxLength' must be a non-negative integer.",
                ptr(pointer, "maxLength"),
            );
        }
    } else if (fieldType === "number") {
        if (
            sanitized["min"] !== undefined &&
            (typeof sanitized["min"] !== "number" ||
                !Number.isFinite(sanitized["min"]))
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Number field 'min' must be a finite number.",
                ptr(pointer, "min"),
            );
        }
        if (
            sanitized["max"] !== undefined &&
            (typeof sanitized["max"] !== "number" ||
                !Number.isFinite(sanitized["max"]))
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Number field 'max' must be a finite number.",
                ptr(pointer, "max"),
            );
        }
        if (
            sanitized["step"] !== undefined &&
            (typeof sanitized["step"] !== "number" ||
                !Number.isFinite(sanitized["step"]) ||
                sanitized["step"] <= 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Number field 'step' must be a positive finite number.",
                ptr(pointer, "step"),
            );
        }
        if (
            sanitized["precision"] !== undefined &&
            (typeof sanitized["precision"] !== "number" ||
                !Number.isInteger(sanitized["precision"]) ||
                sanitized["precision"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Number field 'precision' must be a non-negative integer.",
                ptr(pointer, "precision"),
            );
        }
    } else if (fieldType === "date-time") {
        if (
            sanitized["granularity"] !== undefined &&
            !isEnumValue(sanitized["granularity"], GRANULARITIES)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Invalid date-time 'granularity'.",
                ptr(pointer, "granularity"),
            );
        }
        if (
            sanitized["timezone"] !== undefined &&
            (typeof sanitized["timezone"] !== "string" ||
                sanitized["timezone"].length === 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Date-time 'timezone' must be a non-empty string.",
                ptr(pointer, "timezone"),
            );
        }
        for (const bound of ["min", "max"] as const) {
            const val = sanitized[bound];
            if (val !== undefined && typeof val !== "string") {
                sanitized[bound] = validateExpression(
                    ctx,
                    val,
                    ptr(pointer, bound),
                );
            }
        }
    } else if (fieldType === "choice" || fieldType === "multi-choice") {
        if (sanitized["options"] !== undefined) {
            sanitized["options"] = validateOptions(
                ctx,
                sanitized["options"],
                ptr(pointer, "options"),
            );
        }
        if (sanitized["cascade"] !== undefined) {
            const cPtr = ptr(pointer, "cascade");
            if (!isRecord(sanitized["cascade"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'cascade' must be an object.",
                    cPtr,
                );
            } else {
                const cleanCascade = checkUnknownKeys(
                    ctx,
                    sanitized["cascade"],
                    new Set(["dependsOn", "whenEmpty", "onChange"]),
                    cPtr,
                );
                if (cleanCascade["dependsOn"] !== undefined) {
                    if (!Array.isArray(cleanCascade["dependsOn"])) {
                        pushInput(
                            ctx,
                            "E_SCHEMA",
                            "Cascade 'dependsOn' must be an array of PathRefs.",
                            ptr(cPtr, "dependsOn"),
                        );
                    } else {
                        cleanCascade["dependsOn"].forEach((dep, i) =>
                            validatePathRef(
                                ctx,
                                dep,
                                ptr(ptr(cPtr, "dependsOn"), i),
                            ),
                        );
                    }
                }
                if (
                    cleanCascade["whenEmpty"] !== undefined &&
                    !isEnumValue(cleanCascade["whenEmpty"], CASCADE_WHEN_EMPTY)
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "Invalid cascade 'whenEmpty'.",
                        ptr(cPtr, "whenEmpty"),
                    );
                }
                if (
                    cleanCascade["onChange"] !== undefined &&
                    !isEnumValue(cleanCascade["onChange"], CASCADE_ON_CHANGE)
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "Invalid cascade 'onChange'.",
                        ptr(cPtr, "onChange"),
                    );
                }
                sanitized["cascade"] = cleanCascade;
            }
        }
        if (sanitized["onSelect"] !== undefined) {
            sanitized["onSelect"] = validateEffects(
                ctx,
                sanitized["onSelect"],
                ptr(pointer, "onSelect"),
            );
        }
        if (
            sanitized["autoSelectSingle"] !== undefined &&
            typeof sanitized["autoSelectSingle"] !== "boolean"
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `Field '${fieldType}' 'autoSelectSingle' must be a boolean.`,
                ptr(pointer, "autoSelectSingle"),
            );
        }
        if (
            sanitized["validateInOptions"] !== undefined &&
            typeof sanitized["validateInOptions"] !== "boolean"
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `Field '${fieldType}' 'validateInOptions' must be a boolean.`,
                ptr(pointer, "validateInOptions"),
            );
        }
        if (
            sanitized["resolveSelectedSourceId"] !== undefined &&
            (typeof sanitized["resolveSelectedSourceId"] !== "string" ||
                sanitized["resolveSelectedSourceId"].length === 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `Field '${fieldType}' 'resolveSelectedSourceId' must be a non-empty string.`,
                ptr(pointer, "resolveSelectedSourceId"),
            );
        }
        if (fieldType === "multi-choice") {
            if (
                sanitized["minSelected"] !== undefined &&
                (typeof sanitized["minSelected"] !== "number" ||
                    !Number.isInteger(sanitized["minSelected"]) ||
                    sanitized["minSelected"] < 0)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Field 'multi-choice' 'minSelected' must be a non-negative integer.",
                    ptr(pointer, "minSelected"),
                );
            }
            if (
                sanitized["maxSelected"] !== undefined &&
                (typeof sanitized["maxSelected"] !== "number" ||
                    !Number.isInteger(sanitized["maxSelected"]) ||
                    sanitized["maxSelected"] < 0)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Field 'multi-choice' 'maxSelected' must be a non-negative integer.",
                    ptr(pointer, "maxSelected"),
                );
            }
        }
    } else if (ASSET_FIELD_TYPE_SET.has(fieldType)) {
        if (
            typeof sanitized["storeId"] !== "string" ||
            sanitized["storeId"].length === 0
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `Field '${fieldType}' requires a non-empty 'storeId'.`,
                ptr(pointer, "storeId"),
            );
        }
        if (sanitized["accept"] !== undefined) {
            if (
                !Array.isArray(sanitized["accept"]) ||
                !sanitized["accept"].every((x) => typeof x === "string")
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    `Field '${fieldType}' 'accept' must be an array of strings.`,
                    ptr(pointer, "accept"),
                );
            }
        }
        if (
            sanitized["maxBytes"] !== undefined &&
            (typeof sanitized["maxBytes"] !== "number" ||
                !Number.isInteger(sanitized["maxBytes"]) ||
                sanitized["maxBytes"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `Field '${fieldType}' 'maxBytes' must be a non-negative integer.`,
                ptr(pointer, "maxBytes"),
            );
        }
        if (
            sanitized["concurrency"] !== undefined &&
            (typeof sanitized["concurrency"] !== "number" ||
                !Number.isInteger(sanitized["concurrency"]) ||
                sanitized["concurrency"] < 1)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                `Field '${fieldType}' 'concurrency' must be a positive integer.`,
                ptr(pointer, "concurrency"),
            );
        }
        if (
            fieldType === "multi-asset" &&
            sanitized["maxFiles"] !== undefined &&
            (typeof sanitized["maxFiles"] !== "number" ||
                !Number.isInteger(sanitized["maxFiles"]) ||
                sanitized["maxFiles"] < 1)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Field 'multi-asset' 'maxFiles' must be a positive integer.",
                ptr(pointer, "maxFiles"),
            );
        }
    }

    if (sanitized["ui"] !== undefined) {
        const variantMap: Record<string, readonly string[]> = {
            text: TEXT_UI_VARIANTS,
            number: NUMBER_UI_VARIANTS,
            boolean: BOOLEAN_UI_VARIANTS,
            "date-time": DATE_TIME_UI_VARIANTS,
            choice: CHOICE_UI_VARIANTS,
            "multi-choice": CHOICE_UI_VARIANTS,
            asset: ASSET_UI_VARIANTS,
            "multi-asset": ASSET_UI_VARIANTS,
        };
        const textSlotMap: Record<string, readonly string[]> = {
            text: ["prefix", "suffix"],
            number: ["prefix", "suffix"],
        };
        sanitized["ui"] = validateUiObject(
            ctx,
            sanitized["ui"],
            FIELD_UI_KEYS[fieldType] ?? new Set(),
            variantMap[fieldType] ?? null,
            textSlotMap[fieldType] ?? [],
            ptr(pointer, "ui"),
        );
        if (fieldType === "text" && isRecord(sanitized["ui"])) {
            const inputMode = sanitized["ui"]["inputMode"];
            if (
                inputMode !== undefined &&
                !isEnumValue(inputMode, TEXT_INPUT_MODES)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid text 'ui.inputMode'.",
                    ptr(ptr(pointer, "ui"), "inputMode"),
                );
            }
            const rows = sanitized["ui"]["rows"];
            if (
                rows !== undefined &&
                (typeof rows !== "number" ||
                    !Number.isInteger(rows) ||
                    rows < 1)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Text 'ui.rows' must be a positive integer.",
                    ptr(ptr(pointer, "ui"), "rows"),
                );
            }
        }
        if (fieldType === "number" && isRecord(sanitized["ui"])) {
            const format = sanitized["ui"]["format"];
            if (format !== undefined && !isEnumValue(format, NUMBER_FORMATS)) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid number 'ui.format'.",
                    ptr(ptr(pointer, "ui"), "format"),
                );
            }
            const stepper = sanitized["ui"]["stepper"];
            if (stepper !== undefined && typeof stepper !== "boolean") {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Number 'ui.stepper' must be a boolean.",
                    ptr(ptr(pointer, "ui"), "stepper"),
                );
            }
        }
    }
}

function validateInputNode(
    ctx: InputValidationCtx,
    node: unknown,
    pointer: string,
    isArrayItem: boolean,
): unknown {
    if (!isRecord(node)) {
        pushInput(ctx, "E_SCHEMA", "Node must be an object.", pointer);
        return node;
    }

    // MacroNode: check `macro` and `id` only; skip unknown-key checks on args (15 §2).
    if ("macro" in node) {
        if (typeof node["macro"] !== "string" || node["macro"].length === 0) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "MacroNode requires a non-empty string 'macro' id.",
                ptr(pointer, "macro"),
            );
        }
        validateNodeId(ctx, node["id"], ptr(pointer, "id"));
        return { ...node };
    }

    const kind = node["kind"];
    if (!isEnumValue(kind, NODE_KINDS)) {
        pushInput(
            ctx,
            "E_SCHEMA",
            `Unknown or missing node 'kind': '${safeDescribe(kind)}'.`,
            ptr(pointer, "kind"),
        );
        return node;
    }

    if (isArrayItem && kind === "content") {
        pushInput(
            ctx,
            "E_SCHEMA",
            "A 'content' node cannot be an array's 'item'.",
            pointer,
        );
    }

    validateNodeId(ctx, node["id"], ptr(pointer, "id"));

    if (kind === "content") {
        const sanitized = checkUnknownKeys(ctx, node, CONTENT_KEYS, pointer);
        if (sanitized["label"] !== undefined) {
            sanitized["label"] = validateText(
                ctx,
                sanitized["label"],
                ptr(pointer, "label"),
            );
        }
        if (sanitized["description"] !== undefined) {
            sanitized["description"] = validateText(
                ctx,
                sanitized["description"],
                ptr(pointer, "description"),
            );
        }
        if (sanitized["layout"] !== undefined) {
            sanitized["layout"] = validateLayout(
                ctx,
                sanitized["layout"],
                ptr(pointer, "layout"),
            );
        }
        if (sanitized["conditions"] !== undefined) {
            sanitized["conditions"] = validateConditions(
                ctx,
                sanitized["conditions"],
                ptr(pointer, "conditions"),
                true,
            );
        }
        if (sanitized["ui"] !== undefined) {
            sanitized["ui"] = validateUiObject(
                ctx,
                sanitized["ui"],
                CONTENT_UI_KEYS,
                CONTENT_UI_VARIANTS,
                [],
                ptr(pointer, "ui"),
            );
            if (isRecord(sanitized["ui"])) {
                const ui = sanitized["ui"];
                if (
                    ui["tone"] !== undefined &&
                    !isEnumValue(ui["tone"], CONTENT_CALLOUT_TONES)
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "Invalid content callout 'tone'.",
                        ptr(ptr(pointer, "ui"), "tone"),
                    );
                }
                if (
                    ui["level"] !== undefined &&
                    (typeof ui["level"] !== "number" ||
                        !Number.isInteger(ui["level"]) ||
                        ui["level"] < 1 ||
                        ui["level"] > 6)
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "Heading 'level' must be an integer between 1 and 6.",
                        ptr(ptr(pointer, "ui"), "level"),
                    );
                }
            }
        }
        return sanitized;
    }

    function applyCommonDataNodeChecks(
        sanitized: Record<string, unknown>,
    ): void {
        if (sanitized["label"] !== undefined) {
            sanitized["label"] = validateText(
                ctx,
                sanitized["label"],
                ptr(pointer, "label"),
            );
        }
        if (sanitized["description"] !== undefined) {
            sanitized["description"] = validateText(
                ctx,
                sanitized["description"],
                ptr(pointer, "description"),
            );
        }
        if (sanitized["layout"] !== undefined) {
            sanitized["layout"] = validateLayout(
                ctx,
                sanitized["layout"],
                ptr(pointer, "layout"),
            );
        }
        validatePolicies(ctx, sanitized, pointer);
        if (sanitized["conditions"] !== undefined) {
            sanitized["conditions"] = validateConditions(
                ctx,
                sanitized["conditions"],
                ptr(pointer, "conditions"),
                false,
            );
        }
        if (sanitized["serializeAs"] !== undefined) {
            validateSerializeAs(
                ctx,
                sanitized["serializeAs"],
                ptr(pointer, "serializeAs"),
            );
        }
        if (sanitized["validations"] !== undefined) {
            sanitized["validations"] = validateValidationRules(
                ctx,
                sanitized["validations"],
                ptr(pointer, "validations"),
            );
        }
    }

    if (kind === "field") {
        const fieldType = node["fieldType"];
        if (typeof fieldType !== "string" || fieldType.length === 0) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Field requires a non-empty 'fieldType'.",
                ptr(pointer, "fieldType"),
            );
            return node;
        }

        const isBuiltin = BUILTIN_FIELD_TYPE_SET.has(fieldType);
        let sanitized: Record<string, unknown>;
        if (isBuiltin) {
            const allowed = new Set<string>([
                ...FIELD_BASE_KEYS,
                ...(FIELD_CONFIG_KEYS[fieldType] ?? []),
            ]);
            sanitized = checkUnknownKeys(ctx, node, allowed, pointer);
        } else {
            // Custom field type: guard against reserved keys & non-JSON values.
            sanitized = Object.create(null) as Record<string, unknown>;
            for (const [k, v] of Object.entries(node)) {
                const kPtr = ptr(pointer, k);
                if (RESERVED_KEY_SET.has(k)) {
                    pushInput(
                        ctx,
                        "E_RESERVED_KEY",
                        `Reserved key '${k}' is not allowed.`,
                        kPtr,
                    );
                    continue;
                }
                if (k !== "ui" && k !== "fallback" && !isJsonValue(v)) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        `Property '${k}' must be a valid JSON value.`,
                        kPtr,
                    );
                }
                sanitized[k] = v;
            }
            sanitized = { ...sanitized };
            if (sanitized["ui"] !== undefined) {
                if (!isRecord(sanitized["ui"])) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "'ui' must be an object.",
                        ptr(pointer, "ui"),
                    );
                } else if (!isJsonValue(sanitized["ui"])) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "'ui' must contain valid JSON values.",
                        ptr(pointer, "ui"),
                    );
                }
            }
            if (isRecord(sanitized["fallback"])) {
                const fbPtr = ptr(pointer, "fallback");
                const fb = sanitized["fallback"];
                const targetFt = fb["fieldType"];
                if (
                    typeof targetFt === "string" &&
                    CORE_FIELD_TYPE_SET.has(targetFt)
                ) {
                    const allowedFbKeys = new Set<string>([
                        "fieldType",
                        "readOnly",
                        "ui",
                        ...(FIELD_CONFIG_KEYS[targetFt] ?? []),
                    ]);
                    // Sanitize fallback (including nested newer-minor stripping & text keys)
                    // using a child context; defer non-warning errors to validate-core (E_FALLBACK_TARGET).
                    const fbCtx: InputValidationCtx = {
                        diagnostics: [],
                        newerMinor: ctx.newerMinor,
                        referencedTextKeys: ctx.referencedTextKeys,
                        ...(ctx.textFormat
                            ? { textFormat: ctx.textFormat }
                            : {}),
                    };
                    const cleanFb = ctx.newerMinor
                        ? checkUnknownKeys(fbCtx, fb, allowedFbKeys, fbPtr)
                        : { ...fb };
                    validateBuiltinFieldConfig(fbCtx, targetFt, cleanFb, fbPtr);
                    for (const d of fbCtx.diagnostics) {
                        if (
                            d.code.startsWith("W_") ||
                            d.code === "E_RESERVED_KEY"
                        ) {
                            ctx.diagnostics.push(d);
                        }
                    }
                    sanitized["fallback"] = cleanFb;
                }
            }
        }

        applyCommonDataNodeChecks(sanitized);

        if (
            sanitized["defaultValue"] !== undefined &&
            !isJsonValue(sanitized["defaultValue"])
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Field 'defaultValue' must be a valid JSON value.",
                ptr(pointer, "defaultValue"),
            );
        }
        if (sanitized["placeholder"] !== undefined) {
            sanitized["placeholder"] = validateText(
                ctx,
                sanitized["placeholder"],
                ptr(pointer, "placeholder"),
            );
        }
        if (sanitized["asyncValidations"] !== undefined) {
            sanitized["asyncValidations"] = validateAsyncValidationRules(
                ctx,
                sanitized["asyncValidations"],
                ptr(pointer, "asyncValidations"),
            );
        }
        if (sanitized["effects"] !== undefined) {
            sanitized["effects"] = validateEffects(
                ctx,
                sanitized["effects"],
                ptr(pointer, "effects"),
            );
        }
        if (sanitized["computed"] !== undefined) {
            const cPtr = ptr(pointer, "computed");
            if (!isRecord(sanitized["computed"])) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'computed' must be an object.",
                    cPtr,
                );
            } else {
                const cleanComputed = checkUnknownKeys(
                    ctx,
                    sanitized["computed"],
                    new Set(["expr", "overridable"]),
                    cPtr,
                );
                cleanComputed["expr"] = validateExpression(
                    ctx,
                    cleanComputed["expr"],
                    ptr(cPtr, "expr"),
                );
                if (
                    cleanComputed["overridable"] !== undefined &&
                    typeof cleanComputed["overridable"] !== "boolean"
                ) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "'computed.overridable' must be a boolean.",
                        ptr(cPtr, "overridable"),
                    );
                }
                sanitized["computed"] = cleanComputed;
            }
        }

        if (isBuiltin) {
            validateBuiltinFieldConfig(ctx, fieldType, sanitized, pointer);
        }
        return sanitized;
    }

    if (kind === "group") {
        const sanitized = checkUnknownKeys(ctx, node, GROUP_KEYS, pointer);
        applyCommonDataNodeChecks(sanitized);
        if (
            sanitized["step"] !== undefined &&
            typeof sanitized["step"] !== "boolean"
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Group 'step' must be a boolean.",
                ptr(pointer, "step"),
            );
        }
        if (
            sanitized["dataScope"] !== undefined &&
            typeof sanitized["dataScope"] !== "boolean"
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Group 'dataScope' must be a boolean.",
                ptr(pointer, "dataScope"),
            );
        }
        if (!Array.isArray(sanitized["children"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Group requires a 'children' array.",
                ptr(pointer, "children"),
            );
        } else {
            sanitized["children"] = sanitized["children"].map((child, idx) =>
                validateInputNode(
                    ctx,
                    child,
                    ptr(ptr(pointer, "children"), idx),
                    false,
                ),
            );
        }
        if (sanitized["ui"] !== undefined) {
            sanitized["ui"] = validateUiObject(
                ctx,
                sanitized["ui"],
                GROUP_UI_KEYS,
                GROUP_UI_VARIANTS,
                [],
                ptr(pointer, "ui"),
            );
        }
        return sanitized;
    }

    if (kind === "array") {
        const sanitized = checkUnknownKeys(ctx, node, ARRAY_KEYS, pointer);
        applyCommonDataNodeChecks(sanitized);
        if (sanitized["defaultValue"] !== undefined) {
            if (
                !Array.isArray(sanitized["defaultValue"]) ||
                !isJsonValue(sanitized["defaultValue"])
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Array 'defaultValue' must be a JSON array.",
                    ptr(pointer, "defaultValue"),
                );
            }
        }
        if (
            sanitized["newItem"] !== undefined &&
            !isJsonValue(sanitized["newItem"])
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Array 'newItem' must be a valid JSON value.",
                ptr(pointer, "newItem"),
            );
        }
        if (
            sanitized["minItems"] !== undefined &&
            (typeof sanitized["minItems"] !== "number" ||
                !Number.isInteger(sanitized["minItems"]) ||
                sanitized["minItems"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Array 'minItems' must be a non-negative integer.",
                ptr(pointer, "minItems"),
            );
        }
        if (
            sanitized["maxItems"] !== undefined &&
            (typeof sanitized["maxItems"] !== "number" ||
                !Number.isInteger(sanitized["maxItems"]) ||
                sanitized["maxItems"] < 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Array 'maxItems' must be a non-negative integer.",
                ptr(pointer, "maxItems"),
            );
        }
        if (
            sanitized["reorderable"] !== undefined &&
            typeof sanitized["reorderable"] !== "boolean"
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Array 'reorderable' must be a boolean.",
                ptr(pointer, "reorderable"),
            );
        }
        if (
            sanitized["identityKey"] !== undefined &&
            (typeof sanitized["identityKey"] !== "string" ||
                sanitized["identityKey"].length === 0)
        ) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Array 'identityKey' must be a non-empty string.",
                ptr(pointer, "identityKey"),
            );
        }
        if (sanitized["item"] === undefined) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "Array node requires an 'item'.",
                ptr(pointer, "item"),
            );
        } else {
            sanitized["item"] = validateInputNode(
                ctx,
                sanitized["item"],
                ptr(pointer, "item"),
                true,
            );
        }
        if (sanitized["ui"] !== undefined) {
            sanitized["ui"] = validateUiObject(
                ctx,
                sanitized["ui"],
                ARRAY_UI_KEYS,
                ARRAY_UI_VARIANTS,
                ["addLabel", "emptyText"],
                ptr(pointer, "ui"),
            );
        }
        return sanitized;
    }

    // dynamic-group
    const sanitized = checkUnknownKeys(ctx, node, DYNAMIC_GROUP_KEYS, pointer);
    applyCommonDataNodeChecks(sanitized);
    validatePathRef(
        ctx,
        sanitized["discriminator"],
        ptr(pointer, "discriminator"),
    );
    if (
        typeof sanitized["schemaSourceId"] !== "string" ||
        sanitized["schemaSourceId"].length === 0
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "DynamicGroup requires a non-empty 'schemaSourceId'.",
            ptr(pointer, "schemaSourceId"),
        );
    }
    if (
        sanitized["dataScope"] !== undefined &&
        typeof sanitized["dataScope"] !== "boolean"
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "DynamicGroup 'dataScope' must be a boolean.",
            ptr(pointer, "dataScope"),
        );
    }
    if (
        sanitized["schemaCache"] !== undefined &&
        (typeof sanitized["schemaCache"] !== "number" ||
            !Number.isInteger(sanitized["schemaCache"]) ||
            sanitized["schemaCache"] < 0)
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "DynamicGroup 'schemaCache' must be a non-negative integer.",
            ptr(pointer, "schemaCache"),
        );
    }
    if (
        sanitized["orphanPolicy"] !== undefined &&
        !isEnumValue(sanitized["orphanPolicy"], ORPHAN_POLICIES)
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "Invalid 'orphanPolicy'.",
            ptr(pointer, "orphanPolicy"),
        );
    }
    if (
        sanitized["loadingBehavior"] !== undefined &&
        !isEnumValue(sanitized["loadingBehavior"], LOADING_BEHAVIORS)
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "Invalid 'loadingBehavior'.",
            ptr(pointer, "loadingBehavior"),
        );
    }
    if (sanitized["ui"] !== undefined) {
        sanitized["ui"] = validateUiObject(
            ctx,
            sanitized["ui"],
            GROUP_UI_KEYS,
            GROUP_UI_VARIANTS,
            [],
            ptr(pointer, "ui"),
        );
    }
    return sanitized;
}

export interface ValidateInputOptions {
    readonly newerMinor?: boolean;
    readonly textFormat?: TextFormatChecker;
}

export interface ValidateInputResult {
    readonly sanitized: FormContractInput;
    readonly diagnostics: Diagnostic[];
}

/**
 * Step 3 (`validate-input`) of the contract load pipeline (01 §7.1).
 * Collects all schema, id, reserved-key, unknown-key, locale, and message diagnostics.
 */
export function validateContractInput(
    input: unknown,
    opts: ValidateInputOptions = {},
): ValidateInputResult {
    const ctx: InputValidationCtx = {
        diagnostics: [],
        newerMinor: opts.newerMinor ?? false,
        ...(opts.textFormat ? { textFormat: opts.textFormat } : {}),
        referencedTextKeys: new Set<string>(),
    };

    if (!isRecord(input)) {
        pushInput(ctx, "E_SCHEMA", "Contract must be a JSON object.", "");
        return {
            sanitized: {} as FormContractInput,
            diagnostics: ctx.diagnostics,
        };
    }

    const sanitized = checkUnknownKeys(ctx, input, CONTRACT_ROOT_KEYS, "");

    if (
        sanitized["$schema"] !== undefined &&
        (typeof sanitized["$schema"] !== "string" ||
            sanitized["$schema"].length === 0)
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'$schema' must be a non-empty string.",
            "/$schema",
        );
    }
    if (
        typeof sanitized["schemaVersion"] !== "string" ||
        !SCHEMA_VERSION_PATTERN.test(sanitized["schemaVersion"])
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'schemaVersion' must match 'MAJOR.MINOR'.",
            "/schemaVersion",
        );
    }
    if (
        typeof sanitized["formId"] !== "string" ||
        sanitized["formId"].length === 0
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'formId' must be a non-empty string.",
            "/formId",
        );
    }
    if (sanitized["title"] !== undefined) {
        sanitized["title"] = validateText(ctx, sanitized["title"], "/title");
    }
    if (
        sanitized["localeSourceId"] !== undefined &&
        (typeof sanitized["localeSourceId"] !== "string" ||
            sanitized["localeSourceId"].length === 0)
    ) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'localeSourceId' must be a non-empty string.",
            "/localeSourceId",
        );
    }
    if (
        sanitized["meta"] !== undefined &&
        (!isRecord(sanitized["meta"]) || !isJsonValue(sanitized["meta"]))
    ) {
        pushInput(ctx, "E_SCHEMA", "'meta' must be a JSON object.", "/meta");
    }
    if (sanitized["policies"] !== undefined) {
        if (!isRecord(sanitized["policies"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "'policies' must be an object.",
                "/policies",
            );
        } else {
            const cleanPolicies = checkUnknownKeys(
                ctx,
                sanitized["policies"],
                FIELD_POLICY_KEYS,
                "/policies",
            );
            validatePolicies(ctx, cleanPolicies, "/policies");
            sanitized["policies"] = cleanPolicies;
        }
    }
    if (sanitized["validation"] !== undefined) {
        if (!isRecord(sanitized["validation"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "'validation' must be an object.",
                "/validation",
            );
        } else {
            const v = checkUnknownKeys(
                ctx,
                sanitized["validation"],
                new Set(["mode", "revalidate", "bail"]),
                "/validation",
            );
            sanitized["validation"] = v;
            if (
                v["mode"] !== undefined &&
                !isEnumValue(v["mode"], VALIDATION_MODES)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid 'validation.mode'.",
                    "/validation/mode",
                );
            }
            if (
                v["revalidate"] !== undefined &&
                !isEnumValue(v["revalidate"], REVALIDATION_MODES)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid 'validation.revalidate'.",
                    "/validation/revalidate",
                );
            }
            if (v["bail"] !== undefined && typeof v["bail"] !== "boolean") {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'validation.bail' must be a boolean.",
                    "/validation/bail",
                );
            }
        }
    }
    if (sanitized["load"] !== undefined) {
        if (!isRecord(sanitized["load"])) {
            pushInput(ctx, "E_SCHEMA", "'load' must be an object.", "/load");
        } else {
            const l = checkUnknownKeys(
                ctx,
                sanitized["load"],
                new Set([
                    "entitySourceId",
                    "paramKey",
                    "transformerId",
                    "reloadPolicy",
                    "missing",
                ]),
                "/load",
            );
            sanitized["load"] = l;
            if (
                typeof l["entitySourceId"] !== "string" ||
                l["entitySourceId"].length === 0
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'load.entitySourceId' must be a non-empty string.",
                    "/load/entitySourceId",
                );
            }
            if (
                typeof l["paramKey"] !== "string" ||
                l["paramKey"].length === 0
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'load.paramKey' must be a non-empty string.",
                    "/load/paramKey",
                );
            }
            if (
                l["transformerId"] !== undefined &&
                (typeof l["transformerId"] !== "string" ||
                    l["transformerId"].length === 0)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'load.transformerId' must be a non-empty string.",
                    "/load/transformerId",
                );
            }
            if (
                l["reloadPolicy"] !== undefined &&
                !isEnumValue(l["reloadPolicy"], RELOAD_POLICIES)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid 'load.reloadPolicy'.",
                    "/load/reloadPolicy",
                );
            }
            if (
                l["missing"] !== undefined &&
                !isEnumValue(l["missing"], LOAD_MISSING_POLICIES)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid 'load.missing'.",
                    "/load/missing",
                );
            }
        }
    }
    if (sanitized["submission"] !== undefined) {
        if (!isRecord(sanitized["submission"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "'submission' must be an object.",
                "/submission",
            );
        } else {
            const s = checkUnknownKeys(
                ctx,
                sanitized["submission"],
                new Set([
                    "targetId",
                    "transformerId",
                    "mode",
                    "awaitAsync",
                    "gates",
                    "conflicts",
                    "timeoutMs",
                ]),
                "/submission",
            );
            sanitized["submission"] = s;
            if (
                typeof s["targetId"] !== "string" ||
                s["targetId"].length === 0
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'submission.targetId' must be a non-empty string.",
                    "/submission/targetId",
                );
            }
            if (
                s["transformerId"] !== undefined &&
                (typeof s["transformerId"] !== "string" ||
                    s["transformerId"].length === 0)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'submission.transformerId' must be a non-empty string.",
                    "/submission/transformerId",
                );
            }
            if (
                s["awaitAsync"] !== undefined &&
                typeof s["awaitAsync"] !== "boolean"
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'submission.awaitAsync' must be a boolean.",
                    "/submission/awaitAsync",
                );
            }
            if (
                s["mode"] !== undefined &&
                !isEnumValue(s["mode"], SUBMISSION_MODES)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid 'submission.mode'.",
                    "/submission/mode",
                );
            }
            if (
                s["conflicts"] !== undefined &&
                !isEnumValue(s["conflicts"], CONFLICT_POLICIES)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "Invalid 'submission.conflicts'.",
                    "/submission/conflicts",
                );
            }
            if (s["gates"] !== undefined) {
                if (!isRecord(s["gates"])) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "'submission.gates' must be an object.",
                        "/submission/gates",
                    );
                } else {
                    for (const [gk, gv] of Object.entries(s["gates"])) {
                        if (!isEnumValue(gv, GATE_POLICIES)) {
                            pushInput(
                                ctx,
                                "E_SCHEMA",
                                `Invalid gate policy '${safeDescribe(gv)}'.`,
                                ptr("/submission/gates", gk),
                            );
                        }
                    }
                }
            }
            if (
                s["timeoutMs"] !== undefined &&
                (typeof s["timeoutMs"] !== "number" ||
                    !Number.isFinite(s["timeoutMs"]) ||
                    s["timeoutMs"] <= 0)
            ) {
                pushInput(
                    ctx,
                    "E_SCHEMA",
                    "'submission.timeoutMs' must be a positive finite number.",
                    "/submission/timeoutMs",
                );
            }
        }
    }

    if (!Array.isArray(sanitized["structure"])) {
        pushInput(
            ctx,
            "E_SCHEMA",
            "'structure' must be an array of nodes.",
            "/structure",
        );
    } else {
        sanitized["structure"] = sanitized["structure"].map((node, idx) =>
            validateInputNode(ctx, node, ptr("/structure", idx), false),
        );
    }

    // Inline locales validation (10 §3.2, §3.4)
    if (sanitized["locales"] !== undefined) {
        if (!isRecord(sanitized["locales"])) {
            pushInput(
                ctx,
                "E_SCHEMA",
                "'locales' must be an object keyed by BCP 47 tags.",
                "/locales",
            );
        } else {
            const seenNormalized = new Map<string, string>();
            const cleanLocales: Record<string, unknown> = Object.create(
                null,
            ) as Record<string, unknown>;
            const localeEntries: Array<{
                rawTag: string;
                normTag: string;
                locPtr: string;
                declaredKeys: Set<string>;
            }> = [];
            for (const [rawTag, bundle] of Object.entries(
                sanitized["locales"],
            )) {
                const locPtr = ptr("/locales", rawTag);
                if (!isValidBcp47Tag(rawTag)) {
                    pushInput(
                        ctx,
                        "E_INVALID_LOCALE",
                        `Invalid BCP 47 locale tag '${rawTag}'.`,
                        locPtr,
                    );
                    continue;
                }
                const canonical = normalizeBcp47Tag(rawTag);
                const existing = seenNormalized.get(canonical);
                if (existing !== undefined) {
                    ctx.diagnostics.push(
                        createDiagnostic(
                            "E_DUPLICATE_LOCALE",
                            "validate-input",
                            `Locale '${rawTag}' duplicates '${existing}' after BCP 47 normalization ('${canonical}').`,
                            {
                                location: { pointer: locPtr },
                                related: [
                                    {
                                        pointer: ptr("/locales", existing),
                                        note: "First declaration",
                                    },
                                ],
                            },
                        ),
                    );
                } else {
                    seenNormalized.set(canonical, rawTag);
                }
                if (!isRecord(bundle)) {
                    pushInput(
                        ctx,
                        "E_SCHEMA",
                        "LocaleBundle must be an object.",
                        locPtr,
                    );
                    continue;
                }
                const cleanBundle = checkUnknownKeys(
                    ctx,
                    bundle,
                    new Set(["translations"]),
                    locPtr,
                );
                cleanLocales[rawTag] = cleanBundle;
                const translations = cleanBundle["translations"];
                const declaredKeys = new Set<string>();
                if (translations !== undefined) {
                    if (!isRecord(translations)) {
                        pushInput(
                            ctx,
                            "E_SCHEMA",
                            "LocaleBundle 'translations' must be an object.",
                            ptr(locPtr, "translations"),
                        );
                        continue;
                    }
                    for (const [tKey, tVal] of Object.entries(translations)) {
                        const tPtr = ptr(ptr(locPtr, "translations"), tKey);
                        declaredKeys.add(tKey);
                        if (typeof tVal !== "string") {
                            pushInput(
                                ctx,
                                "E_SCHEMA",
                                `Translation '${tKey}' must be a string.`,
                                tPtr,
                            );
                        } else {
                            checkMessageSyntax(ctx, tVal, tPtr);
                        }
                        if (!ctx.referencedTextKeys.has(tKey)) {
                            pushInput(
                                ctx,
                                "W_UNUSED_TRANSLATION",
                                `Translation key '${tKey}' in locale '${rawTag}' is not referenced by any node.`,
                                tPtr,
                            );
                        }
                    }
                }
                localeEntries.push({
                    rawTag,
                    normTag: isValidBcp47Tag(rawTag)
                        ? normalizeBcp47Tag(rawTag)
                        : rawTag,
                    locPtr,
                    declaredKeys,
                });
            }
            const keysByNormTag = new Map<string, Set<string>>();
            for (const entry of localeEntries) {
                keysByNormTag.set(entry.normTag, entry.declaredKeys);
            }
            for (const entry of localeEntries) {
                const parts = entry.normTag.split("-");
                const effectiveKeys = new Set<string>();
                for (let len = parts.length; len >= 1; len--) {
                    const candidate = parts.slice(0, len).join("-");
                    const bundleKeys = keysByNormTag.get(candidate);
                    if (bundleKeys) {
                        for (const k of bundleKeys) {
                            effectiveKeys.add(k);
                        }
                    }
                }
                for (const refKey of ctx.referencedTextKeys) {
                    if (!effectiveKeys.has(refKey)) {
                        pushInput(
                            ctx,
                            "W_MISSING_TRANSLATION",
                            `Locale '${entry.rawTag}' is missing translation for key '${refKey}'.`,
                            entry.locPtr,
                        );
                    }
                }
            }
            sanitized["locales"] = { ...cleanLocales };
        }
    }

    return {
        sanitized: sanitized as unknown as FormContractInput,
        diagnostics: ctx.diagnostics,
    };
}

/**
 * Default Standard Schema v1 validator for `FormContractInput` (01 §7).
 */
export const contractInputSchema: StandardSchemaV1<unknown, FormContractInput> =
    {
        "~standard": {
            version: 1,
            vendor: "formgraph",
            validate(value: unknown) {
                const { sanitized, diagnostics } = validateContractInput(value);
                const errors = diagnostics.filter((d) =>
                    d.code.startsWith("E_"),
                );
                if (errors.length === 0) {
                    return { value: sanitized };
                }
                const issues: StandardSchemaV1Issue[] = errors.map((d) => ({
                    message: `${d.code}: ${d.message}`,
                    path: d.location?.pointer
                        ? d.location.pointer
                              .split("/")
                              .slice(1)
                              .map((s) =>
                                  s.replace(/~1/g, "/").replace(/~0/g, "~"),
                              )
                        : [],
                }));
                return { issues };
            },
        },
    };

export interface ValidateCoreOptions {
    readonly registry?: ContractPipelineRegistry;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly pointers?: ReadonlyMap<string, string>;
    readonly newerMinor?: boolean;
    readonly textFormat?: TextFormatChecker;
}

function resolvePointer(
    pointer: string,
    pointers?: ReadonlyMap<string, string>,
): string {
    if (!pointers) {
        return pointer;
    }
    const exact = pointers.get(pointer);
    if (exact !== undefined) {
        return exact;
    }
    let idx = pointer.lastIndexOf("/");
    while (idx > 0) {
        const prefix = pointer.slice(0, idx);
        const mapped = pointers.get(prefix);
        if (mapped !== undefined) {
            return `${mapped}${pointer.slice(idx)}`;
        }
        idx = pointer.lastIndexOf("/", idx - 1);
    }
    return pointer;
}

async function runStandardSchema(
    schema: StandardSchemaV1,
    value: unknown,
    basePointer: string,
    diagnostics: Diagnostic[],
    pointers?: ReadonlyMap<string, string>,
): Promise<void> {
    try {
        const result = await schema["~standard"].validate(value);
        if (result.issues && result.issues.length > 0) {
            for (const issue of result.issues) {
                const sub = formatStandardPath(issue.path);
                diagnostics.push(
                    createDiagnostic(
                        "E_FIELD_CONFIG",
                        "validate-core",
                        issue.message,
                        {
                            location: {
                                pointer: resolvePointer(
                                    `${basePointer}${sub}`,
                                    pointers,
                                ),
                            },
                        },
                    ),
                );
            }
        }
    } catch (err) {
        diagnostics.push(
            createDiagnostic(
                "E_FIELD_CONFIG",
                "validate-core",
                `Field type schema threw: ${err instanceof Error ? err.message : "unknown error"}`,
                {
                    location: {
                        pointer: resolvePointer(basePointer, pointers),
                    },
                },
            ),
        );
    }
}

/**
 * Step 6 (`validate-core`) of the contract load pipeline (01 §7.1).
 * Validates normalized core structure, node limits, allow lists for evaluators & fieldTypes,
 * custom field type schemas/fallbacks, evaluators, and severities.
 */
export async function validateContractCore(
    contract: FormContract,
    opts: ValidateCoreOptions = {},
): Promise<Diagnostic[]> {
    const diagnostics: Diagnostic[] = [];
    const maxNodes = opts.limits?.nodes ?? DEFAULT_LIMITS.nodes;
    const allowedEvaluators = opts.allow?.evaluators
        ? new Set(opts.allow.evaluators)
        : null;
    const allowedFieldTypes = opts.allow?.fieldTypes
        ? new Set(opts.allow.fieldTypes)
        : null;
    const registeredEvaluators =
        opts.registry?.evaluators ?? DEFAULT_EVALUATORS;
    const registeredFieldTypes = opts.registry?.fieldTypes;
    const registeredSeverities = opts.registry?.severities;
    const pointers = opts.pointers;

    let nodeCount = 0;

    function checkEvaluator(lang: string, pointer: string): void {
        if (allowedEvaluators && !allowedEvaluators.has(lang)) {
            diagnostics.push(
                createDiagnostic(
                    "E_NOT_ALLOWED",
                    "validate-core",
                    `Evaluator '${lang}' is not in the contract allow list.`,
                    {
                        location: {
                            pointer: resolvePointer(pointer, pointers),
                        },
                        detail: { registry: "evaluators", id: lang },
                    },
                ),
            );
            return;
        }
        if (!registeredEvaluators.has(lang)) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_EVALUATOR",
                    "validate-core",
                    `Expression evaluator '${lang}' is not registered.`,
                    {
                        location: {
                            pointer: resolvePointer(pointer, pointers),
                        },
                        detail: { lang },
                    },
                ),
            );
        }
    }

    function checkSeverity(severity: unknown, pointer: string): void {
        if (typeof severity !== "string") {
            return;
        }
        if (
            !CORE_SEVERITY_SET.has(severity) &&
            !registeredSeverities?.has(severity)
        ) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_SEVERITY",
                    "validate-core",
                    `Validation severity '${severity}' is not registered.`,
                    {
                        location: {
                            pointer: resolvePointer(pointer, pointers),
                        },
                        detail: { severity },
                    },
                ),
            );
        }
    }

    function scanExpressionValue(
        value: unknown,
        pointer: string,
        unionSlot = false,
    ): void {
        if (unionSlot) {
            if (isExpressionLike(value) && typeof value["lang"] === "string") {
                checkEvaluator(value["lang"], ptr(pointer, "lang"));
            }
            return;
        }
        if (isRecord(value) && typeof value["lang"] === "string") {
            checkEvaluator(value["lang"], ptr(pointer, "lang"));
        }
    }

    function scanTextExpressions(value: unknown, pointer: string): void {
        if (!isRecord(value) || !isRecord(value["params"])) {
            return;
        }
        for (const [k, v] of Object.entries(value["params"])) {
            scanExpressionValue(v, ptr(ptr(pointer, "params"), k), true);
        }
    }

    function scanSelectOptionExpressions(
        option: unknown,
        pointer: string,
    ): void {
        if (!isRecord(option)) {
            return;
        }
        scanTextExpressions(option["label"], ptr(pointer, "label"));
        if (isRecord(option["group"])) {
            scanTextExpressions(
                option["group"]["label"],
                ptr(ptr(pointer, "group"), "label"),
            );
        }
    }

    function scanOptionsExpressions(options: unknown, pointer: string): void {
        if (!isRecord(options)) {
            return;
        }
        if (options["filter"] !== undefined) {
            scanExpressionValue(options["filter"], ptr(pointer, "filter"));
        }
        if (options["disableWhen"] !== undefined) {
            scanExpressionValue(
                options["disableWhen"],
                ptr(pointer, "disableWhen"),
            );
        }
        if (
            options["key"] !== undefined &&
            typeof options["key"] !== "string"
        ) {
            scanExpressionValue(options["key"], ptr(pointer, "key"));
        }
        if (Array.isArray(options["items"])) {
            options["items"].forEach((opt, i) =>
                scanSelectOptionExpressions(opt, ptr(ptr(pointer, "items"), i)),
            );
        }
        if (isRecord(options["map"])) {
            for (const [k, list] of Object.entries(options["map"])) {
                if (Array.isArray(list)) {
                    const listPtr = ptr(ptr(pointer, "map"), k);
                    list.forEach((opt, i) =>
                        scanSelectOptionExpressions(opt, ptr(listPtr, i)),
                    );
                }
            }
        }
        if (Array.isArray(options["fallback"])) {
            options["fallback"].forEach((opt, i) =>
                scanSelectOptionExpressions(
                    opt,
                    ptr(ptr(pointer, "fallback"), i),
                ),
            );
        }
    }

    function scanNodeExpressions(
        node: Record<string, unknown>,
        pointer: string,
    ): void {
        const kind = node["kind"];
        const fieldType = node["fieldType"];

        scanTextExpressions(node["label"], ptr(pointer, "label"));
        scanTextExpressions(node["description"], ptr(pointer, "description"));
        scanTextExpressions(node["placeholder"], ptr(pointer, "placeholder"));
        scanExpressionValue(
            node["defaultValue"],
            ptr(pointer, "defaultValue"),
            true,
        );
        if (kind === "array") {
            scanExpressionValue(node["newItem"], ptr(pointer, "newItem"), true);
        }

        if (isRecord(node["conditions"])) {
            for (const k of [
                "visible",
                "disabled",
                "required",
                "readOnly",
            ] as const) {
                if (node["conditions"][k] !== undefined) {
                    scanExpressionValue(
                        node["conditions"][k],
                        ptr(ptr(pointer, "conditions"), k),
                    );
                }
            }
        }
        if (kind === "field" && isRecord(node["computed"])) {
            scanExpressionValue(
                node["computed"]["expr"],
                ptr(ptr(pointer, "computed"), "expr"),
            );
        }
        if (Array.isArray(node["validations"])) {
            node["validations"].forEach((rule, idx) => {
                if (isRecord(rule)) {
                    const rPtr = ptr(ptr(pointer, "validations"), idx);
                    scanExpressionValue(rule["when"], ptr(rPtr, "when"));
                    scanExpressionValue(
                        rule["value"],
                        ptr(rPtr, "value"),
                        true,
                    );
                    scanTextExpressions(rule["message"], ptr(rPtr, "message"));
                }
            });
        }
        if (Array.isArray(node["asyncValidations"])) {
            node["asyncValidations"].forEach((rule, idx) => {
                if (isRecord(rule)) {
                    const rPtr = ptr(ptr(pointer, "asyncValidations"), idx);
                    scanExpressionValue(rule["when"], ptr(rPtr, "when"));
                    scanTextExpressions(
                        rule["pendingMessage"],
                        ptr(rPtr, "pendingMessage"),
                    );
                }
            });
        }
        if (Array.isArray(node["effects"])) {
            node["effects"].forEach((eff, idx) => {
                if (isRecord(eff)) {
                    const ePtr = ptr(ptr(pointer, "effects"), idx);
                    scanExpressionValue(eff["when"], ptr(ePtr, "when"));
                    scanExpressionValue(eff["value"], ptr(ePtr, "value"), true);
                }
            });
        }
        if (
            kind === "field" &&
            (fieldType === "choice" || fieldType === "multi-choice")
        ) {
            if (Array.isArray(node["onSelect"])) {
                node["onSelect"].forEach((eff, idx) => {
                    if (isRecord(eff)) {
                        const ePtr = ptr(ptr(pointer, "onSelect"), idx);
                        scanExpressionValue(eff["when"], ptr(ePtr, "when"));
                        scanExpressionValue(
                            eff["value"],
                            ptr(ePtr, "value"),
                            true,
                        );
                    }
                });
            }
            if (node["options"] !== undefined) {
                scanOptionsExpressions(
                    node["options"],
                    ptr(pointer, "options"),
                );
            }
        }
        if (kind === "field" && fieldType === "date-time") {
            if (node["min"] !== undefined && typeof node["min"] !== "string") {
                scanExpressionValue(node["min"], ptr(pointer, "min"));
            }
            if (node["max"] !== undefined && typeof node["max"] !== "string") {
                scanExpressionValue(node["max"], ptr(pointer, "max"));
            }
        }
        if (isRecord(node["ui"])) {
            const uiSlots =
                kind === "array"
                    ? (["addLabel", "emptyText"] as const)
                    : kind === "field" &&
                        (fieldType === "text" || fieldType === "number")
                      ? (["prefix", "suffix"] as const)
                      : ([] as const);
            for (const slot of uiSlots) {
                scanTextExpressions(
                    node["ui"][slot],
                    ptr(ptr(pointer, "ui"), slot),
                );
            }
        }
        if (isRecord(node["fallback"])) {
            const fb = node["fallback"];
            const fbPtr = ptr(pointer, "fallback");
            if (fb["fieldType"] === "date-time") {
                if (fb["min"] !== undefined && typeof fb["min"] !== "string") {
                    scanExpressionValue(fb["min"], ptr(fbPtr, "min"));
                }
                if (fb["max"] !== undefined && typeof fb["max"] !== "string") {
                    scanExpressionValue(fb["max"], ptr(fbPtr, "max"));
                }
            }
            if (fb["options"] !== undefined) {
                scanOptionsExpressions(fb["options"], ptr(fbPtr, "options"));
            }
            if (Array.isArray(fb["onSelect"])) {
                fb["onSelect"].forEach((eff, idx) => {
                    if (isRecord(eff)) {
                        const ePtr = ptr(ptr(fbPtr, "onSelect"), idx);
                        scanExpressionValue(eff["when"], ptr(ePtr, "when"));
                        scanExpressionValue(
                            eff["value"],
                            ptr(ePtr, "value"),
                            true,
                        );
                    }
                });
            }
            if (
                isRecord(fb["ui"]) &&
                (fb["fieldType"] === "text" || fb["fieldType"] === "number")
            ) {
                for (const slot of ["prefix", "suffix"] as const) {
                    scanTextExpressions(
                        fb["ui"][slot],
                        ptr(ptr(fbPtr, "ui"), slot),
                    );
                }
            }
        }
    }

    // Scan root-level contract expressions (e.g. title.params).
    if (contract.title !== undefined) {
        scanTextExpressions(contract.title, "/title");
    }

    async function visitNode(node: unknown, pointer: string): Promise<void> {
        if (!isRecord(node)) {
            return;
        }
        if ("macro" in node) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-core",
                    `Unexpanded macro node '${safeDescribe(node["macro"])}' is not allowed in a core contract.`,
                    {
                        location: {
                            pointer: resolvePointer(pointer, pointers),
                        },
                    },
                ),
            );
            return;
        }

        nodeCount++;

        // Scan only typed Expression / Condition / Text.params positions (never plain JSON).
        scanNodeExpressions(node, pointer);

        if (Array.isArray(node["validations"])) {
            node["validations"].forEach((rule, idx) => {
                if (isRecord(rule) && rule["severity"] !== undefined) {
                    checkSeverity(
                        rule["severity"],
                        ptr(ptr(ptr(pointer, "validations"), idx), "severity"),
                    );
                }
            });
        }
        if (Array.isArray(node["asyncValidations"])) {
            node["asyncValidations"].forEach((rule, idx) => {
                if (isRecord(rule) && rule["severity"] !== undefined) {
                    checkSeverity(
                        rule["severity"],
                        ptr(
                            ptr(ptr(pointer, "asyncValidations"), idx),
                            "severity",
                        ),
                    );
                }
            });
        }

        if (node["kind"] === "field" && typeof node["fieldType"] === "string") {
            const ft = node["fieldType"];
            const ftPtr = ptr(pointer, "fieldType");

            if (allowedFieldTypes && !allowedFieldTypes.has(ft)) {
                diagnostics.push(
                    createDiagnostic(
                        "E_NOT_ALLOWED",
                        "validate-core",
                        `Field type '${ft}' is not in the contract allow list.`,
                        {
                            location: {
                                pointer: resolvePointer(ftPtr, pointers),
                            },
                            detail: { registry: "fieldTypes", id: ft },
                        },
                    ),
                );
            } else if (BUILTIN_FIELD_TYPE_SET.has(ft)) {
                if (node["fallback"] !== undefined) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_FALLBACK_TARGET",
                            "validate-core",
                            `Built-in field type '${ft}' cannot declare a 'fallback'.`,
                            {
                                location: {
                                    pointer: resolvePointer(
                                        ptr(pointer, "fallback"),
                                        pointers,
                                    ),
                                },
                            },
                        ),
                    );
                }
            } else if (!ft.startsWith("x-")) {
                diagnostics.push(
                    createDiagnostic(
                        "E_FIELD_TYPE_PREFIX",
                        "validate-core",
                        `Custom field type '${ft}' must start with 'x-'.`,
                        {
                            location: {
                                pointer: resolvePointer(ftPtr, pointers),
                            },
                        },
                    ),
                );
            } else {
                const entry = registeredFieldTypes?.get(ft);
                const fallback = node["fallback"];
                if (fallback !== undefined) {
                    const fbPtr = ptr(pointer, "fallback");
                    if (
                        !isRecord(fallback) ||
                        typeof fallback["fieldType"] !== "string" ||
                        !CORE_FIELD_TYPE_SET.has(fallback["fieldType"])
                    ) {
                        diagnostics.push(
                            createDiagnostic(
                                "E_FALLBACK_TARGET",
                                "validate-core",
                                "Field 'fallback.fieldType' must target a core field type.",
                                {
                                    location: {
                                        pointer: resolvePointer(
                                            fbPtr,
                                            pointers,
                                        ),
                                    },
                                },
                            ),
                        );
                    } else {
                        const targetFt = fallback["fieldType"];
                        if (
                            allowedFieldTypes &&
                            !allowedFieldTypes.has(targetFt)
                        ) {
                            diagnostics.push(
                                createDiagnostic(
                                    "E_NOT_ALLOWED",
                                    "validate-core",
                                    `Fallback field type '${targetFt}' is not in the contract allow list.`,
                                    {
                                        location: {
                                            pointer: resolvePointer(
                                                ptr(fbPtr, "fieldType"),
                                                pointers,
                                            ),
                                        },
                                        detail: {
                                            registry: "fieldTypes",
                                            id: targetFt,
                                        },
                                    },
                                ),
                            );
                        }
                        const allowedFbKeys = new Set<string>([
                            "fieldType",
                            "readOnly",
                            "ui",
                            ...(FIELD_CONFIG_KEYS[targetFt] ?? []),
                        ]);
                        for (const fk of Object.keys(fallback)) {
                            if (
                                !fk.startsWith("x-") &&
                                !allowedFbKeys.has(fk)
                            ) {
                                diagnostics.push(
                                    createDiagnostic(
                                        "E_FALLBACK_TARGET",
                                        "validate-core",
                                        `Invalid key '${fk}' for fallback target '${targetFt}'.`,
                                        {
                                            location: {
                                                pointer: resolvePointer(
                                                    ptr(fbPtr, fk),
                                                    pointers,
                                                ),
                                            },
                                        },
                                    ),
                                );
                            }
                        }
                        if (
                            fallback["readOnly"] !== undefined &&
                            typeof fallback["readOnly"] !== "boolean"
                        ) {
                            diagnostics.push(
                                createDiagnostic(
                                    "E_FALLBACK_TARGET",
                                    "validate-core",
                                    "Fallback 'readOnly' must be a boolean.",
                                    {
                                        location: {
                                            pointer: resolvePointer(
                                                ptr(fbPtr, "readOnly"),
                                                pointers,
                                            ),
                                        },
                                    },
                                ),
                            );
                        }
                        // Validate fallback config & ui against target core field type.
                        const fbCtx: InputValidationCtx = {
                            diagnostics: [],
                            newerMinor: opts.newerMinor ?? false,
                            referencedTextKeys: new Set<string>(),
                            ...(opts.textFormat
                                ? { textFormat: opts.textFormat }
                                : {}),
                        };
                        validateBuiltinFieldConfig(
                            fbCtx,
                            targetFt,
                            { ...fallback },
                            fbPtr,
                        );
                        for (const fd of fbCtx.diagnostics) {
                            if (!fd.code.startsWith("W_")) {
                                diagnostics.push(
                                    createDiagnostic(
                                        "E_FALLBACK_TARGET",
                                        "validate-core",
                                        fd.message,
                                        {
                                            location: {
                                                pointer: resolvePointer(
                                                    fd.location?.pointer ??
                                                        fbPtr,
                                                    pointers,
                                                ),
                                            },
                                        },
                                    ),
                                );
                            }
                        }
                    }
                }

                if (entry) {
                    if (entry.config) {
                        const configObj: Record<string, unknown> = {};
                        for (const [k, v] of Object.entries(node)) {
                            if (
                                !FIELD_BASE_KEYS.has(k) &&
                                !k.startsWith("x-")
                            ) {
                                configObj[k] = v;
                            }
                        }
                        await runStandardSchema(
                            entry.config,
                            configObj,
                            pointer,
                            diagnostics,
                            pointers,
                        );
                    }
                    if (entry.ui && node["ui"] !== undefined) {
                        await runStandardSchema(
                            entry.ui,
                            node["ui"],
                            ptr(pointer, "ui"),
                            diagnostics,
                            pointers,
                        );
                    }
                } else if (fallback !== undefined) {
                    diagnostics.push(
                        createDiagnostic(
                            "W_FIELD_TYPE_FALLBACK",
                            "validate-core",
                            `Custom field type '${ft}' is not registered; using contract fallback.`,
                            {
                                location: {
                                    pointer: resolvePointer(ftPtr, pointers),
                                },
                            },
                        ),
                    );
                } else {
                    diagnostics.push(
                        createDiagnostic(
                            "W_UNKNOWN_FIELD_TYPE",
                            "validate-core",
                            `Custom field type '${ft}' is not registered.`,
                            {
                                location: {
                                    pointer: resolvePointer(ftPtr, pointers),
                                },
                            },
                        ),
                    );
                }
            }
        }

        if (node["kind"] === "group" && Array.isArray(node["children"])) {
            for (let i = 0; i < node["children"].length; i++) {
                await visitNode(
                    node["children"][i],
                    ptr(ptr(pointer, "children"), i),
                );
            }
        } else if (node["kind"] === "array" && node["item"] !== undefined) {
            await visitNode(node["item"], ptr(pointer, "item"));
        }
    }

    for (let i = 0; i < contract.structure.length; i++) {
        await visitNode(contract.structure[i], ptr("/structure", i));
    }

    if (nodeCount > maxNodes) {
        diagnostics.push(
            createDiagnostic(
                "E_LIMIT_EXCEEDED",
                "validate-core",
                `Contract node count ${String(nodeCount)} exceeds limit ${String(maxNodes)}.`,
                {
                    location: { pointer: "/structure" },
                    detail: {
                        limit: "nodes",
                        max: maxNodes,
                        actual: nodeCount,
                    },
                },
            ),
        );
    }

    return diagnostics;
}
