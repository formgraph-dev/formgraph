import { createFormEngine, createRegistry } from "@formgraph/engine";
import {
    DEBUG_PROTOCOL_VERSION,
    debug,
    type DebugEventDto,
    type DebugFieldDto,
    type DebugGraphDto,
    type DebugOptions,
    type DebugSession,
    type DebugSnapshotDto,
} from "@formgraph/engine/plugins/debug";
import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import type { DataPath, FormSchema, SchemaPath } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import { createDevtoolsController } from "./controller.js";
import {
    classifyDebugValue,
    containsPrivacyMarker,
    REDACTED_MARKER,
    TRUNCATED_MARKER,
    UNAVAILABLE_MARKER,
} from "./protocol.js";

const SAMPLE_SCHEMA: FormSchema = {
    schemaVersion: "1.0",
    formId: "devtools-unit",
    structure: [
        {
            id: "country",
            kind: "field",
            fieldType: "text",
            label: "Country",
            conditions: { required: true },
        },
        {
            id: "state",
            kind: "field",
            fieldType: "text",
            label: "State",
            conditions: {
                visible: {
                    lang: "json-logic",
                    expr: { "==": [{ var: "/country" }, "US"] },
                },
            },
        },
        {
            id: "ssn",
            kind: "field",
            fieldType: "text",
            label: "SSN",
        },
    ],
};

function makeEngine(debugOpts?: DebugOptions) {
    const registry = createRegistry()
        .evaluator("json-logic", createJsonLogicEvaluator())
        .plugin(debug);
    return createFormEngine({
        schema: SAMPLE_SCHEMA,
        registry,
        plugins: debugOpts ? { debug: debugOpts } : undefined,
        values: { country: "US", state: "CA", ssn: "123-45-6789" },
        context: { tenant: "acme", secretToken: "tok_123" },
    });
}

describe("@formgraph/devtools protocol classification", () => {
    it("classifies captured, redacted, truncated, unavailable, and not-captured values", () => {
        expect(classifyDebugValue(false, undefined)).toEqual({
            state: "not-captured",
        });
        expect(classifyDebugValue(true, REDACTED_MARKER)).toEqual({
            state: "redacted",
        });
        expect(classifyDebugValue(true, TRUNCATED_MARKER)).toEqual({
            state: "truncated",
        });
        expect(classifyDebugValue(true, UNAVAILABLE_MARKER)).toEqual({
            state: "unavailable",
        });
        expect(classifyDebugValue(true, "hello")).toEqual({
            state: "captured",
            value: "hello",
        });
        expect(containsPrivacyMarker({ nested: [REDACTED_MARKER] })).toBe(true);
        expect(containsPrivacyMarker({ nested: ["ok"] })).toBe(false);
    });
});

describe("@formgraph/devtools controller", () => {
    it("rejects incompatible protocol versions without crashing", () => {
        const snapshotSpy = vi.fn();
        const fakeSession: DebugSession = {
            protocolVersion: 99 as unknown as typeof DEBUG_PROTOCOL_VERSION,
            connected: true,
            snapshot: snapshotSpy as unknown as DebugSession["snapshot"],
            inspectField: vi.fn() as unknown as DebugSession["inspectField"],
            graph: vi.fn() as unknown as DebugSession["graph"],
            events: vi.fn() as unknown as DebugSession["events"],
            subscribe: vi.fn(() => () => undefined),
            disconnect: vi.fn(),
        };

        const ctrl = createDevtoolsController({ source: fakeSession });
        expect(ctrl.getState().status).toBe("incompatible-protocol");
        expect(ctrl.getState().errorMessage).toContain("99");
        expect(snapshotSpy).not.toHaveBeenCalled();
        ctrl.dispose();
    });

    it("connects via DebugApi, loads metadata-only snapshot by default, and disconnects owned session on dispose", () => {
        const engine = makeEngine();
        const revBefore = engine.getValues();
        const ctrl = createDevtoolsController({ source: engine.debug });

        const st = ctrl.getState();
        expect(st.status).toBe("connected");
        expect(st.protocolVersion).toBe(DEBUG_PROTOCOL_VERSION);
        expect(st.snapshot?.form.formId).toBe("devtools-unit");
        expect(st.fields.map((f) => f.path)).toEqual([
            "country",
            "state",
            "ssn",
        ]);
        // Metadata-only default: value is not present on field DTOs.
        expect(
            Object.prototype.hasOwnProperty.call(
                st.selectedFieldDetail,
                "value",
            ),
        ).toBe(false);

        // Read-only guarantee: engine values unchanged.
        expect(engine.getValues()).toEqual(revBefore);

        ctrl.dispose();
        expect(ctrl.getState().status).toBe("disconnected");
        engine.dispose();
    });

    it("respects capture.values and JSON Pointer redaction rules", () => {
        const engine = makeEngine({
            capture: { values: true, context: true, notices: true },
            redact: { values: ["/ssn"], context: ["/secretToken"] },
        });
        const ctrl = createDevtoolsController({ source: engine.debug });

        ctrl.selectField("country" as DataPath);
        expect(ctrl.getState().selectedFieldDetail?.value).toBe("US");

        ctrl.selectField("ssn" as DataPath);
        expect(ctrl.getState().selectedFieldDetail?.value).toBe(
            REDACTED_MARKER,
        );

        expect(ctrl.getState().snapshot?.context).toEqual({
            tenant: "acme",
            secretToken: REDACTED_MARKER,
        });

        ctrl.dispose();
        engine.dispose();
    });

    it("paginates fields, navigates DAG upstream/downstream edges, and filters live events", async () => {
        const engine = makeEngine({ capture: { values: true } });
        const ctrl = createDevtoolsController({
            source: engine.debug,
            pageSize: 2,
        });

        expect(ctrl.getState().fields.length).toBe(2);
        expect(ctrl.getState().nextFieldCursor).not.toBeNull();
        ctrl.loadMoreFields();
        expect(ctrl.getState().fields.length).toBe(3);
        expect(ctrl.getState().nextFieldCursor).toBeNull();

        // DAG: country -> state (visible)
        const stateRel = ctrl.getGraphRelations("state" as SchemaPath);
        expect(stateRel).not.toBeNull();
        expect(
            stateRel?.upstream.some(
                (e) => e.from === "country" && e.facet === "visible",
            ),
        ).toBe(true);

        const countryRel = ctrl.getGraphRelations("country" as SchemaPath);
        expect(
            countryRel?.downstream.some(
                (e) => e.to === "state" && e.facet === "visible",
            ),
        ).toBe(true);

        ctrl.jumpToGraphNode("state" as SchemaPath);
        expect(ctrl.getState().activeTab).toBe("graph");
        expect(ctrl.getState().selectedGraphNode).toBe("state");

        // Live event stream (batched via microtask per D30) + pause/resume
        engine.field("country").set("CA");
        await Promise.resolve();
        expect(ctrl.getState().events.length).toBeGreaterThan(0);

        const countBeforePause = ctrl.getState().events.length;
        ctrl.setPaused(true);
        engine.field("country").set("US");
        await Promise.resolve();
        expect(ctrl.getState().events.length).toBe(countBeforePause);

        ctrl.setPaused(false);
        expect(ctrl.getState().events.length).toBeGreaterThan(countBeforePause);

        ctrl.clearTimeline();
        expect(ctrl.getState().events.length).toBe(0);

        ctrl.dispose();
        engine.dispose();
    });

    it("tracks dropped events and sequence gaps from a debug session", () => {
        let listener: ((batch: readonly DebugEventDto[]) => void) | null = null;
        const disconnectSpy = vi.fn();
        const fieldDto: DebugFieldDto = {
            protocolVersion: DEBUG_PROTOCOL_VERSION,
            path: "a" as DataPath,
            schemaPath: "/a" as SchemaPath,
            kind: "field",
            fieldType: "text",
            visible: true,
            enabled: true,
            readonly: false,
            required: false,
            dirty: false,
            touched: false,
            validating: false,
            pending: false,
            hasConflict: false,
            noticeCount: 0,
            options: null,
        };
        const snapDto: DebugSnapshotDto = {
            protocolVersion: DEBUG_PROTOCOL_VERSION,
            form: {
                formId: "gap-test",
                version: "1.0",
                schemaHash: "abc",
                revision: 1,
                dirty: false,
                valid: true,
                submitting: false,
                disposed: false,
                locale: "en",
                noticeCounts: {},
                conflictCount: 0,
                plugins: ["debug"],
            },
            fields: [fieldDto],
            cursor: "0",
            nextCursor: null,
            totalFields: 1,
        };
        const graphDto: DebugGraphDto = {
            protocolVersion: DEBUG_PROTOCOL_VERSION,
            nodes: [],
            edges: [],
            cursor: 0,
            nextCursor: null,
            totalNodes: 0,
        };
        const session: DebugSession = {
            protocolVersion: DEBUG_PROTOCOL_VERSION,
            connected: true,
            snapshot: () => snapDto,
            inspectField: () => fieldDto,
            graph: () => graphDto,
            events: () => ({
                protocolVersion: DEBUG_PROTOCOL_VERSION,
                events: [
                    {
                        protocolVersion: DEBUG_PROTOCOL_VERSION,
                        seq: 1,
                        timestamp: 10,
                        type: "commit",
                        detail: {},
                    },
                ],
                droppedCount: 3,
                latestSeq: 1,
            }),
            subscribe: (fn) => {
                listener = fn;
                return () => {
                    listener = null;
                };
            },
            disconnect: disconnectSpy,
        };

        const ctrl = createDevtoolsController({ source: session });
        expect(ctrl.getState().droppedEvents).toBe(3);
        expect(ctrl.getState().sequenceGaps).toBe(0);

        // Emit seq 5 (gap of 3 missed sequences: 2, 3, 4)
        const emitBatch = listener as
            | ((batch: readonly DebugEventDto[]) => void)
            | null;
        emitBatch?.([
            {
                protocolVersion: DEBUG_PROTOCOL_VERSION,
                seq: 5,
                timestamp: 20,
                type: "commit",
                detail: {},
            },
        ]);
        expect(ctrl.getState().sequenceGaps).toBe(3);

        // External session is NOT disconnected by default on dispose.
        ctrl.dispose();
        expect(disconnectSpy).not.toHaveBeenCalled();
    });

    it("isolates two independent engines and panels without cross-talk", () => {
        const engineA = makeEngine({ capture: { values: true } });
        const engineB = makeEngine({ capture: { values: true } });
        const ctrlA = createDevtoolsController({ source: engineA.debug });
        const ctrlB = createDevtoolsController({ source: engineB.debug });

        engineA.field("country").set("DE");
        ctrlA.selectField("country" as DataPath);
        ctrlB.selectField("country" as DataPath);

        expect(ctrlA.getState().selectedFieldDetail?.value).toBe("DE");
        expect(ctrlB.getState().selectedFieldDetail?.value).toBe("US");

        ctrlA.dispose();
        ctrlB.dispose();
        engineA.dispose();
        engineB.dispose();
    });

    it("preserves page-2 selection across live updates, restarts on stale cursor, and matches commit entries in getEventsForPath", async () => {
        const engine = makeEngine({ capture: { values: true } });
        const ctrl = createDevtoolsController({
            source: engine.debug,
            pageSize: 2,
        });

        // Load page 2 and select field on page 2 (`ssn`)
        ctrl.loadMoreFields();
        expect(ctrl.getState().fields.length).toBe(3);
        ctrl.selectField("ssn" as DataPath);
        expect(ctrl.getState().selectedFieldPath).toBe("ssn");

        // Trigger a live write — page 2 fields and `ssn` selection must survive!
        engine.field("country").set("CA");
        await Promise.resolve();
        expect(ctrl.getState().fields.length).toBe(3);
        expect(ctrl.getState().selectedFieldPath).toBe("ssn");

        // getEventsForPath must find commit/dataPath events for `country` (case-sensitive)
        expect(ctrl.getEventsForPath("country").length).toBeGreaterThan(0);
        expect(ctrl.getEventsForPath("Country").length).toBe(0);

        // Stale cursor while paused: advance revision, then call loadMoreFields()
        const ctrl2 = createDevtoolsController({
            source: engine.debug,
            pageSize: 2,
        });
        ctrl2.setPaused(true);
        engine.field("country").set("US");
        await Promise.resolve();
        ctrl2.loadMoreFields();
        // Should cleanly restart pagination at status "connected" (not "error").
        expect(ctrl2.getState().status).toBe("connected");
        expect(ctrl2.getState().fields.length).toBe(2);

        ctrl2.dispose();
        ctrl.dispose();
        engine.dispose();
    });

    it("drains remaining event pages on resume without skipping newer sequences", async () => {
        const engine = makeEngine({ maxEvents: 50 });
        const ctrl = createDevtoolsController({
            source: engine.debug,
            maxClientEvents: 2,
        });

        ctrl.setPaused(true);
        engine.field("country").set("CA");
        engine.field("state").set("ON");
        engine.field("country").set("MX");
        await Promise.resolve();

        ctrl.setPaused(false);
        const state = ctrl.getState();
        // Must have drained all pages and retained the newest 2 events (including latestSeq).
        expect(state.events.length).toBe(2);
        expect(state.events[state.events.length - 1]?.seq).toBe(
            state.latestSeq,
        );

        ctrl.dispose();
        engine.dispose();
    });

    it("establishes subscription on recovery and clears transient live snapshot errors", async () => {
        const engine = makeEngine({ maxEvents: 3 });
        const raw = engine.debug.connect();
        let failSnapshotCount = 1;
        const flakySession: DebugSession = {
            get protocolVersion() {
                return raw.protocolVersion;
            },
            get connected() {
                return raw.connected;
            },
            snapshot(opts) {
                if (failSnapshotCount > 0) {
                    failSnapshotCount -= 1;
                    throw new Error("Transient snapshot failure");
                }
                return raw.snapshot(opts);
            },
            graph: (opts) => raw.graph(opts),
            events: (opts) => raw.events(opts),
            inspectField: (path) => raw.inspectField(path),
            subscribe: (fn) => raw.subscribe(fn),
            disconnect: () => raw.disconnect(),
        };

        const ctrl = createDevtoolsController({ source: flakySession });
        expect(ctrl.getState().status).toBe("error");

        // Manual refresh recovers and establishes live subscription.
        ctrl.refresh();
        expect(ctrl.getState().status).toBe("connected");

        // Transient failure during live update sets error, next live update clears it & refreshes droppedEvents.
        failSnapshotCount = 1;
        engine.field("country").set("CA");
        await Promise.resolve();
        expect(ctrl.getState().status).toBe("error");

        engine.field("country").set("US");
        engine.field("country").set("MX");
        engine.field("country").set("UK");
        await Promise.resolve();
        expect(ctrl.getState().status).toBe("connected");
        expect(ctrl.getState().errorMessage).toBeNull();
        expect(ctrl.getState().droppedEvents).toBeGreaterThan(0);

        ctrl.dispose();
        raw.disconnect();
        engine.dispose();
    });
});
