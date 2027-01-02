import {
    createDefaultCatalog,
    type BuilderNodeTemplate,
} from "@formgraph/builder-core";
import type { Node } from "@formgraph/schema";
import { Box, Layers, Sparkles, Star } from "lucide";
import { describe, expect, it } from "vitest";

import {
    groupCatalogTemplates,
    resolveNodeIcon,
    resolveTemplateIcon,
    type BuilderTemplateUiMeta,
} from "./templatePresentation";

describe("templatePresentation", () => {
    it("groups default catalog templates into Fields and Layout & Structure", () => {
        const groups = groupCatalogTemplates(createDefaultCatalog().templates);
        expect(groups.map((g) => g.label)).toEqual([
            "Fields",
            "Layout & Structure",
        ]);
        expect(groups[0]!.templates.map((t) => t.kind)).toContain("text");
        expect(groups[1]!.templates.map((t) => t.kind)).toEqual(
            expect.arrayContaining(["group", "step", "array", "content"]),
        );
    });

    it("resolves custom meta icon overrides and falls back cleanly for unknown kinds", () => {
        const withMeta: BuilderNodeTemplate<string, BuilderTemplateUiMeta> = {
            kind: "x-rating",
            label: "Rating",
            category: "plugin",
            meta: { icon: Star, categoryLabel: "Custom Fields" },
            create: () =>
                ({
                    kind: "field",
                    id: "rating",
                    fieldType: "number",
                }) as unknown as Node,
        };
        const withoutMeta: BuilderNodeTemplate = {
            kind: "x-unknown",
            label: "Unknown",
            create: () =>
                ({
                    kind: "field",
                    id: "u",
                    fieldType: "text",
                }) as unknown as Node,
        };

        expect(resolveTemplateIcon(withMeta)).toBe(Star);
        expect(resolveTemplateIcon(withoutMeta)).toBe(Box);

        const groups = groupCatalogTemplates([withMeta]);
        expect(groups[0]?.label).toBe("Custom Fields");
    });

    it("resolves node icons for wizard steps and dynamic-group nodes", () => {
        const stepNode = {
            kind: "group",
            id: "s1",
            pluginOptions: { "wizard@1": { step: true } },
            nodes: [],
        } as unknown as Node;
        const dynGroup = {
            kind: "dynamic-group",
            id: "dg1",
            nodes: [],
        } as unknown as Node;

        expect(resolveNodeIcon(stepNode)).toBe(Layers);
        expect(resolveNodeIcon(dynGroup)).toBe(Sparkles);
    });
});
