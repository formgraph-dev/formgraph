import type { FormSchema } from "@formgraph/schema";
import { renderToString } from "@solidjs/web";
import { createComponent } from "solid-js";
import { describe, expect, test } from "vitest";

import {
    createSolidWebFormEngine,
    defineRenderers,
    FormProvider,
    FormRenderer,
} from "./index.js";

const SSR_SCHEMA: FormSchema = {
    formId: "solid-web-ssr",
    schemaVersion: "1.0",
    structure: [
        {
            id: "email",
            kind: "field",
            fieldType: "text",
            label: "Email address",
            description: "We never share your email",
            ui: { variant: "input" },
        },
        {
            id: "qty",
            kind: "field",
            fieldType: "number",
            label: "Quantity",
        },
        {
            id: "agree",
            kind: "field",
            fieldType: "boolean",
            label: "Accept terms",
        },
        {
            id: "role",
            kind: "field",
            fieldType: "choice",
            label: "Role",
            options: {
                source: "static",
                items: [
                    { value: "dev", label: "Developer" },
                    { value: "ops", label: "Operator" },
                ],
            },
        },
        {
            id: "heading",
            kind: "content",
            label: "Summary",
            ui: { variant: "heading" },
        },
        {
            id: "custom",
            kind: "field",
            fieldType: "x-signature",
            label: "Signature",
        },
    ],
};

describe("@formgraph/solid-web SSR", () => {
    test("renders accessible HTML, fallbacks, and resume parity via renderToString without DOM", () => {
        const engine = createSolidWebFormEngine({
            schema: SSR_SCHEMA,
            server: true,
            idPrefix: "ssr",
            values: {
                email: "ada@example.com",
                qty: 3,
                agree: true,
                role: "dev",
            },
        });

        const html = renderToString(() =>
            createComponent(FormProvider, {
                engine,
                get children() {
                    return createComponent(FormRenderer, { dev: false });
                },
            }),
        );

        expect(html).toContain("Email address");
        expect(html).toContain("ada@example.com");
        expect(html).toContain("Quantity");
        expect(html).toContain("Accept terms");
        expect(html).toContain("Developer");
        expect(html).toMatch(/<h3[^>]*>Summary<\/h3>/);
        expect(html).toContain('data-formgraph-fallback="readonly"');

        // Verify SSR exportState -> initialState resume parity
        const exported = engine.exportState();
        const resumed = createSolidWebFormEngine({
            schema: SSR_SCHEMA,
            idPrefix: "ssr",
            resume: exported,
        });
        expect(resumed.field("email").ids).toEqual(engine.field("email").ids);
        const resumedHtml = renderToString(() =>
            createComponent(FormProvider, {
                engine: resumed,
                get children() {
                    return createComponent(FormRenderer, { dev: false });
                },
            }),
        );
        expect(resumedHtml).toBe(html);
    });

    test("renders diagnostic fallback when dev=true and renderer is missing", () => {
        const engine = createSolidWebFormEngine({ schema: SSR_SCHEMA });
        const html = renderToString(() =>
            createComponent(FormProvider, {
                engine,
                get children() {
                    return createComponent(FormRenderer, {
                        renderers: defineRenderers({}),
                        dev: true,
                    });
                },
            }),
        );

        expect(html).toContain('data-formgraph-fallback="diagnostic"');
        expect(html).toContain("x-signature");
    });
});
