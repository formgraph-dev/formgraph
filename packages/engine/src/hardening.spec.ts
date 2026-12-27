import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import {
    asDataPath,
    compileSchema,
    type FormSchema,
    type Json,
    type Node,
} from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    createFormEngine as createCoreEngine,
    createRegistry as createCoreRegistry,
} from "./core.js";
import { createFormEngine, createRegistry } from "./index.js";
import { setAtPath } from "./layers.js";
import { debug } from "./plugins/debug.js";
import { drafts } from "./plugins/drafts.js";
import { history } from "./plugins/history.js";
import { ValidatorRegistry } from "./validation.js";

const REDACTED_MARKER = "[REDACTED]";

const nowMs = (): number => {
    const perf = (globalThis as unknown as { performance?: { now(): number } })
        .performance;
    return perf ? perf.now() : Date.now();
};

const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        (
            globalThis as unknown as {
                setTimeout(fn: () => void, ms: number): unknown;
            }
        ).setTimeout(resolve, ms);
    });

const evaluators = new Map([["json-logic", createJsonLogicEvaluator()]]);

function createPrng(initialSeed: number): () => number {
    let seed = initialSeed | 0;
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

describe("Phase 19 security hardening regressions", () => {
    it("re-enforces host allow list on precompiled schemas and dynamic sub-forms (Alert 1)", async () => {
        const validators = new ValidatorRegistry();
        validators.register("secretCheck", { validate: () => true });

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "precompiled-allow",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    validations: [{ type: "secretCheck" }],
                },
            ],
        };
        const compiled = compileSchema(schema);
        expect(compiled.ok).toBe(true);
        if (!compiled.ok) return;

        // Precompiled contract must still be rejected when host allow omits secretCheck.
        expect(() =>
            createFormEngine({
                schema: compiled.schema,
                allow: { validators: ["required"] },
                registry: { evaluators, validators },
            }),
        ).toThrow(/not allowed/i);

        // Dynamic sub-form must inherit host allow list.
        const dynSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "dyn-allow",
            structure: [
                {
                    kind: "field",
                    id: "kind",
                    fieldType: "text",
                    defaultValue: "a",
                },
                {
                    kind: "dynamic-group",
                    id: "ext",
                    dataScope: true,
                    discriminator: "/kind",
                    schemaSourceId: "sub",
                },
            ],
        };
        const reg = createRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .validator("secretCheck", { validate: () => true })
            .schemaSource("sub", async (): Promise<readonly Node[]> => [
                {
                    kind: "field",
                    id: "x",
                    fieldType: "text",
                    validations: [{ type: "secretCheck" }],
                },
            ]);

        const engine = createFormEngine({
            schema: dynSchema,
            allow: {
                schemaSources: ["sub"],
                validators: ["required"],
                evaluators: ["json-logic"],
            },
            registry: reg,
        });

        await sleep(30);
        expect(engine.dynamicGroup("ext").state.get().status).toBe("error");
        engine.dispose();
    });

    it("redacts notice messages when capture.values is false or derived from redacted/uncaptured sources (Alert 2)", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "notice-redaction",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "field",
                    id: "ssn",
                    fieldType: "text",
                },
                {
                    kind: "field",
                    id: "confirm",
                    fieldType: "text",
                    validations: [
                        {
                            type: "required",
                            message: {
                                default: "Must match {secret}",
                                params: {
                                    secret: {
                                        lang: "json-logic",
                                        expr: { var: "/ssn" },
                                    },
                                },
                            },
                        },
                    ],
                },
            ],
        };

        // Case A: capture.values omitted (false) -> notice messages redacted.
        const regA = createCoreRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(debug);
        const engineA = createCoreEngine({
            schema,
            values: { ssn: "123-45-6789", confirm: "" },
            registry: regA,
            plugins: { debug: { capture: { notices: true } } },
        });
        engineA.validate();
        const sessionA = engineA.debug.connect();
        const confirmA = sessionA.inspectField(asDataPath("confirm"));
        const noticeA = confirmA?.notices?.[0] as
            | { message?: string }
            | undefined;
        expect(confirmA?.notices?.length).toBeGreaterThan(0);
        expect(noticeA?.message).toBe(REDACTED_MARKER);
        sessionA.disconnect();
        engineA.dispose();

        // Case B: capture.values = true, but /ssn is redacted -> /confirm notice message redacted!
        const regB = createCoreRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(debug);
        const engineB = createCoreEngine({
            schema,
            values: { ssn: "123-45-6789", confirm: "" },
            registry: regB,
            plugins: {
                debug: {
                    capture: { values: true, notices: true },
                    redact: { values: ["/ssn"] },
                },
            },
        });
        engineB.validate();
        const sessionB = engineB.debug.connect();
        const confirmB = sessionB.inspectField(asDataPath("confirm"));
        const noticeB = confirmB?.notices?.[0] as
            | { message?: string }
            | undefined;
        expect(confirmB?.notices?.length).toBeGreaterThan(0);
        expect(noticeB?.message).toBe(REDACTED_MARKER);
        sessionB.disconnect();
        engineB.dispose();
    });

    it("never exposes live reconciliationId capability tokens in debug events (Alert 3)", async () => {
        const reg = createCoreRegistry()
            .plugin(debug)
            .submitTarget("save", async () => {
                throw new Error("timeout");
            })
            .entitySource("check", async () => ({
                status: "confirmed" as const,
                entity: { name: "Alice" },
            }));

        const engine = createCoreEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "reconcile-token",
                submission: {
                    targetId: "save",
                    mode: "full",
                    reconcileTargetId: "check",
                } as NonNullable<FormSchema["submission"]>,
                structure: [{ kind: "field", id: "name", fieldType: "text" }],
            },
            values: { name: "Alice" },
            registry: reg,
            plugins: { debug: { capture: { values: true } } },
        });
        const session = engine.debug.connect();
        const res = await engine.submit();
        expect(res.status).toBe("error");
        if (res.status === "error" && res.reconciliationId) {
            await engine.reconcileSubmit(res.reconciliationId);
        }

        const events = session.events({ limit: 50 }).events;
        const reconcileEvents = events.filter((e) =>
            e.type.startsWith("reconcile:"),
        );
        expect(reconcileEvents.length).toBeGreaterThan(0);
        for (const ev of reconcileEvents) {
            expect(ev.detail).not.toHaveProperty("reconciliationId");
        }
        session.disconnect();
        engine.dispose();
    });

    it("restricts built-in url validator to http and https schemes (Alert 4) and rejects ReDoS patterns", () => {
        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "url-check",
                validation: { mode: "change" },
                structure: [
                    {
                        kind: "field",
                        id: "site",
                        fieldType: "text",
                        validations: [{ type: "url" }],
                    },
                ],
            },
        });

        for (const bad of [
            "javascript:alert(1)",
            "JAVASCRIPT:alert(1)",
            "data:text/html,<svg/onload=alert(1)>",
            "vbscript:msgbox(1)",
            "file:///etc/passwd",
            "HTTP:not-a-url",
        ]) {
            engine.setValue("site", bad);
            expect(engine.validate().valid).toBe(false);
        }

        for (const good of [
            "https://example.com/path?a=1#h",
            "http://localhost:3000",
            "HTTPS://EXAMPLE.COM",
        ]) {
            engine.setValue("site", good);
            expect(engine.validate().valid).toBe(true);
        }
        engine.dispose();

        // ReDoS pattern rejected by engine compiler with E_UNSAFE_PATTERN
        expect(() =>
            createFormEngine({
                schema: {
                    schemaVersion: "1.0",
                    formId: "redos",
                    structure: [
                        {
                            kind: "field",
                            id: "p",
                            fieldType: "text",
                            validations: [{ type: "pattern", value: "(a+)+$" }],
                        },
                    ],
                },
            }),
        ).toThrow(/outside the bounded default grammar/i);
    });

    it("uses null-prototype state layers and blocks prototype pollution in layers, resume, and drafts (Alert 5)", async () => {
        // 1. Direct setAtPath ignores reserved keys and produces null-prototype objects on writes.
        setAtPath({}, ["__proto__", "polluted"], true);
        const safeOut = setAtPath({}, ["profile", "name"], "Alice");
        expect(Object.getPrototypeOf(safeOut)).toBeNull();
        expect(
            Object.prototype.hasOwnProperty.call(Object.prototype, "polluted"),
        ).toBe(false);

        // 2. Engine state layers use null-prototype objects.
        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "proto-guard",
                structure: [
                    {
                        kind: "group",
                        id: "profile",
                        dataScope: true,
                        children: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                ],
            },
            values: JSON.parse(
                '{"profile":{"name":"Alice","__proto__":{"polluted":true}}}',
            ) as Record<string, Json>,
        });
        expect(Object.getPrototypeOf(engine.getValues())).toBeNull();
        expect(
            Object.prototype.hasOwnProperty.call(Object.prototype, "polluted"),
        ).toBe(false);

        // 2b. FormStore.load() sanitizes nested reserved keys and preserves null prototypes.
        engine.store.load(
            JSON.parse(
                '{"profile":{"name":"Bob","__proto__":{"polluted":true},"constructor":"bad"}}',
            ) as Record<string, Json>,
        );
        const loadedProfile = (engine.getValues() as Record<string, unknown>)
            .profile as Record<string, unknown>;
        expect(Object.getPrototypeOf(loadedProfile)).toBeNull();
        expect(Object.hasOwn(loadedProfile, "__proto__")).toBe(false);
        expect(Object.hasOwn(loadedProfile, "constructor")).toBe(false);
        expect(loadedProfile.name).toBe("Bob");
        engine.dispose();

        // 3. Drafts plugin rejects poisoned snapshots containing __proto__ keys.
        const reg = createCoreRegistry().plugin(drafts);
        const draftEngine = createCoreEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "draft-guard",
                structure: [{ kind: "field", id: "a", fieldType: "text" }],
            },
            registry: reg,
        });
        const snap = draftEngine.snapshot();
        const poisoned = JSON.parse(
            JSON.stringify(snap).replace(
                '"current":{}',
                '"current":{"__proto__":{"polluted":true}}',
            ),
        ) as unknown;

        await expect(draftEngine.restore(poisoned as never)).rejects.toThrow(
            /malformed/i,
        );
        expect(
            Object.prototype.hasOwnProperty.call(Object.prototype, "polluted"),
        ).toBe(false);
        draftEngine.dispose();
    });
});

describe("Phase 19 property suite: arrays, batches, history & export/resume invariants", () => {
    it("preserves invariants across seeded edits, array ops, history undo/redo, and resume round-trip", () => {
        const rand = createPrng(0x2026cafe);
        const reg = createCoreRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(history);
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "prop-suite",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "field",
                    id: "title",
                    fieldType: "text",
                    validations: [{ type: "required" }],
                },
                {
                    kind: "array",
                    id: "rows",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "label", fieldType: "text" },
                            {
                                kind: "field",
                                id: "qty",
                                fieldType: "number",
                                validations: [{ type: "min", value: 0 }],
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createCoreEngine({
            schema,
            values: { title: "init", rows: [{ label: "a", qty: 1 }] },
            registry: reg,
            plugins: { history: { coalesceMs: 0, maxEntries: 50 } },
        });

        for (let step = 0; step < 60; step++) {
            const op = Math.floor(rand() * 7);
            const arr = engine.array("rows");
            const len = arr.get().length;

            if (op === 0) {
                engine.setValue(
                    "title",
                    rand() > 0.3 ? `t-${String(step)}` : "",
                );
            } else if (op === 1 && len < 8) {
                arr.append({
                    label: `r-${String(step)}`,
                    qty: Math.floor(rand() * 20) - 5,
                });
            } else if (op === 2 && len > 0) {
                arr.remove(Math.floor(rand() * len));
            } else if (op === 3 && len >= 2) {
                const a = Math.floor(rand() * len);
                const b = Math.floor(rand() * len);
                arr.move(a, b);
            } else if (op === 4) {
                engine.batch(() => {
                    engine.setValue("title", `batch-${String(step)}`);
                    if (arr.get().length < 8) {
                        arr.append({ label: "b", qty: 2 });
                    }
                });
            } else if (op === 5 && engine.history.canUndo) {
                engine.history.undo();
            } else if (op === 6 && engine.history.canRedo) {
                engine.history.redo();
            }

            const form = engine.getFormState();
            expect(form.valid).toBe(form.counts.error === 0);
        }

        // Export -> resume round-trip preserves exact values and validity.
        const exported = engine.exportState();
        const resumed = createFormEngine({
            schema,
            resume: exported,
            registry: { evaluators },
        });
        expect(resumed.getValues()).toEqual(engine.getValues());
        expect(resumed.validate().valid).toBe(engine.validate().valid);
        engine.dispose();
        resumed.dispose();
    });
});

describe("Phase 19 performance smoke check: disabled-probe overhead on 1,000 fields", () => {
    it("verifies disabled-probe overhead stays within noise-tolerant CI bounds on 1,000 fields", () => {
        const rowFields: Node[] = [];
        for (let c = 0; c < 10; c++) {
            rowFields.push({
                kind: "field",
                id: `c${String(c)}`,
                fieldType: c % 2 === 0 ? "text" : "number",
                ...(c === 0
                    ? { validations: [{ type: "required" }] }
                    : c === 2
                      ? {
                            conditions: {
                                visible: {
                                    lang: "json-logic",
                                    expr: { "!=": [{ var: "./c0" }, "skip"] },
                                },
                            },
                        }
                      : {}),
            });
        }
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "perf-probe",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "array",
                    id: "rows",
                    item: { kind: "group", id: "row", children: rowFields },
                },
            ],
        };
        const rows: Array<Record<string, Json>> = Array.from(
            { length: 100 },
            (_, r) => {
                const row: Record<string, Json> = {};
                for (let c = 0; c < 10; c++) {
                    row[`c${String(c)}`] = c % 2 === 0 ? `v${String(r)}` : r;
                }
                return row;
            },
        );

        const measureP95 = (withDisabledProbe: boolean): number => {
            // When debug plugin is registered with no active connect() session,
            // core inspection probes remain disabled (zero-overhead path).
            const engine = withDisabledProbe
                ? createCoreEngine({
                      schema,
                      values: { rows },
                      registry: createCoreRegistry()
                          .evaluator("json-logic", createJsonLogicEvaluator())
                          .plugin(debug),
                  })
                : createCoreEngine({
                      schema,
                      values: { rows },
                      registry: { evaluators },
                  });
            for (let i = 0; i < 20; i++) {
                engine.setValue(`rows[${String(i % 100)}].c0`, `w${String(i)}`);
            }
            const loadedRows = (engine.getValues() as Record<string, unknown>)
                .rows;
            expect(Array.isArray(loadedRows) && loadedRows.length === 100).toBe(
                true,
            );
            const samples: number[] = [];
            for (let i = 0; i < 100; i++) {
                const t0 = nowMs();
                engine.setValue(`rows[${String(i % 100)}].c0`, `k${String(i)}`);
                samples.push(nowMs() - t0);
            }
            engine.dispose();
            samples.sort((a, b) => a - b);
            return samples[Math.floor(samples.length * 0.95)] ?? 0;
        };

        const baselineP95 = measureP95(false);
        const disabledProbeP95 = measureP95(true);

        // Absolute < 1 ms p95 target is enforced in phase5-integration.spec.ts.
        // Here we verify both runs stay bounded and disabled-probe overhead
        // remains within a 2.0 ms noise-tolerant CI delta.
        expect(baselineP95).toBeLessThan(10);
        expect(disabledProbeP95).toBeLessThan(10);
        expect(disabledProbeP95 - baselineP95).toBeLessThan(2.0);
    });
});
