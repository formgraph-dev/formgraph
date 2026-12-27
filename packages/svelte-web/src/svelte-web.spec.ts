import { compileSchema, type FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    ArrayRenderer,
    BooleanFieldRenderer,
    ChoiceFieldRenderer,
    ContentRenderer,
    createSvelteWebFormEngine,
    DateFieldRenderer,
    DynamicGroupRenderer,
    GroupRenderer,
    NumberFieldRenderer,
    referenceRenderers,
    TextFieldRenderer,
} from "./index.js";

const fullSchema: FormSchema = {
    schemaVersion: "1.0",
    formId: "svelte-web-unit",
    structure: [
        { id: "title", kind: "field", fieldType: "text", label: "Title" },
        { id: "age", kind: "field", fieldType: "number", label: "Age" },
        {
            id: "agree",
            kind: "field",
            fieldType: "boolean",
            label: "Agree",
        },
        {
            id: "role",
            kind: "field",
            fieldType: "choice",
            label: "Role",
            options: {
                source: "static",
                items: [{ value: "dev", label: "Developer" }],
            },
        },
        { id: "dob", kind: "field", fieldType: "date-time", label: "DOB" },
        {
            id: "info",
            kind: "content",
            label: "Heading",
            ui: { variant: "heading" },
        },
        {
            id: "profile",
            kind: "group",
            label: "Profile",
            children: [
                {
                    id: "bio",
                    kind: "field",
                    fieldType: "text",
                    label: "Bio",
                },
            ],
        },
        {
            id: "items",
            kind: "array",
            label: "Items",
            item: {
                id: "item",
                kind: "field",
                fieldType: "text",
                label: "Item",
            },
        },
        {
            id: "extra",
            kind: "dynamic-group",
            label: "Extra",
            discriminator: "/title",
            schemaSourceId: "extra-source",
        },
    ],
};

describe("@formgraph/svelte-web referenceRenderers", () => {
    it("resolves every built-in node kind and fieldType", () => {
        const result = compileSchema(fullSchema);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const compiled = result.schema;
        const byId = (id: string) =>
            [...compiled.nodes.values()].find((n) => n.node.id === id)!;

        expect(referenceRenderers.resolve(byId("title")).component).toBe(
            TextFieldRenderer,
        );
        expect(referenceRenderers.resolve(byId("age")).component).toBe(
            NumberFieldRenderer,
        );
        expect(referenceRenderers.resolve(byId("agree")).component).toBe(
            BooleanFieldRenderer,
        );
        expect(referenceRenderers.resolve(byId("role")).component).toBe(
            ChoiceFieldRenderer,
        );
        expect(referenceRenderers.resolve(byId("dob")).component).toBe(
            DateFieldRenderer,
        );
        expect(referenceRenderers.resolve(byId("info")).component).toBe(
            ContentRenderer,
        );
        expect(referenceRenderers.resolve(byId("profile")).component).toBe(
            GroupRenderer,
        );
        expect(referenceRenderers.resolve(byId("items")).component).toBe(
            ArrayRenderer,
        );
        expect(referenceRenderers.resolve(byId("extra")).component).toBe(
            DynamicGroupRenderer,
        );
    });

    it("creates a web-configured engine with createSvelteWebFormEngine", () => {
        const engine = createSvelteWebFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "svelte-web-unit",
                structure: [
                    {
                        id: "title",
                        kind: "field",
                        fieldType: "text",
                        label: "Title",
                    },
                ],
            },
            idPrefix: "svunit",
            values: { title: "Hello" },
        });
        expect(engine.field("title").get().value).toBe("Hello");
        expect(engine.field("title").ids.input).toContain("svunit");
    });
});
