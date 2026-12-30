import { defineMacro, type StandardSchemaV1 } from "@formgraph/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
    createFormEngine,
    createFormEngineFrom,
    createRegistry,
    defineEvaluator,
    defineFieldType,
    defineOptionsProvider,
    definePlugin,
    defineSchema,
    defineSelectedResolver,
    defineValidationSource,
    defineValidator,
    EngineDiagnosticError,
    loadSchema,
    SchemaLoadError,
    SeverityRegistry,
    type EngineRegistry,
} from "./core.js";

function makeStandardSchema<Out, In = Out>(): StandardSchemaV1<In, Out> {
    return {
        "~standard": {
            version: 1,
            vendor: "test",
            validate: (v) => ({ value: v as Out }),
        },
    };
}

describe("Registry & typed schema loading (Phase 6)", () => {
    it("infers types through defineFieldType, defineValidator, defineEvaluator, defineOptionsProvider, and defineValidationSource", () => {
        const rating = defineFieldType({
            value: makeStandardSchema<number>(),
            config: makeStandardSchema<{ max: number }>(),
            empty: 0,
            equals: (a, b) => a === b,
            isEmpty: (v) => v === 0,
        });
        expectTypeOf(rating.empty).toEqualTypeOf<number>();

        const rangeValidator = defineValidator({
            paramSchema: makeStandardSchema<{ min: number; max: number }>(),
            validate(value, param) {
                expectTypeOf(param).toEqualTypeOf<{
                    min: number;
                    max: number;
                }>();
                return (
                    typeof value === "number" &&
                    value >= param.min &&
                    value <= param.max
                );
            },
        });

        const simpleValidator = defineValidator({
            validate(value) {
                return value !== null;
            },
        });

        const customEval = defineEvaluator({
            id: "x-const",
            compile: (expr) => () => expr,
            collectDeps: () => [],
        });

        const provider = defineOptionsProvider({
            fn: () => [],
        });
        expect(provider.varies).toEqual(["locale", "context"]);

        const selectedResolver = defineSelectedResolver({
            fn: () => [],
        });
        expect(selectedResolver.varies).toEqual(["locale", "context"]);

        const validationSource = defineValidationSource({
            fn: () => true,
            cacheTtlMs: 5_000,
        });
        expect(validationSource.cacheSize).toBe(100);
        expect(validationSource.cacheTtlMs).toBe(5_000);

        const reg = createRegistry()
            .fieldType("x-rating", rating)
            .validator("x-range", rangeValidator)
            .validator("x-simple", simpleValidator)
            .evaluator("x-const", customEval)
            .optionsProvider("x-opts", provider)
            .selectedResolver("x-sel", selectedResolver)
            .validationSource("x-check", validationSource);

        expect(reg.fieldTypes.has("x-rating")).toBe(true);
        expect(reg.validators.has("x-range")).toBe(true);
        expect(reg.validators.has("x-simple")).toBe(true);
        expect(reg.evaluators.has("x-const")).toBe(true);
        expect(reg.optionsProviders.has("x-opts")).toBe(true);
        expect(reg.selectedResolvers.has("x-sel")).toBe(true);
        expect(reg.validationSources.has("x-check")).toBe(true);
    });

    it("strongly types macro args and registry IDs in defineSchema(registry, schema)", () => {
        const xTagged = defineMacro({
            id: "x-tagged",
            args: makeStandardSchema<{
                macro: "x-tagged";
                id: string;
                count: number;
            }>(),
            expand(args) {
                return {
                    kind: "field",
                    id: args.id,
                    fieldType: "text",
                    maxLength: args.count,
                };
            },
        });

        const reg = createRegistry()
            .macro("x-tagged", xTagged)
            .entitySource("order", () => ({}))
            .inboundTransformer("orderIn", (x) => x as Record<string, never>)
            .localeSource("i18n", () => ({}))
            .schemaSource("dyn", () => [])
            .optionsProvider("cities", () => [])
            .selectedResolver("citiesSel", () => [])
            .validationSource("checkEmail", () => true)
            .assetStore("s3", {})
            .effectHandler("x-track", () => undefined);

        const validSchema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "typed-refs",
            localeSourceId: "i18n",
            load: {
                entitySourceId: "order",
                paramKey: "id",
                transformerId: "orderIn",
            },
            nodes: [
                { macro: "x-tagged", id: "tag", count: 5 },
                {
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    options: { source: "provider", providerId: "cities" },
                    selectedResolverId: "citiesSel",
                    asyncValidations: [{ sourceId: "checkEmail" }],
                    effects: [{ target: "./city", action: "x-track" }],
                },
                {
                    kind: "field",
                    id: "avatar",
                    fieldType: "asset",
                    storeId: "s3",
                },
                {
                    kind: "dynamic-group",
                    id: "extra",
                    discriminator: "./city",
                    schemaSourceId: "dyn",
                },
            ],
        });
        expect(validSchema.formId).toBe("typed-refs");

        // Rejects wrong macro arg type
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-macro-arg",
            // @ts-expect-error wrong count type for x-tagged macro
            nodes: [{ macro: "x-tagged", id: "tag", count: "not-a-number" }],
        });

        // Rejects unknown macro ID
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-macro-id",
            // @ts-expect-error unknown macro ID
            nodes: [{ macro: "x-unknown", id: "tag" }],
        });

        // Rejects unknown localeSourceId
        const badLocaleSource = {
            schemaVersion: "1.0",
            formId: "bad-locale-source",
            localeSourceId: "missingLocale",
            nodes: [],
        } as const;
        // @ts-expect-error unknown localeSourceId
        defineSchema(reg, badLocaleSource);

        // Rejects unknown load.entitySourceId
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-entity-source",
            // @ts-expect-error unknown entitySourceId
            load: { entitySourceId: "nonexistent", paramKey: "id" },
            nodes: [],
        });

        // Rejects unknown load.transformerId
        const badInboundTransformer = {
            schemaVersion: "1.0",
            formId: "bad-inbound-transformer",
            load: {
                entitySourceId: "order",
                transformerId: "missingInbound",
                paramKey: "id",
            },
            nodes: [],
        } as const;
        // @ts-expect-error unknown inbound transformerId
        defineSchema(reg, badInboundTransformer);

        // Rejects unknown options.providerId on core choice field
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-provider",
            // @ts-expect-error unknown providerId
            nodes: [
                {
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    options: { source: "provider", providerId: "nope" },
                },
            ],
        });

        // Rejects unknown selectedResolverId on core choice field
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-selected-resolver",
            // @ts-expect-error unknown selectedResolverId
            nodes: [
                {
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    selectedResolverId: "missingResolver",
                },
            ],
        });

        // Rejects unknown asyncValidations[].sourceId
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-validation-source",
            // @ts-expect-error unknown validationSource
            nodes: [
                {
                    kind: "field",
                    id: "city",
                    fieldType: "text",
                    asyncValidations: [{ sourceId: "missingSource" }],
                },
            ],
        });

        // Rejects unknown storeId on core asset field
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-store",
            // @ts-expect-error unknown storeId
            nodes: [
                {
                    kind: "field",
                    id: "avatar",
                    fieldType: "asset",
                    storeId: "missingStore",
                },
            ],
        });

        // Rejects unknown schemaSourceId on dynamic-group
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-schema-source",
            // @ts-expect-error unknown schemaSourceId
            nodes: [
                {
                    kind: "dynamic-group",
                    id: "extra",
                    discriminator: "./city",
                    schemaSourceId: "missingDyn",
                },
            ],
        });

        // Rejects unknown effect handler action when handlers are registered
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-effect-action",
            // @ts-expect-error unknown effect action
            nodes: [
                {
                    kind: "field",
                    id: "city",
                    fieldType: "text",
                    effects: [{ target: "./city", action: "x-missing" }],
                },
            ],
        });

        // Rejects extra opts when passing a registration object
        createRegistry().optionsProvider(
            "p",
            // @ts-expect-error opts cannot be passed alongside a registration object
            defineOptionsProvider({
                fn: async () => ({ items: [] }),
                varies: [],
            }),
            { varies: ["locale"] },
        );
    });

    it("supports fluent registration, parent-chain extend, and duplicate rejection", () => {
        const parent = createRegistry()
            .validator("v1", { validate: () => [] })
            .severity("x-info-custom", { extends: "info" });

        expect(parent.validators.has("v1")).toBe(true);
        expect(parent.severities.has("x-info-custom")).toBe(true);

        // Duplicate on the same level throws E_REGISTRY_DUPLICATE.
        let caught: unknown;
        try {
            parent.validator("v1", { validate: () => [] });
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(EngineDiagnosticError);
        expect((caught as EngineDiagnosticError).diagnostic.code).toBe(
            "E_REGISTRY_DUPLICATE",
        );

        // Child overrides parent without mutating parent.
        const child = parent
            .extend()
            .validator("v1", { validate: () => [{ message: "override" }] })
            .validator("v2", { validate: () => [] });

        expect(child.validators.has("v1")).toBe(true);
        expect(child.validators.has("v2")).toBe(true);
        expect(parent.validators.has("v2")).toBe(false);
    });

    it("infers ValuesOf, PathsOf, ValueAt, and custom field types through defineSchema -> loadSchema -> createFormEngine", async () => {
        interface Money {
            readonly amount: number;
            readonly currency: string;
        }

        const reg = createRegistry()
            .fieldType("x-money", {
                value: makeStandardSchema<Money | null>(),
                empty: null,
            })
            .submitTarget("api", async () => ({ ok: true }))
            .outboundTransformer("to-cents", (raw: unknown) => {
                const v = raw as { price?: Money };
                return { cents: (v.price?.amount ?? 0) * 100 };
            });

        const schema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "checkout",
            submission: {
                targetId: "api",
                transformerId: "to-cents",
            },
            nodes: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    defaultValue: "a@b.com",
                },
                {
                    kind: "field",
                    id: "price",
                    fieldType: "x-money",
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "item",
                        nodes: [
                            { kind: "field", id: "qty", fieldType: "number" },
                        ],
                    },
                },
            ],
        });

        const loaded = await loadSchema(schema, { registry: reg });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) return;

        const engine = createFormEngine({
            schema: loaded.schema,
            registry: reg,
        });

        expectTypeOf(engine.getValue("email")).toEqualTypeOf<
            string | undefined
        >();
        expectTypeOf(engine.getValue("price")).toEqualTypeOf<
            Money | null | undefined
        >();
        expectTypeOf(engine.field("email").get().value).toEqualTypeOf<string>();

        if (false as boolean) {
            // @ts-expect-error known path must reject incompatible value type
            engine.setValue("email", 42);
        }

        expect(engine.getValue("email")).toBe("a@b.com");
        engine.setValue("email", "updated@b.com");
        expect(engine.getValue("email")).toBe("updated@b.com");
    });

    it("loads runtime JSON via loadSchema and createFormEngineFrom, throwing SchemaLoadError on failure", async () => {
        const reg = createRegistry();
        const json = JSON.stringify({
            schemaVersion: "1.0",
            formId: "runtime-form",
            nodes: [
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    defaultValue: "Ada",
                },
            ],
        });

        const engine = await createFormEngineFrom(json, { registry: reg });
        expect(engine.getValue("name")).toBe("Ada");

        await expect(
            createFormEngineFrom("{not valid json", { registry: reg }),
        ).rejects.toBeInstanceOf(SchemaLoadError);
    });

    it("supports plain EngineRegistry severities and evaluators in loadSchema and rejects unknown registry IDs", async () => {
        const severities = new SeverityRegistry();
        severities.register("x-soft", { extends: "warning", rank: 1 });
        const plainReg: EngineRegistry = {
            severities,
            evaluators: new Map([
                [
                    "x-eval",
                    {
                        id: "x-eval",
                        compile: () => () => true,
                        collectDeps: () => [],
                    },
                ],
            ]),
        };

        const loaded = await loadSchema(
            {
                schemaVersion: "1.0",
                formId: "plain-reg",
                nodes: [
                    {
                        kind: "field",
                        id: "title",
                        fieldType: "text",
                        conditions: {
                            visible: { lang: "x-eval", expr: "ok" },
                        },
                        validations: [{ type: "required", severity: "x-soft" }],
                    },
                ],
            },
            { registry: plainReg },
        );
        expect(loaded.ok).toBe(true);

        // Plain EngineRegistry with only severities succeeds without clobbering defaults.
        const severitiesOnlyReg: EngineRegistry = { severities };
        const loadedWithSeveritiesOnly = await loadSchema(
            {
                schemaVersion: "1.0",
                formId: "plain-reg-sev-only",
                nodes: [
                    {
                        kind: "field",
                        id: "title",
                        fieldType: "text",
                        conditions: { visible: true },
                        validations: [{ type: "required", severity: "x-soft" }],
                    },
                ],
            },
            { registry: severitiesOnlyReg },
        );
        expect(loadedWithSeveritiesOnly.ok).toBe(true);

        // Typed registry forwards all registry ID sets to compilation (rejecting unknown submit targets).
        const typedReg = createRegistry();
        const badSubmit = await loadSchema(
            {
                schemaVersion: "1.0",
                formId: "unknown-submit",
                nodes: [{ kind: "field", id: "a", fieldType: "text" }],
                submit: { target: "missing-target" },
            },
            { registry: typedReg },
        );
        expect(badSubmit.ok).toBe(false);
    });

    it("enforces required plugin options in createFormEngineFrom and compatible child overrides", async () => {
        const reqPlugin = definePlugin<
            "x-req",
            { readonly token: string },
            { readonly token: () => string }
        >("x-req", {
            setup(_ctx, opts) {
                return { methods: { token: () => opts.token } };
            },
        });
        const reg = createRegistry()
            .fieldType("x-num", {
                value: makeStandardSchema<number>(),
                config: makeStandardSchema<{ readonly min?: number }>(),
                empty: 0,
            })
            .plugin(reqPlugin);

        const badPlugin = definePlugin("x-bad-override", {
            registers: {
                fieldTypes: {
                    "x-num": {
                        value: makeStandardSchema<string>(),
                        empty: "",
                    },
                },
            },
            setup() {
                return { methods: {} };
            },
        });

        if (false as boolean) {
            // @ts-expect-error incompatible child fieldType output override must be rejected
            reg.extend().fieldType("x-num", {
                value: makeStandardSchema<string>(),
                empty: "",
            });
            // @ts-expect-error incompatible child fieldType input override (making optional config key required) must be rejected
            reg.extend().fieldType("x-num", {
                value: makeStandardSchema<number>(),
                config: makeStandardSchema<{ readonly min: number }>(),
                empty: 0,
            });
            reg.extend({
                // @ts-expect-error incompatible plugin override in extend() must be rejected
                plugins: [badPlugin],
            });
            // @ts-expect-error createFormEngineFrom must require plugins for required-option plugins
            await createFormEngineFrom("{}", { registry: reg });
        }

        const json = JSON.stringify({
            schemaVersion: "1.0",
            formId: "from-req",
            nodes: [{ kind: "field", id: "a", fieldType: "text" }],
        });
        const engine = await createFormEngineFrom(json, {
            registry: reg,
            plugins: { "x-req": { token: "abc" } },
        });
        expect(engine.plugins["x-req"].token()).toBe("abc");

        const disabled = await createFormEngineFrom(json, {
            registry: reg,
            plugins: { "x-req": false },
        });
        expect("x-req" in disabled.plugins).toBe(false);
    });

    it("propagates pluginOptions types into defineSchema and validates unprivileged plugin capabilities", async () => {
        const analyticsNodeSchema: StandardSchemaV1<{
            readonly track: boolean;
        }> = {
            "~standard": {
                version: 1,
                vendor: "test",
                validate(value: unknown) {
                    if (
                        typeof value === "object" &&
                        value !== null &&
                        typeof (value as Record<string, unknown>)["track"] ===
                            "boolean"
                    ) {
                        return { value: value as { readonly track: boolean } };
                    }
                    return {
                        issues: [
                            {
                                message: "track must be boolean",
                                path: ["track"],
                            },
                        ],
                    };
                },
            },
        };

        const groupOnlyNodeSchema: StandardSchemaV1<{
            readonly section: string;
        }> = {
            "~standard": {
                version: 1,
                vendor: "test",
                validate(value: unknown) {
                    if (
                        typeof value === "object" &&
                        value !== null &&
                        typeof (value as Record<string, unknown>)["section"] ===
                            "string"
                    ) {
                        return {
                            value: value as { readonly section: string },
                        };
                    }
                    return {
                        issues: [
                            {
                                message: "section must be string",
                                path: ["section"],
                            },
                        ],
                    };
                },
            },
        };

        let reconciled = 0;
        let disposedDuringCheck = false;
        const analyticsPlugin = definePlugin("x-analytics", {
            version: 1,
            nodeOptions: analyticsNodeSchema,
            setup(ctx) {
                ctx.onReconcile(() => {
                    reconciled += 1;
                });
                ctx.emitDiagnostic({
                    code: "W_X_ANALYTICS",
                    phase: "runtime",
                    message: "analytics initialized",
                });
                return {
                    methods: {
                        isDisposed: () => ctx.isDisposed(),
                        validateEmail: () =>
                            ctx.engine.validateSubtree((dp) => dp === "email"),
                    },
                };
            },
        });

        const sectionPlugin = definePlugin("x-section", {
            version: 1,
            nodeOptions: groupOnlyNodeSchema,
            nodeKinds: ["group"] as const,
            setup() {
                return { methods: {} };
            },
        });

        const reg = createRegistry()
            .plugin(analyticsPlugin)
            .plugin(sectionPlugin);

        const schema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "plugin-options-e2e",
            nodes: [
                {
                    kind: "group",
                    id: "g1",
                    pluginOptions: {
                        "x-section@1": { section: "intro" },
                        "x-analytics@1": { track: true },
                    },
                    nodes: [
                        {
                            kind: "field",
                            id: "email",
                            fieldType: "text",
                            defaultValue: "",
                            conditions: { required: true },
                            pluginOptions: {
                                "x-analytics@1": { track: false },
                            },
                        },
                    ],
                },
            ],
        });

        if (false as boolean) {
            defineSchema(reg, {
                schemaVersion: "1.0",
                formId: "disallowed-kind",
                nodes: [
                    {
                        kind: "field",
                        id: "email",
                        fieldType: "text",
                        pluginOptions: {
                            // @ts-expect-error x-section@1 is only allowed on group nodes
                            "x-section@1": { section: "bad" },
                        },
                    },
                ],
            });
        }

        const loaded = await loadSchema(schema, { registry: reg });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) return;

        const engine = createFormEngine({
            schema: loaded.schema,
            registry: reg,
        });
        await engine.ready;

        expect(engine.plugins["x-analytics"].isDisposed()).toBe(false);
        const subInvalid = await engine.plugins["x-analytics"].validateEmail();
        expect(subInvalid.valid).toBe(false);
        expect(subInvalid.reason).toBe("invalid");

        const reconciledBeforeSet = reconciled;
        engine.field("email").set("ada@example.com");
        expect(reconciled).toBeGreaterThan(reconciledBeforeSet);

        const subValid = await engine.plugins["x-analytics"].validateEmail();
        expect(subValid.valid).toBe(true);

        expect(engine.diagnostics.some((d) => d.code === "W_X_ANALYTICS")).toBe(
            true,
        );

        engine.dispose();
        disposedDuringCheck = engine.plugins["x-analytics"].isDisposed();
        expect(disposedDuringCheck).toBe(true);
    });

    it("forwards onMissingPlugin: 'warning' to dynamic-group sub-schema compilation", async () => {
        const reg = createRegistry().schemaSource("dyn-src", () => [
            {
                kind: "field",
                id: "dynField",
                fieldType: "text",
                pluginOptions: { "x-unregistered@1": { enabled: true } },
            },
        ]);

        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "dg-warn",
                nodes: [
                    {
                        kind: "field",
                        id: "kind",
                        fieldType: "text",
                        defaultValue: "a",
                    },
                    {
                        kind: "dynamic-group",
                        id: "dg",
                        dataScope: true,
                        discriminator: "/kind",
                        schemaSourceId: "dyn-src",
                    },
                ],
            },
            registry: reg,
            onMissingPlugin: "warning",
        });
        await engine.ready;
        expect(engine.dynamicGroup("dg").state.get().status).toBe("ready");
        expect(engine.resolveNode("dg.dynField")?.kind).toBe("field");
        expect(engine.field("dg.dynField").get().visible).toBe(true);
        expect(
            engine.diagnostics.some(
                (d) => d.code === "W_UNKNOWN_PLUGIN_OPTION",
            ),
        ).toBe(true);
        engine.dispose();

        // Negative control: composite node budget exceeded after warning is emitted.
        const rejectedEngine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "dg-warn-budget",
                nodes: [
                    {
                        kind: "field",
                        id: "kind",
                        fieldType: "text",
                        defaultValue: "a",
                    },
                    {
                        kind: "dynamic-group",
                        id: "dg",
                        dataScope: true,
                        discriminator: "/kind",
                        schemaSourceId: "dyn-src",
                    },
                ],
            },
            registry: reg,
            limits: { nodes: 2 },
            onMissingPlugin: "warning",
        });
        await rejectedEngine.ready;
        expect(rejectedEngine.dynamicGroup("dg").state.get().status).toBe(
            "error",
        );
        expect(rejectedEngine.resolveNode("dg.dynField")).toBeUndefined();
        rejectedEngine.dispose();
    });

    it("brands Registry with global Symbol.for so cross-realm isRegistry checks succeed", () => {
        const reg = createRegistry();
        expect(
            (reg as unknown as Record<symbol, unknown>)[
                Symbol.for("formgraph.registry")
            ],
        ).toBe(true);
    });

    it("validates registered pluginOptions payloads when accepting a precompiled schema", async () => {
        const strictPlugin = definePlugin("x-strict", {
            version: 1,
            nodeKinds: ["group"] as const,
            nodeOptions: {
                "~standard": {
                    version: 1 as const,
                    vendor: "test",
                    validate(v: unknown) {
                        if (
                            typeof v === "object" &&
                            v !== null &&
                            typeof (v as Record<string, unknown>)["flag"] ===
                                "boolean"
                        ) {
                            return { value: v as { flag: boolean } };
                        }
                        return {
                            issues: [{ message: "flag must be boolean" }],
                        };
                    },
                },
            },
            setup() {
                return { methods: {} };
            },
        });

        const rawSchema = {
            schemaVersion: "1.0" as const,
            formId: "precompiled-plugin-opts",
            nodes: [
                {
                    kind: "group" as const,
                    id: "g1",
                    pluginOptions: { "x-strict@1": { flag: "bad" } },
                    nodes: [],
                },
            ],
        };

        const loadedWithoutPlugin = await loadSchema(rawSchema, {
            onMissingPlugin: "warning",
        });
        expect(loadedWithoutPlugin.ok).toBe(true);
        if (!loadedWithoutPlugin.ok) return;

        const regWithPlugin = createRegistry().plugin(strictPlugin);
        expect(() =>
            createFormEngine({
                schema: loadedWithoutPlugin.schema,
                registry: regWithPlugin,
            }),
        ).toThrowError(EngineDiagnosticError);

        // Strict mode escalates W_UNKNOWN_PLUGIN_OPTION on the precompiled path too.
        expect(() =>
            createFormEngine({
                schema: loadedWithoutPlugin.schema,
                onMissingPlugin: "warning",
                strict: true,
            }),
        ).toThrowError(EngineDiagnosticError);
    });

    it("re-validates validateSubtree when setContext invalidates async rules or a pending field settles with an invalid value", async () => {
        let contextCalls = 0;
        let resolveFirstAsync!: () => void;
        const firstAsyncGate = new Promise<void>((r) => {
            resolveFirstAsync = r;
        });

        const reg = createRegistry()
            .validationSource("ctx-check", async (_q, ctx) => {
                contextCalls++;
                if (contextCalls === 1) {
                    await firstAsyncGate;
                }
                const mode = (
                    ctx.context as Record<string, unknown> | undefined
                )?.["mode"];
                if (mode === "strict") {
                    return [
                        {
                            severity: "error" as const,
                            message: "Rejected in strict",
                        },
                    ];
                }
                return true;
            })
            .fieldType(
                "x-upload",
                defineFieldType({
                    value: makeStandardSchema<{
                        status: "uploading" | "done";
                        val: string;
                    }>(),
                    empty: { status: "done", val: "" },
                    pending: (v) =>
                        v?.status === "uploading" ? "busy" : "idle",
                }),
            );

        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "subtree-settle",
                nodes: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        defaultValue: "alice",
                        asyncValidations: [
                            {
                                sourceId: "ctx-check",
                                debounceMs: 0,
                                trigger: "change",
                                include: ["$context.mode"],
                            },
                        ],
                    },
                    {
                        kind: "field",
                        id: "file",
                        fieldType: "x-upload",
                        defaultValue: { status: "uploading", val: "ok" },
                    },
                ],
            },
            registry: reg,
            context: { mode: "relaxed" },
        });
        await engine.ready;

        engine.field("file").onValidate("x-upload-check", () => {
            const v = engine.field("file").get().value as
                | { val?: string }
                | undefined;
            return v?.val === "bad"
                ? [{ severity: "error", message: "Invalid after upload" }]
                : [];
        });

        // 1. Context change during async validation must re-run validation before returning valid.
        engine.field("name").set("bob");
        const nameResPromise = engine.validateSubtree((dp) => dp === "name");
        await new Promise<void>((r) => {
            (
                globalThis as unknown as {
                    setTimeout(fn: () => void, ms: number): unknown;
                }
            ).setTimeout(r, 10);
        });
        engine.setContext({ mode: "strict" });
        resolveFirstAsync();
        const nameRes = await nameResPromise;
        expect(nameRes.valid).toBe(false);
        expect(
            nameRes.notices.some((n) => n.message === "Rejected in strict"),
        ).toBe(true);

        // 2. Pending field completing with a value rejected by its component validator must fail validateSubtree.
        const fileResPromise = engine.validateSubtree((dp) => dp === "file");
        await new Promise<void>((r) => {
            (
                globalThis as unknown as {
                    setTimeout(fn: () => void, ms: number): unknown;
                }
            ).setTimeout(r, 10);
        });
        engine.field("file").set({ status: "done", val: "bad" });
        const fileRes = await fileResPromise;
        expect(fileRes.valid).toBe(false);
        expect(
            fileRes.notices.some((n) => n.message === "Invalid after upload"),
        ).toBe(true);

        engine.dispose();
    });
});
