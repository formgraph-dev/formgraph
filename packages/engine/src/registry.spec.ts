import type { StandardSchemaV1 } from "@formgraph/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
    createFormEngine,
    createFormEngineFrom,
    createRegistry,
    definePlugin,
    defineSchema,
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
    it("supports fluent registration, parent-chain extend, and duplicate rejection", () => {
        const parent = createRegistry()
            .validator("v1", { validate: () => [] })
            .severity("x-info-custom", { extends: "info" });

        expect(parent.validators.has("v1")).toBe(true);
        expect(parent.severities.has("x-info-custom")).toBe(true);

        // Duplicate on the same level throws E_REGISTRY_DUPLICATE.
        expect(() =>
            parent.validator("v1", { validate: () => [] }),
        ).toThrowError(EngineDiagnosticError);
        try {
            parent.validator("v1", { validate: () => [] });
        } catch (err) {
            expect(err).toBeInstanceOf(EngineDiagnosticError);
            expect((err as EngineDiagnosticError).diagnostic.code).toBe(
                "E_REGISTRY_DUPLICATE",
            );
        }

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
            schemaVersion: "0.1",
            formId: "checkout",
            submission: {
                targetId: "api",
                transformerId: "to-cents",
            },
            structure: [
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
                        children: [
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
            schemaVersion: "0.1",
            formId: "runtime-form",
            structure: [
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
                schemaVersion: "0.1",
                formId: "plain-reg",
                structure: [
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
                schemaVersion: "0.1",
                formId: "plain-reg-sev-only",
                structure: [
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
                schemaVersion: "0.1",
                formId: "unknown-submit",
                structure: [{ kind: "field", id: "a", fieldType: "text" }],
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
            schemaVersion: "0.1",
            formId: "from-req",
            structure: [{ kind: "field", id: "a", fieldType: "text" }],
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
});
