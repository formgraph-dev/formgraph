import {
    compileSchema,
    type FormSchema,
    type SchemaPath,
} from "@formgraph/schema";
import { describe, expect, test } from "vitest";

import {
    defineRenderers,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
} from "./registry.js";

function compile(schema: FormSchema) {
    const res = compileSchema(schema);
    if (!res.ok) {
        throw new Error(res.diagnostics.map((d) => d.message).join(", "));
    }
    return res.schema;
}

const SCHEMA: FormSchema = {
    formId: "solid-reg-test",
    schemaVersion: "1.0",
    structure: [
        {
            id: "name",
            kind: "field",
            fieldType: "text",
            label: "Name",
        },
        {
            id: "rating",
            kind: "field",
            fieldType: "number",
            ui: { variant: "x-stars" },
        },
        {
            id: "bio",
            kind: "group",
            children: [{ id: "city", kind: "field", fieldType: "text" }],
        },
    ],
};

describe("@formgraph/solid defineRenderers", () => {
    test("resolves field renderers by fieldType and prefers higher-ranked custom testers", () => {
        const compiled = compile(SCHEMA);
        const TextComp = () => null;
        const NumComp = () => null;
        const StarComp = () => null;

        const registry = defineRenderers({
            field: {
                text: TextComp,
                number: NumComp,
            },
        });
        registry.register(StarComp, rankWith(10, hasVariant("x-stars")));

        const nameNode = compiled.nodes.get("name" as SchemaPath)!;
        const ratingNode = compiled.nodes.get("rating" as SchemaPath)!;

        expect(registry.resolve(nameNode, { platform: "web" }).component).toBe(
            TextComp,
        );
        expect(
            registry.resolve(ratingNode, { platform: "web" }).component,
        ).toBe(StarComp);
    });

    test("supports extend() without mutating the base registry", () => {
        const compiled = compile(SCHEMA);
        const BaseComp = () => null;
        const OverrideComp = () => null;

        const base = defineRenderers({
            field: { text: BaseComp },
        });
        const extended = base.extend({});
        extended.register(OverrideComp, rankWith(5, isFieldType("text")));

        const nameNode = compiled.nodes.get("name" as SchemaPath)!;
        expect(base.resolve(nameNode, { platform: "web" }).component).toBe(
            BaseComp,
        );
        expect(extended.resolve(nameNode, { platform: "web" }).component).toBe(
            OverrideComp,
        );
    });

    test("marks unresolved nodes with isFallback=true", () => {
        const compiled = compile(SCHEMA);
        const empty = defineRenderers({});
        const resolved = empty.resolve(
            compiled.nodes.get("name" as SchemaPath)!,
            { platform: "web" },
        );
        expect(resolved.isFallback).toBe(true);
        expect(resolved.component).toBeNull();
    });

    test("supports isKind predicate", () => {
        const compiled = compile(SCHEMA);
        const GroupComp = () => null;
        const registry = defineRenderers({});
        registry.register(GroupComp, rankWith(1, isKind("group")));

        const bioNode = [...compiled.nodes.values()].find(
            (n) => n.kind === "group",
        )!;
        expect(registry.resolve(bioNode, { platform: "web" }).component).toBe(
            GroupComp,
        );
    });
});
