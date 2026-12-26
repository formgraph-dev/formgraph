import type { StandardSchemaV1 } from "@formgraph/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
    createFormEngine,
    createFormEngineFrom,
    createRegistry,
    defineSchema,
    EngineDiagnosticError,
    loadSchema,
    SchemaLoadError,
} from "./core.js";

function makeStandardSchema<T>(): StandardSchemaV1<unknown, T> {
    return {
        "~standard": {
            version: 1,
            vendor: "test",
            validate: (v) => ({ value: v as T }),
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

        expectTypeOf(engine.getValue("email")).toEqualTypeOf<string>();
        expectTypeOf(engine.getValue("price")).toEqualTypeOf<Money | null>();
        expectTypeOf(engine.field("email").get().value).toEqualTypeOf<string>();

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
});
