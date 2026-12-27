import { createFormEngine } from "@formgraph/engine";
import type { FormSchema } from "@formgraph/schema";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { FormProvider } from "../context.js";
import { FormRenderer } from "../FormRenderer.js";
import { useField, useForm, useTracked } from "../hooks.js";
import {
    defineRenderers,
    type FallbackRendererProps,
    type FieldRendererProps,
} from "../registry.js";

const schema: FormSchema = {
    schemaVersion: "1.0",
    formId: "headless-react",
    structure: [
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
    const { state } = useField<string>(controller);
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

    test("supports useForm and useTracked during server rendering", () => {
        const engine = createFormEngine({ schema, server: true });
        engine.field("alpha").set("tracked-val");

        function Probe() {
            const form = useForm();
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
});
