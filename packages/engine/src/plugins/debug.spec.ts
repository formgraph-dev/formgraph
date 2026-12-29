import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import { asDataPath, type FormSchema, type Json } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import {
    createFormEngine as createCoreEngine,
    createRegistry as createCoreRegistry,
} from "../core.js";
import { createFormEngine } from "../index.js";
import { DEBUG_PROTOCOL_VERSION, debug, type DebugEventDto } from "./debug.js";
import * as defaultPluginsBarrel from "./index.js";

function makeSchema(): FormSchema {
    return {
        formId: "debug-test",
        schemaVersion: "1.0.0",
        nodes: [
            {
                kind: "field",
                id: "name",
                fieldType: "text",
                defaultValue: "Alice",
            },
            {
                kind: "field",
                id: "ssn",
                fieldType: "text",
                defaultValue: "123-45-6789",
            },
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                defaultValue: "",
                options: {
                    source: "provider",
                    providerId: "countries",
                    trigger: "open",
                    dependsOn: [],
                },
            },
        ],
    };
}

describe("debug plugin (22 §8 acceptance criteria)", () => {
    it("is opt-in only: excluded from default entry and ./plugins barrel, throws E_PLUGIN_MISSING when absent", () => {
        expect("debug" in defaultPluginsBarrel).toBe(false);

        const engine = createFormEngine({
            schema: {
                formId: "no-debug",
                schemaVersion: "1.0.0",
                nodes: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        defaultValue: "",
                    },
                ],
            },
        });
        let caughtMissing: unknown;
        try {
            // oxlint-disable-next-line no-unused-expressions
            (engine as unknown as { debug: unknown }).debug;
        } catch (err) {
            caughtMissing = err;
        }
        expect(
            (caughtMissing as { diagnostic?: { code?: string } }).diagnostic
                ?.code,
        ).toBe("E_PLUGIN_MISSING");
        engine.dispose();
    });

    it("validates positive finite integer limits (E_DEBUG_OPTIONS) and enforces maxSessions (E_DEBUG_SESSION_LIMIT)", () => {
        const schema: FormSchema = {
            formId: "opts-test",
            schemaVersion: "1.0.0",
            nodes: [
                { kind: "field", id: "a", fieldType: "text", defaultValue: "" },
            ],
        };
        const reg = createCoreRegistry().plugin(debug);

        expect(() =>
            createCoreEngine({
                schema,
                registry: reg,
                plugins: { debug: { maxEvents: 0 } },
            }),
        ).toThrow(/E_DEBUG_OPTIONS|positive finite integer/);

        expect(() =>
            createCoreEngine({
                schema,
                registry: reg,
                plugins: { debug: { maxSessions: 1.5 } },
            }),
        ).toThrow(/E_DEBUG_OPTIONS|positive finite integer/);

        const engine = createCoreEngine({
            schema,
            registry: reg,
            plugins: { debug: { maxSessions: 2 } },
        });
        const s1 = engine.debug.connect();
        const s2 = engine.debug.connect();
        expect(s1.protocolVersion).toBe(DEBUG_PROTOCOL_VERSION);
        let caughtLimit: unknown;
        try {
            engine.debug.connect();
        } catch (err) {
            caughtLimit = err;
        }
        expect(
            (caughtLimit as { diagnostic?: { code?: string } }).diagnostic
                ?.code,
        ).toBe("E_DEBUG_SESSION_LIMIT");

        // disconnect() is idempotent and frees the session slot.
        s1.disconnect();
        s1.disconnect();
        expect(s1.connected).toBe(false);
        const s3 = engine.debug.connect();
        expect(s3.connected).toBe(true);

        s2.disconnect();
        s3.disconnect();
        engine.dispose();
    });

    it("is metadata-only by default and performs non-materializing inspection", () => {
        const providerFn = vi.fn<
            () => Promise<Array<{ value: string; label: string }>>
        >(async () => [{ value: "US", label: "United States" }]);
        const reg = createCoreRegistry()
            .plugin(debug)
            .optionsProvider("countries", providerFn);
        const engine = createCoreEngine({
            schema: makeSchema(),
            registry: reg,
            context: { apiKey: "secret-token" },
        });

        const session = engine.debug.connect();
        const snap = session.snapshot();
        expect(snap.protocolVersion).toBe(1);
        expect(snap.context).toBeUndefined();
        expect(snap.fields.length).toBe(3);

        for (const f of snap.fields) {
            expect(f.value).toBeUndefined();
            expect(f.baseline).toBeUndefined();
            expect(f.notices).toBeUndefined();
        }

        // Non-materializing: inspecting `country` must NOT invoke the options provider!
        const countryDto = session.inspectField(asDataPath("country"));
        expect(countryDto).not.toBeNull();
        expect(countryDto!.options).toEqual({
            status: "idle",
            itemCount: 0,
            hasMore: false,
        });
        expect(providerFn).not.toHaveBeenCalled();

        // Graph inspection is paginated and includes nodes.
        const graphPage = session.graph({ cursor: 0, limit: 2 });
        expect(graphPage.nodes.length).toBe(2);
        expect(graphPage.nextCursor).toBe(2);

        session.disconnect();
        engine.dispose();
    });

    it("applies JSON Pointer redaction before retention and isolates throwing listeners", async () => {
        const reg = createCoreRegistry().plugin(debug);
        const engine = createCoreEngine({
            schema: {
                formId: "redact-test",
                schemaVersion: "1.0.0",
                nodes: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        defaultValue: "Alice",
                    },
                    {
                        kind: "field",
                        id: "ssn",
                        fieldType: "text",
                        defaultValue: "123-45-6789",
                    },
                ],
            },
            registry: reg,
            context: { tenant: "acme", secret: "top-secret" },
            plugins: {
                debug: {
                    maxEvents: 5,
                    capture: { values: true, context: true },
                    redact: {
                        values: ["/ssn"],
                        context: ["/secret"],
                    },
                },
            },
        });

        const session = engine.debug.connect();
        const snap = session.snapshot();
        expect(snap.context).toEqual({
            tenant: "acme",
            secret: "[REDACTED]",
        });
        const ssnDto = session.inspectField(asDataPath("ssn"));
        expect(ssnDto?.value).toBe("[REDACTED]");
        const nameDto = session.inspectField(asDataPath("name"));
        expect(nameDto?.value).toBe("Alice");

        // Detached DTOs: mutating returned object does not affect engine.
        (nameDto as { value: unknown }).value = "MUTATED";
        expect(engine.field("name").get().value).toBe("Alice");

        // Throwing listener isolation + batched delivery.
        const received: DebugEventDto[] = [];
        const unsubBad = session.subscribe(() => {
            throw new Error("boom");
        });
        const unsubGood = session.subscribe((batch) => {
            received.push(...batch);
        });

        for (let i = 0; i < 8; i++) {
            engine.field("ssn").set(`000-00-000${i}`);
        }
        await Promise.resolve();

        expect(received.length).toBeGreaterThan(0);
        // Redaction applied to retained ring buffer & delivered events.
        const serializedEvents = JSON.stringify(received);
        expect(serializedEvents).not.toContain("000-00-000");

        // Ring buffer bounded to maxEvents=5 with droppedCount > 0.
        const page = session.events();
        expect(page.events.length).toBeLessThanOrEqual(5);
        expect(page.droppedCount).toBeGreaterThan(0);

        unsubBad();
        unsubGood();
        session.disconnect();
        engine.dispose();
    });

    it("lazily attaches/detaches probe, rejects disconnected sessions, validates RFC 6901 pointers, and redacts notices", () => {
        // Invalid capture key & non-RFC-6901 redact pointer throw E_DEBUG_OPTIONS.
        expect(() =>
            createCoreEngine({
                schema: makeSchema(),
                registry: createCoreRegistry().plugin(debug),
                plugins: {
                    debug: {
                        capture: { bogus: true } as unknown as {
                            values: boolean;
                        },
                    },
                },
            }),
        ).toThrow(Error);

        expect(() =>
            createCoreEngine({
                schema: makeSchema(),
                registry: createCoreRegistry().plugin(debug),
                plugins: {
                    debug: {
                        redact: { values: ["ssn"] },
                    },
                },
            }),
        ).toThrow(Error);

        const reg = createCoreRegistry().plugin(debug);
        const engine = createCoreEngine({
            schema: {
                formId: "debug-lazy-test",
                schemaVersion: "1.0.0",
                nodes: [
                    {
                        kind: "field",
                        id: "ssn",
                        fieldType: "text",
                        defaultValue: "",
                        conditions: { required: true },
                    },
                ],
            },
            registry: reg,
            plugins: {
                debug: {
                    capture: { notices: true },
                    redact: { values: ["/ssn"] },
                },
            },
        });

        // Edits before any session connects are not retained in the ring buffer.
        engine.field("ssn").set("111");
        engine.field("ssn").set("");
        engine.validate("ssn");

        const s1 = engine.debug.connect();
        expect(s1.events().events.length).toBe(0);

        // Notice message on a redacted pointer is redacted.
        const fieldDto = s1.inspectField(asDataPath("ssn"));
        expect(fieldDto?.notices?.length).toBeGreaterThan(0);
        expect((fieldDto?.notices?.[0] as { message?: string })?.message).toBe(
            "[REDACTED]",
        );

        engine.field("ssn").set("222");
        expect(s1.events().events.length).toBeGreaterThan(0);

        // Disconnecting last session detaches probe and clears ring buffer.
        s1.disconnect();
        expect(() => s1.snapshot()).toThrow(/disconnected/i);

        const s2 = engine.debug.connect();
        expect(s2.events().events.length).toBe(0);
        s2.disconnect();
        engine.dispose();
    });

    it("rejects stale snapshot cursors, avoids invoking getters, reports hasConflict accurately, and isolates shared listeners", async () => {
        const reg = createCoreRegistry()
            .plugin(debug)
            .evaluator("json-logic", createJsonLogicEvaluator());
        let getterInvoked = false;
        const objWithGetter: Record<string, unknown> = {};
        Object.defineProperty(objWithGetter, "secretGetter", {
            enumerable: true,
            get() {
                getterInvoked = true;
                return "leaked";
            },
        });

        const engine = createFormEngine({
            schema: {
                formId: "debug-hardening-test",
                schemaVersion: "1.0.0",
                nodes: [
                    { kind: "field", id: "ssn", fieldType: "text" },
                    {
                        kind: "field",
                        id: "derived",
                        fieldType: "text",
                        computed: {
                            expr: {
                                lang: "json-logic",
                                expr: { var: "/ssn" },
                            },
                        },
                    },
                    {
                        kind: "field",
                        id: "defaultDerived",
                        fieldType: "text",
                        defaultValue: {
                            lang: "json-logic",
                            expr: { var: "/ssn" },
                        },
                    },
                    {
                        kind: "field",
                        id: "ctxDerived",
                        fieldType: "text",
                        computed: {
                            expr: {
                                lang: "json-logic",
                                expr: { var: "$context" },
                            },
                        },
                    },
                ],
            },
            registry: reg,
            values: { ssn: "123-45-6789" },
            context: {
                nested: objWithGetter,
                token: "ctx-secret",
            } as Record<string, Json>,
            plugins: {
                debug: {
                    capture: { values: true, context: true },
                    redact: { values: ["/ssn"], context: ["/token"] },
                },
            },
        });
        await engine.ready;

        const s1 = engine.debug.connect();
        const s2 = engine.debug.connect();

        // hasConflict is false when no conflict exists, and derived fields inherit redaction.
        getterInvoked = false;
        const page1 = s1.snapshot({ limit: 1 });
        expect(page1.fields[0]?.hasConflict).toBe(false);
        expect(page1.nextCursor).toBeTruthy();
        expect(getterInvoked).toBe(false);
        expect(
            (page1.context as { nested?: Record<string, unknown> })?.nested
                ?.secretGetter,
        ).toBe("[UNAVAILABLE]");
        expect(s1.inspectField(asDataPath("derived"))?.value).toBe(
            "[REDACTED]",
        );
        expect(s1.inspectField(asDataPath("defaultDerived"))?.value).toBe(
            "[REDACTED]",
        );
        expect(s1.inspectField(asDataPath("ctxDerived"))?.value).toBe(
            "[REDACTED]",
        );

        // Mutating the form invalidates the snapshot cursor from the older revision.
        const staleCursor = page1.nextCursor!;
        engine.field("ssn").set("999-99-9999");
        expect(() => s1.snapshot({ cursor: staleCursor })).toThrow(/stale/i);

        // Per-session listener ownership: disconnecting s1 does not remove s2's identical callback.
        let calls = 0;
        const sharedListener = () => {
            calls++;
        };
        s1.subscribe(sharedListener);
        s2.subscribe(sharedListener);
        s1.disconnect();

        engine.field("ssn").set("000-00-0000");
        await Promise.resolve();
        expect(calls).toBeGreaterThan(0);

        // Event DTOs are detached from the internal ring buffer.
        const evPage1 = s2.events();
        const firstType = evPage1.events[0]?.type;
        if (evPage1.events[0]) {
            (evPage1.events[0] as { type: string }).type = "mutated";
        }
        const evPage2 = s2.events();
        expect(evPage2.events[0]?.type).toBe(firstType);

        s2.disconnect();
        engine.dispose();
    });

    it("marks opaque objects unavailable and redacts array-derived computed values and events", async () => {
        const reg = createCoreRegistry()
            .plugin(debug)
            .evaluator("json-logic", createJsonLogicEvaluator());
        const engine = createFormEngine({
            schema: {
                formId: "debug-array-opaque-test",
                schemaVersion: "1.0",
                nodes: [
                    {
                        kind: "array",
                        id: "items",
                        item: {
                            kind: "group",
                            id: "item",
                            dataScope: false,
                            nodes: [
                                {
                                    kind: "field",
                                    id: "qty",
                                    fieldType: "number",
                                },
                                {
                                    kind: "field",
                                    id: "rowDouble",
                                    fieldType: "number",
                                    computed: {
                                        expr: {
                                            lang: "json-logic",
                                            expr: {
                                                "*": [{ var: "./qty" }, 2],
                                            },
                                        },
                                    },
                                },
                            ],
                        },
                    },
                    {
                        kind: "field",
                        id: "totalQty",
                        fieldType: "number",
                        computed: {
                            expr: {
                                lang: "json-logic",
                                expr: {
                                    sum: [{ var: "/items[*].qty" }],
                                },
                            },
                        },
                    },
                ],
            },
            registry: reg,
            values: {
                items: [{ qty: 7 }, { qty: 3 }],
            },
            context: {
                createdAt: new Date("2026-01-01T00:00:00Z"),
                nested: { pattern: /secret/ },
            } as unknown as Record<string, Json>,
            plugins: {
                debug: {
                    capture: { values: true, context: true },
                    redact: { values: ["/items/0/qty"] },
                },
            },
        });
        await engine.ready;

        // Confirm the live computed values exist before verifying debug redaction.
        expect(engine.field("totalQty").get().value).toBe(10);
        expect(engine.field("items[0].rowDouble").get().value).toBe(14);

        const session = engine.debug.connect();
        const snap = session.snapshot();
        expect((snap.context as { createdAt?: unknown })?.createdAt).toBe(
            "[UNAVAILABLE]",
        );
        expect(
            (snap.context as { nested?: { pattern?: unknown } })?.nested
                ?.pattern,
        ).toBe("[UNAVAILABLE]");

        // Aggregate derived from items[*].qty is redacted when /items/0/qty is redacted.
        expect(session.inspectField(asDataPath("totalQty"))?.value).toBe(
            "[REDACTED]",
        );
        expect(
            session.inspectField(asDataPath("items[0].rowDouble"))?.value,
        ).toBe("[REDACTED]");

        // Trigger a commit that recomputes items[0].rowDouble and verify event values are redacted.
        engine.field("items[0].qty").set(9);
        expect(engine.field("items[0].rowDouble").get().value).toBe(18);
        const evs = session.events({ limit: 50 }).events;
        const rowDoubleEntry = evs
            .filter((e) => e.type === "commit")
            .flatMap(
                (e) =>
                    (e.detail.entries as Array<Record<string, unknown>>) ?? [],
            )
            .find(
                (entry) =>
                    entry.slice === "values.current" &&
                    entry.path === "items[0].rowDouble",
            );
        expect(rowDoubleEntry).toBeDefined();
        expect(rowDoubleEntry?.prev).toBe("[REDACTED]");
        expect(rowDoubleEntry?.next).toBe("[REDACTED]");

        // Inspecting the parent container must also redact nested derived fields inside its value.
        const itemsDto = session.inspectField(asDataPath("items"));
        expect(
            (itemsDto?.value as Array<Record<string, unknown>>)?.[0]?.rowDouble,
        ).toBe("[REDACTED]");

        session.disconnect();
        engine.dispose();

        // Derived fields grafted via dynamic-group inherit redaction after graft.
        const dgReg = createCoreRegistry()
            .plugin(debug)
            .evaluator("json-logic", createJsonLogicEvaluator())
            .schemaSource("secret-branch", () => [
                {
                    kind: "field",
                    id: "secret",
                    fieldType: "text",
                    defaultValue: "top-secret",
                },
                {
                    kind: "field",
                    id: "secretCopy",
                    fieldType: "text",
                    computed: {
                        expr: {
                            lang: "json-logic",
                            expr: { var: "/extra.secret" },
                        },
                    },
                },
            ]);
        const dgEngine = createFormEngine({
            schema: {
                formId: "debug-dg-redact",
                schemaVersion: "1.0",
                nodes: [
                    { kind: "field", id: "kind", fieldType: "text" },
                    {
                        kind: "dynamic-group",
                        id: "extra",
                        dataScope: true,
                        discriminator: "/kind",
                        schemaSourceId: "secret-branch",
                    },
                ],
            },
            registry: dgReg,
            values: { kind: "" },
            plugins: {
                debug: {
                    capture: { values: true },
                    redact: { values: ["/extra/secret"] },
                },
            },
        });
        await dgEngine.ready;
        const dgSession = dgEngine.debug.connect();
        dgEngine.field("kind").set("show");
        await new Promise<void>((r) => {
            (
                globalThis as unknown as {
                    setTimeout(fn: () => void, ms: number): unknown;
                }
            ).setTimeout(r, 15);
        });
        dgEngine.field("extra.secret").set("top-secret");
        expect(dgEngine.field("extra.secretCopy").get().value).toBe(
            "top-secret",
        );
        expect(
            dgSession.inspectField(asDataPath("extra.secretCopy"))?.value,
        ).toBe("[REDACTED]");
        dgSession.disconnect();
        dgEngine.dispose();
    });
});
