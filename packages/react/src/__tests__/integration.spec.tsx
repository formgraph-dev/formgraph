import { createFormEngine, type SchemaSource } from "@formgraph/engine";
import type { Evaluator, FormSchema } from "@formgraph/schema";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { FormProvider } from "../context.js";
import { FormRenderer } from "../FormRenderer.js";
import { useField, useForm, useTracked } from "../hooks.js";
import { defineRenderers } from "../registry.js";
import { referenceRenderers } from "../renderers/reference.js";

const ssrSchema: FormSchema = {
    schemaVersion: "1.0",
    formId: "ssr-integration",
    structure: [
        {
            kind: "field",
            id: "alpha",
            fieldType: "text",
            label: "Alpha",
        },
        {
            kind: "array",
            id: "items",
            label: "Items",
            item: {
                kind: "group",
                id: "item",
                children: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        label: "Name",
                    },
                ],
            },
        },
        {
            kind: "field",
            id: "custom",
            fieldType: "x-custom-widget",
            label: "Custom",
        },
    ],
};

describe("@formgraph/react SSR integration", () => {
    test("server render and client resume produce identical markup and IDs", () => {
        const serverEngine = createFormEngine({
            schema: ssrSchema,
            server: true,
            idPrefix: "checkout",
            testIds: { prefix: "ssr" },
        });
        serverEngine.field("alpha").set("hello");
        serverEngine.array("items").append({ name: "Row 1" });

        const serverHtml = renderToString(
            <FormProvider engine={serverEngine}>
                <FormRenderer renderers={referenceRenderers} dev={false} />
            </FormProvider>,
        );
        const exported = serverEngine.exportState();
        serverEngine.dispose();

        const clientEngine = createFormEngine({
            schema: ssrSchema,
            resume: exported,
            idPrefix: "checkout",
            testIds: { prefix: "ssr" },
        });
        const clientHtml = renderToString(
            <FormProvider engine={clientEngine}>
                <FormRenderer renderers={referenceRenderers} dev={false} />
            </FormProvider>,
        );
        clientEngine.dispose();

        expect(serverHtml).toBe(clientHtml);
        expect(serverHtml).toContain('data-testid="ssr:alpha"');
        expect(serverHtml).toContain('data-testid="ssr:items.0.name"');
        expect(serverHtml).toContain("Not available on this device");
    });

    test("useField, useForm, and useTracked render cleanly in SSR via getServerSnapshot", () => {
        const engine = createFormEngine({
            schema: ssrSchema,
            server: true,
        });
        engine.field("alpha").set("world");

        const Summary = () => {
            const { state: val } = useField<string>("alpha", "value");
            const phase = useForm("phase");
            const computed = useTracked(() => {
                const raw = engine.field("alpha").get().value;
                return `${typeof raw === "string" ? raw : ""}:${phase}`;
            });
            return (
                <div data-summary={computed}>
                    {typeof val === "string" ? val : ""}
                </div>
            );
        };

        const markup = renderToStaticMarkup(
            <FormProvider engine={engine}>
                <Summary />
            </FormProvider>,
        );
        engine.dispose();

        expect(markup).toBe('<div data-summary="world:ready">world</div>');
    });

    test("emits W_NO_RENDERER once per missing fieldType during render", () => {
        const engine = createFormEngine({
            schema: ssrSchema,
            server: true,
        });
        const warnings: Array<{ code: string; path: string }> = [];
        const emptyRegistry = defineRenderers({});

        renderToStaticMarkup(
            <FormProvider engine={engine}>
                <FormRenderer
                    renderers={emptyRegistry}
                    dev={true}
                    onWarning={(code, path) => warnings.push({ code, path })}
                />
            </FormProvider>,
        );
        engine.dispose();

        expect(warnings.some((w) => w.code === "W_NO_RENDERER")).toBe(true);
    });

    test("DynamicGroupNodeView renders top-level group/content children and isolates heterogeneous array rows", async () => {
        const dynSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "dyn-group-test",
            structure: [
                {
                    kind: "field",
                    id: "mode",
                    fieldType: "text",
                    defaultValue: "full",
                },
                {
                    kind: "dynamic-group",
                    id: "sec",
                    dataScope: true,
                    schemaSourceId: "secSrc",
                    discriminator: "/mode",
                },
                {
                    kind: "array",
                    id: "vehicles",
                    item: {
                        kind: "group",
                        id: "vehicle",
                        children: [
                            {
                                kind: "field",
                                id: "kind",
                                fieldType: "text",
                            },
                            {
                                kind: "dynamic-group",
                                id: "details",
                                dataScope: true,
                                schemaSourceId: "vehSrc",
                                discriminator: "../kind",
                            },
                        ],
                    },
                },
            ],
        };

        const schemaSources = new Map<string, SchemaSource>([
            [
                "secSrc",
                async ({ discriminator }) =>
                    discriminator === "full"
                        ? [
                              {
                                  kind: "content",
                                  id: "intro",
                                  label: "Intro Heading",
                              },
                              {
                                  kind: "group",
                                  id: "sub",
                                  label: "Sub Group",
                                  children: [
                                      {
                                          kind: "field",
                                          id: "zip",
                                          fieldType: "text",
                                          label: "Zip Code",
                                      },
                                  ],
                              },
                          ]
                        : [
                              {
                                  kind: "content",
                                  id: "introAlt",
                                  label: "Compact Heading",
                              },
                          ],
            ],
            [
                "vehSrc",
                async ({ discriminator }) =>
                    discriminator === "car"
                        ? [
                              {
                                  kind: "content",
                                  id: "note",
                                  label: "Car Details Note",
                              },
                              {
                                  kind: "field",
                                  id: "wheels",
                                  fieldType: "number",
                                  label: "Wheels",
                              },
                          ]
                        : [
                              {
                                  kind: "content",
                                  id: "note",
                                  label: "Boat Details Note",
                              },
                              {
                                  kind: "field",
                                  id: "sail",
                                  fieldType: "text",
                                  label: "Sail",
                              },
                          ],
            ],
        ]);

        const engine = createFormEngine({
            schema: dynSchema,
            registry: { schemaSources },
            values: {
                mode: "full",
                vehicles: [{ kind: "car" }, { kind: "boat" }],
            },
        });

        await engine.ready;

        const markup = renderToStaticMarkup(
            <FormProvider engine={engine}>
                <FormRenderer renderers={referenceRenderers} />
            </FormProvider>,
        );

        expect(markup).toContain("Intro Heading");
        expect(markup).toContain("Zip Code");
        // Row 0 has Car Note + Wheels only; Row 1 has Boat Note + Sail only.
        expect(markup).toContain("Car Details Note");
        expect(markup).toContain("Boat Details Note");
        expect(markup).toContain('data-testid="vehicles.0.details.wheels"');
        expect(markup).not.toContain('data-testid="vehicles.0.details.sail"');
        expect(markup).toContain('data-testid="vehicles.1.details.sail"');
        expect(markup).not.toContain('data-testid="vehicles.1.details.wheels"');

        // Swapping discriminator must serve the new content node, not a stale cached controller.
        engine.setValue("mode", "compact");
        await engine.ready;
        const swappedMarkup = renderToStaticMarkup(
            <FormProvider engine={engine}>
                <FormRenderer renderers={referenceRenderers} />
            </FormProvider>,
        );
        engine.dispose();

        expect(swappedMarkup).toContain("Compact Heading");
        expect(swappedMarkup).not.toContain("Intro Heading");
    });

    test("resolves heterogeneous same-ID row children, evaluates [#key] synthetic visibility, and keeps retained content subscriptions live", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "hetero-and-content",
            structure: [
                {
                    kind: "field",
                    id: "mode",
                    fieldType: "text",
                },
                {
                    kind: "dynamic-group",
                    id: "sec",
                    dataScope: true,
                    schemaSourceId: "secSrc",
                    discriminator: "/mode",
                },
                {
                    kind: "array",
                    id: "rows",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "kind", fieldType: "text" },
                            {
                                kind: "field",
                                id: "showNote",
                                fieldType: "boolean",
                            },
                            {
                                kind: "dynamic-group",
                                id: "details",
                                dataScope: true,
                                schemaSourceId: "rowSrc",
                                discriminator: "../kind",
                            },
                        ],
                    },
                },
            ],
        };

        const schemaSources = new Map<string, SchemaSource>([
            [
                "secSrc",
                async ({ discriminator }) =>
                    discriminator === "a"
                        ? [{ kind: "content", id: "banner", label: "Banner A" }]
                        : [
                              {
                                  kind: "content",
                                  id: "bannerAlt",
                                  label: "Banner B",
                              },
                          ],
            ],
            [
                "rowSrc",
                async ({ discriminator }) =>
                    discriminator === "textRow"
                        ? [
                              {
                                  kind: "field",
                                  id: "value",
                                  fieldType: "text",
                                  label: "Text Value",
                              },
                              {
                                  kind: "content",
                                  id: "note",
                                  label: "Visible Note",
                                  conditions: {
                                      visible: {
                                          lang: "x-var",
                                          expr: "value",
                                      },
                                  },
                              },
                          ]
                        : [
                              {
                                  kind: "field",
                                  id: "value",
                                  fieldType: "number",
                                  label: "Numeric Value",
                              },
                          ],
            ],
        ]);

        const evaluators = new Map<string, Evaluator>([
            [
                "x-var",
                {
                    id: "x-var",
                    compile: (expr) => (scope) => {
                        const key = typeof expr === "string" ? expr : "";
                        const row = scope.row as
                            | { readonly details?: Record<string, unknown> }
                            | undefined;
                        return row?.details?.[key] === "show";
                    },
                    collectDeps: (expr) =>
                        typeof expr === "string" ? [`./${expr}`] : [],
                },
            ],
        ]);

        const engine = createFormEngine({
            schema,
            registry: { schemaSources, evaluators },
            values: {
                mode: "a",
                rows: [
                    { kind: "textRow", details: { value: "show" } },
                    { kind: "numRow" },
                ],
            },
        });
        await engine.ready;

        // 1. Heterogeneous rows sharing child ID "value": row 0 is text, row 1 is number (inputMode="decimal")
        const markup = renderToStaticMarkup(
            <FormProvider engine={engine}>
                <FormRenderer renderers={referenceRenderers} />
            </FormProvider>,
        );
        expect(markup).toContain("Text Value");
        expect(markup).toContain("Numeric Value");
        expect(markup).toContain('inputMode="decimal"');
        // 2. Per-row synthetic [#key] content node visibility evaluates against row 0's scope.row
        expect(markup).toContain("Visible Note");

        engine.setValue("rows[0].details.value", "hide");
        const hiddenNoteMarkup = renderToStaticMarkup(
            <FormProvider engine={engine}>
                <FormRenderer renderers={referenceRenderers} />
            </FormProvider>,
        );
        expect(hiddenNoteMarkup).not.toContain("Visible Note");

        // 3. Retained ContentController subscription fires on graft replacement
        const bannerPath = engine.dynamicGroup("sec").state.get()
            .rootChildPaths[0]!;
        const bannerByPath = engine.content(bannerPath);
        const bannerById = engine.content("banner");
        let pathNotified = 0;
        let idNotified = 0;
        const unsubPath = bannerByPath.subscribe(() => {
            pathNotified++;
        });
        const unsubId = bannerById.subscribe(() => {
            idNotified++;
        });
        engine.setValue("mode", "b");
        await engine.ready;
        expect(pathNotified).toBeGreaterThan(0);
        expect(bannerByPath.get().label).toBe("Banner B");
        expect(idNotified).toBeGreaterThan(0);
        // Removed content ID returns referentially stable hidden snapshot without poisoning cache
        const removedSnapshot = bannerById.get();
        expect(removedSnapshot.visible).toBe(false);
        expect(Object.is(bannerById.get(), removedSnapshot)).toBe(true);
        unsubPath();
        unsubId();
        engine.dispose();
    });
});
