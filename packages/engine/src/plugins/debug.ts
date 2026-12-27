import type { DataPath, Json, SchemaPath } from "@formgraph/schema";

import type { CoreProbeEvent } from "../inspection.js";
import {
    INTERNAL_ENGINE,
    type EngineInternals,
    type FieldDebugSnapshot,
    type FormDebugSnapshot,
} from "../internal-bridge.js";
import { EngineDiagnosticError } from "../origins.js";
import { definePlugin } from "../plugins.js";

function dataPathToSchemaPath(dp: DataPath): SchemaPath {
    return dp.replace(/\[\d+\]/g, "[*]") as SchemaPath;
}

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
    readonly cursor: string;
    readonly nextCursor: string | null;
    readonly totalFields: number;
    readonly context?: Record<string, Json> | "[REDACTED]" | "[TRUNCATED]";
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
        readonly cursor?: number | string;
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
// Constants & pure-JS ESNext utilities
// ---------------------------------------------------------------------------

const DEFAULT_MAX_EVENTS = 500;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_MAX_SESSIONS = 4;
const DEFAULT_MAX_PAGE_NODES = 100;
const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_MAX_VALUE_BYTES = 16 * 1024;
const REDACTED_MARKER = "[REDACTED]";
const TRUNCATED_MARKER = "[TRUNCATED]";
const UNAVAILABLE_MARKER = "[UNAVAILABLE]";

function cloneJsonDto<T>(value: T): T {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
        return value.map((item) => cloneJsonDto(item)) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = cloneJsonDto(v);
    }
    return out as T;
}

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

/** Pure-JS UTF-8 byte length estimator (no TextEncoder — ESNext / platform-agnostic). */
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
    budget: { rem: number } = { rem: maxValueBytes },
    extraRedact?: (ptr: string) => boolean,
): Json {
    if (
        isRedactedPointer(pointer, redactPrefixes) ||
        extraRedact?.(pointer) === true
    ) {
        budget.rem -= REDACTED_MARKER.length + 2;
        return REDACTED_MARKER;
    }
    if (budget.rem <= 0) {
        return TRUNCATED_MARKER;
    }
    if (
        value === null ||
        typeof value === "boolean" ||
        typeof value === "number"
    ) {
        const out =
            typeof value === "number" && !Number.isFinite(value)
                ? null
                : (value as Json);
        budget.rem -= String(out).length + 1;
        return budget.rem < 0 ? TRUNCATED_MARKER : out;
    }
    if (typeof value === "string") {
        const bytes = estimateUtf8Bytes(value) + 2;
        if (bytes > maxValueBytes || bytes > budget.rem) {
            budget.rem = 0;
            return TRUNCATED_MARKER;
        }
        budget.rem -= bytes;
        return value;
    }
    if (typeof value !== "object") {
        return null;
    }
    if (!Array.isArray(value)) {
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) {
            budget.rem -= UNAVAILABLE_MARKER.length + 2;
            return UNAVAILABLE_MARKER;
        }
    }
    if (depth >= maxDepth) {
        budget.rem -= TRUNCATED_MARKER.length + 2;
        return TRUNCATED_MARKER;
    }
    budget.rem -= 2;
    if (budget.rem < 0) {
        return TRUNCATED_MARKER;
    }
    let result: Json;
    if (Array.isArray(value)) {
        const arr: Json[] = [];
        for (let idx = 0; idx < value.length; idx++) {
            if (budget.rem <= 0) {
                return TRUNCATED_MARKER;
            }
            const desc = Object.getOwnPropertyDescriptor(value, idx);
            if (desc && !("value" in desc)) {
                budget.rem -= UNAVAILABLE_MARKER.length + 3;
                arr.push(UNAVAILABLE_MARKER);
                continue;
            }
            arr.push(
                sanitizeJson(
                    desc ? desc.value : undefined,
                    `${pointer}/${idx}`,
                    redactPrefixes,
                    maxDepth,
                    maxValueBytes,
                    depth + 1,
                    budget,
                    extraRedact,
                ),
            );
            if (budget.rem <= 0) {
                return TRUNCATED_MARKER;
            }
        }
        result = arr;
    } else {
        const out: Record<string, Json> = {};
        const obj = value as Record<string, unknown>;
        for (const k in obj) {
            if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
            if (budget.rem <= 0) {
                return TRUNCATED_MARKER;
            }
            budget.rem -= estimateUtf8Bytes(k) + 4;
            if (budget.rem <= 0) {
                return TRUNCATED_MARKER;
            }
            const childPtr = `${pointer}/${escapePointerSegment(k)}`;
            if (
                isRedactedPointer(childPtr, redactPrefixes) ||
                extraRedact?.(childPtr) === true
            ) {
                budget.rem -= REDACTED_MARKER.length + 2;
                out[k] = REDACTED_MARKER;
                continue;
            }
            const desc = Object.getOwnPropertyDescriptor(value, k);
            if (desc && !("value" in desc)) {
                budget.rem -= UNAVAILABLE_MARKER.length + 2;
                out[k] = UNAVAILABLE_MARKER;
                continue;
            }
            out[k] = sanitizeJson(
                desc ? desc.value : undefined,
                childPtr,
                redactPrefixes,
                maxDepth,
                maxValueBytes,
                depth + 1,
                budget,
                extraRedact,
            );
            if (budget.rem <= 0) {
                return TRUNCATED_MARKER;
            }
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

export const debug = definePlugin<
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

        type RingItem = { readonly dto: DebugEventDto; readonly bytes: number };
        type ListenerEntry = {
            readonly fn: (batch: readonly DebugEventDto[]) => void;
        };

        // Shared per-engine bounded ring buffer and pending delivery queue.
        const ring: RingItem[] = [];
        let ringBytes = 0;
        let droppedCount = 0;
        let nextSeq = 1;

        const activeSessions = new Set<() => void>();
        const allListeners = new Set<ListenerEntry>();
        let pendingBatch: RingItem[] = [];
        let flushScheduled = false;

        // Precompute incoming `computed`, `default`, and `validation` edges to enforce
        // redaction/context capture policies on derived fields and notice messages (22 §4-§6.1).
        const computeSourcesByTarget = new Map<string, string[]>();
        const noticeSourcesByTarget = new Map<string, string[]>();
        let cachedSchema: unknown = null;
        const ensureComputeSources = (): void => {
            const cur = internals.schema;
            if (cur === cachedSchema) return;
            cachedSchema = cur;
            computeSourcesByTarget.clear();
            noticeSourcesByTarget.clear();
            for (const e of cur.edges) {
                if (e.toFacet === "computed" || e.toFacet === "default") {
                    let list = computeSourcesByTarget.get(e.to);
                    if (!list) {
                        list = [];
                        computeSourcesByTarget.set(e.to, list);
                    }
                    list.push(e.from);
                }
                if (
                    e.toFacet === "computed" ||
                    e.toFacet === "default" ||
                    e.toFacet === "validation" ||
                    e.toFacet === "message"
                ) {
                    let list = noticeSourcesByTarget.get(e.to);
                    if (!list) {
                        list = [];
                        noticeSourcesByTarget.set(e.to, list);
                    }
                    list.push(e.from);
                }
            }
        };

        const isPointerDerivedRedacted = (ptr: string): boolean => {
            ensureComputeSources();
            if (computeSourcesByTarget.size === 0 || ptr === "") return false;
            const segs = ptr
                .slice(1)
                .split("/")
                .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
            let sp = "";
            for (const s of segs) {
                sp = /^\d+$/.test(s) ? `${sp}[*]` : sp ? `${sp}.${s}` : s;
            }
            return isDerivedRedacted(sp as SchemaPath);
        };
        const pointerSegments = (ptr: string): string[] =>
            ptr === "" ? [] : ptr.slice(1).split("/");
        const overlapsRedacted = (
            ptr: string,
            prefixes: readonly string[],
        ): boolean => {
            if (prefixes.length === 0) return false;
            const a = pointerSegments(ptr);
            return prefixes.some((p) => {
                const b = pointerSegments(p);
                const len = Math.min(a.length, b.length);
                for (let i = 0; i < len; i++) {
                    if (a[i] !== b[i] && a[i] !== "*" && b[i] !== "*") {
                        return false;
                    }
                }
                return true;
            });
        };

        const isDerivedRedacted = (
            schemaPath: SchemaPath,
            sourceMap: ReadonlyMap<string, string[]> = computeSourcesByTarget,
        ): boolean => {
            ensureComputeSources();
            const visited = new Set<string>();
            const stack: string[] = [schemaPath];
            while (stack.length > 0) {
                const cur = stack.pop()!;
                const sources = sourceMap.get(cur);
                if (!sources) continue;
                for (const src of sources) {
                    if (visited.has(src)) continue;
                    visited.add(src);
                    if (src === "$context" || src.startsWith("$context.")) {
                        if (!captureContext) return true;
                        const ctxPtr =
                            src === "$context"
                                ? ""
                                : dataPathToPointer(
                                      src.slice("$context.".length),
                                  );
                        if (overlapsRedacted(ctxPtr, redactContext)) {
                            return true;
                        }
                    } else {
                        const srcPtr = dataPathToPointer(src);
                        if (overlapsRedacted(srcPtr, redactValues)) {
                            return true;
                        }
                        stack.push(src);
                    }
                }
            }
            return false;
        };

        const flushBatch = (): void => {
            flushScheduled = false;
            if (pendingBatch.length === 0) return;
            const batch = pendingBatch;
            pendingBatch = [];
            for (const entry of Array.from(allListeners)) {
                try {
                    entry.fn(batch.map((item) => cloneJsonDto(item.dto)));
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
            if (
                ev.reason !== undefined &&
                (ev.type !== "load:error" || captureValues)
            ) {
                base.reason =
                    ev.type === "load:error"
                        ? sanitizeJson(
                              ev.reason,
                              "",
                              redactValues,
                              maxDepth,
                              maxValueBytes,
                          )
                        : ev.reason;
            }
            if (ev.phase !== undefined) base.phase = ev.phase;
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
                        if (isDerivedRedacted(dataPathToSchemaPath(e.path))) {
                            row.prev = REDACTED_MARKER;
                            row.next = REDACTED_MARKER;
                        } else {
                            row.prev = sanitizeJson(
                                e.prev,
                                ptr,
                                redactValues,
                                maxDepth,
                                maxValueBytes,
                                0,
                                { rem: maxValueBytes },
                                isPointerDerivedRedacted,
                            );
                            row.next = sanitizeJson(
                                e.next,
                                ptr,
                                redactValues,
                                maxDepth,
                                maxValueBytes,
                                0,
                                { rem: maxValueBytes },
                                isPointerDerivedRedacted,
                            );
                        }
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

        const totalRetainedBytes = (): number => {
            let total = ringBytes;
            const oldestRingSeq = ring.length > 0 ? ring[0]!.dto.seq : Infinity;
            for (const item of pendingBatch) {
                if (item.dto.seq < oldestRingSeq) {
                    total += item.bytes;
                }
            }
            return total;
        };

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
                return;
            }

            const item: RingItem = { dto, bytes };
            ring.push(item);
            ringBytes += bytes;
            if (allListeners.size > 0) {
                pendingBatch.push(item);
                if (!flushScheduled) {
                    flushScheduled = true;
                    internals.scheduleMicrotask(flushBatch);
                }
            }

            while (ring.length > maxEvents || totalRetainedBytes() > maxBytes) {
                if (
                    ring.length > 0 &&
                    (ring.length > maxEvents || ringBytes > maxBytes)
                ) {
                    const evicted = ring.shift()!;
                    ringBytes -= evicted.bytes;
                    droppedCount++;
                    continue;
                }
                if (
                    pendingBatch.length > 0 &&
                    totalRetainedBytes() > maxBytes
                ) {
                    pendingBatch.shift();
                    droppedCount++;
                    continue;
                }
                break;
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
            const derivedRedacted = isDerivedRedacted(snap.schemaPath);
            if (captureValues) {
                dto.value = derivedRedacted
                    ? REDACTED_MARKER
                    : sanitizeJson(
                          snap.value,
                          ptr,
                          redactValues,
                          maxDepth,
                          maxValueBytes,
                          0,
                          { rem: maxValueBytes },
                          isPointerDerivedRedacted,
                      );
                dto.baseline = derivedRedacted
                    ? REDACTED_MARKER
                    : sanitizeJson(
                          snap.baseline,
                          ptr,
                          redactValues,
                          maxDepth,
                          maxValueBytes,
                          0,
                          { rem: maxValueBytes },
                          isPointerDerivedRedacted,
                      );
            }
            if (captureNotices) {
                const redactNoticeMessage =
                    !captureValues ||
                    derivedRedacted ||
                    isDerivedRedacted(snap.schemaPath, noticeSourcesByTarget);
                dto.notices = snap.notices.map((n) => ({
                    severity: n.severity,
                    source: n.source,
                    message: redactNoticeMessage
                        ? REDACTED_MARKER
                        : sanitizeJson(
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
                const sessionListeners = new Set<ListenerEntry>();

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
                    for (const entry of sessionListeners) {
                        allListeners.delete(entry);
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
                        const form = internals.getFormDebugSnapshot();
                        let offset = 0;
                        if (typeof pageOpts?.cursor === "string") {
                            const match = /^r(\d+):(\d+)$/.exec(
                                pageOpts.cursor,
                            );
                            if (!match) {
                                throw new Error(
                                    `Invalid debug snapshot cursor '${pageOpts.cursor}'.`,
                                );
                            }
                            const cursorRev = Number(match[1]);
                            if (cursorRev !== form.revision) {
                                throw new Error(
                                    `Stale debug snapshot cursor: revision ${cursorRev} does not match current revision ${form.revision}.`,
                                );
                            }
                            offset = Number(match[2]);
                        } else if (typeof pageOpts?.cursor === "number") {
                            offset = Math.max(0, Math.floor(pageOpts.cursor));
                        }
                        const allPaths = internals.getAllConcreteDataPaths();
                        const limit = Math.min(
                            maxPageNodes,
                            Math.max(
                                1,
                                Math.floor(pageOpts?.limit ?? maxPageNodes),
                            ),
                        );
                        const slice = allPaths.slice(offset, offset + limit);
                        const fields: DebugFieldDto[] = [];
                        for (const dp of slice) {
                            const f = internals.getFieldDebugSnapshot(dp);
                            if (f) fields.push(toFieldDto(f));
                        }
                        const nextOffset = offset + slice.length;
                        const nextCursor =
                            nextOffset < allPaths.length
                                ? `r${form.revision}:${nextOffset}`
                                : null;
                        const out: {
                            protocolVersion: typeof DEBUG_PROTOCOL_VERSION;
                            form: FormDebugSnapshot;
                            fields: readonly DebugFieldDto[];
                            cursor: string;
                            nextCursor: string | null;
                            totalFields: number;
                            context?:
                                | Record<string, Json>
                                | "[REDACTED]"
                                | "[TRUNCATED]";
                        } = {
                            protocolVersion: DEBUG_PROTOCOL_VERSION,
                            form,
                            fields,
                            cursor: `r${form.revision}:${offset}`,
                            nextCursor,
                            totalFields: allPaths.length,
                        };
                        if (captureContext) {
                            const sanitizedCtx = sanitizeJson(
                                internals.getContextSnapshot(),
                                "",
                                redactContext,
                                maxDepth,
                                maxValueBytes,
                            );
                            out.context =
                                sanitizedCtx === REDACTED_MARKER ||
                                sanitizedCtx === TRUNCATED_MARKER
                                    ? sanitizedCtx
                                    : (sanitizedCtx as Record<string, Json>);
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
                                filtered.push(cloneJsonDto(item.dto));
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
                        const entry: ListenerEntry = { fn: listener };
                        sessionListeners.add(entry);
                        allListeners.add(entry);
                        return () => {
                            sessionListeners.delete(entry);
                            allListeners.delete(entry);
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
