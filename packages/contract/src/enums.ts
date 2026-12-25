// Single source of truth for enumerated contract values (D21).
// Types, runtime validators, and JSON Schema enums all derive from these tuples.

export const NODE_KINDS = [
    "field",
    "group",
    "array",
    "dynamic-group",
    "content",
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const CORE_FIELD_TYPES = [
    "text",
    "number",
    "boolean",
    "date-time",
    "choice",
    "multi-choice",
] as const;
export type CoreFieldType = (typeof CORE_FIELD_TYPES)[number];

export const ASSET_FIELD_TYPES = ["asset", "multi-asset"] as const;
export type AssetFieldType = (typeof ASSET_FIELD_TYPES)[number];

export const BUILTIN_FIELD_TYPES = [
    ...CORE_FIELD_TYPES,
    ...ASSET_FIELD_TYPES,
] as const;
export type BuiltinFieldType = (typeof BUILTIN_FIELD_TYPES)[number];

export const HIDDEN_POLICIES = ["keep", "exclude", "clear"] as const;
export type HiddenPolicy = (typeof HIDDEN_POLICIES)[number];

export const DISABLED_POLICIES = ["keep", "exclude"] as const;
export type DisabledPolicy = (typeof DISABLED_POLICIES)[number];

export const GRANULARITIES = ["date", "time", "date-time"] as const;
export type Granularity = (typeof GRANULARITIES)[number];

export const ASSET_STATUSES = [
    "pending",
    "processing",
    "ready",
    "error",
] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const ORPHAN_POLICIES = ["discard", "stash"] as const;
export type OrphanPolicy = (typeof ORPHAN_POLICIES)[number];

export const LOADING_BEHAVIORS = ["keep-stale", "empty"] as const;
export type LoadingBehavior = (typeof LOADING_BEHAVIORS)[number];

export const FACETS = [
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
] as const;
export type Facet = (typeof FACETS)[number];

export const VALIDATION_TRIGGERS = ["change", "blur", "submit"] as const;
export type ValidationTrigger = (typeof VALIDATION_TRIGGERS)[number];

export const VALIDATION_MODES = [
    "change",
    "blur",
    "submit",
    "touched",
] as const;
export type ValidationMode = (typeof VALIDATION_MODES)[number];

export const REVALIDATION_MODES = ["change", "blur", "submit"] as const;
export type RevalidationMode = (typeof REVALIDATION_MODES)[number];

export const CORE_SEVERITIES = ["error", "warning", "info"] as const;
export type CoreSeverity = (typeof CORE_SEVERITIES)[number];
export type Severity = CoreSeverity | `x-${string}`;

export const NOTICE_SOURCES = [
    "sync",
    "async",
    "external",
    "group",
    "input",
    "component",
    "plugin",
] as const;
export type NoticeSource = (typeof NOTICE_SOURCES)[number];

export const EFFECT_EVENTS = ["change", "blur"] as const;
export type EffectEvent = (typeof EFFECT_EVENTS)[number];

export const CORE_EFFECT_ACTIONS = [
    "clear",
    "set",
    "reset",
    "revert",
    "validate",
] as const;
export type CoreEffectAction = (typeof CORE_EFFECT_ACTIONS)[number];
export type EffectAction = CoreEffectAction | `x-${string}`;

export const OPTION_SOURCE_KINDS = ["static", "map", "provider"] as const;
export type OptionSourceKind = (typeof OPTION_SOURCE_KINDS)[number];

export const CASCADE_WHEN_EMPTY = [
    "disable",
    "hide",
    "show-empty",
    "load",
] as const;
export type CascadeWhenEmpty = (typeof CASCADE_WHEN_EMPTY)[number];

export const CASCADE_ON_CHANGE = [
    "keep-if-valid",
    "clear",
    "reset",
    "keep",
] as const;
export type CascadeOnChange = (typeof CASCADE_ON_CHANGE)[number];

export const PROVIDER_TRIGGERS = ["mount", "open", "query"] as const;
export type ProviderTrigger = (typeof PROVIDER_TRIGGERS)[number];

export const PROVIDER_CACHE_KEYS = ["deps", "deps-query"] as const;
export type ProviderCacheKey = (typeof PROVIDER_CACHE_KEYS)[number];

export const RELOAD_POLICIES = [
    "preserve-edits",
    "replace",
    "replace-unchanged",
] as const;
export type ReloadPolicy = (typeof RELOAD_POLICIES)[number];

export const LOAD_MISSING_POLICIES = ["default", "empty"] as const;
export type LoadMissingPolicy = (typeof LOAD_MISSING_POLICIES)[number];

export const SUBMISSION_MODES = ["full", "patch"] as const;
export type SubmissionMode = (typeof SUBMISSION_MODES)[number];

export const GATE_POLICIES = ["allow", "confirm", "block"] as const;
export type GatePolicy = (typeof GATE_POLICIES)[number];

export const CONFLICT_POLICIES = ["block", "allow"] as const;
export type ConflictPolicy = (typeof CONFLICT_POLICIES)[number];

export const TEXT_UI_VARIANTS = ["input", "textarea", "password"] as const;
export type TextUiVariant = (typeof TEXT_UI_VARIANTS)[number] | `x-${string}`;

export const TEXT_INPUT_MODES = [
    "text",
    "email",
    "tel",
    "url",
    "numeric",
] as const;
export type TextInputMode = (typeof TEXT_INPUT_MODES)[number];

export const NUMBER_UI_VARIANTS = ["input", "slider"] as const;
export type NumberUiVariant =
    | (typeof NUMBER_UI_VARIANTS)[number]
    | `x-${string}`;

export const NUMBER_FORMATS = ["plain", "currency", "percent"] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];

export const BOOLEAN_UI_VARIANTS = ["checkbox", "switch"] as const;
export type BooleanUiVariant =
    | (typeof BOOLEAN_UI_VARIANTS)[number]
    | `x-${string}`;

export const DATE_TIME_UI_VARIANTS = ["calendar", "input"] as const;
export type DateTimeUiVariant =
    | (typeof DATE_TIME_UI_VARIANTS)[number]
    | `x-${string}`;

export const CHOICE_UI_VARIANTS = [
    "select",
    "radio",
    "buttons",
    "combobox",
] as const;
export type ChoiceUiVariant =
    | (typeof CHOICE_UI_VARIANTS)[number]
    | `x-${string}`;

export const ASSET_UI_VARIANTS = ["dropzone", "button"] as const;
export type AssetUiVariant = (typeof ASSET_UI_VARIANTS)[number] | `x-${string}`;

export const GROUP_UI_VARIANTS = [
    "section",
    "card",
    "fieldset",
    "tabs",
    "none",
] as const;
export type GroupUiVariant = (typeof GROUP_UI_VARIANTS)[number] | `x-${string}`;

export const ARRAY_UI_VARIANTS = [
    "stack",
    "table",
    "accordion",
    "carousel",
] as const;
export type ArrayUiVariant = (typeof ARRAY_UI_VARIANTS)[number] | `x-${string}`;

export const CONTENT_UI_VARIANTS = [
    "text",
    "heading",
    "callout",
    "divider",
] as const;
export type ContentUiVariant =
    | (typeof CONTENT_UI_VARIANTS)[number]
    | `x-${string}`;

export const CONTENT_CALLOUT_TONES = [
    "info",
    "warning",
    "error",
    "success",
] as const;
export type ContentCalloutTone = (typeof CONTENT_CALLOUT_TONES)[number];

export const LAYOUT_BREAKPOINTS = ["xs", "sm", "md", "lg", "xl"] as const;
export type LayoutBreakpoint = (typeof LAYOUT_BREAKPOINTS)[number];

export const DIAGNOSTIC_PHASES = [
    "detect",
    "migrate",
    "validate-input",
    "normalize",
    "expand",
    "validate-core",
    "compile",
    "runtime",
    "call",
] as const;
export type DiagnosticPhase = (typeof DIAGNOSTIC_PHASES)[number];

export const ALLOWABLE_REGISTRIES = [
    "fieldTypes",
    "macros",
    "evaluators",
    "functions",
    "validators",
    "validationSources",
    "providers",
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
] as const;
export type AllowableRegistry = (typeof ALLOWABLE_REGISTRIES)[number];

export const RESERVED_KEYS = ["__proto__", "constructor", "prototype"] as const;
export type ReservedKey = (typeof RESERVED_KEYS)[number];

export const DEFAULT_LIMITS = {
    contractBytes: 5_000_000,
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
