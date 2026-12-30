import type { DiagnosticPhase } from "./enums.js";

export type JsonPrimitive = string | number | boolean | null;
export type Json = JsonPrimitive | Json[] | { [key: string]: Json };

export interface MacroSource {
    readonly pointer: string;
    readonly chain: readonly string[];
}

export interface DiagnosticSubSchemaLocation {
    readonly groupPath: string;
    readonly discriminator: Json;
    readonly pointer: string;
}

export interface DiagnosticLocation {
    readonly pointer: string;
    readonly schemaPath?: string;
    readonly source?: MacroSource;
    readonly subSchema?: DiagnosticSubSchemaLocation;
}

export interface DiagnosticRelated {
    readonly pointer: string;
    readonly note: string;
}

export type DiagnosticSeverityKind = "error" | "warning";

export interface DiagnosticCodeMeta {
    readonly kind: DiagnosticSeverityKind;
    readonly strictEscalates: boolean;
}

// Centralized diagnostic code catalog (docs/design/17-diagnostics.md).
export const DIAGNOSTIC_CODES = {
    // Detect & migrate
    E_UNSUPPORTED_VERSION: { kind: "error", strictEscalates: false },
    E_LIMIT_EXCEEDED: { kind: "error", strictEscalates: false },
    E_MIGRATION_MISSING: { kind: "error", strictEscalates: false },
    E_MIGRATION: { kind: "error", strictEscalates: false },

    // Validate (input & core schema)
    E_SCHEMA: { kind: "error", strictEscalates: false },
    E_UNKNOWN_PROPERTY: { kind: "error", strictEscalates: false },
    W_UNKNOWN_PROPERTY_NEWER_MINOR: { kind: "warning", strictEscalates: false },
    W_UNKNOWN_UI_PROPERTY: { kind: "warning", strictEscalates: true },
    W_UNKNOWN_FIELD_TYPE: { kind: "warning", strictEscalates: true },
    E_UNKNOWN_SEVERITY: { kind: "error", strictEscalates: false },
    W_FIELD_TYPE_FALLBACK: { kind: "warning", strictEscalates: false },
    E_FALLBACK_TARGET: { kind: "error", strictEscalates: false },
    E_FIELD_TYPE_PREFIX: { kind: "error", strictEscalates: false },
    E_FIELD_CONFIG: { kind: "error", strictEscalates: false },
    E_UNKNOWN_EVALUATOR: { kind: "error", strictEscalates: false },
    E_INVALID_LOCALE: { kind: "error", strictEscalates: false },
    E_DUPLICATE_LOCALE: { kind: "error", strictEscalates: false },
    E_INVALID_ID: { kind: "error", strictEscalates: false },
    E_RESERVED_KEY: { kind: "error", strictEscalates: false },
    E_INVALID_MESSAGE: { kind: "error", strictEscalates: false },
    W_MISSING_TRANSLATION: { kind: "warning", strictEscalates: true },
    W_UNUSED_TRANSLATION: { kind: "warning", strictEscalates: false },
    E_PLUGIN_OPTION_KEY: { kind: "error", strictEscalates: false },
    E_UNKNOWN_PLUGIN_OPTION: { kind: "error", strictEscalates: false },
    W_UNKNOWN_PLUGIN_OPTION: { kind: "warning", strictEscalates: true },
    E_PLUGIN_OPTION_NODE_KIND: { kind: "error", strictEscalates: false },
    E_PLUGIN_OPTIONS: { kind: "error", strictEscalates: false },

    // Expand (macros)
    E_UNKNOWN_MACRO: { kind: "error", strictEscalates: false },
    E_MACRO_ARGS: { kind: "error", strictEscalates: false },
    E_MACRO_NESTED: { kind: "error", strictEscalates: false },
    E_MACRO_ITEM_ARITY: { kind: "error", strictEscalates: false },
    E_MACRO_ID_COLLISION: { kind: "error", strictEscalates: false },
    E_MACRO_DUPLICATE_VALUE: { kind: "error", strictEscalates: false },
    E_MACRO_SEPARATOR: { kind: "error", strictEscalates: false },
    E_MACRO_TREE_DEPTH: { kind: "error", strictEscalates: false },
    E_MACRO_CALL_DEPTH: { kind: "error", strictEscalates: false },
    E_MACRO_PREFIX: { kind: "error", strictEscalates: false },

    // Compile
    E_IMPLICIT_PATH: { kind: "error", strictEscalates: false },
    E_PATH_OUT_OF_SCOPE: { kind: "error", strictEscalates: false },
    E_UNKNOWN_PATH: { kind: "error", strictEscalates: false },
    E_FIXED_INDEX: { kind: "error", strictEscalates: false },
    E_ROOT_UNAVAILABLE: { kind: "error", strictEscalates: false },
    E_READ_ONLY_PATH: { kind: "error", strictEscalates: false },
    E_DYNAMIC_PATH: { kind: "error", strictEscalates: false },
    E_DUPLICATE_DATA_KEY: { kind: "error", strictEscalates: false },
    E_UNKNOWN_REGISTRY_ID: { kind: "error", strictEscalates: false },
    E_REGISTRY_DUPLICATE: { kind: "error", strictEscalates: false },
    E_CYCLE: { kind: "error", strictEscalates: false },
    E_NOT_ALLOWED: { kind: "error", strictEscalates: false },
    E_INVALID_PATTERN: { kind: "error", strictEscalates: false },
    E_TIMEZONE_UNSUPPORTED: { kind: "error", strictEscalates: false },
    E_UNSAFE_PATTERN: { kind: "error", strictEscalates: false },
    E_DYNAMIC_PATTERN: { kind: "error", strictEscalates: false },
    E_PROVIDER_DEPS_REQUIRED: { kind: "error", strictEscalates: false },
    E_TRANSFORM_FAILED: { kind: "error", strictEscalates: false },
    E_AMBIGUOUS_OPTION: { kind: "error", strictEscalates: false },
    W_ARRAY_IN_KEY: { kind: "warning", strictEscalates: false },
    W_CASCADE_UNVERIFIABLE: { kind: "warning", strictEscalates: false },
    E_ON_SELECT_TARGET: { kind: "error", strictEscalates: false },
    E_MIN_MAX: { kind: "error", strictEscalates: false },

    // Runtime & calls
    E_ASYNC_FUNCTION: { kind: "error", strictEscalates: false },
    E_RESERVED_FUNCTION_NAME: { kind: "error", strictEscalates: false },
    E_RESERVED_CONFIG_KEY: { kind: "error", strictEscalates: false },
    W_ASYNC_TRACKED: { kind: "warning", strictEscalates: false },
    E_WRITE_IN_DERIVED: { kind: "error", strictEscalates: false },
    E_SEVERITY_NAME: { kind: "error", strictEscalates: false },
    E_SEVERITY_GATE: { kind: "error", strictEscalates: false },
    W_FALLBACK_VALUE: { kind: "warning", strictEscalates: false },
    W_UNKNOWN_SEVERITY: { kind: "warning", strictEscalates: false },
    W_NO_RENDERER: { kind: "warning", strictEscalates: false },
    W_FUNCTION_THREW: { kind: "warning", strictEscalates: false },
    W_COMPONENT_VALIDATE_FAILED: { kind: "warning", strictEscalates: false },
    W_EVAL_BUDGET: { kind: "warning", strictEscalates: false },
    W_TICK_BUDGET: { kind: "warning", strictEscalates: false },
    E_EFFECT_DEPTH: { kind: "error", strictEscalates: false },
    E_SNAPSHOT_MISMATCH: { kind: "error", strictEscalates: false },
    W_SNAPSHOT_PATH_DROPPED: { kind: "warning", strictEscalates: false },
    W_SNAPSHOT_ASSET_DROPPED: { kind: "warning", strictEscalates: false },
    E_SNAPSHOT_INVALID: { kind: "error", strictEscalates: false },
    E_RESTORE_BUSY: { kind: "error", strictEscalates: false },
    E_SUBMIT_BUSY: { kind: "error", strictEscalates: false },
    E_ROW_BASELINE_UNKNOWN: { kind: "error", strictEscalates: false },
    E_SUBMIT_TARGET: { kind: "error", strictEscalates: false },
    E_SUBMIT_RESPONSE: { kind: "error", strictEscalates: false },
    E_RECONCILE_UNAVAILABLE: { kind: "error", strictEscalates: false },
    E_SUPERSEDED: { kind: "error", strictEscalates: false },
    E_UNDEFINED_VALUE: { kind: "error", strictEscalates: false },
    E_PLUGIN_MISSING: { kind: "error", strictEscalates: false },
    E_DEBUG_OPTIONS: { kind: "error", strictEscalates: false },
    E_DEBUG_SESSION_LIMIT: { kind: "error", strictEscalates: false },
    E_PLUGIN_DUPLICATE: { kind: "error", strictEscalates: false },
    E_PLUGIN_CONFLICT: { kind: "error", strictEscalates: false },
    E_RESUME_MISMATCH: { kind: "error", strictEscalates: false },
    W_RESUME_SCHEMA_CHANGED: { kind: "warning", strictEscalates: false },
    W_RESUME_SCHEMA_REJECTED: { kind: "warning", strictEscalates: false },
    W_RESUME_PLUGIN_UNKNOWN: { kind: "warning", strictEscalates: false },
    E_SERVER_UNSUPPORTED: { kind: "error", strictEscalates: false },
    E_UNKNOWN_ORIGIN: { kind: "error", strictEscalates: false },
    E_RESERVED_ORIGIN: { kind: "error", strictEscalates: false },
    E_INVALID: { kind: "error", strictEscalates: false },
    E_ASSET_FAILED: { kind: "error", strictEscalates: false },
} as const satisfies Record<`E_${string}` | `W_${string}`, DiagnosticCodeMeta>;

export type BuiltinDiagnosticCode = keyof typeof DIAGNOSTIC_CODES;
export type DiagnosticCode =
    | BuiltinDiagnosticCode
    | `E_X_${string}`
    | `W_X_${string}`;

export interface Diagnostic {
    readonly code: DiagnosticCode;
    readonly phase: DiagnosticPhase;
    readonly message: string;
    readonly location?: DiagnosticLocation;
    readonly related?: ReadonlyArray<DiagnosticRelated>;
    readonly hint?: string;
    readonly detail?: Json;
}

export function isErrorDiagnostic(
    diagnostic: Diagnostic,
    strict = false,
): boolean {
    if (diagnostic.code.startsWith("E_")) {
        return true;
    }
    if (!strict) {
        return false;
    }
    const meta = (
        DIAGNOSTIC_CODES as Record<string, DiagnosticCodeMeta | undefined>
    )[diagnostic.code];
    return meta?.strictEscalates === true;
}

export function hasErrors(
    diagnostics: ReadonlyArray<Diagnostic>,
    strict = false,
): boolean {
    return diagnostics.some((d) => isErrorDiagnostic(d, strict));
}

export function createDiagnostic(
    code: DiagnosticCode,
    phase: DiagnosticPhase,
    message: string,
    extra?: Omit<Diagnostic, "code" | "phase" | "message">,
): Diagnostic {
    return {
        code,
        phase,
        message,
        ...(extra?.location !== undefined ? { location: extra.location } : {}),
        ...(extra?.related !== undefined ? { related: extra.related } : {}),
        ...(extra?.hint !== undefined ? { hint: extra.hint } : {}),
        ...(extra?.detail !== undefined ? { detail: extra.detail } : {}),
    };
}
