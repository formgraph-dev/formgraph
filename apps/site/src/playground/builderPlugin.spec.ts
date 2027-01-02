import type { Node } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { composeBuilderPlugins, type BuilderPlugin } from "./builderPlugin";
import { createInspectorRegistry } from "./inspectorRegistry";

describe("composeBuilderPlugins", () => {
    it("bundles custom templates, node inspectors, and sections in one call", () => {
        const ratingPlugin: BuilderPlugin = {
            id: "rating@1",
            templates: [
                {
                    kind: "x-rating",
                    label: "Star Rating",
                    description: "1–5 star selector",
                    category: "plugin",
                    create: ({ existingIds }) =>
                        ({
                            kind: "field",
                            id: existingIds.includes("rating")
                                ? "rating2"
                                : "rating",
                            fieldType: "x-rating",
                            label: "Rating",
                        }) as unknown as Node,
                },
            ],
            nodeInspectors: [
                {
                    id: "rating-inspector",
                    match: (node) =>
                        node.kind === "field" &&
                        (node as { fieldType?: string }).fieldType ===
                            "x-rating",
                    priority: 10,
                    render: () => null,
                },
            ],
            sections: [
                {
                    id: "rating-scale",
                    match: (node) =>
                        node.kind === "field" &&
                        (node as { fieldType?: string }).fieldType ===
                            "x-rating",
                    order: 20,
                    render: () => null,
                },
            ],
        };

        const baseInspectorRegistry = createInspectorRegistry({
            nodeInspectors: [
                {
                    id: "builtin-field",
                    match: (n) => n.kind === "field",
                    priority: 0,
                    render: () => null,
                },
            ],
            sections: [
                {
                    id: "builtin-conditions",
                    match: () => true,
                    order: 30,
                    render: () => null,
                },
            ],
        });

        const { catalog, inspectorRegistry } = composeBuilderPlugins({
            baseInspectorRegistry,
            plugins: [ratingPlugin],
        });

        expect(catalog.get("x-rating")?.label).toBe("Star Rating");

        const ratingNode = catalog
            .get("x-rating")!
            .create({ existingIds: [], parentPath: [] });
        expect(inspectorRegistry.resolveNodeInspector(ratingNode)?.id).toBe(
            "rating-inspector",
        );
        expect(
            inspectorRegistry.resolveSections(ratingNode).map((s) => s.id),
        ).toEqual(["rating-scale", "builtin-conditions"]);
    });

    it("overrides an existing section by id rather than duplicating it", () => {
        const baseInspectorRegistry = createInspectorRegistry({
            sections: [
                {
                    id: "builtin-conditions",
                    match: () => true,
                    order: 30,
                    render: () => null,
                },
            ],
        });

        const overridePlugin: BuilderPlugin = {
            id: "custom-conditions@1",
            sections: [
                {
                    id: "builtin-conditions",
                    match: () => true,
                    order: 5,
                    render: () => null,
                },
            ],
        };

        const { inspectorRegistry } = composeBuilderPlugins({
            baseInspectorRegistry,
            plugins: [overridePlugin],
        });

        const node = {
            kind: "field",
            id: "a",
            fieldType: "text",
        } as unknown as Node;
        const resolved = inspectorRegistry.resolveSections(node);
        expect(resolved).toHaveLength(1);
        expect(resolved[0]?.order).toBe(5);
    });
});
