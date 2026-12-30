// Input validation (`validate-input`, step 3 of the load pipeline) powered by
// the static module-level Zod v4 schemas in `./schemas.ts`.
// Zero per-call schema construction and zero `.transform()` schema wrappers.

import { z } from "zod";

import { createDiagnostic, type Diagnostic } from "./diagnostics.js";
import {
    BUILTIN_FIELD_TYPES,
    CORE_FIELD_TYPES,
    parsePluginOptionKey,
    RESERVED_KEYS,
} from "./enums.js";
import {
    checkCoreMessageSyntax,
    isValidBcp47Tag,
    normalizeBcp47Tag,
} from "./locales.js";
import {
    ArrayUiSchema,
    AssetFieldSchema,
    AssetUiSchema,
    AsyncValidationRuleSchema,
    BooleanFieldSchema,
    BooleanUiSchema,
    CascadeConfigSchema,
    ChoiceUiSchema,
    ComputedConfigSchema,
    ConditionsSchema,
    ContentNodeSchema,
    DateTimeFieldSchema,
    DateTimeUiSchema,
    DynamicGroupNodeSchema,
    EffectSchema,
    ExpressionSchema,
    FieldFallbackSchemasByType,
    FieldPoliciesSchema,
    FormLayoutHintsSchema,
    FormSchemaInputValidator,
    GroupLayoutHintsSchema,
    GroupUiSchema,
    InputArrayNodeSchema,
    InputChoiceFieldSchema,
    InputGroupNodeSchema,
    InputMultiChoiceFieldSchema,
    JsonValueSchema,
    LayoutHintsSchema,
    LoadConfigSchema,
    LocaleBundleSchema,
    LocalizableStringSchema,
    MacroNodeSchema,
    MapSourceSchema,
    MultiAssetFieldSchema,
    NodeIdSchema,
    NumberFieldSchema,
    NumberUiSchema,
    ProviderSourceSchema,
    SelectOptionGroupSchema,
    SelectOptionSchema,
    StaticSourceSchema,
    SubmissionConfigSchema,
    TextFieldSchema,
    TextUiSchema,
    ValidationConfigSchema,
    ValidationRuleSchema,
} from "./schemas.js";
import type { StandardSchemaV1 } from "./standard-schema.js";
import type { FormSchemaInput, TextFormatChecker } from "./types.js";

const RESERVED_KEY_SET = new Set<string>(RESERVED_KEYS);
const BUILTIN_FIELD_TYPE_SET = new Set<string>(BUILTIN_FIELD_TYPES);
const CORE_FIELD_TYPE_SET = new Set<string>(CORE_FIELD_TYPES);

// Static key allowlists derived directly from the module-level Zod object schemas.
const ROOT_KEYS = new Set(Object.keys(FormSchemaInputValidator.shape));
const POLICIES_KEYS = new Set(Object.keys(FieldPoliciesSchema.shape));
const VALIDATION_CONFIG_KEYS = new Set(
    Object.keys(ValidationConfigSchema.shape),
);
const LOAD_CONFIG_KEYS = new Set(Object.keys(LoadConfigSchema.shape));
const SUBMISSION_CONFIG_KEYS = new Set(
    Object.keys(SubmissionConfigSchema.shape),
);
const LOCALE_BUNDLE_KEYS = new Set(Object.keys(LocaleBundleSchema.shape));
const CONTENT_KEYS = new Set(Object.keys(ContentNodeSchema.shape));
const GROUP_KEYS = new Set(Object.keys(InputGroupNodeSchema.shape));
const ARRAY_KEYS = new Set(Object.keys(InputArrayNodeSchema.shape));
const DYNAMIC_GROUP_KEYS = new Set(Object.keys(DynamicGroupNodeSchema.shape));
const CONDITIONS_KEYS = new Set(Object.keys(ConditionsSchema.shape));
const CONTENT_CONDITIONS_KEYS = new Set(["visible"]);
const FORM_LAYOUT_KEYS = new Set(Object.keys(FormLayoutHintsSchema.shape));
const LAYOUT_KEYS = new Set(Object.keys(LayoutHintsSchema.shape));
const GROUP_LAYOUT_KEYS = new Set(Object.keys(GroupLayoutHintsSchema.shape));
const LAYOUT_BREAKPOINT_KEYS = new Set(["xs", "sm", "md", "lg", "xl"]);
const EXPRESSION_KEYS = new Set(Object.keys(ExpressionSchema.shape));
const LOCALIZABLE_STRING_KEYS = new Set(
    Object.keys(LocalizableStringSchema.shape),
);
const VALIDATION_RULE_KEYS = new Set(Object.keys(ValidationRuleSchema.shape));
const ASYNC_VALIDATION_RULE_KEYS = new Set(
    Object.keys(AsyncValidationRuleSchema.shape),
);
const EFFECT_KEYS = new Set(Object.keys(EffectSchema.shape));
const COMPUTED_KEYS = new Set(Object.keys(ComputedConfigSchema.shape));
const CASCADE_KEYS = new Set(Object.keys(CascadeConfigSchema.shape));
const SELECT_OPTION_KEYS = new Set(Object.keys(SelectOptionSchema.shape));
const SELECT_OPTION_GROUP_KEYS = new Set(
    Object.keys(SelectOptionGroupSchema.shape),
);
const STATIC_SOURCE_KEYS = new Set(Object.keys(StaticSourceSchema.shape));
const MAP_SOURCE_KEYS = new Set(Object.keys(MapSourceSchema.shape));
const PROVIDER_SOURCE_KEYS = new Set(Object.keys(ProviderSourceSchema.shape));
const PROVIDER_CACHE_KEYS = new Set(["ttlMs", "key"]);

const FIELD_SCHEMA_BY_TYPE: Record<
    string,
    z.ZodType & { readonly shape: z.ZodRawShape }
> = {
    text: TextFieldSchema,
    number: NumberFieldSchema,
    boolean: BooleanFieldSchema,
    "date-time": DateTimeFieldSchema,
    choice: InputChoiceFieldSchema,
    "multi-choice": InputMultiChoiceFieldSchema,
    asset: AssetFieldSchema,
    "multi-asset": MultiAssetFieldSchema,
};

const FIELD_KEYS_BY_TYPE: Record<
    string,
    ReadonlySet<string>
> = Object.fromEntries(
    Object.entries(FIELD_SCHEMA_BY_TYPE).map(([ft, schema]) => [
        ft,
        new Set(Object.keys(schema.shape)),
    ]),
);

const UI_KEYS_BY_FIELD_TYPE: Record<string, ReadonlySet<string>> = {
    text: new Set(Object.keys(TextUiSchema.shape)),
    number: new Set(Object.keys(NumberUiSchema.shape)),
    boolean: new Set(Object.keys(BooleanUiSchema.shape)),
    "date-time": new Set(Object.keys(DateTimeUiSchema.shape)),
    choice: new Set(Object.keys(ChoiceUiSchema.shape)),
    "multi-choice": new Set(Object.keys(ChoiceUiSchema.shape)),
    asset: new Set(Object.keys(AssetUiSchema.shape)),
    "multi-asset": new Set(Object.keys(AssetUiSchema.shape)),
};

const GROUP_UI_KEYS = new Set(Object.keys(GroupUiSchema.shape));
const ARRAY_UI_KEYS = new Set(Object.keys(ArrayUiSchema.shape));
const CONTENT_UI_KEYS = new Set(["textFormat", "variant", "level", "tone"]);

const CUSTOM_FIELD_KNOWN_KEYS = new Set([
    ...Object.keys(BooleanFieldSchema.shape),
    "ui",
    "fallback",
]);

function isRevokedProxy(value: unknown): boolean {
    if (typeof value !== "object" || value === null) {
        return false;
    }
    try {
        Array.isArray(value);
        Object.getPrototypeOf(value);
        return false;
    } catch {
        return true;
    }
}

function safeIsArray(value: unknown): value is unknown[] {
    try {
        return Array.isArray(value);
    } catch {
        return false;
    }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    try {
        if (
            typeof value !== "object" ||
            value === null ||
            Array.isArray(value)
        ) {
            return false;
        }
        const proto = Object.getPrototypeOf(value) as unknown;
        return proto === Object.prototype || proto === null;
    } catch {
        return false;
    }
}

export function ptr(base: string, segment: string | number): string {
    const escaped = String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
    return `${base}/${escaped}`;
}

export function isExpressionLike(
    value: unknown,
): value is { lang: string; expr: unknown } {
    if (!isRecord(value)) {
        return false;
    }
    const keys = Object.keys(value);
    return keys.length === 2 && "lang" in value && "expr" in value;
}

export function zodIssuesToDiagnostics(
    issues: ReadonlyArray<z.core.$ZodIssue>,
    basePointer: string,
    phase: "validate-input" | "validate-core" = "validate-input",
): Diagnostic[] {
    const out: Diagnostic[] = [];
    for (const issue of issues) {
        let pointer = basePointer;
        for (const seg of issue.path) {
            if (typeof seg === "string" || typeof seg === "number") {
                pointer = ptr(pointer, seg);
            }
        }
        // Unwrap nested union branch issues when a branch has deeper path specificity
        if (
            issue.code === "invalid_union" &&
            Array.isArray(issue.errors) &&
            issue.errors.length > 0
        ) {
            const deepestBranch = issue.errors
                .filter((branch) => branch.some((sub) => sub.path.length > 0))
                .sort(
                    (a, b) =>
                        Math.max(...b.map((x) => x.path.length)) -
                        Math.max(...a.map((x) => x.path.length)),
                )[0];
            if (deepestBranch && deepestBranch.length > 0) {
                out.push(
                    ...zodIssuesToDiagnostics(deepestBranch, pointer, phase),
                );
                continue;
            }
        }
        const lastSeg = issue.path[issue.path.length - 1];
        const code =
            issue.code === "unrecognized_keys"
                ? "E_UNKNOWN_PROPERTY"
                : lastSeg === "id" && issue.code === "invalid_format"
                  ? "E_INVALID_ID"
                  : "E_SCHEMA";
        out.push(
            createDiagnostic(code, phase, issue.message, {
                location: { pointer },
            }),
        );
    }
    return out;
}

interface InputValidationContext {
    readonly diagnostics: Diagnostic[];
    readonly newerMinor: boolean;
    readonly textFormat: TextFormatChecker | undefined;
    readonly referencedTextKeys: Set<string>;
}

function safeOwnEntries(
    obj: Record<string, unknown>,
    pointer: string,
    diagnostics: Diagnostic[],
): Array<[string, unknown]> {
    const entries: Array<[string, unknown]> = [];
    for (const key of Object.keys(obj)) {
        try {
            entries.push([key, obj[key]]);
        } catch (err) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    `Failed reading property '${key}': ${err instanceof Error ? err.message : String(err)}`,
                    { location: { pointer: ptr(pointer, key) } },
                ),
            );
        }
    }
    return entries;
}

/**
 * Iteratively strips reserved keys (`__proto__`, `constructor`, `prototype`) from
 * arbitrary JSON-like trees without stack overflow on deeply nested values.
 * Detects true reference cycles without rejecting shared DAG references.
 */
function sanitizeDeepIterative(
    root: unknown,
    rootPointer: string,
    diagnostics: Diagnostic[],
    outerAncestors: Set<object>,
): unknown {
    if (root === null || typeof root !== "object") {
        return root;
    }
    if (isRevokedProxy(root)) {
        diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                "Uninspectable or revoked Proxy value is not valid JSON.",
                { location: { pointer: rootPointer } },
            ),
        );
        return undefined;
    }
    if (outerAncestors.has(root)) {
        diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                "Circular reference is not valid JSON.",
                { location: { pointer: rootPointer } },
            ),
        );
        return undefined;
    }
    if (!safeIsArray(root) && !isRecord(root)) {
        return root;
    }

    type Frame =
        | {
              kind: "enter";
              value: unknown;
              pointer: string;
              assign: (v: unknown) => void;
          }
        | { kind: "exit"; obj: object };

    let result: unknown = undefined;
    const active = new Set<object>(outerAncestors);
    const stack: Frame[] = [
        {
            kind: "enter",
            value: root,
            pointer: rootPointer,
            assign: (v) => {
                result = v;
            },
        },
    ];

    while (stack.length > 0) {
        const frame = stack.pop()!;
        if (frame.kind === "exit") {
            active.delete(frame.obj);
            continue;
        }
        const val = frame.value;
        if (val === null || typeof val !== "object") {
            frame.assign(val);
            continue;
        }
        if (isRevokedProxy(val)) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    "Uninspectable or revoked Proxy value is not valid JSON.",
                    { location: { pointer: frame.pointer } },
                ),
            );
            frame.assign(undefined);
            continue;
        }
        if (active.has(val)) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    "Circular reference is not valid JSON.",
                    { location: { pointer: frame.pointer } },
                ),
            );
            frame.assign(undefined);
            continue;
        }
        if (safeIsArray(val)) {
            active.add(val);
            let len = 0;
            try {
                len = val.length;
            } catch {
                diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "validate-input",
                        "Failed to read array length.",
                        { location: { pointer: frame.pointer } },
                    ),
                );
                frame.assign(undefined);
                continue;
            }
            const arr: unknown[] = Array.from({ length: len });
            frame.assign(arr);
            stack.push({ kind: "exit", obj: val });
            for (let i = len - 1; i >= 0; i--) {
                const idx = i;
                let elem: unknown;
                try {
                    elem = val[idx];
                } catch {
                    diagnostics.push(
                        createDiagnostic(
                            "E_SCHEMA",
                            "validate-input",
                            "Failed to read array element.",
                            { location: { pointer: ptr(frame.pointer, idx) } },
                        ),
                    );
                    continue;
                }
                stack.push({
                    kind: "enter",
                    value: elem,
                    pointer: ptr(frame.pointer, idx),
                    assign: (v) => {
                        arr[idx] = v;
                    },
                });
            }
            continue;
        }
        if (!isRecord(val)) {
            frame.assign(val);
            continue;
        }
        active.add(val);
        const out: Record<string, unknown> = {};
        frame.assign(out);
        stack.push({ kind: "exit", obj: val });
        const entries = safeOwnEntries(val, frame.pointer, diagnostics);
        for (let i = entries.length - 1; i >= 0; i--) {
            const [k, v] = entries[i]!;
            const keyPtr = ptr(frame.pointer, k);
            if (RESERVED_KEY_SET.has(k)) {
                diagnostics.push(
                    createDiagnostic(
                        "E_RESERVED_KEY",
                        "validate-input",
                        `Reserved key '${k}' is not allowed.`,
                        { location: { pointer: keyPtr } },
                    ),
                );
                continue;
            }
            stack.push({
                kind: "enter",
                value: v,
                pointer: keyPtr,
                assign: (child) => {
                    out[k] = child;
                },
            });
        }
    }

    return result;
}

function filterObjectKeys(
    raw: Record<string, unknown>,
    allowedKeys: ReadonlySet<string>,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
    opts: { allowX?: boolean; isUi?: boolean } = {},
): Record<string, unknown> {
    const allowX = opts.allowX ?? true;
    const isUi = opts.isUi ?? false;
    const out: Record<string, unknown> = {};

    for (const [key, val] of safeOwnEntries(raw, pointer, ctx.diagnostics)) {
        const keyPtr = ptr(pointer, key);
        if (RESERVED_KEY_SET.has(key)) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_RESERVED_KEY",
                    "validate-input",
                    `Reserved key '${key}' is not allowed.`,
                    { location: { pointer: keyPtr } },
                ),
            );
            continue;
        }
        if (isRevokedProxy(val)) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    "Uninspectable or revoked Proxy value is not valid JSON.",
                    { location: { pointer: keyPtr } },
                ),
            );
            continue;
        }
        if (allowedKeys.has(key)) {
            out[key] = sanitizeDeepIterative(
                val,
                keyPtr,
                ctx.diagnostics,
                ancestors,
            );
            continue;
        }
        if (allowX && key.startsWith("x-")) {
            const sanitizedVal = sanitizeDeepIterative(
                val,
                keyPtr,
                ctx.diagnostics,
                ancestors,
            );
            if (!JsonValueSchema.safeParse(sanitizedVal).success) {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "validate-input",
                        `Extension property '${key}' must be a valid JSON value.`,
                        { location: { pointer: keyPtr } },
                    ),
                );
                continue;
            }
            out[key] = sanitizedVal;
            continue;
        }
        if (isUi) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "W_UNKNOWN_UI_PROPERTY",
                    "validate-input",
                    `Unknown UI property '${key}' will be ignored.`,
                    { location: { pointer: keyPtr } },
                ),
            );
            const sanitizedVal = sanitizeDeepIterative(
                val,
                keyPtr,
                ctx.diagnostics,
                ancestors,
            );
            if (!JsonValueSchema.safeParse(sanitizedVal).success) {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "validate-input",
                        `Unknown UI property '${key}' must be a valid JSON value.`,
                        { location: { pointer: keyPtr } },
                    ),
                );
                continue;
            }
            out[key] = sanitizedVal;
            continue;
        }
        if (ctx.newerMinor) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "W_UNKNOWN_PROPERTY_NEWER_MINOR",
                    "validate-input",
                    `Unknown property '${key}' stripped under newer minor schemaVersion.`,
                    { location: { pointer: keyPtr } },
                ),
            );
            continue;
        }
        ctx.diagnostics.push(
            createDiagnostic(
                "E_UNKNOWN_PROPERTY",
                "validate-input",
                `Unknown property '${key}'.`,
                { location: { pointer: keyPtr } },
            ),
        );
    }
    return out;
}

function sanitizeExpression(
    raw: unknown,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
): unknown {
    if (!isRecord(raw)) {
        return raw;
    }
    return filterObjectKeys(raw, EXPRESSION_KEYS, pointer, ctx, ancestors, {
        allowX: false,
    });
}

function sanitizeCondition(
    raw: unknown,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
): unknown {
    if (isRecord(raw)) {
        return sanitizeExpression(raw, pointer, ctx, ancestors);
    }
    return raw;
}

function sanitizeText(
    raw: unknown,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
): unknown {
    if (typeof raw === "string") {
        checkMessage(raw, pointer, ctx);
        return raw;
    }
    if (!isRecord(raw)) {
        return raw;
    }
    const out = filterObjectKeys(
        raw,
        LOCALIZABLE_STRING_KEYS,
        pointer,
        ctx,
        ancestors,
    );
    if (typeof out["key"] === "string" && out["key"].length > 0) {
        ctx.referencedTextKeys.add(out["key"]);
    }
    if (typeof out["default"] === "string") {
        checkMessage(out["default"], ptr(pointer, "default"), ctx);
    }
    return out;
}

function sanitizeSelectOption(
    raw: unknown,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
): unknown {
    if (!isRecord(raw)) {
        return raw;
    }
    const out = filterObjectKeys(
        raw,
        SELECT_OPTION_KEYS,
        pointer,
        ctx,
        ancestors,
    );
    if (out["label"] !== undefined) {
        out["label"] = sanitizeText(
            out["label"],
            ptr(pointer, "label"),
            ctx,
            ancestors,
        );
    }
    if (isRecord(out["group"])) {
        const gOut = filterObjectKeys(
            out["group"],
            SELECT_OPTION_GROUP_KEYS,
            ptr(pointer, "group"),
            ctx,
            ancestors,
            { allowX: false },
        );
        if (gOut["label"] !== undefined) {
            gOut["label"] = sanitizeText(
                gOut["label"],
                ptr(ptr(pointer, "group"), "label"),
                ctx,
                ancestors,
            );
        }
        out["group"] = gOut;
    }
    return out;
}

function sanitizeOptionsSource(
    raw: unknown,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
): unknown {
    if (safeIsArray(raw)) {
        return raw.map((opt, idx) =>
            sanitizeSelectOption(opt, ptr(pointer, idx), ctx, ancestors),
        );
    }
    if (!isRecord(raw)) {
        return raw;
    }
    const source = raw["source"];
    if (source === "static") {
        const out = filterObjectKeys(
            raw,
            STATIC_SOURCE_KEYS,
            pointer,
            ctx,
            ancestors,
        );
        if (safeIsArray(out["items"])) {
            out["items"] = out["items"].map((opt, idx) =>
                sanitizeSelectOption(
                    opt,
                    ptr(ptr(pointer, "items"), idx),
                    ctx,
                    ancestors,
                ),
            );
        }
        if (out["filter"] !== undefined) {
            out["filter"] = sanitizeExpression(
                out["filter"],
                ptr(pointer, "filter"),
                ctx,
                ancestors,
            );
        }
        if (out["disableWhen"] !== undefined) {
            out["disableWhen"] = sanitizeExpression(
                out["disableWhen"],
                ptr(pointer, "disableWhen"),
                ctx,
                ancestors,
            );
        }
        return out;
    }
    if (source === "map") {
        const out = filterObjectKeys(
            raw,
            MAP_SOURCE_KEYS,
            pointer,
            ctx,
            ancestors,
        );
        if (isRecord(out["key"])) {
            out["key"] = sanitizeExpression(
                out["key"],
                ptr(pointer, "key"),
                ctx,
                ancestors,
            );
        }
        if (isRecord(out["map"])) {
            const mOut: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(out["map"])) {
                mOut[k] = safeIsArray(v)
                    ? v.map((opt, idx) =>
                          sanitizeSelectOption(
                              opt,
                              ptr(ptr(ptr(pointer, "map"), k), idx),
                              ctx,
                              ancestors,
                          ),
                      )
                    : v;
            }
            out["map"] = mOut;
        }
        if (safeIsArray(out["fallback"])) {
            out["fallback"] = out["fallback"].map((opt, idx) =>
                sanitizeSelectOption(
                    opt,
                    ptr(ptr(pointer, "fallback"), idx),
                    ctx,
                    ancestors,
                ),
            );
        }
        if (out["disableWhen"] !== undefined) {
            out["disableWhen"] = sanitizeExpression(
                out["disableWhen"],
                ptr(pointer, "disableWhen"),
                ctx,
                ancestors,
            );
        }
        return out;
    }
    if (source === "provider") {
        const out = filterObjectKeys(
            raw,
            PROVIDER_SOURCE_KEYS,
            pointer,
            ctx,
            ancestors,
        );
        if (isRecord(out["cache"])) {
            out["cache"] = filterObjectKeys(
                out["cache"],
                PROVIDER_CACHE_KEYS,
                ptr(pointer, "cache"),
                ctx,
                ancestors,
                { allowX: false },
            );
        }
        if (out["disableWhen"] !== undefined) {
            out["disableWhen"] = sanitizeExpression(
                out["disableWhen"],
                ptr(pointer, "disableWhen"),
                ctx,
                ancestors,
            );
        }
        return out;
    }
    return sanitizeDeepIterative(raw, pointer, ctx.diagnostics, ancestors);
}

function sanitizeNodeCommonSubfields(
    sanitized: Record<string, unknown>,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
    isContent = false,
): void {
    // Check reserved keys in `id` and `serializeAs` segments
    if (
        typeof sanitized["id"] === "string" &&
        RESERVED_KEY_SET.has(sanitized["id"])
    ) {
        ctx.diagnostics.push(
            createDiagnostic(
                "E_RESERVED_KEY",
                "validate-input",
                `Node id '${sanitized["id"]}' is a reserved key.`,
                { location: { pointer: ptr(pointer, "id") } },
            ),
        );
    }
    if (typeof sanitized["serializeAs"] === "string") {
        for (const seg of sanitized["serializeAs"].split(".")) {
            if (RESERVED_KEY_SET.has(seg)) {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_RESERVED_KEY",
                        "validate-input",
                        `Property 'serializeAs' contains reserved segment '${seg}'.`,
                        { location: { pointer: ptr(pointer, "serializeAs") } },
                    ),
                );
            }
        }
    }

    if (sanitized["label"] !== undefined) {
        sanitized["label"] = sanitizeText(
            sanitized["label"],
            ptr(pointer, "label"),
            ctx,
            ancestors,
        );
    }
    if (sanitized["description"] !== undefined) {
        sanitized["description"] = sanitizeText(
            sanitized["description"],
            ptr(pointer, "description"),
            ctx,
            ancestors,
        );
    }
    if (sanitized["placeholder"] !== undefined) {
        sanitized["placeholder"] = sanitizeText(
            sanitized["placeholder"],
            ptr(pointer, "placeholder"),
            ctx,
            ancestors,
        );
    }
    const nodeKind =
        typeof sanitized["kind"] === "string" ? sanitized["kind"] : undefined;
    const nodeFieldType =
        (nodeKind === "field" || nodeKind === undefined) &&
        typeof sanitized["fieldType"] === "string"
            ? sanitized["fieldType"]
            : undefined;
    if (nodeFieldType === "date-time") {
        if (isRecord(sanitized["min"])) {
            sanitized["min"] = sanitizeExpression(
                sanitized["min"],
                ptr(pointer, "min"),
                ctx,
                ancestors,
            );
        }
        if (isRecord(sanitized["max"])) {
            sanitized["max"] = sanitizeExpression(
                sanitized["max"],
                ptr(pointer, "max"),
                ctx,
                ancestors,
            );
        }
    }
    if (isRecord(sanitized["layout"])) {
        const nodeKind = sanitized["kind"];
        const isGroupLayout =
            nodeKind === "group" || nodeKind === "dynamic-group";
        const lOut = filterObjectKeys(
            sanitized["layout"],
            isGroupLayout ? GROUP_LAYOUT_KEYS : LAYOUT_KEYS,
            ptr(pointer, "layout"),
            ctx,
            ancestors,
        );
        if (isRecord(lOut["span"])) {
            lOut["span"] = filterObjectKeys(
                lOut["span"],
                LAYOUT_BREAKPOINT_KEYS,
                ptr(ptr(pointer, "layout"), "span"),
                ctx,
                ancestors,
            );
        }
        if (isRecord(lOut["start"])) {
            lOut["start"] = filterObjectKeys(
                lOut["start"],
                LAYOUT_BREAKPOINT_KEYS,
                ptr(ptr(pointer, "layout"), "start"),
                ctx,
                ancestors,
            );
        }
        if (isGroupLayout && isRecord(lOut["columns"])) {
            lOut["columns"] = filterObjectKeys(
                lOut["columns"],
                LAYOUT_BREAKPOINT_KEYS,
                ptr(ptr(pointer, "layout"), "columns"),
                ctx,
                ancestors,
            );
        }
        sanitized["layout"] = lOut;
    }
    if (isRecord(sanitized["conditions"])) {
        const condPtr = ptr(pointer, "conditions");
        const cOut = filterObjectKeys(
            sanitized["conditions"],
            isContent ? CONTENT_CONDITIONS_KEYS : CONDITIONS_KEYS,
            condPtr,
            ctx,
            ancestors,
        );
        for (const ck of ["visible", "disabled", "readOnly", "required"]) {
            if (cOut[ck] !== undefined) {
                cOut[ck] = sanitizeCondition(
                    cOut[ck],
                    ptr(condPtr, ck),
                    ctx,
                    ancestors,
                );
            }
        }
        sanitized["conditions"] = cOut;
    }
    if (safeIsArray(sanitized["validations"])) {
        sanitized["validations"] = sanitized["validations"].map((rule, idx) => {
            const rPtr = ptr(ptr(pointer, "validations"), idx);
            if (!isRecord(rule)) {
                return rule;
            }
            const rOut = filterObjectKeys(
                rule,
                VALIDATION_RULE_KEYS,
                rPtr,
                ctx,
                ancestors,
            );
            if (rOut["when"] !== undefined) {
                rOut["when"] = sanitizeCondition(
                    rOut["when"],
                    ptr(rPtr, "when"),
                    ctx,
                    ancestors,
                );
            }
            if (rOut["message"] !== undefined) {
                rOut["message"] = sanitizeText(
                    rOut["message"],
                    ptr(rPtr, "message"),
                    ctx,
                    ancestors,
                );
            }
            return rOut;
        });
    }
    if (safeIsArray(sanitized["asyncValidations"])) {
        sanitized["asyncValidations"] = sanitized["asyncValidations"].map(
            (rule, idx) => {
                const rPtr = ptr(ptr(pointer, "asyncValidations"), idx);
                if (!isRecord(rule)) {
                    return rule;
                }
                const rOut = filterObjectKeys(
                    rule,
                    ASYNC_VALIDATION_RULE_KEYS,
                    rPtr,
                    ctx,
                    ancestors,
                );
                if (rOut["when"] !== undefined) {
                    rOut["when"] = sanitizeCondition(
                        rOut["when"],
                        ptr(rPtr, "when"),
                        ctx,
                        ancestors,
                    );
                }
                if (rOut["pendingMessage"] !== undefined) {
                    rOut["pendingMessage"] = sanitizeText(
                        rOut["pendingMessage"],
                        ptr(rPtr, "pendingMessage"),
                        ctx,
                        ancestors,
                    );
                }
                return rOut;
            },
        );
    }
    if (safeIsArray(sanitized["effects"])) {
        sanitized["effects"] = sanitized["effects"].map((eff, idx) => {
            const ePtr = ptr(ptr(pointer, "effects"), idx);
            if (!isRecord(eff)) {
                return eff;
            }
            const eOut = filterObjectKeys(
                eff,
                EFFECT_KEYS,
                ePtr,
                ctx,
                ancestors,
            );
            if (eOut["when"] !== undefined) {
                eOut["when"] = sanitizeCondition(
                    eOut["when"],
                    ptr(ePtr, "when"),
                    ctx,
                    ancestors,
                );
            }
            return eOut;
        });
    }
    if (isRecord(sanitized["computed"])) {
        const compPtr = ptr(pointer, "computed");
        const cOut = filterObjectKeys(
            sanitized["computed"],
            COMPUTED_KEYS,
            compPtr,
            ctx,
            ancestors,
        );
        if (cOut["expr"] !== undefined) {
            cOut["expr"] = sanitizeExpression(
                cOut["expr"],
                ptr(compPtr, "expr"),
                ctx,
                ancestors,
            );
        }
        sanitized["computed"] = cOut;
    }
    if (nodeFieldType === "choice" || nodeFieldType === "multi-choice") {
        if (isRecord(sanitized["cascade"])) {
            sanitized["cascade"] = filterObjectKeys(
                sanitized["cascade"],
                CASCADE_KEYS,
                ptr(pointer, "cascade"),
                ctx,
                ancestors,
            );
        }
        if (safeIsArray(sanitized["onSelect"])) {
            sanitized["onSelect"] = sanitized["onSelect"].map((eff, idx) => {
                const ePtr = ptr(ptr(pointer, "onSelect"), idx);
                if (!isRecord(eff)) {
                    return eff;
                }
                const eOut = filterObjectKeys(
                    eff,
                    EFFECT_KEYS,
                    ePtr,
                    ctx,
                    ancestors,
                );
                if (eOut["when"] !== undefined) {
                    eOut["when"] = sanitizeCondition(
                        eOut["when"],
                        ptr(ePtr, "when"),
                        ctx,
                        ancestors,
                    );
                }
                return eOut;
            });
        }
    }
    if (isRecord(sanitized["ui"])) {
        const uiPtr = ptr(pointer, "ui");
        const uiTextKeys: readonly string[] =
            nodeFieldType === "text" || nodeFieldType === "number"
                ? ["prefix", "suffix"]
                : nodeKind === "array"
                  ? ["addLabel", "emptyText"]
                  : [];
        for (const uiTextKey of uiTextKeys) {
            if (sanitized["ui"][uiTextKey] !== undefined) {
                sanitized["ui"][uiTextKey] = sanitizeText(
                    sanitized["ui"][uiTextKey],
                    ptr(uiPtr, uiTextKey),
                    ctx,
                    ancestors,
                );
            }
        }
    }
    if (sanitized["pluginOptions"] !== undefined) {
        validatePluginOptionsKeys(
            sanitized["pluginOptions"],
            ptr(pointer, "pluginOptions"),
            ctx,
        );
    }
}

function validatePluginOptionsKeys(
    raw: unknown,
    pointer: string,
    ctx: InputValidationContext,
): void {
    if (!isRecord(raw)) {
        return;
    }
    for (const key of Object.keys(raw)) {
        if (RESERVED_KEY_SET.has(key)) {
            continue;
        }
        if (parsePluginOptionKey(key) === null) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_OPTION_KEY",
                    "validate-input",
                    `Invalid pluginOptions key '${key}'. Expected '<pluginName>@<major>' where <major> is a positive integer and non-built-in plugin names start with 'x-'.`,
                    { location: { pointer: ptr(pointer, key) } },
                ),
            );
        }
    }
}

function checkMessage(
    message: string,
    pointer: string,
    ctx: InputValidationContext,
): void {
    if (ctx.textFormat) {
        try {
            ctx.textFormat.validate(message);
        } catch (err) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_INVALID_MESSAGE",
                    "validate-input",
                    err instanceof Error ? err.message : String(err),
                    { location: { pointer } },
                ),
            );
        }
        return;
    }

    const res = checkCoreMessageSyntax(message);
    if (!res.ok) {
        if (res.kind === "icu-required") {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_MISSING",
                    "validate-input",
                    res.reason,
                    {
                        location: { pointer },
                        detail: {
                            plugin: "icu",
                            import: "@formgraph/engine/plugins/icu",
                        },
                    },
                ),
            );
        } else {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_INVALID_MESSAGE",
                    "validate-input",
                    res.reason,
                    { location: { pointer } },
                ),
            );
        }
    }
}

function validateNode(
    raw: unknown,
    pointer: string,
    ctx: InputValidationContext,
    ancestors: Set<object>,
): unknown {
    if (!isRecord(raw)) {
        ctx.diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                "Expected a node object.",
                { location: { pointer } },
            ),
        );
        return raw;
    }

    if (ancestors.has(raw)) {
        ctx.diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                "Circular reference in node tree.",
                { location: { pointer } },
            ),
        );
        return {};
    }

    // Macro node (15 §2): dispatched on `"macro" in raw`, preserves arbitrary args.
    if ("macro" in raw) {
        const sanitized = sanitizeDeepIterative(
            raw,
            pointer,
            ctx.diagnostics,
            ancestors,
        ) as Record<string, unknown>;
        if (
            typeof sanitized["id"] === "string" &&
            RESERVED_KEY_SET.has(sanitized["id"])
        ) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_RESERVED_KEY",
                    "validate-input",
                    `Node id '${sanitized["id"]}' is a reserved key.`,
                    { location: { pointer: ptr(pointer, "id") } },
                ),
            );
        }
        const parsed = MacroNodeSchema.safeParse(sanitized);
        if (!parsed.success) {
            ctx.diagnostics.push(
                ...zodIssuesToDiagnostics(parsed.error.issues, pointer),
            );
        }
        return sanitized;
    }

    const kind = raw["kind"];
    if (typeof kind !== "string") {
        ctx.diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                "Node must declare a string 'kind' or 'macro'.",
                { location: { pointer: ptr(pointer, "kind") } },
            ),
        );
        return sanitizeDeepIterative(raw, pointer, ctx.diagnostics, ancestors);
    }

    ancestors.add(raw);
    let sanitized: Record<string, unknown>;

    if (kind === "field") {
        const ft = raw["fieldType"];
        if (typeof ft !== "string") {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    "Field node must declare a string 'fieldType'.",
                    { location: { pointer: ptr(pointer, "fieldType") } },
                ),
            );
            ancestors.delete(raw);
            return sanitizeDeepIterative(
                raw,
                pointer,
                ctx.diagnostics,
                ancestors,
            );
        }

        if (BUILTIN_FIELD_TYPE_SET.has(ft)) {
            const allowed = FIELD_KEYS_BY_TYPE[ft]!;
            sanitized = filterObjectKeys(raw, allowed, pointer, ctx, ancestors);
            if (isRecord(raw["ui"])) {
                sanitized["ui"] = filterObjectKeys(
                    raw["ui"],
                    UI_KEYS_BY_FIELD_TYPE[ft]!,
                    ptr(pointer, "ui"),
                    ctx,
                    ancestors,
                    { isUi: true },
                );
            }
            if (
                (ft === "choice" || ft === "multi-choice") &&
                sanitized["options"] !== undefined
            ) {
                sanitized["options"] = sanitizeOptionsSource(
                    sanitized["options"],
                    ptr(pointer, "options"),
                    ctx,
                    ancestors,
                );
            }
            sanitizeNodeCommonSubfields(sanitized, pointer, ctx, ancestors);
            // Built-in fields with `fallback` are accepted in validate-input so
            // validate-core can emit `E_FALLBACK_TARGET`.
            const candidate =
                sanitized["fallback"] !== undefined
                    ? { ...sanitized, fallback: undefined }
                    : sanitized;
            const parsed = FIELD_SCHEMA_BY_TYPE[ft]!.safeParse(candidate);
            if (!parsed.success) {
                ctx.diagnostics.push(
                    ...zodIssuesToDiagnostics(parsed.error.issues, pointer),
                );
            }
        } else {
            ancestors.delete(raw);
            sanitized = sanitizeDeepIterative(
                raw,
                pointer,
                ctx.diagnostics,
                ancestors,
            ) as Record<string, unknown>;
            ancestors.add(raw);

            // If fallback targets a core field type, track its text keys and strip
            // newer-minor unknown keys while keeping invalid targets/types for validate-core.
            if (
                isRecord(sanitized["fallback"]) &&
                typeof sanitized["fallback"]["fieldType"] === "string" &&
                CORE_FIELD_TYPE_SET.has(sanitized["fallback"]["fieldType"])
            ) {
                const targetFt = sanitized["fallback"]["fieldType"];
                const fbPtr = ptr(pointer, "fallback");
                // Share referencedTextKeys with parent ctx, but isolate diagnostics so
                // invalid fallback shapes/unknown keys are reported by validate-core as E_FALLBACK_TARGET.
                const fbCtx: typeof ctx = {
                    ...ctx,
                    diagnostics: [],
                };
                let fbObj: Record<string, unknown> = {
                    ...sanitized["fallback"],
                };
                if (ctx.newerMinor) {
                    const fbSchema =
                        FieldFallbackSchemasByType[
                            targetFt as keyof typeof FieldFallbackSchemasByType
                        ];
                    const fbAllowed = new Set(Object.keys(fbSchema.shape));
                    fbObj = filterObjectKeys(
                        fbObj,
                        fbAllowed,
                        fbPtr,
                        fbCtx,
                        ancestors,
                    );
                }
                if (
                    (targetFt === "choice" || targetFt === "multi-choice") &&
                    fbObj["options"] !== undefined
                ) {
                    fbObj["options"] = sanitizeOptionsSource(
                        fbObj["options"],
                        ptr(fbPtr, "options"),
                        fbCtx,
                        ancestors,
                    );
                }
                if (
                    (targetFt === "choice" || targetFt === "multi-choice") &&
                    isRecord(fbObj["cascade"])
                ) {
                    fbObj["cascade"] = filterObjectKeys(
                        fbObj["cascade"],
                        CASCADE_KEYS,
                        ptr(fbPtr, "cascade"),
                        fbCtx,
                        ancestors,
                    );
                }
                if (
                    (targetFt === "choice" || targetFt === "multi-choice") &&
                    safeIsArray(fbObj["onSelect"])
                ) {
                    fbObj["onSelect"] = fbObj["onSelect"].map((e, i) => {
                        const ePtr = ptr(ptr(fbPtr, "onSelect"), i);
                        if (!isRecord(e)) {
                            return e;
                        }
                        const eOut = filterObjectKeys(
                            e,
                            EFFECT_KEYS,
                            ePtr,
                            fbCtx,
                            ancestors,
                        );
                        if (eOut["when"] !== undefined) {
                            eOut["when"] = sanitizeCondition(
                                eOut["when"],
                                ptr(ePtr, "when"),
                                fbCtx,
                                ancestors,
                            );
                        }
                        return eOut;
                    });
                }
                if (targetFt === "date-time" && isRecord(fbObj["min"])) {
                    fbObj["min"] = sanitizeExpression(
                        fbObj["min"],
                        ptr(fbPtr, "min"),
                        fbCtx,
                        ancestors,
                    );
                }
                if (targetFt === "date-time" && isRecord(fbObj["max"])) {
                    fbObj["max"] = sanitizeExpression(
                        fbObj["max"],
                        ptr(fbPtr, "max"),
                        fbCtx,
                        ancestors,
                    );
                }
                if (
                    (targetFt === "text" || targetFt === "number") &&
                    isRecord(fbObj["ui"])
                ) {
                    const uiPtr = ptr(fbPtr, "ui");
                    const fbUi: Record<string, unknown> = { ...fbObj["ui"] };
                    for (const uiTextKey of ["prefix", "suffix"] as const) {
                        if (fbUi[uiTextKey] !== undefined) {
                            fbUi[uiTextKey] = sanitizeText(
                                fbUi[uiTextKey],
                                ptr(uiPtr, uiTextKey),
                                fbCtx,
                                ancestors,
                            );
                        }
                    }
                    fbObj["ui"] = fbUi;
                }
                for (const d of fbCtx.diagnostics) {
                    if (
                        d.code === "W_UNKNOWN_PROPERTY_NEWER_MINOR" ||
                        d.code === "E_RESERVED_KEY"
                    ) {
                        ctx.diagnostics.push(d);
                    }
                }
                if (ctx.newerMinor) {
                    sanitized["fallback"] = fbObj;
                }
            }

            sanitizeNodeCommonSubfields(sanitized, pointer, ctx, ancestors);

            const baseCheck: Record<string, unknown> = {
                kind: "field",
                fieldType: "boolean",
            };
            for (const key of CUSTOM_FIELD_KNOWN_KEYS) {
                if (
                    key !== "kind" &&
                    key !== "fieldType" &&
                    key !== "ui" &&
                    key !== "fallback" &&
                    sanitized[key] !== undefined
                ) {
                    baseCheck[key] = sanitized[key];
                }
            }
            const parsed = BooleanFieldSchema.safeParse(baseCheck);
            if (!parsed.success) {
                ctx.diagnostics.push(
                    ...zodIssuesToDiagnostics(parsed.error.issues, pointer),
                );
            }
            // Validate custom config keys and `ui` are valid JSON values (plain objects/primitives)
            for (const [k, v] of Object.entries(sanitized)) {
                if (k === "fallback" || CUSTOM_FIELD_KNOWN_KEYS.has(k)) {
                    continue;
                }
                const jRes = JsonValueSchema.safeParse(v);
                if (!jRes.success) {
                    ctx.diagnostics.push(
                        createDiagnostic(
                            "E_SCHEMA",
                            "validate-input",
                            `Custom field property '${k}' must be a JSON value.`,
                            { location: { pointer: ptr(pointer, k) } },
                        ),
                    );
                }
            }
            if (sanitized["ui"] !== undefined) {
                if (!isRecord(sanitized["ui"])) {
                    ctx.diagnostics.push(
                        createDiagnostic(
                            "E_SCHEMA",
                            "validate-input",
                            "Custom field 'ui' must be a plain JSON object.",
                            { location: { pointer: ptr(pointer, "ui") } },
                        ),
                    );
                } else {
                    const uiJsonRes = JsonValueSchema.safeParse(
                        sanitized["ui"],
                    );
                    if (!uiJsonRes.success) {
                        ctx.diagnostics.push(
                            createDiagnostic(
                                "E_SCHEMA",
                                "validate-input",
                                "Custom field 'ui' must contain only JSON values.",
                                { location: { pointer: ptr(pointer, "ui") } },
                            ),
                        );
                    }
                }
            }
        }
        ancestors.delete(raw);
        return sanitized;
    }

    if (kind === "group") {
        sanitized = filterObjectKeys(raw, GROUP_KEYS, pointer, ctx, ancestors);
        if (isRecord(raw["ui"])) {
            sanitized["ui"] = filterObjectKeys(
                raw["ui"],
                GROUP_UI_KEYS,
                ptr(pointer, "ui"),
                ctx,
                ancestors,
                { isUi: true },
            );
        }
        if (safeIsArray(sanitized["nodes"])) {
            sanitized["nodes"] = sanitized["nodes"].map((child, idx) =>
                validateNode(
                    child,
                    ptr(ptr(pointer, "nodes"), idx),
                    ctx,
                    ancestors,
                ),
            );
        }
        sanitizeNodeCommonSubfields(sanitized, pointer, ctx, ancestors);
        const groupShell = { ...sanitized, nodes: [] };
        const parsed = InputGroupNodeSchema.safeParse(groupShell);
        if (!parsed.success) {
            ctx.diagnostics.push(
                ...zodIssuesToDiagnostics(parsed.error.issues, pointer),
            );
        } else if (!safeIsArray(sanitized["nodes"])) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    "Group 'nodes' must be an array.",
                    { location: { pointer: ptr(pointer, "nodes") } },
                ),
            );
        }
        ancestors.delete(raw);
        return sanitized;
    }

    if (kind === "array") {
        sanitized = filterObjectKeys(raw, ARRAY_KEYS, pointer, ctx, ancestors);
        if (isRecord(raw["ui"])) {
            sanitized["ui"] = filterObjectKeys(
                raw["ui"],
                ARRAY_UI_KEYS,
                ptr(pointer, "ui"),
                ctx,
                ancestors,
                { isUi: true },
            );
        }
        if (raw["item"] !== undefined) {
            if (isRecord(raw["item"]) && raw["item"]["kind"] === "content") {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "validate-input",
                        "Array 'item' cannot be a 'content' node.",
                        { location: { pointer: ptr(pointer, "item") } },
                    ),
                );
            }
            if (
                isRecord(raw["item"]) &&
                raw["item"]["kind"] === "group" &&
                raw["item"]["dataScope"] === false
            ) {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "validate-input",
                        "Array item groups always create a row data scope; 'dataScope: false' is not allowed.",
                        {
                            location: {
                                pointer: ptr(ptr(pointer, "item"), "dataScope"),
                            },
                        },
                    ),
                );
            }
            sanitized["item"] = validateNode(
                raw["item"],
                ptr(pointer, "item"),
                ctx,
                ancestors,
            );
        } else {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    "Array node must define 'item'.",
                    { location: { pointer: ptr(pointer, "item") } },
                ),
            );
        }
        sanitizeNodeCommonSubfields(sanitized, pointer, ctx, ancestors);
        const arrayShell = {
            ...sanitized,
            item: { kind: "content", id: "_placeholder" },
        };
        const parsed = InputArrayNodeSchema.safeParse(arrayShell);
        if (!parsed.success) {
            ctx.diagnostics.push(
                ...zodIssuesToDiagnostics(parsed.error.issues, pointer),
            );
        }
        ancestors.delete(raw);
        return sanitized;
    }

    if (kind === "dynamic-group") {
        sanitized = filterObjectKeys(
            raw,
            DYNAMIC_GROUP_KEYS,
            pointer,
            ctx,
            ancestors,
        );
        if (isRecord(raw["ui"])) {
            sanitized["ui"] = filterObjectKeys(
                raw["ui"],
                GROUP_UI_KEYS,
                ptr(pointer, "ui"),
                ctx,
                ancestors,
                { isUi: true },
            );
        }
        sanitizeNodeCommonSubfields(sanitized, pointer, ctx, ancestors);
        const parsed = DynamicGroupNodeSchema.safeParse(sanitized);
        if (!parsed.success) {
            ctx.diagnostics.push(
                ...zodIssuesToDiagnostics(parsed.error.issues, pointer),
            );
        }
        ancestors.delete(raw);
        return sanitized;
    }

    if (kind === "content") {
        sanitized = filterObjectKeys(
            raw,
            CONTENT_KEYS,
            pointer,
            ctx,
            ancestors,
        );
        if (isRecord(raw["ui"])) {
            sanitized["ui"] = filterObjectKeys(
                raw["ui"],
                CONTENT_UI_KEYS,
                ptr(pointer, "ui"),
                ctx,
                ancestors,
                { isUi: true },
            );
        }
        sanitizeNodeCommonSubfields(sanitized, pointer, ctx, ancestors, true);
        const parsed = ContentNodeSchema.safeParse(sanitized);
        if (!parsed.success) {
            ctx.diagnostics.push(
                ...zodIssuesToDiagnostics(parsed.error.issues, pointer),
            );
        }
        ancestors.delete(raw);
        return sanitized;
    }

    ctx.diagnostics.push(
        createDiagnostic(
            "E_SCHEMA",
            "validate-input",
            `Unknown node kind '${kind}'.`,
            { location: { pointer: ptr(pointer, "kind") } },
        ),
    );
    ancestors.delete(raw);
    return sanitizeDeepIterative(raw, pointer, ctx.diagnostics, ancestors);
}

export interface ValidateInputOptions {
    readonly newerMinor?: boolean;
    readonly textFormat?: TextFormatChecker;
}

export function validateSchemaInputWithValidators(
    input: unknown,
    opts: ValidateInputOptions = {},
): { sanitized: FormSchemaInput; diagnostics: Diagnostic[] } {
    const ctx: InputValidationContext = {
        diagnostics: [],
        newerMinor: opts.newerMinor ?? false,
        textFormat: opts.textFormat,
        referencedTextKeys: new Set<string>(),
    };

    if (!isRecord(input)) {
        ctx.diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                "Form schema must be a JSON object.",
                { location: { pointer: "" } },
            ),
        );
        return {
            sanitized: {} as FormSchemaInput,
            diagnostics: ctx.diagnostics,
        };
    }

    const ancestors = new Set<object>([input]);
    const sanitized = filterObjectKeys(input, ROOT_KEYS, "", ctx, ancestors);

    if (isRecord(sanitized["layout"])) {
        const formLayoutOut = filterObjectKeys(
            sanitized["layout"],
            FORM_LAYOUT_KEYS,
            "/layout",
            ctx,
            ancestors,
        );
        if (isRecord(formLayoutOut["columns"])) {
            formLayoutOut["columns"] = filterObjectKeys(
                formLayoutOut["columns"],
                LAYOUT_BREAKPOINT_KEYS,
                "/layout/columns",
                ctx,
                ancestors,
            );
        }
        sanitized["layout"] = formLayoutOut;
    }
    if (isRecord(sanitized["policies"])) {
        sanitized["policies"] = filterObjectKeys(
            sanitized["policies"],
            POLICIES_KEYS,
            "/policies",
            ctx,
            ancestors,
        );
    }
    if (isRecord(sanitized["validation"])) {
        sanitized["validation"] = filterObjectKeys(
            sanitized["validation"],
            VALIDATION_CONFIG_KEYS,
            "/validation",
            ctx,
            ancestors,
        );
    }
    if (isRecord(sanitized["load"])) {
        sanitized["load"] = filterObjectKeys(
            sanitized["load"],
            LOAD_CONFIG_KEYS,
            "/load",
            ctx,
            ancestors,
        );
    }
    if (isRecord(sanitized["submission"])) {
        sanitized["submission"] = filterObjectKeys(
            sanitized["submission"],
            SUBMISSION_CONFIG_KEYS,
            "/submission",
            ctx,
            ancestors,
        );
    }
    if (sanitized["title"] !== undefined) {
        sanitized["title"] = sanitizeText(
            sanitized["title"],
            "/title",
            ctx,
            ancestors,
        );
    }
    if (sanitized["pluginOptions"] !== undefined) {
        validatePluginOptionsKeys(
            sanitized["pluginOptions"],
            "/pluginOptions",
            ctx,
        );
    }

    // Validate top-level nodes individually so all diagnostics are collected (17 §1)
    if (safeIsArray(sanitized["nodes"])) {
        sanitized["nodes"] = sanitized["nodes"].map((node, idx) =>
            validateNode(node, ptr("/nodes", idx), ctx, ancestors),
        );
    }

    // Validate root shell against the static FormSchemaInputValidator
    // (nodes and inline locale objects are validated individually below so
    // newer-minor filtering and collect-all diagnostics apply per entry).
    const rootShell: Record<string, unknown> = {
        ...sanitized,
        nodes: [],
    };
    if (isRecord(sanitized["locales"])) {
        delete rootShell["locales"];
    }
    const rootParsed = FormSchemaInputValidator.safeParse(rootShell);
    if (!rootParsed.success) {
        ctx.diagnostics.push(
            ...zodIssuesToDiagnostics(rootParsed.error.issues, ""),
        );
    }
    if (!safeIsArray(sanitized["nodes"])) {
        ctx.diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                "Schema 'nodes' must be an array.",
                { location: { pointer: "/nodes" } },
            ),
        );
    }

    // Validate inline locales (10 §3.2) via `bcp-47` + cross-check translation keys
    if (isRecord(sanitized["locales"])) {
        const sanitizedLocales: Record<string, unknown> = {};
        const seenNormalized = new Map<string, string>();
        const bundleEntries: Array<{
            tag: string;
            normalized: string;
            tagPtr: string;
            keys: Set<string>;
        }> = [];

        for (const [tag, rawBundle] of safeOwnEntries(
            sanitized["locales"],
            "/locales",
            ctx.diagnostics,
        )) {
            const tagPtr = ptr("/locales", tag);
            if (RESERVED_KEY_SET.has(tag)) {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_RESERVED_KEY",
                        "validate-input",
                        `Reserved key '${tag}' is not allowed.`,
                        { location: { pointer: tagPtr } },
                    ),
                );
                continue;
            }
            const normalized = isValidBcp47Tag(tag)
                ? normalizeBcp47Tag(tag)
                : tag;
            if (!isValidBcp47Tag(tag)) {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_INVALID_LOCALE",
                        "validate-input",
                        `Invalid BCP 47 locale tag '${tag}'.`,
                        { location: { pointer: tagPtr } },
                    ),
                );
            } else {
                const prev = seenNormalized.get(normalized);
                if (prev !== undefined) {
                    ctx.diagnostics.push(
                        createDiagnostic(
                            "E_DUPLICATE_LOCALE",
                            "validate-input",
                            `Locale '${tag}' duplicates '${prev}' after BCP 47 normalization ('${normalized}').`,
                            { location: { pointer: tagPtr } },
                        ),
                    );
                } else {
                    seenNormalized.set(normalized, tag);
                }
            }

            if (!isRecord(rawBundle)) {
                ctx.diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "validate-input",
                        `Locale bundle for '${tag}' must be an object.`,
                        { location: { pointer: tagPtr } },
                    ),
                );
                continue;
            }

            const bundle = filterObjectKeys(
                rawBundle,
                LOCALE_BUNDLE_KEYS,
                tagPtr,
                ctx,
                ancestors,
            );
            sanitizedLocales[tag] = bundle;

            const bundleParsed = LocaleBundleSchema.safeParse(bundle);
            if (!bundleParsed.success) {
                ctx.diagnostics.push(
                    ...zodIssuesToDiagnostics(
                        bundleParsed.error.issues,
                        tagPtr,
                    ),
                );
            }

            const bundleKeys = new Set<string>();
            if (isRecord(bundle["translations"])) {
                const translations = bundle["translations"];
                for (const [k, v] of Object.entries(translations)) {
                    bundleKeys.add(k);
                    if (typeof v === "string") {
                        checkMessage(
                            v,
                            ptr(ptr(tagPtr, "translations"), k),
                            ctx,
                        );
                    }
                }
            }
            bundleEntries.push({
                tag,
                normalized,
                tagPtr,
                keys: bundleKeys,
            });
        }

        const keysByNormalized = new Map<string, Set<string>>();
        for (const entry of bundleEntries) {
            if (!keysByNormalized.has(entry.normalized)) {
                keysByNormalized.set(entry.normalized, entry.keys);
            }
        }

        const hasKeyInChain = (normalized: string, key: string): boolean => {
            let cur = normalized;
            while (cur.length > 0) {
                if (keysByNormalized.get(cur)?.has(key)) {
                    return true;
                }
                const dash = cur.lastIndexOf("-");
                if (dash === -1) {
                    break;
                }
                cur = cur.slice(0, dash);
            }
            return false;
        };

        for (const entry of bundleEntries) {
            for (const refKey of ctx.referencedTextKeys) {
                if (!hasKeyInChain(entry.normalized, refKey)) {
                    ctx.diagnostics.push(
                        createDiagnostic(
                            "W_MISSING_TRANSLATION",
                            "validate-input",
                            `Locale '${entry.tag}' is missing translation for key '${refKey}'.`,
                            { location: { pointer: entry.tagPtr } },
                        ),
                    );
                }
            }
            for (const bundleKey of entry.keys) {
                if (!ctx.referencedTextKeys.has(bundleKey)) {
                    ctx.diagnostics.push(
                        createDiagnostic(
                            "W_UNUSED_TRANSLATION",
                            "validate-input",
                            `Locale '${entry.tag}' defines unused translation key '${bundleKey}'.`,
                            {
                                location: {
                                    pointer: ptr(
                                        ptr(entry.tagPtr, "translations"),
                                        bundleKey,
                                    ),
                                },
                            },
                        ),
                    );
                }
            }
        }

        sanitized["locales"] = sanitizedLocales;
    }

    return {
        sanitized: sanitized as unknown as FormSchemaInput,
        diagnostics: ctx.diagnostics,
    };
}

/**
 * Default Standard Schema v1 validator for `FormSchemaInput` (01 §7),
 * backed by the static Zod v4 schemas and Formgraph input diagnostics.
 */
export const schemaInputValidator: StandardSchemaV1<unknown, FormSchemaInput> =
    {
        "~standard": {
            version: 1,
            vendor: "formgraph",
            validate(value: unknown) {
                const { sanitized, diagnostics } =
                    validateSchemaInputWithValidators(value);
                const errors = diagnostics.filter((d) =>
                    d.code.startsWith("E_"),
                );
                if (errors.length === 0) {
                    return { value: sanitized };
                }
                return {
                    issues: errors.map((d) => ({
                        message: d.message,
                        path: d.location?.pointer
                            ? d.location.pointer
                                  .split("/")
                                  .slice(1)
                                  .map((seg) =>
                                      seg
                                          .replace(/~1/g, "/")
                                          .replace(/~0/g, "~"),
                                  )
                            : undefined,
                    })),
                };
            },
        },
    };

export function validateFallbackWithSchemas(
    fallback: Record<string, unknown>,
    targetFt: keyof typeof FieldFallbackSchemasByType,
    fbPtr: string,
    opts: ValidateInputOptions = {},
): Diagnostic[] {
    const ctx: InputValidationContext = {
        diagnostics: [],
        newerMinor: opts.newerMinor ?? false,
        textFormat: opts.textFormat,
        referencedTextKeys: new Set<string>(),
    };
    const fbSchema = FieldFallbackSchemasByType[targetFt];
    const fbAllowed = new Set(Object.keys(fbSchema.shape));
    const ancestors = new Set<object>([fallback]);
    const sanitized = filterObjectKeys(
        fallback,
        fbAllowed,
        fbPtr,
        ctx,
        ancestors,
    );
    if (isRecord(sanitized["ui"])) {
        sanitized["ui"] = filterObjectKeys(
            sanitized["ui"],
            UI_KEYS_BY_FIELD_TYPE[targetFt]!,
            ptr(fbPtr, "ui"),
            ctx,
            ancestors,
            { isUi: true },
        );
        if (!JsonValueSchema.safeParse(sanitized["ui"]).success) {
            ctx.diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-core",
                    "Fallback 'ui' must contain only valid JSON values.",
                    { location: { pointer: ptr(fbPtr, "ui") } },
                ),
            );
        }
    }
    if (
        (targetFt === "choice" || targetFt === "multi-choice") &&
        sanitized["options"] !== undefined
    ) {
        sanitized["options"] = sanitizeOptionsSource(
            sanitized["options"],
            ptr(fbPtr, "options"),
            ctx,
            ancestors,
        );
    }
    sanitizeNodeCommonSubfields(sanitized, fbPtr, ctx, ancestors);
    const parsed = fbSchema.safeParse(sanitized);
    if (!parsed.success) {
        ctx.diagnostics.push(
            ...zodIssuesToDiagnostics(
                parsed.error.issues,
                fbPtr,
                "validate-core",
            ),
        );
    }
    return ctx.diagnostics;
}

export { ExpressionSchema, NodeIdSchema };
