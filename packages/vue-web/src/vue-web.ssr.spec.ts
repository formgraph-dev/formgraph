import { createFormEngine } from "@formgraph/engine";
import type { FormSchema } from "@formgraph/schema";
import { describe, expect, test } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";

import { FormProvider, FormRenderer, referenceRenderers } from "./index.js";

const SSR_SCHEMA: FormSchema = {
    schemaVersion: "1.0",
    formId: "vue-web-ssr",
    structure: [
        {
            kind: "field",
            id: "email",
            fieldType: "text",
            label: "Email",
            description: "Work email address",
            conditions: { required: true },
            ui: { variant: "x-email" },
        },
        {
            kind: "field",
            id: "createdAt",
            fieldType: "date-time",
            granularity: "date-time",
            label: "Created At",
        },
        {
            kind: "field",
            id: "unknownSig",
            fieldType: "x-signature",
            label: "Signature",
        },
        {
            kind: "content",
            id: "banner",
            label: "Notice",
            description: "Fill all required fields.",
            ui: { variant: "callout" },
        },
    ],
};

describe("@formgraph/vue-web SSR", () => {
    test("renders accessible HTML, date-time input, and dev DiagnosticFallback with deduped W_NO_RENDERER", async () => {
        const engine = createFormEngine({
            schema: SSR_SCHEMA,
            values: {
                email: "ada@example.com",
                createdAt: "2026-01-01T12:00",
                unknownSig: "sig-data",
            },
        });

        const warnings: Array<{ code: string; path: string }> = [];
        const app = createSSRApp({
            render: () =>
                h(
                    FormProvider,
                    { engine },
                    {
                        default: () =>
                            h(FormRenderer, {
                                renderers: referenceRenderers,
                                dev: true,
                                onWarning: (code: string, path: string) => {
                                    warnings.push({ code, path });
                                },
                            }),
                    },
                ),
        });

        const html = await renderToString(app);
        expect(html).toContain('type="email"');
        expect(html).toContain('aria-required="true"');
        expect(html).toContain('type="datetime-local"');
        expect(html).toContain('data-formgraph-fallback="diagnostic"');
        expect(html).toContain("x-signature");
        expect(html).toContain('role="note"');
        expect(warnings).toEqual([
            { code: "W_NO_RENDERER", path: "unknownSig" },
        ]);

        engine.dispose();
    });

    test("renders prod ReadOnlyFallback without exposing raw fieldType", async () => {
        const engine = createFormEngine({
            schema: SSR_SCHEMA,
            values: { unknownSig: "Signed by Ada" },
        });

        const app = createSSRApp({
            render: () =>
                h(
                    FormProvider,
                    { engine },
                    {
                        default: () =>
                            h(FormRenderer, {
                                renderers: referenceRenderers,
                                dev: false,
                            }),
                    },
                ),
        });

        const html = await renderToString(app);
        expect(html).toContain('data-formgraph-fallback="readonly"');
        expect(html).toContain("Signed by Ada");
        expect(html).not.toContain("x-signature");

        engine.dispose();
    });
});
