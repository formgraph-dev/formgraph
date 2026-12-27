import {
    DEBUG_PROTOCOL_VERSION,
    type DebugApi,
    type DebugEventDto,
    type DebugEventsPageDto,
    type DebugFieldDto,
    type DebugGraphDto,
    type DebugGraphEdgeDto,
    type DebugGraphNodeDto,
    type DebugSession,
    type DebugSnapshotDto,
} from "@formgraph/engine/plugins/debug";
import type { DataPath, Json, SchemaPath } from "@formgraph/schema";

export {
    DEBUG_PROTOCOL_VERSION,
    type DataPath,
    type DebugApi,
    type DebugEventDto,
    type DebugEventsPageDto,
    type DebugFieldDto,
    type DebugGraphDto,
    type DebugGraphEdgeDto,
    type DebugGraphNodeDto,
    type DebugSession,
    type DebugSnapshotDto,
    type Json,
    type SchemaPath,
};

/**
 * Any read-only inspection source supported by `@formgraph/devtools`:
 * - an existing `DebugSession` (e.g. from `engine.debug.connect()` or a remote bridge), or
 * - a `DebugApi` (`engine.debug`), from which the controller connects and owns the session.
 */
export type DevtoolsSource = DebugSession | DebugApi;

export type DevtoolsConnectionStatus =
    | "connected"
    | "disconnected"
    | "incompatible-protocol"
    | "error";

export type DevtoolsValueState =
    | "captured"
    | "redacted"
    | "truncated"
    | "unavailable"
    | "not-captured";

export interface DevtoolsValueClassification {
    readonly state: DevtoolsValueState;
    readonly value?: Json;
}

export const REDACTED_MARKER = "[REDACTED]" as const;
export const TRUNCATED_MARKER = "[TRUNCATED]" as const;
export const UNAVAILABLE_MARKER = "[UNAVAILABLE]" as const;

export function isDebugApi(source: DevtoolsSource): source is DebugApi {
    return (
        typeof (source as DebugApi).connect === "function" &&
        typeof (source as DebugSession).snapshot !== "function"
    );
}

export function isProtocolVersionSupported(version: unknown): boolean {
    return version === DEBUG_PROTOCOL_VERSION;
}

/**
 * Classifies an optional captured JSON value from a `DebugFieldDto` or
 * `DebugSnapshotDto.context` into an explicit privacy/capture display state.
 */
export function classifyDebugValue(
    present: boolean,
    value: Json | undefined,
): DevtoolsValueClassification {
    if (!present || value === undefined) {
        return { state: "not-captured" };
    }
    if (value === REDACTED_MARKER) {
        return { state: "redacted" };
    }
    if (value === TRUNCATED_MARKER) {
        return { state: "truncated" };
    }
    if (value === UNAVAILABLE_MARKER) {
        return { state: "unavailable" };
    }
    return { state: "captured", value };
}

/**
 * Returns true if any leaf value inside a captured JSON payload is a redaction
 * or truncation marker (`[REDACTED]`, `[TRUNCATED]`, `[UNAVAILABLE]`).
 */
export function containsPrivacyMarker(value: unknown): boolean {
    if (
        value === REDACTED_MARKER ||
        value === TRUNCATED_MARKER ||
        value === UNAVAILABLE_MARKER
    ) {
        return true;
    }
    if (value === null || typeof value !== "object") {
        return false;
    }
    if (Array.isArray(value)) {
        return value.some(containsPrivacyMarker);
    }
    for (const v of Object.values(value as Record<string, unknown>)) {
        if (containsPrivacyMarker(v)) return true;
    }
    return false;
}

export function formatJsonCompact(value: unknown): string {
    if (value === undefined) return "undefined";
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return "[unserializable]";
    }
}
