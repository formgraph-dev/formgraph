import type { FormSchema, Node } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import { createFormEngine, createRegistry } from "./index.js";

const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        (
            globalThis as unknown as {
                setTimeout(fn: () => void, ms: number): unknown;
            }
        ).setTimeout(resolve, ms);
    });

describe("Dynamic sub-forms (Phase 8)", () => {
    it("watches discriminator, grafts sub-schema, caches per discriminator, and enforces orphanPolicy", async () => {
        const sourceSpy = vi.fn(
            async ({
                discriminator,
            }: {
                discriminator: unknown;
            }): Promise<readonly Node[]> => {
                if (discriminator === "card") {
                    return [
                        {
                            kind: "field",
                            id: "cardNumber",
                            fieldType: "text",
                            defaultValue: "4111",
                        },
                    ];
                }
                if (discriminator === "bank") {
                    return [
                        {
                            kind: "field",
                            id: "iban",
                            fieldType: "text",
                            defaultValue: "DE89",
                        },
                    ];
                }
                return [];
            },
        );

        const reg = createRegistry().schemaSource("payment-fields", sourceSpy);

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "payment",
            structure: [
                {
                    kind: "field",
                    id: "method",
                    fieldType: "text",
                    defaultValue: "card",
                },
                {
                    kind: "dynamic-group",
                    id: "details",
                    dataScope: true,
                    discriminator: "/method",
                    schemaSourceId: "payment-fields",
                    orphanPolicy: "stash",
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: reg });
        await engine.ready;
        await sleep(15);

        const dg = engine.dynamicGroup("details");
        expect(dg.state.get().status).toBe("ready");
        expect(dg.state.get().childPaths).toEqual(["details.cardNumber"]);
        expect(engine.getValue("details.cardNumber")).toBe("4111");

        // Edit grafted field, then switch discriminator -> value is stashed.
        engine.setValue("details.cardNumber", "4242");
        engine.setValue("method", "bank");
        await sleep(15);

        expect(dg.state.get().childPaths).toEqual(["details.iban"]);
        expect(engine.getValue("details.iban")).toBe("DE89");
        expect(engine.getValue("details.cardNumber")).toBeUndefined();

        // Switch back to "card" -> hits schemaCache (no 3rd call) and restores stashed value!
        engine.setValue("method", "card");
        await sleep(15);

        expect(sourceSpy).toHaveBeenCalledTimes(2);
        expect(engine.getValue("details.cardNumber")).toBe("4242");
        engine.dispose();
    });

    it("surfaces errors on SchemaSource failure, blocks submit, and recovers via retry()", async () => {
        let shouldFail = true;
        const reg = createRegistry().schemaSource("flaky", async () => {
            if (shouldFail) {
                throw new Error("Network down");
            }
            return [{ kind: "field", id: "extra", fieldType: "text" }];
        });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "dg-error",
            structure: [
                {
                    kind: "field",
                    id: "kind",
                    fieldType: "text",
                    defaultValue: "a",
                },
                {
                    kind: "dynamic-group",
                    id: "section",
                    dataScope: true,
                    discriminator: "/kind",
                    schemaSourceId: "flaky",
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: reg });
        await sleep(15);

        const dg = engine.dynamicGroup("section");
        expect(dg.state.get().status).toBe("error");
        expect(dg.state.get().error).not.toBeNull();

        // Submission is blocked while a dynamic-group is in error state.
        const blocked = await engine.submit();
        expect(blocked.status).toBe("invalid");

        // Retry succeeds once source recovers.
        shouldFail = false;
        await dg.retry();
        expect(dg.state.get().status).toBe("ready");
        expect(dg.state.get().childPaths).toEqual(["section.extra"]);
        engine.dispose();
    });

    it("exports and resumes inline sub-schemas without re-fetching", async () => {
        const sourceSpy = vi.fn(async (): Promise<readonly Node[]> => [
            { kind: "field", id: "note", fieldType: "text" },
        ]);
        const reg = createRegistry().schemaSource("notes-src", sourceSpy);

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "dg-resume",
            structure: [
                {
                    kind: "field",
                    id: "type",
                    fieldType: "text",
                    defaultValue: "x",
                },
                {
                    kind: "dynamic-group",
                    id: "extra",
                    dataScope: true,
                    discriminator: "/type",
                    schemaSourceId: "notes-src",
                },
            ],
        };

        const engine1 = createFormEngine({ schema, registry: reg });
        await sleep(15);
        engine1.setValue("extra.note", "hello");
        const exported = engine1.exportState({ subSchemas: "inline" });
        engine1.dispose();

        expect(sourceSpy).toHaveBeenCalledTimes(1);
        expect(exported.subSchemas?.["extra"]?.mode).toBe("inline");

        const engine2 = createFormEngine({
            schema,
            registry: reg,
            resume: exported,
        });
        expect(engine2.dynamicGroup("extra").state.get().status).toBe("ready");
        expect(engine2.getValue("extra.note")).toBe("hello");
        // No extra fetch needed for inline mode.
        expect(sourceSpy).toHaveBeenCalledTimes(1);
        engine2.dispose();
    });

    it("enforces limits.nodes, cleans up nested group children on orphanPolicy, and avoids duplicate fetch on ref resume", async () => {
        let fetchCount = 0;
        const reg = createRegistry().schemaSource(
            "nested-source",
            async ({ discriminator }): Promise<readonly Node[]> => {
                fetchCount += 1;
                if (discriminator === "a") {
                    return [
                        {
                            kind: "group",
                            id: "details",
                            children: [
                                {
                                    kind: "field",
                                    id: "inner",
                                    fieldType: "text",
                                    defaultValue: "seeded",
                                },
                            ],
                        },
                    ];
                }
                return [{ kind: "field", id: "other", fieldType: "text" }];
            },
        );

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "dg-nested",
            structure: [
                { kind: "field", id: "kind", fieldType: "text" },
                {
                    kind: "dynamic-group",
                    id: "extra",
                    discriminator: "/kind",
                    schemaSourceId: "nested-source",
                    orphanPolicy: "discard",
                },
            ],
        };

        // 1. limits.nodes enforced when sub-schema exceeds budget.
        const limited = createFormEngine({
            schema,
            registry: reg,
            limits: { nodes: 2 },
            values: { kind: "a" },
        });
        await limited.ready;
        expect(limited.dynamicGroup("extra").state.get().status).toBe("error");
        limited.dispose();

        // 2. Nested child defaultValue is seeded and cleaned up on discriminator switch.
        fetchCount = 0;
        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { kind: "a" },
        });
        await engine.ready;
        expect(engine.getValue("inner")).toBe("seeded");
        engine.setValue("inner", "leaked");

        const exportedRef = engine.exportState({ subSchemas: "ref" });

        engine.setValue("kind", "b");
        await engine.ready;
        expect(engine.getValue("inner")).toBeUndefined();
        expect(engine.getValue("kind")).toBe("b");
        engine.dispose();

        // 3. Resuming ref export triggers exactly one SchemaSource fetch (no duplicate/abort).
        fetchCount = 0;
        const resumed = createFormEngine({
            schema,
            registry: reg,
            resume: exportedRef,
        });
        await resumed.ready;
        expect(fetchCount).toBe(1);
        expect(resumed.dynamicGroup("extra").state.get().status).toBe("ready");
        resumed.dispose();
    });
});
