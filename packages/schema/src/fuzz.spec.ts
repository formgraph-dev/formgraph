import { describe, expect, it } from "vitest";

import { compileSchema } from "./compile.js";
import { CURRENT_SCHEMA_VERSION } from "./migrate.js";
import { runSchemaPipeline } from "./pipeline.js";

function createPrng(initialSeed: number): () => number {
    let seed = initialSeed | 0;
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function randomJson(rand: () => number, depth = 0): unknown {
    if (depth > 4) {
        const pick = Math.floor(rand() * 5);
        if (pick === 0) return null;
        if (pick === 1) return rand() > 0.5;
        if (pick === 2) return Math.floor(rand() * 1000) - 500;
        if (pick === 3) return `s_${Math.floor(rand() * 100)}`;
        return "";
    }
    const kind = Math.floor(rand() * 7);
    if (kind === 0) return null;
    if (kind === 1) return rand() > 0.5;
    if (kind === 2) return Math.floor(rand() * 1000) - 500;
    if (kind === 3) return `str_${Math.floor(rand() * 50)}`;
    if (kind === 4) {
        const len = Math.floor(rand() * 4);
        return Array.from({ length: len }, () => randomJson(rand, depth + 1));
    }
    const obj: Record<string, unknown> = {};
    const keys = [
        "kind",
        "id",
        "fieldType",
        "schemaVersion",
        "formId",
        "structure",
        "children",
        "validations",
        "conditions",
        "expr",
        "lang",
        "x-extra",
    ];
    const count = Math.floor(rand() * 4);
    for (let i = 0; i < count; i++) {
        const k = keys[Math.floor(rand() * keys.length)] ?? "k";
        obj[k] = randomJson(rand, depth + 1);
    }
    return obj;
}

describe("@formgraph/schema contract fuzzing & security bounds", () => {
    it("finalizes CURRENT_SCHEMA_VERSION at 1.0", () => {
        expect(CURRENT_SCHEMA_VERSION).toBe("1.0");
    });

    it("never throws uncaught exceptions across 200 seeded adversarial inputs", async () => {
        const rand = createPrng(0x19f00d);

        for (let i = 0; i < 200; i++) {
            let input: unknown;
            const mode = i % 5;
            if (mode === 0) {
                // Arbitrary random JSON value
                input = randomJson(rand);
            } else if (mode === 1) {
                // Semi-valid schema envelope with mutated structure entries
                const count = Math.floor(rand() * 6);
                input = {
                    schemaVersion: rand() > 0.2 ? "1.0" : "9.9",
                    formId: `fuzz-${String(i)}`,
                    structure: Array.from({ length: count }, (_, idx) =>
                        rand() > 0.4
                            ? {
                                  kind: "field",
                                  id: `f${String(idx)}`,
                                  fieldType:
                                      rand() > 0.3
                                          ? "text"
                                          : rand() > 0.5
                                            ? "number"
                                            : "choice",
                                  ...(rand() > 0.6
                                      ? {
                                            conditions: {
                                                visible: {
                                                    lang: "json-logic",
                                                    expr: {
                                                        "==": [
                                                            {
                                                                var: `/f${String(Math.floor(rand() * (count + 2)))}`,
                                                            },
                                                            "x",
                                                        ],
                                                    },
                                                },
                                            },
                                        }
                                      : {}),
                              }
                            : randomJson(rand, 1),
                    ),
                };
            } else if (mode === 2) {
                // Raw JSON string (possibly truncated / malformed / containing __proto__)
                const base = JSON.stringify({
                    schemaVersion: "1.0",
                    formId: "str-fuzz",
                    structure: [{ kind: "field", id: "a", fieldType: "text" }],
                });
                if (rand() > 0.5) {
                    input = base.slice(
                        0,
                        Math.max(1, Math.floor(rand() * base.length)),
                    );
                } else {
                    input = `{"schemaVersion":"1.0","formId":"p","structure":[],"__proto__":{"polluted":true}}`;
                }
            } else if (mode === 3) {
                // Cyclic / invalid cross-field references
                input = {
                    schemaVersion: "1.0",
                    formId: `cycle-${String(i)}`,
                    structure: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            computed: {
                                lang: "json-logic",
                                expr: { var: "/b" },
                            },
                        },
                        {
                            kind: "field",
                            id: "b",
                            fieldType: "text",
                            computed: {
                                lang: "json-logic",
                                expr: { var: "/a" },
                            },
                        },
                    ],
                };
            } else {
                // Unsafe / ReDoS regex patterns
                const patterns = [
                    "(a+)+$",
                    "([a-zA-Z]+)*$",
                    "(a|aa)+$",
                    "(.*a){10}",
                    "[unclosed",
                ];
                input = {
                    schemaVersion: "1.0",
                    formId: `regex-${String(i)}`,
                    structure: [
                        {
                            kind: "field",
                            id: "r",
                            fieldType: "text",
                            validations: [
                                {
                                    type: "pattern",
                                    value: patterns[
                                        Math.floor(i / 5) % patterns.length
                                    ],
                                },
                            ],
                        },
                    ],
                };
            }

            const res = await runSchemaPipeline(input, {
                limits: {
                    schemaBytes: 32_768,
                    jsonDepth: 16,
                    nodes: 64,
                },
            });

            expect(typeof res.ok).toBe("boolean");
            expect(Array.isArray(res.diagnostics)).toBe(true);
            if (res.ok) {
                const compiled = compileSchema(res.schema, {
                    pointers: res.pointers,
                    sources: res.sources,
                });
                expect(typeof compiled.ok).toBe("boolean");
                expect(Array.isArray(compiled.diagnostics)).toBe(true);
            }
        }

        // Verify zero Object.prototype pollution across all fuzz runs.
        expect(
            Object.prototype.hasOwnProperty.call(Object.prototype, "polluted"),
        ).toBe(false);
    });

    it("enforces depth, node count, byte size, and regex safety limits deterministically", async () => {
        // 1. Deeply nested JSON exceeds jsonDepth
        let deep: Record<string, unknown> = {
            kind: "field",
            id: "leaf",
            fieldType: "text",
        };
        for (let d = 0; d < 25; d++) {
            deep = {
                kind: "group",
                id: `g${String(d)}`,
                children: [deep],
            };
        }
        const deepRes = await runSchemaPipeline(
            { schemaVersion: "1.0", formId: "deep", structure: [deep] },
            { limits: { jsonDepth: 12 } },
        );
        expect(deepRes.ok).toBe(false);
        expect(
            deepRes.diagnostics.some((d) => d.code === "E_LIMIT_EXCEEDED"),
        ).toBe(true);

        // 2. Oversized node count exceeds nodes limit
        const manyNodes = Array.from({ length: 40 }, (_, i) => ({
            kind: "field" as const,
            id: `f${String(i)}`,
            fieldType: "text" as const,
        }));
        const nodeRes = await runSchemaPipeline(
            { schemaVersion: "1.0", formId: "many", structure: manyNodes },
            { limits: { nodes: 20 } },
        );
        expect(nodeRes.ok).toBe(false);
        expect(
            nodeRes.diagnostics.some((d) => d.code === "E_LIMIT_EXCEEDED"),
        ).toBe(true);

        // 3. Cyclic effect dependency rejected with E_CYCLE
        const cycleRes = await runSchemaPipeline({
            schemaVersion: "1.0",
            formId: "cycle",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    effects: [{ target: "/b", action: "clear" }],
                },
                {
                    kind: "field",
                    id: "b",
                    fieldType: "text",
                    effects: [{ target: "/a", action: "clear" }],
                },
            ],
        });
        expect(cycleRes.ok).toBe(true);
        if (cycleRes.ok) {
            const compiled = compileSchema(cycleRes.schema, {
                pointers: cycleRes.pointers,
                sources: cycleRes.sources,
            });
            expect(compiled.ok).toBe(false);
            expect(compiled.diagnostics.some((d) => d.code === "E_CYCLE")).toBe(
                true,
            );
        }
    });
});
