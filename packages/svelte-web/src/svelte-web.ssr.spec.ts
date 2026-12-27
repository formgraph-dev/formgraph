import type { FormSchema } from "@formgraph/schema";
import { render } from "svelte/server";
import { describe, expect, it } from "vitest";

import {
    createSvelteWebFormEngine,
    defineRenderers,
    FormRenderer,
    referenceRenderers,
} from "./index.js";

const ssrSchema: FormSchema = {
    schemaVersion: "1.0",
    formId: "svelte-ssr",
    structure: [
        {
            id: "name",
            kind: "field",
            fieldType: "text",
            label: "Full Name",
            description: "Enter your full name",
            conditions: { required: true },
        },
        {
            id: "age",
            kind: "field",
            fieldType: "number",
            label: "Age",
        },
        {
            id: "accept",
            kind: "field",
            fieldType: "boolean",
            label: "Accept terms",
        },
        {
            id: "profile",
            kind: "group",
            label: "Profile Details",
            description: "About you",
            dataScope: true,
            children: [
                {
                    id: "city",
                    kind: "field",
                    fieldType: "text",
                    label: "City",
                },
            ],
        },
        {
            id: "tags",
            kind: "array",
            label: "Tags",
            item: {
                id: "tag",
                kind: "field",
                fieldType: "text",
                label: "Tag",
            },
        },
        {
            id: "custom",
            kind: "field",
            fieldType: "x-widget",
            label: "Custom Widget",
        },
    ],
};

describe("@formgraph/svelte-web Node SSR (svelte/server)", () => {
    it("renders full form HTML with deterministic idPrefix on fields and containers", () => {
        const engineA = createSvelteWebFormEngine({
            schema: ssrSchema,
            server: true,
            idPrefix: "form-a",
            values: {
                name: "Ada",
                age: 36,
                accept: true,
                profile: { city: "London" },
                tags: ["math"],
                custom: "secret",
            },
        });
        const engineB = createSvelteWebFormEngine({
            schema: ssrSchema,
            server: true,
            idPrefix: "form-a",
            values: {
                name: "Ada",
                age: 36,
                accept: true,
                profile: { city: "London" },
                tags: ["math"],
                custom: "secret",
            },
        });

        const { body: htmlA } = render(FormRenderer, {
            props: {
                engine: engineA,
                renderers: referenceRenderers,
                dev: false,
            },
        });
        const { body: htmlB } = render(FormRenderer, {
            props: {
                engine: engineB,
                renderers: referenceRenderers,
                dev: false,
            },
        });

        expect(htmlA).toBe(htmlB);
        expect(htmlA).toContain("Full Name");
        expect(htmlA).toContain('value="Ada"');
        expect(htmlA).toContain('value="36"');
        expect(htmlA).toContain('value="London"');
        expect(htmlA).toContain('value="math"');
        expect(htmlA).toContain(engineA.field("name").ids.input);
        expect(htmlA).toContain(engineA.field("profile").ids.description);
        expect(htmlA).toContain('data-formgraph-fallback="readonly"');
    });

    it("renders DiagnosticFallback when dev=true and ReadOnlyFallback when dev=false", () => {
        const engine = createSvelteWebFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "fallback-ssr",
                structure: [
                    {
                        id: "mystery",
                        kind: "field",
                        fieldType: "x-unknown",
                        label: "Mystery",
                    },
                ],
            },
            server: true,
            values: { mystery: "val" },
        });

        const devHtml = render(FormRenderer, {
            props: {
                engine,
                renderers: defineRenderers({}),
                dev: true,
            },
        }).body;

        const prodHtml = render(FormRenderer, {
            props: {
                engine,
                renderers: defineRenderers({}),
                dev: false,
            },
        }).body;

        expect(devHtml).toContain('data-formgraph-fallback="diagnostic"');
        expect(devHtml).toContain("No renderer registered for fieldType");
        expect(prodHtml).toContain('data-formgraph-fallback="readonly"');
        expect(prodHtml).not.toContain('data-formgraph-fallback="diagnostic"');
    });

    it("defaults renderers to referenceRenderers when omitted", () => {
        const engine = createSvelteWebFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "default-renderers-ssr",
                structure: [
                    {
                        id: "title",
                        kind: "field",
                        fieldType: "text",
                        label: "Title",
                    },
                ],
            },
            server: true,
            values: { title: "Defaulted" },
        });

        const { body } = render(FormRenderer, {
            props: { engine },
        });

        expect(body).toContain("<input");
        expect(body).toContain('value="Defaulted"');
        expect(body).not.toContain("data-formgraph-fallback");
    });

    it("localizes ReadOnlyFallback unsupported message via host textResolver", () => {
        const engine = createSvelteWebFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "localized-fallback-ssr",
                structure: [
                    {
                        id: "mystery",
                        kind: "field",
                        fieldType: "x-unknown",
                        label: "Mystery",
                    },
                ],
            },
            server: true,
            values: { mystery: { nested: true } },
            i18n: {
                resolve: (ref) =>
                    ref.key === "formgraph.unsupported"
                        ? "Nicht verfuegbar"
                        : ref.default,
            },
        });

        const { body } = render(FormRenderer, {
            props: { engine, renderers: defineRenderers({}), dev: false },
        });

        expect(body).toContain("Nicht verfuegbar");
        expect(body).not.toContain("Not available on this device");
    });
});
