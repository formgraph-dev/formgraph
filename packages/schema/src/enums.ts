// Single source of truth for enumerated schema values (D21).
// Zod enum schemas drive TypeScript types (`z.infer`), runtime validation, and JSON Schema (`z.toJSONSchema`).

import { z } from "zod";

export const XExtensionStringSchema = z
    .string()
    .regex(/^x-[a-z0-9]+(?:-[a-z0-9]+)*$/) as z.ZodType<`x-${string}`>;

export const NodeKindSchema = z.enum([
    "field",
    "group",
    "array",
    "dynamic-group",
    "content",
]);
export const NODE_KINDS = NodeKindSchema.options;
export type NodeKind = z.infer<typeof NodeKindSchema>;

export const CoreFieldTypeSchema = z.enum([
    "text",
    "number",
    "boolean",
    "date-time",
    "choice",
    "multi-choice",
]);
export const CORE_FIELD_TYPES = CoreFieldTypeSchema.options;
export type CoreFieldType = z.infer<typeof CoreFieldTypeSchema>;

export const AssetFieldTypeSchema = z.enum(["asset", "multi-asset"]);
export const ASSET_FIELD_TYPES = AssetFieldTypeSchema.options;
export type AssetFieldType = z.infer<typeof AssetFieldTypeSchema>;

export const BuiltinFieldTypeSchema = z.enum([
    ...CoreFieldTypeSchema.options,
    ...AssetFieldTypeSchema.options,
]);
export const BUILTIN_FIELD_TYPES = BuiltinFieldTypeSchema.options;
export type BuiltinFieldType = z.infer<typeof BuiltinFieldTypeSchema>;

export const HiddenPolicySchema = z.enum(["keep", "exclude", "clear"]);
export const HIDDEN_POLICIES = HiddenPolicySchema.options;
export type HiddenPolicy = z.infer<typeof HiddenPolicySchema>;

export const DisabledPolicySchema = z.enum(["keep", "exclude"]);
export const DISABLED_POLICIES = DisabledPolicySchema.options;
export type DisabledPolicy = z.infer<typeof DisabledPolicySchema>;

export const GranularitySchema = z.enum(["date", "time", "date-time"]);
export const GRANULARITIES = GranularitySchema.options;
export type Granularity = z.infer<typeof GranularitySchema>;

export const AssetStatusSchema = z.enum([
    "pending",
    "processing",
    "ready",
    "error",
]);
export const ASSET_STATUSES = AssetStatusSchema.options;
export type AssetStatus = z.infer<typeof AssetStatusSchema>;

export const OrphanPolicySchema = z.enum(["discard", "stash"]);
export const ORPHAN_POLICIES = OrphanPolicySchema.options;
export type OrphanPolicy = z.infer<typeof OrphanPolicySchema>;

export const LoadingBehaviorSchema = z.enum(["keep-stale", "empty"]);
export const LOADING_BEHAVIORS = LoadingBehaviorSchema.options;
export type LoadingBehavior = z.infer<typeof LoadingBehaviorSchema>;

export const FacetSchema = z.enum([
    "value",
    "visible",
    "disabled",
    "read-only",
    "required",
    "validation",
    "options",
    "computed",
    "default",
    "label",
    "message",
]);
export const FACETS = FacetSchema.options;
export type Facet = z.infer<typeof FacetSchema>;

export const ValidationTriggerSchema = z.enum(["change", "blur", "submit"]);
export const VALIDATION_TRIGGERS = ValidationTriggerSchema.options;
export type ValidationTrigger = z.infer<typeof ValidationTriggerSchema>;

export const ValidationModeSchema = z.enum([
    "change",
    "blur",
    "submit",
    "touched",
]);
export const VALIDATION_MODES = ValidationModeSchema.options;
export type ValidationMode = z.infer<typeof ValidationModeSchema>;

export const RevalidationModeSchema = z.enum(["change", "blur", "submit"]);
export const REVALIDATION_MODES = RevalidationModeSchema.options;
export type RevalidationMode = z.infer<typeof RevalidationModeSchema>;

export const CoreSeveritySchema = z.enum(["error", "warning", "info"]);
export const CORE_SEVERITIES = CoreSeveritySchema.options;
export type CoreSeverity = z.infer<typeof CoreSeveritySchema>;
export const SeveritySchema = z.union([
    CoreSeveritySchema,
    XExtensionStringSchema,
]);
export type Severity = z.infer<typeof SeveritySchema>;

export const NoticeSourceSchema = z.enum([
    "sync",
    "async",
    "external",
    "group",
    "input",
    "component",
    "plugin",
]);
export const NOTICE_SOURCES = NoticeSourceSchema.options;
export type NoticeSource = z.infer<typeof NoticeSourceSchema>;

export const EffectEventSchema = z.enum(["change", "blur"]);
export const EFFECT_EVENTS = EffectEventSchema.options;
export type EffectEvent = z.infer<typeof EffectEventSchema>;

export const CoreEffectActionSchema = z.enum([
    "clear",
    "set",
    "reset",
    "revert",
    "validate",
]);
export const CORE_EFFECT_ACTIONS = CoreEffectActionSchema.options;
export type CoreEffectAction = z.infer<typeof CoreEffectActionSchema>;
export const EffectActionSchema = z.union([
    CoreEffectActionSchema,
    XExtensionStringSchema,
]);
export type EffectAction = z.infer<typeof EffectActionSchema>;

export const OptionSourceKindSchema = z.enum(["static", "map", "provider"]);
export const OPTION_SOURCE_KINDS = OptionSourceKindSchema.options;
export type OptionSourceKind = z.infer<typeof OptionSourceKindSchema>;

export const CascadeWhenEmptySchema = z.enum([
    "disable",
    "hide",
    "show-empty",
    "load",
]);
export const CASCADE_WHEN_EMPTY = CascadeWhenEmptySchema.options;
export type CascadeWhenEmpty = z.infer<typeof CascadeWhenEmptySchema>;

export const CascadeOnChangeSchema = z.enum([
    "keep-if-valid",
    "clear",
    "reset",
    "keep",
]);
export const CASCADE_ON_CHANGE = CascadeOnChangeSchema.options;
export type CascadeOnChange = z.infer<typeof CascadeOnChangeSchema>;

export const ProviderTriggerSchema = z.enum(["mount", "open", "query"]);
export const PROVIDER_TRIGGERS = ProviderTriggerSchema.options;
export type ProviderTrigger = z.infer<typeof ProviderTriggerSchema>;

export const ProviderCacheKeySchema = z.enum(["deps", "deps-query"]);
export const PROVIDER_CACHE_KEYS = ProviderCacheKeySchema.options;
export type ProviderCacheKey = z.infer<typeof ProviderCacheKeySchema>;

export const ReloadPolicySchema = z.enum([
    "preserve-edits",
    "replace",
    "replace-unchanged",
]);
export const RELOAD_POLICIES = ReloadPolicySchema.options;
export type ReloadPolicy = z.infer<typeof ReloadPolicySchema>;

export const LoadMissingPolicySchema = z.enum(["default", "empty"]);
export const LOAD_MISSING_POLICIES = LoadMissingPolicySchema.options;
export type LoadMissingPolicy = z.infer<typeof LoadMissingPolicySchema>;

export const SubmissionModeSchema = z.enum(["full", "patch"]);
export const SUBMISSION_MODES = SubmissionModeSchema.options;
export type SubmissionMode = z.infer<typeof SubmissionModeSchema>;

export const GatePolicySchema = z.enum(["allow", "confirm", "block"]);
export const GATE_POLICIES = GatePolicySchema.options;
export type GatePolicy = z.infer<typeof GatePolicySchema>;

export const ConflictPolicySchema = z.enum(["block", "allow"]);
export const CONFLICT_POLICIES = ConflictPolicySchema.options;
export type ConflictPolicy = z.infer<typeof ConflictPolicySchema>;

export const TextUiVariantBaseSchema = z.enum([
    "input",
    "textarea",
    "password",
]);
export const TEXT_UI_VARIANTS = TextUiVariantBaseSchema.options;
export const TextUiVariantSchema = z.union([
    TextUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type TextUiVariant = z.infer<typeof TextUiVariantSchema>;

export const TextInputModeSchema = z.enum([
    "text",
    "email",
    "tel",
    "url",
    "numeric",
]);
export const TEXT_INPUT_MODES = TextInputModeSchema.options;
export type TextInputMode = z.infer<typeof TextInputModeSchema>;

export const NumberUiVariantBaseSchema = z.enum(["input", "slider"]);
export const NUMBER_UI_VARIANTS = NumberUiVariantBaseSchema.options;
export const NumberUiVariantSchema = z.union([
    NumberUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type NumberUiVariant = z.infer<typeof NumberUiVariantSchema>;

export const NumberFormatSchema = z.enum(["plain", "currency", "percent"]);
export const NUMBER_FORMATS = NumberFormatSchema.options;
export type NumberFormat = z.infer<typeof NumberFormatSchema>;

export const BooleanUiVariantBaseSchema = z.enum(["checkbox", "switch"]);
export const BOOLEAN_UI_VARIANTS = BooleanUiVariantBaseSchema.options;
export const BooleanUiVariantSchema = z.union([
    BooleanUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type BooleanUiVariant = z.infer<typeof BooleanUiVariantSchema>;

export const DateTimeUiVariantBaseSchema = z.enum(["calendar", "input"]);
export const DATE_TIME_UI_VARIANTS = DateTimeUiVariantBaseSchema.options;
export const DateTimeUiVariantSchema = z.union([
    DateTimeUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type DateTimeUiVariant = z.infer<typeof DateTimeUiVariantSchema>;

export const ChoiceUiVariantBaseSchema = z.enum([
    "select",
    "radio",
    "buttons",
    "combobox",
]);
export const CHOICE_UI_VARIANTS = ChoiceUiVariantBaseSchema.options;
export const ChoiceUiVariantSchema = z.union([
    ChoiceUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type ChoiceUiVariant = z.infer<typeof ChoiceUiVariantSchema>;

export const AssetUiVariantBaseSchema = z.enum(["dropzone", "button"]);
export const ASSET_UI_VARIANTS = AssetUiVariantBaseSchema.options;
export const AssetUiVariantSchema = z.union([
    AssetUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type AssetUiVariant = z.infer<typeof AssetUiVariantSchema>;

export const GroupUiVariantBaseSchema = z.enum([
    "section",
    "card",
    "fieldset",
    "tabs",
    "none",
]);
export const GROUP_UI_VARIANTS = GroupUiVariantBaseSchema.options;
export const GroupUiVariantSchema = z.union([
    GroupUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type GroupUiVariant = z.infer<typeof GroupUiVariantSchema>;

export const ArrayUiVariantBaseSchema = z.enum([
    "stack",
    "table",
    "accordion",
    "carousel",
]);
export const ARRAY_UI_VARIANTS = ArrayUiVariantBaseSchema.options;
export const ArrayUiVariantSchema = z.union([
    ArrayUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type ArrayUiVariant = z.infer<typeof ArrayUiVariantSchema>;

export const ContentUiVariantBaseSchema = z.enum([
    "text",
    "heading",
    "callout",
    "divider",
]);
export const CONTENT_UI_VARIANTS = ContentUiVariantBaseSchema.options;
export const ContentUiVariantSchema = z.union([
    ContentUiVariantBaseSchema,
    XExtensionStringSchema,
]);
export type ContentUiVariant = z.infer<typeof ContentUiVariantSchema>;

export type BuiltinUiVariant =
    | (typeof TEXT_UI_VARIANTS)[number]
    | (typeof NUMBER_UI_VARIANTS)[number]
    | (typeof BOOLEAN_UI_VARIANTS)[number]
    | (typeof DATE_TIME_UI_VARIANTS)[number]
    | (typeof CHOICE_UI_VARIANTS)[number]
    | (typeof ASSET_UI_VARIANTS)[number]
    | (typeof GROUP_UI_VARIANTS)[number]
    | (typeof ARRAY_UI_VARIANTS)[number]
    | (typeof CONTENT_UI_VARIANTS)[number];

export const BUILTIN_UI_VARIANTS: readonly BuiltinUiVariant[] = [
    ...new Set<BuiltinUiVariant>([
        ...TEXT_UI_VARIANTS,
        ...NUMBER_UI_VARIANTS,
        ...BOOLEAN_UI_VARIANTS,
        ...DATE_TIME_UI_VARIANTS,
        ...CHOICE_UI_VARIANTS,
        ...ASSET_UI_VARIANTS,
        ...GROUP_UI_VARIANTS,
        ...ARRAY_UI_VARIANTS,
        ...CONTENT_UI_VARIANTS,
    ]),
];

export const BUILTIN_EXPRESSION_LANGS = ["json-logic", "fn"] as const;
export type BuiltinExpressionLang = (typeof BUILTIN_EXPRESSION_LANGS)[number];
export type ExpressionLang = BuiltinExpressionLang | (string & {});

export const ContentCalloutToneSchema = z.enum([
    "info",
    "warning",
    "error",
    "success",
]);
export const CONTENT_CALLOUT_TONES = ContentCalloutToneSchema.options;
export type ContentCalloutTone = z.infer<typeof ContentCalloutToneSchema>;

export const LayoutBreakpointSchema = z.enum(["xs", "sm", "md", "lg", "xl"]);
export const LAYOUT_BREAKPOINTS = LayoutBreakpointSchema.options;
export type LayoutBreakpoint = z.infer<typeof LayoutBreakpointSchema>;

export const LayoutAlignmentSchema = z.enum([
    "start",
    "center",
    "end",
    "stretch",
]);
export const LAYOUT_ALIGNMENTS = LayoutAlignmentSchema.options;
export type LayoutAlignment = z.infer<typeof LayoutAlignmentSchema>;

export const DiagnosticPhaseSchema = z.enum([
    "detect",
    "migrate",
    "validate-input",
    "normalize",
    "expand",
    "validate-core",
    "compile",
    "runtime",
    "call",
]);
export const DIAGNOSTIC_PHASES = DiagnosticPhaseSchema.options;
export type DiagnosticPhase = z.infer<typeof DiagnosticPhaseSchema>;

export const AllowableRegistrySchema = z.enum([
    "fieldTypes",
    "macros",
    "evaluators",
    "functions",
    "validators",
    "validationSources",
    "optionsProviders",
    "queryTransformers",
    "resultTransformers",
    "selectedResolvers",
    "schemaSources",
    "entitySources",
    "inboundTransformers",
    "outboundTransformers",
    "submitTargets",
    "assetStores",
    "localeSources",
    "textFormatters",
    "effectHandlers",
]);
export const ALLOWABLE_REGISTRIES = AllowableRegistrySchema.options;
export type AllowableRegistry = z.infer<typeof AllowableRegistrySchema>;

export const ReservedKeySchema = z.enum([
    "__proto__",
    "constructor",
    "prototype",
]);
export const RESERVED_KEYS = ReservedKeySchema.options;
export type ReservedKey = z.infer<typeof ReservedKeySchema>;

export const BUILTIN_PLUGIN_NAMES: ReadonlySet<string> = new Set([
    "history",
    "drafts",
    "draft-rows",
    "wizard",
    "assets",
    "icu",
    "debug",
]);

export type BuiltinPluginName =
    | "history"
    | "drafts"
    | "draft-rows"
    | "wizard"
    | "assets"
    | "icu"
    | "debug";

export const PLUGIN_OPTION_KEY_RE = /^([a-z][a-z0-9-]*)@([1-9]\d*)$/;

const X_PLUGIN_NAME_RE = /^x-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface ParsedPluginOptionKey {
    readonly name: string;
    readonly version: number;
    readonly key: string;
}

/**
 * Parses and validates a versioned `pluginOptions` key (`<pluginName>@<major>`).
 * Official first-party names use `BUILTIN_PLUGIN_NAMES`; third-party plugins must use `x-*`.
 */
export function parsePluginOptionKey(
    key: string,
): ParsedPluginOptionKey | null {
    const match = PLUGIN_OPTION_KEY_RE.exec(key);
    if (!match) {
        return null;
    }
    const name = match[1]!;
    const version = Number(match[2]!);
    if (!Number.isSafeInteger(version) || version < 1) {
        return null;
    }
    if (!BUILTIN_PLUGIN_NAMES.has(name) && !X_PLUGIN_NAME_RE.test(name)) {
        return null;
    }
    return { name, version, key };
}

export const DEFAULT_LIMITS = {
    schemaBytes: 5_000_000,
    nodes: 10_000,
    exprDepth: 32,
    exprSize: 1_000,
    macroOutputNodes: 2_000,
    regexLength: 1_000,
    regexInputLength: 10_000,
    evalSteps: 10_000,
    effectDepth: 8,
    macroCallDepth: 8,
    tickSteps: 1_000_000,
    jsonDepth: 64,
} as const;
