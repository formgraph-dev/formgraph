import { compileSchema, type FormSchema } from "@formgraph/schema";
import type { Component } from "svelte";
import { describe, expect, it } from "vitest";

import {
    and,
    defineRenderers,
    hasExt,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
} from "./registry.svelte.js";

const DummyA = (() => {}) as unknown as Component;
const DummyB = (() => {}) as unknown as Component;
const DummyFallback = (() => {}) as unknown as Component;

const SCHEMA: FormSchema = {
    schemaVersion: "1.0",
    formId: "registry-spec",
    structure: [
        {
            id: "name",
            kind: "field",
            fieldType: "text",
            label: "Name",
            ui: { variant: "x-outlined" },
        },
        {
            id: "secret",
            kind: "field",
            fieldType: "x-secret",
            label: "Secret",
            "x-acme": true,
        },
        {
            id: "profile",
            kind: "group",
            label: "Profile",
            children: [
                {
                    id: "age",
                    kind: "field",
                    fieldType: "number",
                    label: "Age",
                },
            ],
        },
    ],
};

function mustCompile(schema: FormSchema) {
    const res = compileSchema(schema);
    if (!res.ok) {
        throw new Error(`compile failed: ${JSON.stringify(res.diagnostics)}`);
    }
    return res.schema;
}

describe("@formgraph/svelte defineRenderers", () => {
    it("resolves exact fieldType, variant, custom tester rank, and fallback", () => {
        const compiled = mustCompile(SCHEMA);
        const reg = defineRenderers({
            field: {
                text: DummyA,
                "text:x-outlined": DummyB,
            },
            fallback: DummyFallback,
        });

        const nameNode = [...compiled.nodes.values()].find(
            (n) => n.node.id === "name",
        )!;
        const ageNode = [...compiled.nodes.values()].find(
            (n) => n.node.id === "age",
        )!;
        const secretNode = [...compiled.nodes.values()].find(
            (n) => n.node.id === "secret",
        )!;

        expect(reg.resolve(nameNode).component).toBe(DummyB);
        expect(reg.resolve(ageNode).isFallback).toBe(true);
        expect(reg.resolve(ageNode).component).toBe(DummyFallback);

        reg.register(
            DummyA,
            rankWith(20, and(isFieldType("x-secret"), hasExt("x-acme", true))),
        );
        expect(reg.resolve(secretNode).component).toBe(DummyA);
        expect(reg.resolve(secretNode).isFallback).toBe(false);
    });

    it("supports extend() without mutating base and reports missing() nodes", () => {
        const compiled = mustCompile(SCHEMA);
        const base = defineRenderers({
            field: { text: DummyA },
        });
        const extended = base.extend({
            field: { number: DummyB },
        });

        const ageNode = [...compiled.nodes.values()].find(
            (n) => n.node.id === "age",
        )!;
        expect(base.resolve(ageNode).component).toBeNull();
        expect(extended.resolve(ageNode).component).toBe(DummyB);

        const missing = extended.missing(compiled);
        expect(
            missing.some((m) => m.paths.some((p) => p.endsWith("secret"))),
        ).toBe(true);
        expect(
            missing.some((m) => m.paths.some((p) => p.endsWith("age"))),
        ).toBe(false);
    });

    it("supports predicate combinators hasVariant and isKind", () => {
        const compiled = mustCompile(SCHEMA);
        const reg = defineRenderers({});
        reg.register(
            DummyB,
            rankWith(15, and(isKind("field"), hasVariant("x-outlined"))),
        );
        const nameNode = [...compiled.nodes.values()].find(
            (n) => n.node.id === "name",
        )!;
        expect(reg.resolve(nameNode).component).toBe(DummyB);
    });
});
