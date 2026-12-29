import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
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
        const sourceSpy = vi.fn<
            (args: { discriminator: unknown }) => Promise<readonly Node[]>
        >(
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
            nodes: [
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
            nodes: [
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
        const sourceSpy = vi.fn<() => Promise<readonly Node[]>>(
            async (): Promise<readonly Node[]> => [
                { kind: "field", id: "note", fieldType: "text" },
            ],
        );
        const reg = createRegistry().schemaSource("notes-src", sourceSpy);

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "dg-resume",
            nodes: [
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
                            nodes: [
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
            nodes: [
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

    it("waits for initial async dynamic schemas in ready and refetches on tampered inline resume hash", async () => {
        const reg = createRegistry();
        let fetches = 0;
        reg.schemaSource("asyncSub", async () => {
            fetches += 1;
            await Promise.resolve();
            return [
                {
                    kind: "field" as const,
                    id: "secretCode",
                    fieldType: "text" as const,
                    defaultValue: "loaded-default",
                },
            ];
        });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "dg-ready-hash",
            nodes: [
                {
                    kind: "field",
                    id: "mode",
                    fieldType: "text",
                    defaultValue: "a",
                },
                {
                    kind: "dynamic-group",
                    id: "dyn",
                    dataScope: true,
                    discriminator: "/mode",
                    schemaSourceId: "asyncSub",
                    orphanPolicy: "discard",
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: reg });
        await engine.ready;
        expect(engine.dynamicGroup("dyn").state.get().status).toBe("ready");
        expect(engine.getValue("dyn.secretCode")).toBe("loaded-default");
        expect(fetches).toBe(1);

        // Tamper with inline sub-schema hash so resume must refetch authoritative schema.
        const exported = engine.exportState({ subSchemas: "inline" });
        const tampered = {
            ...exported,
            subSchemas: Object.fromEntries(
                Object.entries(exported.subSchemas ?? {}).map(([k, v]) => [
                    k,
                    { ...v, hash: "00000000" },
                ]),
            ),
        };
        engine.dispose();

        const resumed = createFormEngine({
            schema,
            registry: reg,
            resume: tampered,
        });
        await resumed.ready;
        expect(fetches).toBe(2);
        expect(resumed.dynamicGroup("dyn").state.get().status).toBe("ready");
        resumed.dispose();
    });

    it("awaits nested dynamic groups in ready, prunes removed nested groups, and isolates heterogeneous array rows", async () => {
        const reg = createRegistry();
        reg.schemaSource("outerSource", async ({ discriminator }) => {
            await Promise.resolve();
            if (discriminator === "withNested") {
                return [
                    {
                        kind: "field" as const,
                        id: "innerKind",
                        fieldType: "text" as const,
                        defaultValue: "leaf",
                    },
                    {
                        kind: "dynamic-group" as const,
                        id: "inner",
                        dataScope: true,
                        discriminator: "../innerKind",
                        schemaSourceId: "innerSource",
                        orphanPolicy: "discard" as const,
                    },
                ];
            }
            return [
                {
                    kind: "field" as const,
                    id: "simple",
                    fieldType: "text" as const,
                    defaultValue: "ok",
                },
            ];
        });
        reg.schemaSource("innerSource", async () => {
            await Promise.resolve();
            return [
                {
                    kind: "field" as const,
                    id: "leafVal",
                    fieldType: "text" as const,
                    defaultValue: "nested-default",
                },
            ];
        });
        reg.schemaSource("rowSource", async ({ discriminator }) => {
            await Promise.resolve();
            if (discriminator === "car") {
                return [
                    {
                        kind: "field" as const,
                        id: "wheels",
                        fieldType: "number" as const,
                        defaultValue: 4,
                    },
                ];
            }
            return [
                {
                    kind: "field" as const,
                    id: "sails",
                    fieldType: "number" as const,
                    defaultValue: 2,
                },
            ];
        });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "dg-nested-and-array",
            nodes: [
                {
                    kind: "field",
                    id: "outerKind",
                    fieldType: "text",
                    defaultValue: "withNested",
                },
                {
                    kind: "dynamic-group",
                    id: "outer",
                    dataScope: true,
                    discriminator: "/outerKind",
                    schemaSourceId: "outerSource",
                    orphanPolicy: "discard",
                },
                {
                    kind: "array",
                    id: "vehicles",
                    item: {
                        kind: "group",
                        id: "vehicle",
                        nodes: [
                            { kind: "field", id: "type", fieldType: "text" },
                            {
                                kind: "dynamic-group",
                                id: "details",
                                dataScope: true,
                                discriminator: "../type",
                                schemaSourceId: "rowSource",
                                orphanPolicy: "discard",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                outerKind: "withNested",
                vehicles: [{ type: "car" }, { type: "boat" }],
            },
        });

        await engine.ready;
        // Nested dynamic group resolved before ready
        expect(engine.getValue("outer.inner.leafVal")).toBe("nested-default");
        // Heterogeneous array-scoped dynamic groups keep their distinct row defaults
        expect(engine.getValue("vehicles[0].details.wheels")).toBe(4);
        expect(engine.getValue("vehicles[1].details.sails")).toBe(2);

        // Switching outer discriminator prunes the removed nested dynamic group
        engine.setValue("outerKind", "plain");
        await Promise.resolve();
        await Promise.resolve();
        expect(engine.getValue("outer.simple")).toBe("ok");
        expect(engine.getValue("outer.inner.leafVal")).toBeUndefined();

        // Moving and removing array rows tracks attached sub-schemas by RowKeyPath
        engine.array("vehicles").move(0, 1);
        engine.array("vehicles").remove(0);
        engine.array("vehicles").remove(0);
        expect(
            engine.schema.nodes.has("vehicles[*].details.wheels" as never),
        ).toBe(false);
        expect(
            engine.schema.nodes.has("vehicles[*].details.sails" as never),
        ).toBe(false);
        engine.dispose();
    });

    it("isolates heterogeneous row-scoped dynamic nodes in validation, serialization, and inline resume", async () => {
        const reg = createRegistry();
        let rowCalls = 0;
        reg.schemaSource("vehicleSource", async ({ discriminator }) => {
            rowCalls += 1;
            if (discriminator === "car") {
                return [
                    {
                        kind: "field" as const,
                        id: "wheels",
                        fieldType: "number" as const,
                        conditions: { required: true },
                    },
                    {
                        kind: "field" as const,
                        id: "code",
                        fieldType: "text" as const,
                        minLength: 2,
                    },
                ];
            }
            return [
                {
                    kind: "field" as const,
                    id: "sails",
                    fieldType: "number" as const,
                    conditions: { required: true },
                },
                {
                    kind: "field" as const,
                    id: "code",
                    fieldType: "text" as const,
                    minLength: 5,
                },
            ];
        });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "hetero-isolation",
            nodes: [
                {
                    kind: "array",
                    id: "vehicles",
                    item: {
                        kind: "group",
                        id: "vehicle",
                        nodes: [
                            { kind: "field", id: "type", fieldType: "text" },
                            {
                                kind: "dynamic-group",
                                id: "details",
                                dataScope: true,
                                discriminator: "../type",
                                schemaSourceId: "vehicleSource",
                                orphanPolicy: "discard",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                vehicles: [
                    { type: "car", details: { wheels: 4, code: "AB" } },
                    { type: "boat", details: { sails: 2, code: "ABC" } },
                ],
            },
        });
        await engine.ready;

        // Car row has wheels=4 & code="AB" (minLength 2 -> valid), and must NOT fail on boat's required `sails`.
        // Boat row has sails=2 & code="ABC" (minLength 5 -> invalid), and must NOT fail on car's required `wheels`.
        const validation = engine.validate();
        expect(validation.valid).toBe(false);
        expect(engine.field("vehicles[0].details.wheels").get().valid).toBe(
            true,
        );
        expect(engine.field("vehicles[0].details.code").get().valid).toBe(true);
        expect(engine.field("vehicles[1].details.sails").get().valid).toBe(
            true,
        );
        expect(engine.field("vehicles[1].details.code").get().valid).toBe(
            false,
        );
        expect(engine.summary().map((n) => n.path)).toEqual([
            "vehicles[1].details.code",
        ]);

        // Export inline sub-schemas for both distinct rows and resume without re-fetching.
        const exported = engine.exportState({ subSchemas: "inline" });
        const callsBeforeResume = rowCalls;
        const resumed = createFormEngine({
            schema,
            registry: reg,
            resume: exported,
        });
        await resumed.ready;
        expect(rowCalls).toBe(callsBeforeResume);
        expect(resumed.validate().valid).toBe(false);
        expect(resumed.summary().map((n) => n.path)).toEqual([
            "vehicles[1].details.code",
        ]);

        engine.dispose();
        resumed.dispose();
    });

    it("scopes row-specific serializeAs aliases, nested dynamic groups, and replaced-entry controller retries", async () => {
        const reg = createRegistry();
        let innerACalls = 0;
        let innerBCalls = 0;
        reg.schemaSource("outer-kind", ({ discriminator }) => {
            if (discriminator === "v1") {
                return [
                    {
                        kind: "field" as const,
                        id: "innerType",
                        fieldType: "text" as const,
                    },
                    {
                        kind: "dynamic-group" as const,
                        id: "inner",
                        dataScope: true,
                        schemaSourceId: "inner-a",
                        discriminator: "../innerType",
                        orphanPolicy: "discard" as const,
                    },
                ];
            }
            return [
                {
                    kind: "field" as const,
                    id: "innerType",
                    fieldType: "text" as const,
                },
                {
                    kind: "dynamic-group" as const,
                    id: "inner",
                    dataScope: true,
                    schemaSourceId: "inner-b",
                    discriminator: "../innerType",
                    orphanPolicy: "discard" as const,
                },
            ];
        });
        reg.schemaSource("inner-a", () => {
            innerACalls += 1;
            return [
                {
                    kind: "field" as const,
                    id: "code",
                    fieldType: "text" as const,
                    serializeAs: "carCode",
                },
            ];
        });
        reg.schemaSource("inner-b", () => {
            innerBCalls += 1;
            return [
                {
                    kind: "field" as const,
                    id: "code",
                    fieldType: "text" as const,
                    serializeAs: "boatCode",
                },
            ];
        });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "row-scoped-nested-alias",
            nodes: [
                {
                    kind: "field",
                    id: "outerKind",
                    fieldType: "text",
                },
                {
                    kind: "dynamic-group",
                    id: "outer",
                    dataScope: true,
                    schemaSourceId: "outer-kind",
                    discriminator: "/outerKind",
                    orphanPolicy: "discard",
                },
                {
                    kind: "array",
                    id: "vehicles",
                    item: {
                        kind: "group",
                        id: "vehicle",
                        nodes: [
                            { kind: "field", id: "kind", fieldType: "text" },
                            {
                                kind: "dynamic-group",
                                id: "details",
                                dataScope: true,
                                schemaSourceId: "outer-kind",
                                discriminator: "../kind",
                                orphanPolicy: "discard",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                outerKind: "v1",
                outer: { innerType: "x", inner: { code: "o1" } },
                vehicles: [
                    {
                        kind: "v1",
                        details: { innerType: "x", inner: { code: "c1" } },
                    },
                    {
                        kind: "v2",
                        details: { innerType: "x", inner: { code: "b1" } },
                    },
                ],
            },
        });
        await engine.ready;

        // Each row's nested dynamic group uses its own schemaSourceId and serializeAs alias.
        const serialized = engine.serialize() as {
            vehicles: Array<Record<string, unknown>>;
        };
        expect(serialized.vehicles[0]).toEqual({
            kind: "v1",
            details: { innerType: "x", inner: { carCode: "c1" } },
        });
        expect(serialized.vehicles[1]).toEqual({
            kind: "v2",
            details: { innerType: "x", inner: { boatCode: "b1" } },
        });

        // Retain controller for outer.inner (currently backed by inner-a), switch outerKind to v2
        // (replacing outer.inner's entry with inner-b), set innerType, then call retry() on the retained controller.
        const retainedInnerCtrl = engine.dynamicGroup("outer.inner");
        const callsABeforeSwitch = innerACalls;
        engine.setValue("outerKind", "v2");
        await engine.ready;
        engine.setValue("outer.innerType", "x");
        await engine.ready;
        const callsBBeforeRetry = innerBCalls;
        await retainedInnerCtrl.retry();
        expect(innerACalls).toBe(callsABeforeSwitch);
        expect(innerBCalls).toBe(callsBBeforeRetry + 1);
        engine.dispose();
    });

    it("evaluates row-specific conditions on dependency changes in heterogeneous rows", async () => {
        const reg = createRegistry().evaluator(
            "json-logic",
            createJsonLogicEvaluator(),
        );
        reg.schemaSource("cond-vehicle", ({ discriminator }) => {
            if (discriminator === "car") {
                return [
                    {
                        kind: "field" as const,
                        id: "flag",
                        fieldType: "text" as const,
                    },
                    {
                        kind: "field" as const,
                        id: "code",
                        fieldType: "text" as const,
                        conditions: {
                            required: {
                                lang: "json-logic" as const,
                                expr: { "==": [{ var: "./flag" }, "car-req"] },
                            },
                        },
                    },
                ];
            }
            return [
                {
                    kind: "field" as const,
                    id: "flag",
                    fieldType: "text" as const,
                },
                {
                    kind: "field" as const,
                    id: "code",
                    fieldType: "text" as const,
                    conditions: {
                        required: {
                            lang: "json-logic" as const,
                            expr: { "==": [{ var: "./flag" }, "boat-req"] },
                        },
                    },
                },
            ];
        });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "row-scoped-conditions",
            nodes: [
                {
                    kind: "array",
                    id: "vehicles",
                    item: {
                        kind: "group",
                        id: "vehicle",
                        nodes: [
                            { kind: "field", id: "type", fieldType: "text" },
                            {
                                kind: "dynamic-group",
                                id: "details",
                                dataScope: true,
                                discriminator: "../type",
                                schemaSourceId: "cond-vehicle",
                                orphanPolicy: "discard",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                vehicles: [
                    { type: "car", details: { flag: "none", code: "" } },
                    { type: "boat", details: { flag: "none", code: "" } },
                ],
            },
        });
        await engine.ready;
        expect(engine.field("vehicles[0].details.code").get().required).toBe(
            false,
        );
        expect(engine.field("vehicles[1].details.code").get().required).toBe(
            false,
        );

        // Changing flag on row 0 to "car-req" must evaluate row 0's car condition (true),
        // not row 1's merged boat condition (false).
        engine.setValue("vehicles[0].details.flag", "car-req");
        expect(engine.field("vehicles[0].details.code").get().required).toBe(
            true,
        );
        expect(engine.field("vehicles[1].details.code").get().required).toBe(
            false,
        );

        // Changing flag on row 1 to "boat-req" evaluates row 1's boat condition (true).
        engine.setValue("vehicles[1].details.flag", "boat-req");
        expect(engine.field("vehicles[1].details.code").get().required).toBe(
            true,
        );
        engine.dispose();
    });
});
