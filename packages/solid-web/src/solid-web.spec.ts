import { createRegistry } from "@formgraph/engine";
import { compileSchema, type FormSchema } from "@formgraph/schema";
import { describe, expect, test } from "vitest";

import {
    ArrayRenderer,
    BooleanFieldRenderer,
    ChoiceFieldRenderer,
    ContentRenderer,
    createSolidWebFormEngine,
    DateFieldRenderer,
    DynamicGroupRenderer,
    GroupRenderer,
    NumberFieldRenderer,
    referenceRenderers,
    TextFieldRenderer,
} from "./index.js";

function compile(schema: FormSchema) {
    const res = compileSchema(schema);
    if (!res.ok) {
        throw new Error(res.diagnostics.map((d) => d.message).join(", "));
    }
    return res.schema;
}

const SCHEMA: FormSchema = {
    formId: "solid-web-unit",
    schemaVersion: "1.0",
    structure: [
        { id: "name", kind: "field", fieldType: "text", label: "Name" },
        { id: "age", kind: "field", fieldType: "number", label: "Age" },
        { id: "agree", kind: "field", fieldType: "boolean", label: "Agree" },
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
        {
            id: "tags",
            kind: "field",
            fieldType: "multi-choice",
            label: "Tags",
            options: {
                source: "static",
                items: [{ value: "ts", label: "TypeScript" }],
            },
        },
        {
            id: "when",
            kind: "field",
            fieldType: "date-time",
            label: "When",
        },
        {
            id: "profile",
            kind: "group",
            children: [{ id: "bio", kind: "field", fieldType: "text" }],
        },
        {
            id: "items",
            kind: "array",
            item: {
                id: "item",
                kind: "group",
                children: [{ id: "label", kind: "field", fieldType: "text" }],
            },
        },
        {
            id: "extra",
            kind: "dynamic-group",
            dataScope: true,
            discriminator: "/role",
            schemaSourceId: "loadExtra",
        },
        {
            id: "banner",
            kind: "content",
            label: "Banner",
        },
    ],
};

describe("@formgraph/solid-web", () => {
    test("referenceRenderers resolves every built-in node kind and fieldType", () => {
        const compiled = compile(SCHEMA);
        const resolve = (id: string) => {
            const node = [...compiled.nodes.values()].find(
                (n) => n.node.id === id,
            )!;
            return referenceRenderers.resolve(node, { platform: "web" })
                .component;
        };

        expect(resolve("name")).toBe(TextFieldRenderer);
        expect(resolve("age")).toBe(NumberFieldRenderer);
        expect(resolve("agree")).toBe(BooleanFieldRenderer);
        expect(resolve("role")).toBe(ChoiceFieldRenderer);
        expect(resolve("tags")).toBe(ChoiceFieldRenderer);
        expect(resolve("when")).toBe(DateFieldRenderer);
        expect(resolve("profile")).toBe(GroupRenderer);
        expect(resolve("items")).toBe(ArrayRenderer);
        expect(resolve("extra")).toBe(DynamicGroupRenderer);
        expect(resolve("banner")).toBe(ContentRenderer);
    });

    test("createSolidWebFormEngine constructs a working engine", () => {
        const registry = createRegistry().schemaSource("loadExtra", () => []);
        const engine = createSolidWebFormEngine({
            schema: SCHEMA,
            registry,
            values: { name: "Ada" },
        });
        expect(engine.field("name").get().value).toBe("Ada");
    });
});
