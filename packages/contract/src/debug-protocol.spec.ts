import { describe, expect, it } from "vitest";

import {
    createDebugReplySchema,
    DEBUG_PROTOCOL_VERSION,
    DebugBatchSchema,
    DebugGraphPageSchema,
    DebugInspectionSchema,
    DebugSnapshotSchema,
    DebugValueSchema,
    isValidJsonPointer,
    validateDebugOptions,
} from "./debug-protocol.js";

describe("debug-protocol — inspection identities, options & DTO schemas (22)", () => {
    it("validates RFC 6901 JSON Pointers", () => {
        expect(isValidJsonPointer("")).toBe(true);
        expect(isValidJsonPointer("/accountId")).toBe(true);
        expect(isValidJsonPointer("/a~0b/c~1d")).toBe(true);
        expect(isValidJsonPointer("no-leading-slash")).toBe(false);
        expect(isValidJsonPointer("/bad~2escape")).toBe(false);
    });

    it("validates debug options and fails with E_DEBUG_OPTIONS on invalid input", () => {
        const ok = validateDebugOptions({
            capture: { values: false, context: true },
            redact: [{ source: "context", pointer: "/accountId" }],
            limits: { maxEvents: 100, maxSessions: 2 },
        });
        expect(ok.ok).toBe(true);

        const badLimit = validateDebugOptions({ limits: { maxEvents: 0 } });
        expect(badLimit.ok).toBe(false);
        if (!badLimit.ok) {
            expect(badLimit.diagnostic.code).toBe("E_DEBUG_OPTIONS");
            expect(badLimit.diagnostic.phase).toBe("call");
        }

        const badPointer = validateDebugOptions({
            redact: [{ source: "values", pointer: "email" }],
        });
        expect(badPointer.ok).toBe(false);
        if (!badPointer.ok) {
            expect(badPointer.diagnostic.code).toBe("E_DEBUG_OPTIONS");
        }

        const unknownKey = validateDebugOptions({ capture: { bogus: true } });
        expect(unknownKey.ok).toBe(false);
        if (!unknownKey.ok) {
            expect(unknownKey.diagnostic.code).toBe("E_DEBUG_OPTIONS");
        }
    });

    it("validates DebugValue, DebugReply, DebugSnapshot, DebugInspection, DebugGraphPage, and DebugBatch DTOs", () => {
        expect(
            DebugValueSchema.safeParse({ state: "captured", value: "hello" })
                .success,
        ).toBe(true);
        expect(DebugValueSchema.safeParse({ state: "redacted" }).success).toBe(
            true,
        );
        expect(
            DebugValueSchema.safeParse({ state: "redacted", value: "leak" })
                .success,
        ).toBe(false);

        const replySchema = createDebugReplySchema(DebugSnapshotSchema);
        const snapshotReply = replySchema.safeParse({
            ok: true,
            protocolVersion: DEBUG_PROTOCOL_VERSION,
            engineId: "eng-1",
            epoch: 0,
            data: {
                storeRevision: 3,
                graphRevision: 1,
                formPhase: "idle",
                dirty: true,
                valid: true,
                pendingCount: 0,
                conflictCount: 0,
                nodes: [
                    {
                        nodeId: "n1",
                        schemaPath: "email",
                        kind: "field",
                        fieldType: "text",
                        pointer: "/structure/0",
                        visible: true,
                        disabled: false,
                        dirty: true,
                        touched: true,
                        noticeCount: 0,
                    },
                ],
                activeOperations: [],
            },
        });
        expect(snapshotReply.success).toBe(true);

        const errReply = replySchema.safeParse({
            ok: false,
            reason: "stale-cursor",
        });
        expect(errReply.success).toBe(true);

        const inspection = DebugInspectionSchema.safeParse({
            storeRevision: 3,
            graphRevision: 1,
            nodeId: "n1",
            schemaPath: "email",
            kind: "field",
            fieldType: "text",
            pointer: "/structure/0",
            layers: {
                default: { present: false, value: { state: "absent" } },
                loaded: { present: false, value: { state: "absent" } },
                current: { present: true, value: { state: "redacted" } },
                resolved: { state: "redacted" },
                resolvedSource: "current",
            },
            facets: {
                visible: "cached",
                validation: "unmaterialized",
            },
            notices: [],
            gates: {
                blockingNotices: 0,
                pendingAsync: 0,
                conflicts: 0,
            },
            causalRefs: [1, 2],
        });
        expect(inspection.success).toBe(true);

        const graphPage = DebugGraphPageSchema.safeParse({
            graphRevision: 1,
            nodes: [
                {
                    nodeId: "n1",
                    schemaPath: "country",
                    kind: "field",
                    fieldType: "choice",
                },
            ],
            edges: [
                {
                    fromNodeId: "n1",
                    fromPath: "country",
                    fromFacet: "value",
                    toNodeId: "n2",
                    toPath: "city",
                    toFacet: "options",
                    kind: "read",
                },
            ],
        });
        expect(graphPage.success).toBe(true);

        const batch = DebugBatchSchema.safeParse({
            protocolVersion: DEBUG_PROTOCOL_VERSION,
            engineId: "eng-1",
            epoch: 0,
            firstSequence: 1,
            lastSequence: 1,
            events: [
                {
                    sequence: 1,
                    category: "commit",
                    type: "value-write",
                    phase: "after-commit",
                    timestamp: 1234,
                    correlation: {
                        tickId: 1,
                        transactionId: 1,
                        nodeId: "n1",
                        schemaPath: "email",
                    },
                    outcome: "committed",
                    payload: {
                        value: { state: "redacted" },
                        origin: "user",
                    },
                },
            ],
            droppedCount: 0,
            consumerErrorCount: 0,
        });
        expect(batch.success).toBe(true);

        // Malformed redacted DebugValue inside DebugBatch payload must be rejected
        const badBatch = DebugBatchSchema.safeParse({
            protocolVersion: DEBUG_PROTOCOL_VERSION,
            engineId: "eng-1",
            epoch: 0,
            firstSequence: 1,
            lastSequence: 1,
            events: [
                {
                    sequence: 1,
                    category: "commit",
                    type: "value-write",
                    phase: "after-commit",
                    timestamp: 1234,
                    correlation: { tickId: 1 },
                    payload: {
                        value: { state: "redacted", value: "secret" },
                        origin: "user",
                    },
                },
            ],
            droppedCount: 0,
            consumerErrorCount: 0,
        });
        expect(badBatch.success).toBe(false);
    });
});
