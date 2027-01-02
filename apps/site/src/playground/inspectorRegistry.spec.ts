import type { Node } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { createInspectorRegistry } from "./inspectorRegistry";
import {
    BUILTIN_INSPECTOR_MATCHERS,
    FIRST_PARTY_PLUGIN_MATCHERS,
    withWizardStepFlag,
} from "./pluginHelpers";

const stubRender = () => null;

describe("inspectorRegistry", () => {
    it("resolves the highest-priority matching node inspector and falls back to null when none match", () => {
        const registry = createInspectorRegistry({
            nodeInspectors: [
                {
                    id: "field-default",
                    match: (n) => n.kind === "field",
                    priority: 0,
                    render: stubRender,
                },
                {
                    id: "field-custom",
                    match: (n) =>
                        n.kind === "field" &&
                        (n as { fieldType?: string }).fieldType === "x-rating",
                    priority: 10,
                    render: stubRender,
                },
            ],
        });

        const textField = {
            kind: "field",
            id: "a",
            fieldType: "text",
        } as unknown as Node;
        const ratingField = {
            kind: "field",
            id: "r",
            fieldType: "x-rating",
        } as unknown as Node;
        const dynGroup = {
            kind: "dynamic-group",
            id: "dg",
            nodes: [],
        } as unknown as Node;

        expect(registry.resolveNodeInspector(textField)?.id).toBe(
            "field-default",
        );
        expect(registry.resolveNodeInspector(ratingField)?.id).toBe(
            "field-custom",
        );
        expect(registry.resolveNodeInspector(dynGroup)).toBeNull();
    });

    it("sorts matching sections by order and lets withEntries override by id", () => {
        const base = createInspectorRegistry({
            sections: [
                { id: "b", match: () => true, order: 20, render: stubRender },
                { id: "a", match: () => true, order: 10, render: stubRender },
            ],
        });
        const extended = base.withEntries({
            sections: [
                { id: "b", match: () => true, order: 5, render: stubRender },
                {
                    id: "group-only",
                    match: (n) => n.kind === "group",
                    order: 15,
                    render: stubRender,
                },
            ],
        });

        const groupNode = {
            kind: "group",
            id: "g",
            nodes: [],
        } as unknown as Node;
        const fieldNode = {
            kind: "field",
            id: "f",
            fieldType: "text",
        } as unknown as Node;

        expect(extended.resolveSections(groupNode).map((s) => s.id)).toEqual([
            "b",
            "a",
            "group-only",
        ]);
        expect(extended.resolveSections(fieldNode).map((s) => s.id)).toEqual([
            "b",
            "a",
        ]);
    });

    it("wires first-party plugin matchers, preserves other pluginOptions, and falls back for dynamic-group and x-* fields", () => {
        const registry = createInspectorRegistry({
            nodeInspectors: [
                {
                    id: "builtin-field",
                    match: BUILTIN_INSPECTOR_MATCHERS.field,
                    render: stubRender,
                },
                {
                    id: "builtin-group",
                    match: BUILTIN_INSPECTOR_MATCHERS.group,
                    render: stubRender,
                },
                {
                    id: "builtin-content",
                    match: BUILTIN_INSPECTOR_MATCHERS.content,
                    render: stubRender,
                },
                {
                    id: "builtin-array",
                    match: BUILTIN_INSPECTOR_MATCHERS.array,
                    render: stubRender,
                },
            ],
            sections: [
                {
                    id: "plugin-wizard-step",
                    match: FIRST_PARTY_PLUGIN_MATCHERS.wizardStep,
                    order: 20,
                    render: stubRender,
                },
                {
                    id: "plugin-draft-rows",
                    match: FIRST_PARTY_PLUGIN_MATCHERS.draftRows,
                    order: 20,
                    render: stubRender,
                },
            ],
        });

        const groupNode = {
            kind: "group",
            id: "g1",
            pluginOptions: { "custom@1": { keep: true } },
            nodes: [],
        } as unknown as Node;
        const arrayNode = {
            kind: "array",
            id: "a1",
            item: { kind: "group", id: "row", nodes: [] },
        } as unknown as Node;
        const xField = {
            kind: "field",
            id: "r1",
            fieldType: "x-rating",
        } as unknown as Node;
        const dynGroup = {
            kind: "dynamic-group",
            id: "dg1",
            nodes: [],
        } as unknown as Node;

        expect(registry.resolveNodeInspector(groupNode)?.id).toBe(
            "builtin-group",
        );
        expect(registry.resolveSections(groupNode).map((s) => s.id)).toContain(
            "plugin-wizard-step",
        );
        expect(registry.resolveSections(arrayNode).map((s) => s.id)).toContain(
            "plugin-draft-rows",
        );
        expect(registry.resolveNodeInspector(xField)).toBeNull();
        expect(registry.resolveNodeInspector(dynGroup)).toBeNull();

        const enabled = withWizardStepFlag(groupNode, true) as unknown as {
            pluginOptions?: Record<string, unknown>;
        };
        expect(enabled.pluginOptions).toEqual({
            "custom@1": { keep: true },
            "wizard@1": { step: true },
        });
        const disabled = withWizardStepFlag(
            enabled as unknown as Node,
            false,
        ) as unknown as { pluginOptions?: Record<string, unknown> };
        expect(disabled.pluginOptions).toEqual({
            "custom@1": { keep: true },
        });
    });
});
