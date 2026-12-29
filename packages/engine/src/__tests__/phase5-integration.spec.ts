import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import type { FormSchema, Json, Node } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { createFormEngine } from "../engine.js";
import { SeverityRegistry } from "../notices.js";
import { ValidatorRegistry } from "../validation.js";

const nowMs = (): number => {
    const perf = (globalThis as unknown as { performance?: { now(): number } })
        .performance;
    return perf ? perf.now() : Date.now();
};

const isCi = (): boolean => {
    const proc = (
        globalThis as unknown as {
            process?: { env?: Record<string, string | undefined> };
        }
    ).process;
    return Boolean(proc?.env?.["CI"]);
};

const evaluators = new Map([["json-logic", createJsonLogicEvaluator()]]);

describe("Phase 5 integration: worked example, fuzzer, and 1,000-field benchmark", () => {
    it("runs the vertical-slice order form worked example end-to-end", () => {
        const severities = new SeverityRegistry();
        severities.register("x-high-value", {
            extends: "warning",
            rank: 5,
            gate: "high-value",
        });

        const validators = new ValidatorRegistry();
        validators.register("highValueWarn", {
            validate: (v) =>
                typeof v === "number" && v > 1000
                    ? "Requires manager approval"
                    : true,
        });

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "order-form",
            validation: { mode: "change" },
            nodes: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    validations: [{ type: "required" }, { type: "email" }],
                },
                {
                    kind: "field",
                    id: "sameAsShipping",
                    fieldType: "boolean",
                    defaultValue: true,
                },
                {
                    kind: "group",
                    id: "billing",
                    dataScope: true,
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: { "!": { var: "/sameAsShipping" } },
                        },
                    },
                    nodes: [
                        {
                            kind: "field",
                            id: "city",
                            fieldType: "text",
                            validations: [{ type: "required" }],
                        },
                    ],
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "item",
                        nodes: [
                            {
                                kind: "field",
                                id: "name",
                                fieldType: "text",
                                validations: [{ type: "required" }],
                            },
                            {
                                kind: "field",
                                id: "total",
                                fieldType: "number",
                                validations: [
                                    { type: "min", value: 1 },
                                    {
                                        type: "highValueWarn",
                                        severity: "x-high-value",
                                    },
                                ],
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            values: {
                email: "alice@example.com",
                items: [{ name: "Widget", total: 1500 }],
            },
            gates: { "high-value": "confirm" },
            registry: { evaluators, validators, severities },
        });

        // Hidden billing.city does not block validation.
        const v1 = engine.validate();
        expect(v1.valid).toBe(true);
        expect(v1.counts.warning).toBe(1);
        expect(v1.counts.custom["x-high-value"]).toBe(1);
        expect(engine.getFormState().gates["high-value"]?.confirmed).toBe(
            false,
        );

        engine.confirmGate("high-value");
        expect(engine.getFormState().gates["high-value"]?.confirmed).toBe(true);

        // Revealing billing group makes billing.city required and invalid.
        engine.setValue("sameAsShipping", false);
        const v2 = engine.validate();
        expect(v2.valid).toBe(false);
        expect(engine.firstInvalid()).toBe("billing.city");

        engine.setValue("billing.city", "Seattle");
        expect(engine.validate().valid).toBe(true);

        // Array controller operations.
        const items = engine.array("items");
        items.append({ name: "", total: 0 });
        expect(items.get().length).toBe(2);
        expect(engine.validate().valid).toBe(false);
        items.row(1).field("name").set("Gadget");
        items.row(1).field("total").set(50);
        expect(engine.validate().valid).toBe(true);
    });

    it("preserves core invariants across deterministic fuzzed schemas and edit sequences", () => {
        // Simple deterministic PRNG (mulberry32).
        let seed = 0x5f3759df;
        const rand = (): number => {
            seed |= 0;
            seed = (seed + 0x6d2b79f5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };

        for (let trial = 0; trial < 20; trial++) {
            const fieldCount = 4 + Math.floor(rand() * 6);
            const nodes: Node[] = [];
            for (let i = 0; i < fieldCount; i++) {
                const isNum = i % 2 === 1;
                const conditions =
                    i > 0 && rand() > 0.6
                        ? {
                              visible: {
                                  lang: "json-logic" as const,
                                  expr: {
                                      "!=": [
                                          { var: `/f${String(i - 1)}` },
                                          "hide",
                                      ],
                                  },
                              },
                          }
                        : undefined;
                const reqRule =
                    rand() > 0.5 ? [{ type: "required" as const }] : [];
                if (isNum) {
                    nodes.push({
                        kind: "field",
                        id: `f${String(i)}`,
                        fieldType: "number",
                        validations: [
                            ...reqRule,
                            { type: "min", value: 0 },
                            { type: "max", value: 100 },
                        ],
                        ...(conditions ? { conditions } : {}),
                    });
                } else {
                    nodes.push({
                        kind: "field",
                        id: `f${String(i)}`,
                        fieldType: "text",
                        validations: [
                            ...reqRule,
                            { type: "max-length", value: 20 },
                        ],
                        ...(conditions ? { conditions } : {}),
                    });
                }
            }

            const engine = createFormEngine({
                schema: {
                    schemaVersion: "1.0",
                    formId: `fuzz-${String(trial)}`,
                    validation: { mode: rand() > 0.5 ? "change" : "touched" },
                    nodes,
                },
                registry: { evaluators },
            });

            for (let step = 0; step < 30; step++) {
                const idx = Math.floor(rand() * fieldCount);
                const id = `f${String(idx)}`;
                const isNum = idx % 2 === 1;
                const op = Math.floor(rand() * 4);
                if (op === 0) {
                    const val: Json = isNum
                        ? Math.floor(rand() * 140) - 20
                        : rand() > 0.7
                          ? "hide"
                          : rand() > 0.5
                            ? ""
                            : "ok".repeat(Math.floor(rand() * 15));
                    engine.setValue(id, val);
                } else if (op === 1) {
                    engine.touch(id);
                } else if (op === 2) {
                    engine.validate();
                } else {
                    engine.revert(id);
                }

                const form = engine.getFormState();
                expect(form.valid).toBe(form.counts.error === 0);
                const first = engine.firstInvalid();
                expect(first === null).toBe(form.valid);
            }
        }
    });

    it("meets the 1,000-field / 100-row < 1 ms p95 keystroke benchmark", () => {
        // 100 rows x 10 fields = 1,000 concrete fields with row-local conditions & sync rules.
        const rowFields: Node[] = [];
        for (let c = 0; c < 10; c++) {
            if (c % 2 === 0) {
                rowFields.push({
                    kind: "field",
                    id: `c${String(c)}`,
                    fieldType: "text",
                    ...(c === 0
                        ? {
                              validations: [
                                  { type: "required" },
                                  { type: "max-length", value: 40 },
                              ],
                          }
                        : {}),
                    ...(c === 2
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
            } else {
                rowFields.push({
                    kind: "field",
                    id: `c${String(c)}`,
                    fieldType: "number",
                    ...(c === 1
                        ? {
                              validations: [
                                  { type: "min", value: 0 },
                                  { type: "max", value: 10000 },
                              ],
                          }
                        : {}),
                });
            }
        }

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "bench-1000",
            validation: { mode: "change" },
            nodes: [
                {
                    kind: "array",
                    id: "rows",
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: rowFields,
                    },
                },
            ],
        };

        const rows: Array<Record<string, Json>> = [];
        for (let r = 0; r < 100; r++) {
            const row: Record<string, Json> = {};
            for (let c = 0; c < 10; c++) {
                row[`c${String(c)}`] =
                    c % 2 === 0 ? `val-${String(r)}` : r * 10;
            }
            rows.push(row);
        }

        const engine = createFormEngine({
            schema,
            values: { rows },
            registry: { evaluators },
        });

        // Subscribe to the active input and warmup JIT.
        const active = engine.field("rows[50].c0");
        let activeNotifications = 0;
        active.subscribe(() => {
            activeNotifications++;
            active.get();
        });
        for (let w = 0; w < 50; w++) {
            engine.setValue("rows[50].c0", `warm-${String(w)}`);
        }
        activeNotifications = 0;

        // Measure 200 keystrokes on the subscribed active input.
        const samples: number[] = [];
        for (let i = 0; i < 200; i++) {
            const t0 = nowMs();
            engine.setValue("rows[50].c0", `keystroke-${String(i)}`);
            const dt = nowMs() - t0;
            samples.push(dt);
        }

        expect(activeNotifications).toBe(200);
        samples.sort((a, b) => a - b);
        const p95 = samples[Math.floor(samples.length * 0.95)]!;
        const p95BudgetMs = isCi() ? 5.0 : 1.0;
        expect(p95).toBeLessThan(p95BudgetMs);
    });
});
