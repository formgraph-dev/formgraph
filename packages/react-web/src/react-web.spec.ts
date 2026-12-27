import type { FormSchema } from "@formgraph/schema";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
    createReactFormEngine,
    createReactWebFormEngine,
    createWebFocusDriver,
    FormProvider,
    FormRenderer,
    referenceRenderers,
} from "./index.js";

describe("@formgraph/react-web", () => {
    it("re-exports @formgraph/react and shadows wrapped web helpers", async () => {
        expect(createReactFormEngine).toBe(createReactWebFormEngine);

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "ssr-web",
            structure: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    label: "Email",
                    validations: [{ type: "required" }],
                },
            ],
        };
        const engine = createReactFormEngine({ schema });
        const html = renderToStaticMarkup(
            createElement(
                FormProvider,
                { engine },
                createElement(FormRenderer, { renderers: referenceRenderers }),
            ),
        );
        expect(html).toContain("<input");
        expect(html).toContain("Email");

        const focus = vi.fn<() => void>();
        const unreg = engine.field("email").registerElement({ focus });
        await engine.submit();
        expect(focus).toHaveBeenCalledTimes(1);
        unreg();

        expect(createWebFocusDriver().focus({ focus })).toBe(true);
        engine.dispose();
    });
});
