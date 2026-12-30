import { createFormEngine, type FormEngine } from "@formgraph/engine";
import type { EvalScope, FormSchema } from "@formgraph/schema";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { FormProvider } from "../context.js";
import { FormRenderer } from "../FormRenderer.js";
import {
    useFormArray,
    useFormContent,
    useFormField,
    useFormState,
    useTracked,
} from "../hooks.js";
import {
    defineRenderers,
    type ArrayRendererProps,
    type ContentRendererProps,
    type FallbackRendererProps,
    type FieldRendererProps,
} from "../registry.js";

const schema: FormSchema = {
    schemaVersion: "1.0",
    formId: "headless-react",
    nodes: [
        {
            kind: "field",
            id: "alpha",
            fieldType: "text",
            label: "Alpha",
        },
        {
            kind: "field",
            id: "custom",
            fieldType: "x-unknown",
            label: "Custom",
        },
    ],
};

function TextStub({ controller }: FieldRendererProps<string>) {
    const { state } = useFormField<string>(controller);
    return createElement(
        "x-text",
        { "data-id": controller.ids.input },
        `${state.label}:${state.value ?? ""}`,
    );
}

function CustomFallback({ node }: FallbackRendererProps) {
    return createElement("x-fallback", null, node.id);
}

describe("@formgraph/react platform-agnostic integration", () => {
    test("renders custom renderers and custom fallback with zero DOM assumptions", () => {
        const engine = createFormEngine({ schema, server: true });
        engine.field("alpha").set("hello");

        const warnings: Array<{ code: string; path: string }> = [];
        const renderers = defineRenderers({
            field: { text: TextStub },
        });

        const html = renderToStaticMarkup(
            createElement(
                FormProvider,
                { engine },
                createElement(FormRenderer, {
                    renderers,
                    fallback: CustomFallback,
                    platform: "native",
                    onWarning: (code, path) => warnings.push({ code, path }),
                }),
            ),
        );

        expect(html).toContain("Alpha:hello");
        expect(html).toContain("<x-fallback>custom</x-fallback>");
        expect(warnings).toEqual([{ code: "W_NO_RENDERER", path: "custom" }]);
        engine.dispose();
    });

    test("supports useFormState and useTracked during server rendering", () => {
        const engine = createFormEngine({ schema, server: true });
        engine.field("alpha").set("tracked-val");

        function Probe() {
            const form = useFormState();
            const val = useTracked(() => engine.field("alpha").get().value);
            return createElement(
                "x-probe",
                null,
                `${String(form.dirty)}:${typeof val === "string" ? val : ""}`,
            );
        }

        const html = renderToStaticMarkup(
            createElement(FormProvider, { engine }, createElement(Probe)),
        );
        expect(html).toContain("true:tracked-val");
        engine.dispose();
    });

    test("keys static-array content state independently per array row and protects static IDs from graft collisions", async () => {
        const arrayContentSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "row-content",
            nodes: [
                {
                    kind: "field",
                    id: "trigger",
                    fieldType: "text",
                },
                {
                    kind: "content",
                    id: "intro",
                    label: "Static intro",
                },
                {
                    kind: "dynamic-group",
                    id: "extra",
                    dataScope: true,
                    schemaSourceId: "graftSrc",
                    discriminator: "/trigger",
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: [
                            { kind: "field", id: "show", fieldType: "boolean" },
                            {
                                kind: "content",
                                id: "note",
                                label: "Row note",
                                conditions: {
                                    visible: {
                                        lang: "test-row-show",
                                        expr: true,
                                    },
                                },
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema: arrayContentSchema,
            values: {
                trigger: "v1",
                items: [{ show: true }, { show: false }],
            },
            registry: {
                evaluators: new Map([
                    [
                        "test-row-show",
                        {
                            id: "test-row-show",
                            collectDeps: () => ["./show"],
                            compile: () => (scope: EvalScope) =>
                                typeof scope.row === "object" &&
                                scope.row !== null &&
                                !Array.isArray(scope.row) &&
                                scope.row.show === true,
                        },
                    ],
                ]),
                schemaSources: new Map([
                    [
                        "graftSrc",
                        async () => [
                            {
                                kind: "content" as const,
                                id: "intro",
                                label: "Grafted intro",
                            },
                        ],
                    ],
                ]),
            },
        }) as unknown as FormEngine;

        await engine.ready;

        // Fresh bare-ID lookup for static "intro" must still resolve the static node.
        expect(engine.content("intro").get().label).toBe("Static intro");
        // Grafted content remains reachable by its unique schemaPath.
        const graftedPath = engine.dynamicGroup("extra").state.get()
            .rootChildPaths[0]!;
        expect(engine.content(graftedPath).get().label).toBe("Grafted intro");

        function RowArray({ controller, renderRow }: ArrayRendererProps) {
            const { state } = useFormArray(controller);
            return createElement(
                "x-array",
                null,
                state.rows.map((r) =>
                    createElement(
                        "x-row",
                        { key: r.key, "data-row": String(r.index) },
                        renderRow(r.index),
                    ),
                ),
            );
        }

        function NoteContent({ controller }: ContentRendererProps) {
            const { state } = useFormContent(controller);
            return createElement("x-note", null, state.label);
        }

        const renderers = defineRenderers({
            array: { default: RowArray },
            content: { default: NoteContent },
        });

        const html = renderToStaticMarkup(
            createElement(
                FormProvider,
                { engine },
                createElement(FormRenderer, { renderers }),
            ),
        );
        // Row 0 has show=true -> note visible; Row 1 has show=false -> note hidden.
        expect(html).toContain(
            '<x-row data-row="0"><x-note>Row note</x-note></x-row>',
        );
        expect(html).toContain('<x-row data-row="1"></x-row>');

        // Removing row 0 must invalidate the row-scoped content snapshot at items[0].
        const noteSp = engine.content("note").schemaPath;
        expect(engine.content(noteSp, "items[0]").get().visible).toBe(true);
        engine.array("items").remove(0);
        expect(engine.content(noteSp, "items[0]").get().visible).toBe(false);
        engine.dispose();
    });
});
