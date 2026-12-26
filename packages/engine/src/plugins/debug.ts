import type { DataPath, Json, SchemaPath } from "@formgraph/schema";

import type { CoreProbeEvent } from "../inspection.js";
import {
    INTERNAL_ENGINE,
    type EngineInternals,
    type FieldDebugSnapshot,
    type FormDebugSnapshot,
} from "../internal-bridge.js";
import { EngineDiagnosticError } from "../origins.js";
import { definePlugin, type PluginFactory } from "../plugins.js";

// ---------------------------------------------------------------------------
// Types (docs/design/22-debugging-and-devtools.md §4)
// ---------------------------------------------------------------------------

export const DEBUG_PROTOCOL_VERSION = 1 as const;

export interface DebugCaptureOptions {
    readonly values?: boolean;
    readonly context?: boolean;
    readonly notices?: boolean;
    readonly diagnostics?: boolean;
}

export interface DebugRedactOptions {
    /** JSON Pointer prefixes (e.g. `"/ssn"`, `"/payment/card"`) to redact from values. */
    readonly values?: readonly string[];
    /** JSON Pointer prefixes to redact from context. */
    readonly context?: readonly string[];
}

export interface DebugOptions {
    readonly maxEvents?: number;
    readonly maxBytes?: number;
    readonly maxSessions?: number;
    readonly maxPageNodes?: number;
    readonly maxDepth?: number;
    readonly maxValueBytes?: number;
    readonly capture?: DebugCaptureOptions;
    readonly redact?: DebugRedactOptions;
}

export interface DebugFieldDto {
    readonly protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
    readonly path: DataPath;
    readonly schemaPath: SchemaPath;
    readonly kind: string;
    readonly fieldType?: string;
    readonly visible: boolean;
    readonly enabled: boolean;
    readonly readonly: boolean;
    readonly required: boolean;
    readonly dirty: boolean;
    readonly touched: boolean;
    readonly validating: boolean;
    readonly pending: boolean;
    readonly hasConflict: boolean;
    readonly noticeCount: number;
    readonly options: {
        readonly status: string;
        readonly itemCount: number;
        readonly hasMore: boolean;
    } | null;
    readonly value?: Json;
    readonly baseline?: Json;
    readonly notices?: readonly Json[];
}

export interface DebugSnapshotDto {
    readonly protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
    readonly form: FormDebugSnapshot;
    readonly fields: readonly DebugFieldDto[];
    readonly cursor: number;
    readonly nextCursor: number | null;
    readonly totalFields: number;
    readonly context?: Record<string, Json>;
}

export interface DebugGraphNodeDto {
    readonly schemaPath: SchemaPath;
    readonly kind: string;
    readonly fieldType?: string;
    readonly isDataNode: boolean;
}

export interface DebugGraphEdgeDto {
    readonly from: string;
    readonly to: SchemaPath;
    readonly facet: string;
}

export interface DebugGraphDto {
    readonly protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
    readonly nodes: readonly DebugGraphNodeDto[];
    readonly edges: readonly DebugGraphEdgeDto[];
    readonly cursor: number;
    readonly nextCursor: number | null;
    readonly totalNodes: number;
}

export interface DebugEventDto {
    readonly protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
    readonly seq: number;
    readonly timestamp: number;
    readonly type: CoreProbeEvent["type"];
    readonly detail: Record<string, Json>;
}

export interface DebugEventsPageDto {
    readonly protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
    readonly events: readonly DebugEventDto[];
    readonly droppedCount: number;
    readonly latestSeq: number;
}

export interface DebugSession {
    readonly protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
    readonly connected: boolean;
    snapshot(opts?: {
        readonly cursor?: number;
        readonly limit?: number;
    }): DebugSnapshotDto;
    inspectField(path: DataPath): DebugFieldDto | null;
    graph(opts?: {
        readonly cursor?: number;
        readonly limit?: number;
    }): DebugGraphDto;
    events(opts?: {
        readonly sinceSeq?: number;
        readonly limit?: number;
    }): DebugEventsPageDto;
    subscribe(listener: (batch: readonly DebugEventDto[]) => void): () => void;
    disconnect(): void;
}

export interface DebugApi {
    connect(): DebugSession;
}

export type DebugMembers = {
    readonly debug: DebugApi;
};

// ---------------------------------------------------------------------------
// Constants & pure-JS ES2020/Hermes utilities
// ---------------------------------------------------------------------------

const DEFAULT_MAX_EVENTS = 500;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_MAX_SESSIONS = 4;
const DEFAULT_MAX_PAGE_NODES = 100;
const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_MAX_VALUE_BYTES = 16 * 1024;
const REDACTED_MARKER = "[REDACTED]";
const TRUNCATED_MARKER = "[TRUNCATED]";

function validatePositiveInt(
    name: string,
    value: number | undefined,
    fallback: number,
): number {
    if (value === undefined) return fallback;
    if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        !Number.isInteger(value) ||
        value <= 0
    ) {
        throw new EngineDiagnosticError(
            "E_DEBUG_OPTIONS",
            `Debug option '${name}' must be a positive finite integer (got ${String(value)}).`,
            { option: name, value },
        );
    }
    return value;
}

/** Pure-JS UTF-8 byte length estimator (no TextEncoder — ES2020/Hermes safe). */
function estimateUtf8Bytes(str: string): number {
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code < 0x80) {
            bytes += 1;
        } else if (code < 0x800) {
            bytes += 2;
        } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
            bytes += 4;
            i++;
        } else {
            bytes += 3;
        }
    }
    return bytes;
}

function escapePointerSegment(seg: string): string {
    return seg.replace(/~/g, "~0").replace(/\//g, "~1");
}

function dataPathToPointer(path: string): string {
    if (path === "") return "";
    const segs: string[] = [];
    let i = 0;
    while (i < path.length) {
        if (path[i] === ".") {
            i++;
            continue;
        }
        if (path[i] === "[") {
            const end = path.indexOf("]", i);
            if (end === -1) break;
            segs.push(path.slice(i + 1, end));
            i = end + 1;
            continue;
        }
        let end = i;
        while (end < path.length && path[end] !== "." && path[end] !== "[") {
            end++;
        }
        segs.push(escapePointerSegment(path.slice(i, end)));
        i = end;
    }
    return `/${segs.join("/")}`;
}

const ALLOWED_CAPTURE_KEYS = new Set([
    "values",
    "context",
    "notices",
    "diagnostics",
]);
const ALLOWED_REDACT_KEYS = new Set(["values", "context"]);

function isValidJsonPointer(p: unknown): p is string {
    if (typeof p !== "string") return false;
    if (p === "") return true;
    if (!p.startsWith("/")) return false;
    return !/~(?![01])/.test(p);
}

function validateCaptureOptions(capture: unknown): {
    readonly values: boolean;
    readonly context: boolean;
    readonly notices: boolean;
    readonly diagnostics: boolean;
} {
    if (capture === undefined) {
        return {
            values: false,
            context: false,
            notices: false,
            diagnostics: false,
        };
    }
    if (
        typeof capture !== "object" ||
        capture === null ||
        Array.isArray(capture)
    ) {
        throw new EngineDiagnosticError(
            "E_DEBUG_OPTIONS",
            "Debug option 'capture' must be a plain object.",
            { option: "capture" },
        );
    }
    const obj = capture as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
        if (!ALLOWED_CAPTURE_KEYS.has(k)) {
            throw new EngineDiagnosticError(
                "E_DEBUG_OPTIONS",
                `Unknown debug capture option '${k}'.`,
                { option: `capture.${k}` },
            );
        }
        if (v !== undefined && typeof v !== "boolean") {
            throw new EngineDiagnosticError(
                "E_DEBUG_OPTIONS",
                `Debug option 'capture.${k}' must be a boolean.`,
                { option: `capture.${k}` },
            );
        }
    }
    return {
        values: Boolean(obj.values),
        context: Boolean(obj.context),
        notices: Boolean(obj.notices),
        diagnostics: Boolean(obj.diagnostics),
    };
}

function validateRedactPointers(
    optionName: string,
    list: unknown,
): readonly string[] {
    if (list === undefined) return [];
    if (!Array.isArray(list)) {
        throw new EngineDiagnosticError(
            "E_DEBUG_OPTIONS",
            `Debug option '${optionName}' must be an array of RFC 6901 JSON Pointers.`,
            { option: optionName },
        );
    }
    for (const item of list) {
        if (!isValidJsonPointer(item)) {
            throw new EngineDiagnosticError(
                "E_DEBUG_OPTIONS",
                `Invalid RFC 6901 JSON Pointer in '${optionName}': ${String(item)}`,
                { option: optionName, pointer: String(item) },
            );
        }
    }
    return [...list];
}

function validateRedactOptions(redact: unknown): {
    readonly values: readonly string[];
    readonly context: readonly string[];
} {
    if (redact === undefined) {
        return { values: [], context: [] };
    }
    if (
        typeof redact !== "object" ||
        redact === null ||
        Array.isArray(redact)
    ) {
        throw new EngineDiagnosticError(
            "E_DEBUG_OPTIONS",
            "Debug option 'redact' must be a plain object.",
            { option: "redact" },
        );
    }
    const obj = redact as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
        if (!ALLOWED_REDACT_KEYS.has(k)) {
            throw new EngineDiagnosticError(
                "E_DEBUG_OPTIONS",
                `Unknown debug redact option '${k}'.`,
                { option: `redact.${k}` },
            );
        }
    }
    return {
        values: validateRedactPointers("redact.values", obj.values),
        context: validateRedactPointers("redact.context", obj.context),
    };
}

function isRedactedPointer(
    pointer: string,
    prefixes: readonly string[],
): boolean {
    for (const prefix of prefixes) {
        if (
            prefix === "" ||
            pointer === prefix ||
            pointer.startsWith(`${prefix}/`)
        ) {
            return true;
        }
    }
    return false;
}

/**
 * Produces a detached, depth-bounded, byte-bounded, redacted JSON DTO.
 */
function sanitizeJson(
    value: unknown,
    pointer: string,
    redactPrefixes: readonly string[],
    maxDepth: number,
    maxValueBytes: number,
    depth = 0,
): Json {
    if (isRedactedPointer(pointer, redactPrefixes)) {
        return REDACTED_MARKER;
    }
    if (
        value === null ||
        typeof value === "boolean" ||
        typeof value === "number"
    ) {
        return typeof value === "number" && !Number.isFinite(value)
            ? null
            : (value as Json);
    }
    if (typeof value === "string") {
        if (estimateUtf8Bytes(value) > maxValueBytes) {
            return TRUNCATED_MARKER;
        }
        return value;
    }
    if (typeof value !== "object") {
        return null;
    }
    if (depth >= maxDepth) {
        return TRUNCATED_MARKER;
    }
    let result: Json;
    if (Array.isArray(value)) {
        result = value.map((item, idx) =>
            sanitizeJson(
                item,
                `${pointer}/${idx}`,
                redactPrefixes,
                maxDepth,
                maxValueBytes,
                depth + 1,
            ),
        );
    } else {
        const out: Record<string, Json> = {};
        for (const k of Object.keys(value as Record<string, unknown>)) {
            const childPtr = `${pointer}/${escapePointerSegment(k)}`;
            out[k] = sanitizeJson(
                (value as Record<string, unknown>)[k],
                childPtr,
                redactPrefixes,
                maxDepth,
                maxValueBytes,
                depth + 1,
            );
        }
        result = out;
    }
    if (depth === 0) {
        const serialized = JSON.stringify(result);
        if (serialized && estimateUtf8Bytes(serialized) > maxValueBytes) {
            return TRUNCATED_MARKER;
        }
    }
    return result;
}

// ---------------------------------------------------------------------------
// Plugin factory (OPT-IN ONLY — never installed by default entries)
// ---------------------------------------------------------------------------

export const debug: PluginFactory<
    "debug",
    DebugOptions | void,
    DebugMembers,
    Record<never, never>,
    DebugMembers
> = definePlugin<
    "debug",
    DebugOptions | void,
    DebugMembers,
    Record<never, never>,
    true
>("debug", {
    privileged: true,
    setup(ctx, opts) {
        const internals = (
            ctx.engine as unknown as {
                readonly [INTERNAL_ENGINE]: EngineInternals;
            }
        )[INTERNAL_ENGINE];

        const maxEvents = validatePositiveInt(
            "maxEvents",
            opts?.maxEvents,
            DEFAULT_MAX_EVENTS,
        );
        const maxBytes = validatePositiveInt(
            "maxBytes",
            opts?.maxBytes,
            DEFAULT_MAX_BYTES,
        );
        const maxSessions = validatePositiveInt(
            "maxSessions",
            opts?.maxSessions,
            DEFAULT_MAX_SESSIONS,
        );
        const maxPageNodes = validatePositiveInt(
            "maxPageNodes",
            opts?.maxPageNodes,
            DEFAULT_MAX_PAGE_NODES,
        );
        const maxDepth = validatePositiveInt(
            "maxDepth",
            opts?.maxDepth,
            DEFAULT_MAX_DEPTH,
        );
        const maxValueBytes = validatePositiveInt(
            "maxValueBytes",
            opts?.maxValueBytes,
            DEFAULT_MAX_VALUE_BYTES,
        );

        const capture = validateCaptureOptions(opts?.capture);
        const captureValues = capture.values;
        const captureContext = capture.context;
        const captureNotices = capture.notices;
        const captureDiagnostics = capture.diagnostics;

        const redact = validateRedactOptions(opts?.redact);
        const redactValues = redact.values;
        const redactContext = redact.context;

        // Shared per-engine bounded ring buffer.
        const ring: Array<{
            readonly dto: DebugEventDto;
            readonly bytes: number;
        }> = [];
        let ringBytes = 0;
        let droppedCount = 0;
        let nextSeq = 1;

        const activeSessions = new Set<() => void>();
        const allListeners = new Set<
            (batch: readonly DebugEventDto[]) => void
        >();
        let pendingBatch: DebugEventDto[] = [];
        let flushScheduled = false;

        const flushBatch = (): void => {
            flushScheduled = false;
            if (pendingBatch.length === 0) return;
            const batch = pendingBatch;
            pendingBatch = [];
            for (const listener of Array.from(allListeners)) {
                try {
                    listener(batch);
                } catch {
                    // Listener isolation: throwing listeners never break the engine or other sessions.
                }
            }
        };

        const buildEventDetail = (ev: CoreProbeEvent): Record<string, Json> => {
            const base: Record<string, Json> = {
                revision: ev.revision,
                version: ev.version,
                origin: ev.origin,
                entryCount: ev.entryCount,
            };
            if (ev.tickId !== undefined) base.tickId = ev.tickId;
            if (ev.schemaPath !== undefined) base.schemaPath = ev.schemaPath;
            if (ev.dataPath !== undefined) base.dataPath = ev.dataPath;
            if (ev.facet !== undefined) base.facet = ev.facet;
            if (ev.steps !== undefined) base.steps = ev.steps;
            if (ev.staleCount !== undefined) base.staleCount = ev.staleCount;
            if (ev.noticeCount !== undefined) base.noticeCount = ev.noticeCount;
            if (ev.sourceId !== undefined) base.sourceId = ev.sourceId;
            if (ev.reason !== undefined) base.reason = ev.reason;
            if (ev.phase !== undefined) base.phase = ev.phase;
            if (ev.reconciliationId !== undefined)
                base.reconciliationId = ev.reconciliationId;
            if (ev.conflictCount !== undefined)
                base.conflictCount = ev.conflictCount;
            if (ev.locale !== undefined) base.locale = ev.locale;

            if (ev.entries && ev.entries.length > 0) {
                base.entries = ev.entries.map((e) => {
                    const ptr = dataPathToPointer(e.path);
                    const row: Record<string, Json> = {
                        slice: e.slice,
                        path: e.path,
                        origin: e.origin,
                    };
                    if (captureValues && e.slice.startsWith("values.")) {
                        row.prev = sanitizeJson(
                            e.prev,
                            ptr,
                            redactValues,
                            maxDepth,
                            maxValueBytes,
                        );
                        row.next = sanitizeJson(
                            e.next,
                            ptr,
                            redactValues,
                            maxDepth,
                            maxValueBytes,
                        );
                    }
                    return row;
                });
            }

            if (ev.diagnostic) {
                const diag: Record<string, Json> = {
                    code: ev.diagnostic.code,
                    phase: ev.diagnostic.phase,
                    ...(ev.diagnostic.location !== undefined
                        ? { pointer: ev.diagnostic.location.pointer }
                        : {}),
                };
                if (captureDiagnostics) {
                    diag.message = ev.diagnostic.message;
                }
                base.diagnostic = diag;
            }

            return base;
        };

        let detachProbe: (() => void) | null = null;

        const onProbeEvent = (ev: CoreProbeEvent): void => {
            const dto: DebugEventDto = {
                protocolVersion: DEBUG_PROTOCOL_VERSION,
                seq: nextSeq++,
                timestamp: internals.now(),
                type: ev.type,
                detail: buildEventDetail(ev),
            };
            const bytes = estimateUtf8Bytes(JSON.stringify(dto));

            if (bytes > maxBytes) {
                droppedCount++;
            } else {
                ring.push({ dto, bytes });
                ringBytes += bytes;
                while (ring.length > maxEvents || ringBytes > maxBytes) {
                    const evicted = ring.shift();
                    if (!evicted) break;
                    ringBytes -= evicted.bytes;
                    droppedCount++;
                }
            }

            if (allListeners.size > 0) {
                pendingBatch.push(dto);
                if (!flushScheduled) {
                    flushScheduled = true;
                    internals.scheduleMicrotask(flushBatch);
                }
            }
        };

        const releaseProbeIfIdle = (): void => {
            if (activeSessions.size > 0) return;
            if (detachProbe) {
                detachProbe();
                detachProbe = null;
            }
            ring.length = 0;
            ringBytes = 0;
            droppedCount = 0;
            pendingBatch = [];
        };

        ctx.onDispose(() => {
            for (const disconnect of Array.from(activeSessions)) {
                disconnect();
            }
            activeSessions.clear();
            allListeners.clear();
            releaseProbeIfIdle();
        });

        const toFieldDto = (snap: FieldDebugSnapshot): DebugFieldDto => {
            const ptr = dataPathToPointer(snap.path);
            const dto: {
                protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
                path: DataPath;
                schemaPath: SchemaPath;
                kind: string;
                fieldType?: string;
                visible: boolean;
                enabled: boolean;
                readonly: boolean;
                required: boolean;
                dirty: boolean;
                touched: boolean;
                validating: boolean;
                pending: boolean;
                hasConflict: boolean;
                noticeCount: number;
                options: FieldDebugSnapshot["options"];
                value?: Json;
                baseline?: Json;
                notices?: readonly Json[];
            } = {
                protocolVersion: DEBUG_PROTOCOL_VERSION,
                path: snap.path,
                schemaPath: snap.schemaPath,
                kind: snap.kind,
                ...(snap.fieldType !== undefined
                    ? { fieldType: snap.fieldType }
                    : {}),
                visible: snap.visible,
                enabled: snap.enabled,
                readonly: snap.readonly,
                required: snap.required,
                dirty: snap.dirty,
                touched: snap.touched,
                validating: snap.validating,
                pending: snap.pending,
                hasConflict: snap.hasConflict,
                noticeCount: snap.notices.length,
                options: snap.options ? { ...snap.options } : null,
            };
            if (captureValues) {
                dto.value = sanitizeJson(
                    snap.value,
                    ptr,
                    redactValues,
                    maxDepth,
                    maxValueBytes,
                );
                dto.baseline = sanitizeJson(
                    snap.baseline,
                    ptr,
                    redactValues,
                    maxDepth,
                    maxValueBytes,
                );
            }
            if (captureNotices) {
                dto.notices = snap.notices.map((n) => ({
                    severity: n.severity,
                    source: n.source,
                    message: sanitizeJson(
                        n.message,
                        ptr,
                        redactValues,
                        maxDepth,
                        maxValueBytes,
                    ),
                    ...(n.rule !== undefined ? { rule: n.rule } : {}),
                    ...(n.code !== undefined ? { code: n.code } : {}),
                }));
            }
            return dto;
        };

        const api: DebugApi = {
            connect(): DebugSession {
                if (internals.isDisposed()) {
                    throw new Error(
                        "Cannot connect a debug session on a disposed engine.",
                    );
                }
                if (activeSessions.size >= maxSessions) {
                    throw new EngineDiagnosticError(
                        "E_DEBUG_SESSION_LIMIT",
                        `Maximum concurrent debug sessions (${maxSessions}) reached.`,
                        { maxSessions },
                    );
                }

                if (activeSessions.size === 0 && !detachProbe) {
                    detachProbe = ctx.engine.attachProbe(onProbeEvent);
                }

                let connected = true;
                const sessionListeners = new Set<
                    (batch: readonly DebugEventDto[]) => void
                >();

                const ensureConnected = (): void => {
                    if (!connected || internals.isDisposed()) {
                        throw new Error(
                            "Debug session is disconnected or the engine has been disposed.",
                        );
                    }
                };

                const disconnect = (): void => {
                    if (!connected) return;
                    connected = false;
                    for (const fn of sessionListeners) {
                        allListeners.delete(fn);
                    }
                    sessionListeners.clear();
                    activeSessions.delete(disconnect);
                    releaseProbeIfIdle();
                };

                activeSessions.add(disconnect);

                return {
                    protocolVersion: DEBUG_PROTOCOL_VERSION,
                    get connected() {
                        return connected;
                    },
                    snapshot(pageOpts) {
                        ensureConnected();
                        const allPaths = internals.getAllConcreteDataPaths();
                        const cursor = Math.max(
                            0,
                            Math.floor(pageOpts?.cursor ?? 0),
                        );
                        const limit = Math.min(
                            maxPageNodes,
                            Math.max(
                                1,
                                Math.floor(pageOpts?.limit ?? maxPageNodes),
                            ),
                        );
                        const slice = allPaths.slice(cursor, cursor + limit);
                        const fields: DebugFieldDto[] = [];
                        for (const dp of slice) {
                            const f = internals.getFieldDebugSnapshot(dp);
                            if (f) fields.push(toFieldDto(f));
                        }
                        const nextCursor =
                            cursor + slice.length < allPaths.length
                                ? cursor + slice.length
                                : null;
                        const out: {
                            protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
                            form: FormDebugSnapshot;
                            fields: readonly DebugFieldDto[];
                            cursor: number;
                            nextCursor: number | null;
                            totalFields: number;
                            context?: Record<string, Json>;
                        } = {
                            protocolVersion: DEBUG_PROTOCOL_VERSION,
                            form: internals.getFormDebugSnapshot(),
                            fields,
                            cursor,
                            nextCursor,
                            totalFields: allPaths.length,
                        };
                        if (captureContext) {
                            out.context = sanitizeJson(
                                internals.getContextSnapshot(),
                                "",
                                redactContext,
                                maxDepth,
                                maxValueBytes,
                            ) as Record<string, Json>;
                        }
                        return out;
                    },
                    inspectField(path) {
                        ensureConnected();
                        const f = internals.getFieldDebugSnapshot(path);
                        return f ? toFieldDto(f) : null;
                    },
                    graph(pageOpts) {
                        ensureConnected();
                        const allNodes = Array.from(
                            internals.schema.nodes.values(),
                        );
                        const cursor = Math.max(
                            0,
                            Math.floor(pageOpts?.cursor ?? 0),
                        );
                        const limit = Math.min(
                            maxPageNodes,
                            Math.max(
                                1,
                                Math.floor(pageOpts?.limit ?? maxPageNodes),
                            ),
                        );
                        const pageNodes = allNodes.slice(
                            cursor,
                            cursor + limit,
                        );
                        const nodeSet = new Set<string>(
                            pageNodes.map((n) => n.schemaPath),
                        );
                        const nodes: DebugGraphNodeDto[] = pageNodes.map(
                            (n) => ({
                                schemaPath: n.schemaPath,
                                kind: n.kind,
                                ...(n.fieldType !== undefined
                                    ? { fieldType: n.fieldType }
                                    : {}),
                                isDataNode: n.isDataNode,
                            }),
                        );
                        const edges: DebugGraphEdgeDto[] = [];
                        for (const e of internals.schema.edges) {
                            if (!nodeSet.has(e.from)) continue;
                            edges.push({
                                from: e.from,
                                to: e.to,
                                facet: e.toFacet,
                            });
                        }
                        return {
                            protocolVersion: DEBUG_PROTOCOL_VERSION,
                            nodes,
                            edges,
                            cursor,
                            nextCursor:
                                cursor + pageNodes.length < allNodes.length
                                    ? cursor + pageNodes.length
                                    : null,
                            totalNodes: allNodes.length,
                        };
                    },
                    events(evOpts) {
                        ensureConnected();
                        const sinceSeq = evOpts?.sinceSeq ?? 0;
                        const limit = Math.min(
                            maxEvents,
                            Math.max(1, Math.floor(evOpts?.limit ?? maxEvents)),
                        );
                        const filtered: DebugEventDto[] = [];
                        for (const item of ring) {
                            if (item.dto.seq > sinceSeq) {
                                filtered.push(item.dto);
                                if (filtered.length >= limit) break;
                            }
                        }
                        return {
                            protocolVersion: DEBUG_PROTOCOL_VERSION,
                            events: filtered,
                            droppedCount,
                            latestSeq: nextSeq - 1,
                        };
                    },
                    subscribe(listener) {
                        ensureConnected();
                        sessionListeners.add(listener);
                        allListeners.add(listener);
                        return () => {
                            sessionListeners.delete(listener);
                            allListeners.delete(listener);
                        };
                    },
                    disconnect,
                };
            },
        };

        return {
            methods: { debug: api },
        };
    },
});
