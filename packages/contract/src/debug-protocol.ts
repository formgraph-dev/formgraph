// Versioned read-only inspection protocol identities, budgets, and DTO schemas
// (docs/design/22-debugging-and-devtools.md).

import { z } from "zod";

import { createDiagnostic, type Diagnostic, type Json } from "./diagnostics.js";
import {
    FacetSchema,
    NodeKindSchema,
    NoticeSourceSchema,
    SeveritySchema,
} from "./enums.js";
import type { RowKey, RowKeyPath, SchemaPath } from "./paths.js";
import { JsonValueSchema } from "./schemas.js";

export const DEBUG_PROTOCOL_VERSION = 1 as const;
export type DebugProtocolVersion = typeof DEBUG_PROTOCOL_VERSION;

export const DEFAULT_DEBUG_LIMITS = {
    maxEvents: 500,
    maxBytes: 1_048_576,
    maxPageNodes: 100,
    maxDepth: 6,
    maxValueBytes: 16_384,
    maxSessions: 4,
} as const;

export const DebugCaptureSourceSchema = z.enum([
    "values",
    "context",
    "payloads",
    "contracts",
    "plugin-slices",
]);
export const DEBUG_CAPTURE_SOURCES = DebugCaptureSourceSchema.options;
export type DebugCaptureSource = z.infer<typeof DebugCaptureSourceSchema>;

/**
 * RFC 6901 JSON Pointer syntax check (`""` or `/...` with valid `~0`/`~1` escapes).
 */
export function isValidJsonPointer(pointer: string): boolean {
    if (pointer === "") {
        return true;
    }
    if (!pointer.startsWith("/")) {
        return false;
    }
    for (let i = 1; i < pointer.length; i++) {
        if (pointer[i] === "~") {
            const next = pointer[i + 1];
            if (next !== "0" && next !== "1") {
                return false;
            }
            i++;
        }
    }
    return true;
}

const PositiveSafeIntSchema = z.number().int().positive().finite();

export const DebugCaptureOptionsSchema = z.strictObject({
    values: z.boolean().optional(),
    context: z.boolean().optional(),
    payloads: z.boolean().optional(),
    contracts: z.boolean().optional(),
    pluginSlices: z.boolean().optional(),
});
export type DebugCaptureOptions = z.infer<typeof DebugCaptureOptionsSchema>;

export const DebugRedactRuleSchema = z.strictObject({
    source: DebugCaptureSourceSchema,
    pointer: z
        .string()
        .refine(isValidJsonPointer, "Must be a valid RFC 6901 JSON Pointer."),
});
export type DebugRedactRule = z.infer<typeof DebugRedactRuleSchema>;

export const DebugLimitsSchema = z.strictObject({
    maxEvents: PositiveSafeIntSchema.optional(),
    maxBytes: PositiveSafeIntSchema.optional(),
    maxPageNodes: PositiveSafeIntSchema.optional(),
    maxDepth: PositiveSafeIntSchema.optional(),
    maxValueBytes: PositiveSafeIntSchema.optional(),
    maxSessions: PositiveSafeIntSchema.optional(),
});
export type DebugLimits = z.infer<typeof DebugLimitsSchema>;

export const DebugOptionsSchema = z.strictObject({
    capture: DebugCaptureOptionsSchema.optional(),
    redact: z.array(DebugRedactRuleSchema).optional(),
    limits: DebugLimitsSchema.optional(),
});
export type DebugOptions = z.infer<typeof DebugOptionsSchema>;

export type ValidateDebugOptionsResult =
    | { readonly ok: true; readonly options: DebugOptions }
    | { readonly ok: false; readonly diagnostic: Diagnostic };

/**
 * Validate `plugins.debug` options; invalid limits, unknown keys, or invalid
 * JSON Pointers fail with `E_DEBUG_OPTIONS` (22 §6).
 */
export function validateDebugOptions(
    input: unknown,
): ValidateDebugOptionsResult {
    const parsed = DebugOptionsSchema.safeParse(input);
    if (parsed.success) {
        return { ok: true, options: parsed.data };
    }
    const first = parsed.error.issues[0];
    return {
        ok: false,
        diagnostic: createDiagnostic(
            "E_DEBUG_OPTIONS",
            "call",
            first
                ? `Invalid debug plugin options: ${first.message}`
                : "Invalid debug plugin options.",
            {
                detail: {
                    issues: parsed.error.issues.map((issue) => ({
                        path: issue.path.map(String).join("."),
                        message: issue.message,
                    })),
                },
            },
        ),
    };
}

export const DebugValueSchema = z.discriminatedUnion("state", [
    z.strictObject({
        state: z.literal("captured"),
        value: JsonValueSchema,
    }),
    z.strictObject({
        state: z.literal("absent"),
    }),
    z.strictObject({
        state: z.literal("redacted"),
    }),
    z.strictObject({
        state: z.literal("unavailable"),
    }),
    z.strictObject({
        state: z.literal("truncated"),
    }),
]);
export type DebugValue =
    | { readonly state: "captured"; readonly value: Json }
    | {
          readonly state: "absent" | "redacted" | "unavailable" | "truncated";
      };

export const DebugReplyErrorReasonSchema = z.enum([
    "disposed",
    "not-found",
    "stale-cursor",
    "limit",
]);
export const DEBUG_REPLY_ERROR_REASONS = DebugReplyErrorReasonSchema.options;
export type DebugReplyErrorReason = z.infer<typeof DebugReplyErrorReasonSchema>;

export type DebugReply<T> =
    | {
          readonly ok: true;
          readonly protocolVersion: DebugProtocolVersion;
          readonly engineId: string;
          readonly epoch: number;
          readonly data: T;
      }
    | {
          readonly ok: false;
          readonly reason: DebugReplyErrorReason;
      };

export function createDebugReplySchema<T extends z.ZodType>(dataSchema: T) {
    return z.discriminatedUnion("ok", [
        z.strictObject({
            ok: z.literal(true),
            protocolVersion: z.literal(DEBUG_PROTOCOL_VERSION),
            engineId: z.string().min(1),
            epoch: z.number().int().nonnegative(),
            data: dataSchema,
        }),
        z.strictObject({
            ok: z.literal(false),
            reason: DebugReplyErrorReasonSchema,
        }),
    ]);
}

export const DebugFacetCacheStateSchema = z.enum([
    "cached",
    "stale",
    "unmaterialized",
]);
export const DEBUG_FACET_CACHE_STATES = DebugFacetCacheStateSchema.options;
export type DebugFacetCacheState = z.infer<typeof DebugFacetCacheStateSchema>;

export const DebugEdgeKindSchema = z.enum([
    "read",
    "write",
    "structural",
    "event-only",
]);
export const DEBUG_EDGE_KINDS = DebugEdgeKindSchema.options;
export type DebugEdgeKind = z.infer<typeof DebugEdgeKindSchema>;

export const DebugEventCategorySchema = z.enum([
    "tick",
    "commit",
    "evaluation",
    "async",
    "schema",
    "validation",
    "submission",
    "reconciliation",
    "diagnostic",
]);
export const DEBUG_EVENT_CATEGORIES = DebugEventCategorySchema.options;
export type DebugEventCategory = z.infer<typeof DebugEventCategorySchema>;

export const DebugNodeSummarySchema = z.strictObject({
    nodeId: z.string().min(1),
    schemaPath: z.string(),
    kind: NodeKindSchema,
    fieldType: z.string().optional(),
    pointer: z.string(),
    visible: z.boolean().optional(),
    disabled: z.boolean().optional(),
    dirty: z.boolean().optional(),
    touched: z.boolean().optional(),
    noticeCount: z.number().int().nonnegative(),
});
export type DebugNodeSummary = z.infer<typeof DebugNodeSummarySchema>;

export const DebugActiveOperationSummarySchema = z.strictObject({
    operationId: z.string().min(1),
    kind: z.string().min(1),
    registryId: z.string().optional(),
    generation: z.number().int().nonnegative(),
    nodeId: z.string().optional(),
    rowKeyPath: z.string().optional(),
    startedAt: z.number().finite().optional(),
});
export type DebugActiveOperationSummary = z.infer<
    typeof DebugActiveOperationSummarySchema
>;

export const DebugSnapshotSchema = z.strictObject({
    storeRevision: z.number().int().nonnegative(),
    graphRevision: z.number().int().nonnegative(),
    formPhase: z.string().min(1),
    dirty: z.boolean(),
    valid: z.boolean(),
    pendingCount: z.number().int().nonnegative(),
    conflictCount: z.number().int().nonnegative(),
    nodes: z.array(DebugNodeSummarySchema),
    activeOperations: z.array(DebugActiveOperationSummarySchema),
    nextCursor: z.string().optional(),
});
export type DebugSnapshot = z.infer<typeof DebugSnapshotSchema>;

export const DebugLayerValueSchema = z.strictObject({
    present: z.boolean(),
    value: DebugValueSchema,
});
export type DebugLayerValue = z.infer<typeof DebugLayerValueSchema>;

export const DebugNoticeSummarySchema = z.strictObject({
    source: NoticeSourceSchema,
    severity: SeveritySchema,
    ruleType: z.string().optional(),
    blocking: z.boolean(),
    message: DebugValueSchema,
});
export type DebugNoticeSummary = z.infer<typeof DebugNoticeSummarySchema>;

export const DebugMacroSourceSchema = z.strictObject({
    pointer: z.string(),
    chain: z.array(z.string()),
});

export const DebugInspectionSchema = z.strictObject({
    storeRevision: z.number().int().nonnegative(),
    graphRevision: z.number().int().nonnegative(),
    nodeId: z.string().min(1),
    schemaPath: z.string(),
    kind: NodeKindSchema,
    fieldType: z.string().optional(),
    pointer: z.string(),
    source: DebugMacroSourceSchema.optional(),
    rowKeyPath: z.string().optional(),
    rowKey: z.string().optional(),
    dataPath: z.string().optional(),
    layers: z.strictObject({
        default: DebugLayerValueSchema,
        loaded: DebugLayerValueSchema,
        current: DebugLayerValueSchema,
        resolved: DebugValueSchema,
        resolvedSource: z.enum([
            "current",
            "loaded",
            "default",
            "computed",
            "none",
        ]),
    }),
    facets: z.partialRecord(FacetSchema, DebugFacetCacheStateSchema),
    notices: z.array(DebugNoticeSummarySchema),
    gates: z.strictObject({
        blockingNotices: z.number().int().nonnegative(),
        pendingAsync: z.number().int().nonnegative(),
        conflicts: z.number().int().nonnegative(),
    }),
    causalRefs: z.array(z.number().int().nonnegative()),
});
export type DebugInspection = z.infer<typeof DebugInspectionSchema>;

export const DebugGraphEdgeSchema = z.strictObject({
    fromNodeId: z.string().min(1),
    fromPath: z.string(),
    fromFacet: FacetSchema,
    toNodeId: z.string().min(1),
    toPath: z.string(),
    toFacet: FacetSchema,
    kind: DebugEdgeKindSchema,
    writerKind: z.string().optional(),
});
export type DebugGraphEdge = z.infer<typeof DebugGraphEdgeSchema>;

export const DebugGraphNodeSchema = z.strictObject({
    nodeId: z.string().min(1),
    schemaPath: z.string(),
    kind: NodeKindSchema,
    fieldType: z.string().optional(),
});
export type DebugGraphNode = z.infer<typeof DebugGraphNodeSchema>;

export const DebugGraphPageSchema = z.strictObject({
    graphRevision: z.number().int().nonnegative(),
    nodes: z.array(DebugGraphNodeSchema),
    edges: z.array(DebugGraphEdgeSchema),
    nextCursor: z.string().optional(),
});
export type DebugGraphPage = z.infer<typeof DebugGraphPageSchema>;

export const DebugEventCorrelationSchema = z.strictObject({
    tickId: z.number().int().nonnegative().optional(),
    transactionId: z.number().int().nonnegative().optional(),
    operationId: z.string().optional(),
    parentCause: z.number().int().nonnegative().optional(),
    nodeId: z.string().optional(),
    schemaPath: z.string().optional(),
    rowKeyPath: z.string().optional(),
    rowKey: z.string().optional(),
});
export type DebugEventCorrelation = z.infer<typeof DebugEventCorrelationSchema>;

const DEBUG_VALUE_STATES: ReadonlySet<string> = new Set([
    "present",
    "absent",
    "redacted",
    "truncated",
    "unserializable",
]);

function isDebugValueShapedObject(value: unknown): boolean {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const state = (value as Record<string, unknown>)["state"];
    return typeof state === "string" && DEBUG_VALUE_STATES.has(state);
}

/**
 * Metadata value in a DebugEvent payload. Plain JSON primitives/structures are
 * permitted for ordinary metadata (e.g. `origin`, `count`), but any object
 * shaped like a `DebugValue` (carrying a `DebugValueState` `state` field) must
 * strictly satisfy `DebugValueSchema` so malformed redacted/truncated payloads
 * cannot bypass validation through a JSON fallback.
 */
const DebugEventMetaValueSchema: z.ZodType<Json | DebugValue> = z.lazy(() =>
    z.union([
        DebugValueSchema,
        z.string(),
        z.number().finite(),
        z.boolean(),
        z.null(),
        z.array(DebugEventMetaValueSchema),
        z
            .record(z.string(), DebugEventMetaValueSchema)
            .refine((obj) => !isDebugValueShapedObject(obj), {
                message:
                    "Objects with a DebugValue 'state' discriminator must conform to DebugValueSchema.",
            }),
    ]),
);

export const DebugEventPayloadSchema = z
    .object({
        value: DebugValueSchema.optional(),
        previousValue: DebugValueSchema.optional(),
        nextValue: DebugValueSchema.optional(),
        defaultValue: DebugValueSchema.optional(),
        loadedValue: DebugValueSchema.optional(),
        currentValue: DebugValueSchema.optional(),
        resolvedValue: DebugValueSchema.optional(),
        message: DebugValueSchema.optional(),
        params: z.record(z.string(), DebugValueSchema).optional(),
    })
    .catchall(DebugEventMetaValueSchema);
export type DebugEventPayload = z.infer<typeof DebugEventPayloadSchema>;

export const DebugEventSchema = z.strictObject({
    sequence: z.number().int().nonnegative(),
    category: DebugEventCategorySchema,
    type: z.string().min(1),
    phase: z.string().min(1),
    timestamp: z.number().finite(),
    correlation: DebugEventCorrelationSchema,
    outcome: z.string().optional(),
    reason: z.string().optional(),
    payload: DebugEventPayloadSchema,
});
export type DebugEvent = z.infer<typeof DebugEventSchema>;

export const DebugBatchSchema = z.strictObject({
    protocolVersion: z.literal(DEBUG_PROTOCOL_VERSION),
    engineId: z.string().min(1),
    epoch: z.number().int().nonnegative(),
    firstSequence: z.number().int().nonnegative().optional(),
    lastSequence: z.number().int().nonnegative().optional(),
    events: z.array(DebugEventSchema),
    droppedCount: z.number().int().nonnegative(),
    consumerErrorCount: z.number().int().nonnegative(),
});
export type DebugBatch = z.infer<typeof DebugBatchSchema>;

export interface DebugSession {
    snapshot(cursor?: string): DebugReply<DebugSnapshot>;
    inspect(
        nodeId: string,
        rowKeyPath?: RowKeyPath,
    ): DebugReply<DebugInspection>;
    graph(cursor?: string): DebugReply<DebugGraphPage>;
    history(afterSequence?: number): DebugReply<DebugBatch>;
    subscribe(listener: (batch: DebugBatch) => void): () => void;
    clear(): void;
    dispose(): void;
}

export interface DebugApi {
    connect(): DebugSession;
}

/**
 * Branded identity helpers for core observation points (22 §3).
 */
export type CompiledNodeId = string & { readonly __brand: "CompiledNodeId" };

export function asCompiledNodeId(id: string): CompiledNodeId {
    return id as CompiledNodeId;
}

export type DebugRowIdentity = {
    readonly rowKey: RowKey;
    readonly rowKeyPath: RowKeyPath;
    readonly schemaPath: SchemaPath;
};
