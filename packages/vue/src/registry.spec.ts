import {
    compileSchema,
    type FormSchema,
    type SchemaPath,
} from "@formgraph/schema";
import { describe, expect, test } from "vitest";
import { computed, defineComponent, h } from "vue";

import {
    and,
    defineRenderers,
    hasExt,
    hasPluginOption,
    hasVariant,
    isField,
    isFieldType,
    isKind,
    not,
    or,
    rankWith,
} from "./registry.js";

const DummyA = defineComponent({ name: "DummyA", setup: () => () => h("div") });
const DummyB = defineComponent({ name: "DummyB", setup: () => () => h("div") });
const DummyC = defineComponent({ name: "DummyC", setup: () => () => h("div") });
const DummyFallback = defineComponent({
    name: "DummyFallback",
    setup: () => () => h("div"),
});

function compile(schema: FormSchema) {
    const result = compileSchema(schema, { onMissingPlugin: "warning" });
    if (!result.ok) {
        throw new Error(
            `Schema compile failed: ${result.diagnostics.map((d) => d.message).join(", ")}`,
        );
    }
    return result.schema;
}

describe("@formgraph/vue renderer registry", () => {
    test("resolves fieldType:variant over fieldType and custom ranked testers over defaults", () => {
        const compiled = compile({
            schemaVersion: "1.0",
            formId: "reg-test",
            nodes: [
                {
                    kind: "field",
                    id: "country",
                    fieldType: "choice",
                    ui: { variant: "radio" },
                    "x-widget": "flag-select",
                    options: {
                        source: "static",
                        items: [{ value: "us", label: "US" }],
                    },
                },
                {
                    kind: "field",
                    id: "plain",
                    fieldType: "text",
                },
            ],
        });

        const reg = defineRenderers({
            field: {
                choice: DummyA,
                "choice:radio": DummyB,
                text: DummyA,
            },
            fallback: { field: DummyFallback },
        });

        const countryNode = compiled.nodes.get("country" as SchemaPath)!;
        expect(reg.resolve(countryNode, { platform: "web" }).component).toBe(
            DummyB,
        );

        reg.register(
            DummyC,
            rankWith(
                50,
                and(
                    isFieldType("choice"),
                    hasVariant("radio"),
                    hasExt("x-widget", "flag-select"),
                ),
            ),
        );
        expect(reg.resolve(countryNode, { platform: "web" }).component).toBe(
            DummyC,
        );

        const plainNode = compiled.nodes.get("plain" as SchemaPath)!;
        expect(
            isField(plainNode, "text") &&
                not(hasVariant("textarea"))(plainNode, { platform: "web" }) &&
                or(isKind("field"), isKind("group"))(plainNode, {
                    platform: "web",
                }),
        ).toBe(true);
    });

    test("hasPluginOption group renderer outranks default group renderer", () => {
        const compiled = compile({
            schemaVersion: "1.0",
            formId: "wizard-test",
            nodes: [
                {
                    kind: "group",
                    id: "s1",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [{ kind: "field", id: "a", fieldType: "text" }],
                },
            ],
        });

        const reg = defineRenderers({
            group: {
                default: DummyB,
            },
        }).register(
            DummyA,
            rankWith(11, and(isKind("group"), hasPluginOption("wizard@1"))),
        );

        const stepNode = [...compiled.nodes.values()].find(
            (n) => n.node.id === "s1",
        )!;
        expect(reg.resolve(stepNode, { platform: "web" }).component).toBe(
            DummyA,
        );
    });

    test("reports missing field types via missing()", () => {
        const compiled = compile({
            schemaVersion: "1.0",
            formId: "missing-test",
            nodes: [
                { kind: "field", id: "a", fieldType: "text" },
                { kind: "field", id: "b", fieldType: "x-signature" },
            ],
        });

        const reg = defineRenderers({
            field: { text: DummyA },
        });

        const missing = reg.missing(compiled, "web");
        expect(missing).toEqual([{ fieldType: "x-signature", paths: ["b"] }]);
    });

    test("invalidates Vue computed resolve() when register() mutates the registry in place", () => {
        const compiled = compile({
            schemaVersion: "1.0",
            formId: "reactive-reg-test",
            nodes: [{ kind: "field", id: "a", fieldType: "text" }],
        });
        const node = compiled.nodes.get("a" as SchemaPath)!;
        const reg = defineRenderers({ field: { text: DummyA } });
        const resolved = computed(() => reg.resolve(node, { platform: "web" }));

        expect(resolved.value.component).toBe(DummyA);

        reg.register(DummyB, rankWith(50, isFieldType("text")));
        expect(resolved.value.component).toBe(DummyB);

        const extended = reg.extend({});
        const extendedResolved = computed(() =>
            extended.resolve(node, { platform: "web" }),
        );
        expect(extendedResolved.value.component).toBe(DummyB);

        extended.register(DummyC, rankWith(100, isFieldType("text")));
        expect(extendedResolved.value.component).toBe(DummyC);
        expect(resolved.value.component).toBe(DummyB);
    });
});
