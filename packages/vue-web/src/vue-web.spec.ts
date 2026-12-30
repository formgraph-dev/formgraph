import { compileSchema, type FormSchema } from "@formgraph/schema";
import { describe, expect, test } from "vitest";

import * as vueWeb from "./index.js";
import * as vueWebRenderers from "./renderers/index.js";

describe("@formgraph/vue-web public surface", () => {
    test("exports web wrappers and re-exports @formgraph/vue items per docs/patterns/bindings.md", () => {
        expect(vueWeb.createVueFormEngine).toBe(vueWeb.createVueWebFormEngine);
        expect(typeof vueWeb.createWebFocusDriver).toBe("function");
        expect(typeof vueWeb.FormRenderer).toBe("object");
        expect(typeof vueWeb.FormProvider).toBe("object");
        expect(typeof vueWeb.ScopeProvider).toBe("object");
        expect(typeof vueWeb.useFormField).toBe("function");
        expect(typeof vueWeb.useFormState).toBe("function");
        expect(typeof vueWeb.useTracked).toBe("function");
        expect(vueWeb.referenceRenderers).toBe(
            vueWebRenderers.referenceRenderers,
        );
        expect(vueWeb.BuiltInFallback).toBe(vueWebRenderers.BuiltInFallback);
    });

    test("referenceRenderers covers canonical field types including date-time", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "ref-coverage",
            nodes: [
                { kind: "field", id: "t", fieldType: "text" },
                { kind: "field", id: "n", fieldType: "number" },
                { kind: "field", id: "b", fieldType: "boolean" },
                {
                    kind: "field",
                    id: "c",
                    fieldType: "choice",
                    options: {
                        source: "static",
                        items: [{ value: "x", label: "X" }],
                    },
                },
                {
                    kind: "field",
                    id: "d",
                    fieldType: "date-time",
                    ui: { variant: "x-date" },
                },
                { kind: "field", id: "dt", fieldType: "date-time" },
                {
                    kind: "field",
                    id: "tm",
                    fieldType: "date-time",
                    ui: { variant: "x-time" },
                },
            ],
        };
        const compiled = compileSchema(schema);
        expect(compiled.ok).toBe(true);
        if (!compiled.ok) return;
        expect(
            vueWeb.referenceRenderers.missing(compiled.schema, "web"),
        ).toEqual([]);
    });
});
