import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    applyDropOnContainer,
    applyDropOnNode,
    buildOutlineTree,
    collectContainerPaths,
    collectFieldDataPaths,
    computeContainerDropGeometry,
    countBuilderNodes,
    createDefaultCatalog,
    createDesignSchema,
    deleteNode,
    draftToNode,
    duplicateNodeAtPath,
    fieldDraftToNode,
    findNodeAtPath,
    getNodeMoveCapabilities,
    insertNode,
    moveNode,
    nodeToDraft,
    nodeToFieldDraft,
    patchLayoutDraftSpan,
    patchLayoutDraftStart,
    reorderNode,
    resizeNodeSpan,
    resolveLayoutDraftSpan,
    resolveLayoutDraftStart,
    swapNodes,
    updateFormMetadata,
    updateNodeAtPath,
    validateBuilderSchema,
} from "./index";

function baseSchema(): FormSchema {
    return {
        specVersion: "0.1",
        formId: "contact",
        title: "Contact",
        "x-custom-root": { keep: true },
        nodes: [
            {
                kind: "field",
                id: "firstName",
                fieldType: "text",
                label: "First Name",
                "x-meta": "preserve-me",
                layout: { span: 6 },
            },
            {
                kind: "field",
                id: "lastName",
                fieldType: "text",
                label: "Last Name",
                layout: { span: 6 },
            },
            {
                kind: "group",
                id: "address",
                label: "Address",
                nodes: [
                    {
                        kind: "field",
                        id: "city",
                        fieldType: "text",
                        label: "City",
                    },
                ],
            },
        ],
    } as unknown as FormSchema;
}

describe("tree operations", () => {
    it("inserts built-in and custom catalog nodes immutably and preserves unknown root keys", () => {
        const initial = baseSchema();
        const catalog = createDefaultCatalog([
            {
                kind: "rating",
                label: "Rating",
                create: ({ existingIds }) =>
                    ({
                        kind: "field",
                        id: existingIds.includes("rating")
                            ? "rating2"
                            : "rating",
                        fieldType: "number",
                        label: "Rating",
                        min: 1,
                        max: 5,
                    }) as unknown as FormSchema["nodes"][number],
            },
        ]);

        const res = insertNode(initial, [], "rating", { index: 1, catalog });
        expect(res).not.toBeNull();
        expect(res!.insertedPath).toEqual(["rating"]);
        expect(res!.schema.nodes.map((n) => n.id)).toEqual([
            "firstName",
            "rating",
            "lastName",
            "address",
        ]);
        // Original schema was not mutated
        expect(initial.nodes.map((n) => n.id)).toEqual([
            "firstName",
            "lastName",
            "address",
        ]);
        // Unknown root extension key preserved
        expect(
            (res!.schema as unknown as Record<string, unknown>)[
                "x-custom-root"
            ],
        ).toEqual({ keep: true });
    });

    it("deletes, duplicates, reorders, and updates nodes immutably", () => {
        const initial = baseSchema();
        const dup = duplicateNodeAtPath(initial, ["firstName"]);
        expect(dup).not.toBeNull();
        expect(dup!.duplicatedPath).toEqual(["firstNameCopy"]);
        expect(dup!.schema.nodes.length).toBe(4);

        const reordered = reorderNode(dup!.schema, [], "firstNameCopy", "up");
        expect(reordered!.schema.nodes[0]!.id).toBe("firstNameCopy");

        const updated = updateNodeAtPath(
            reordered!.schema,
            ["firstName"],
            (node) => ({ ...node, label: "Given Name" }),
        );
        expect(
            (
                findNodeAtPath(updated!.schema.nodes, ["firstName"])!
                    .node as unknown as Record<string, unknown>
            )["label"],
        ).toBe("Given Name");
        expect(
            (
                findNodeAtPath(updated!.schema.nodes, ["firstName"])!
                    .node as unknown as Record<string, unknown>
            )["x-meta"],
        ).toBe("preserve-me");

        const del = deleteNode(updated!.schema, ["firstNameCopy"]);
        expect(del!.schema.nodes.map((n) => n.id)).toEqual([
            "firstName",
            "lastName",
            "address",
        ]);
        expect(del!.nextSelectedPath).toEqual(["firstName"]);
    });

    it("handles transparent group swap collision resolution and layout swapping", () => {
        const schema = {
            specVersion: "0.1",
            formId: "swap-test",
            nodes: [
                {
                    kind: "group",
                    id: "g1",
                    nodes: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            layout: { span: 4 },
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "g2",
                    nodes: [
                        {
                            kind: "field",
                            id: "b",
                            fieldType: "text",
                            layout: { span: 8 },
                        },
                    ],
                },
            ],
        } as unknown as FormSchema;

        const swapped = swapNodes(schema, ["g1"], "a", ["g2"], "b");
        expect(swapped).not.toBeNull();
        expect(swapped!.activePath).toEqual(["g2", "a"]);
        const aInG2 = findNodeAtPath(swapped!.schema.nodes, ["g2", "a"])!;
        const bInG1 = findNodeAtPath(swapped!.schema.nodes, ["g1", "b"])!;
        expect(
            (aInG2.node as unknown as Record<string, unknown>)["layout"],
        ).toEqual({ span: 8 });
        expect(
            (bInG1.node as unknown as Record<string, unknown>)["layout"],
        ).toEqual({ span: 4 });
    });

    it("rejects moving a container into its own descendant", () => {
        const schema = baseSchema();
        expect(moveNode(schema, [], "address", ["address"], 0)).toBeNull();
    });

    it("resizes node spans and computes trailing space drop geometry", () => {
        const schema = baseSchema();
        const resized = resizeNodeSpan(schema, ["firstName"], 4);
        expect(resized).not.toBeNull();
        const geo = computeContainerDropGeometry(
            resized!.nodes as unknown as readonly {
                readonly id: string;
                readonly layout?: { span?: number };
            }[],
            { tracks: 12, breakpoint: "md" },
        );
        expect(geo.gridColumns).toBe(12);
        expect(geo.itemSpans.get("firstName")).toBe(4);
        expect(geo.trailingSpaces.length).toBeGreaterThan(0);

        const dropped = applyDropOnContainer(
            resized!,
            [],
            { kind: "palette", addKind: "number" },
            { afterNodeId: "lastName", maxSpan: 2, breakpoint: "md" },
        );
        expect(dropped).not.toBeNull();
        expect(dropped!.activePath).toEqual(["number1"]);
    });

    it("applies drop on node (before, after, swap)", () => {
        const schema = baseSchema();
        const before = applyDropOnNode(schema, [], "firstName", "before", {
            kind: "palette",
            addKind: "boolean",
        });
        expect(before!.schema.nodes[0]!.id).toBe("boolean1");

        const swapped = applyDropOnNode(
            before!.schema,
            [],
            "lastName",
            "swap",
            { kind: "node", parentPath: [], nodeId: "firstName" },
        );
        expect(swapped!.activePath).toEqual(["firstName"]);
    });

    it("strips runtime logic in createDesignSchema and preserves conditional paths", () => {
        const schema = {
            specVersion: "0.1",
            formId: "cond",
            rules: [],
            nodes: [
                {
                    kind: "field",
                    id: "secret",
                    fieldType: "text",
                    conditions: {
                        visible: { lang: "expr", expr: "true" },
                    },
                },
            ],
        } as unknown as FormSchema;

        const design = createDesignSchema(schema);
        expect(design.conditionalPaths.has("secret")).toBe(true);
        expect(
            (design.schema as unknown as Record<string, unknown>)["rules"],
        ).toBeUndefined();
    });

    it("round-trips drafts while preserving unknown x-* properties", () => {
        const schema = baseSchema();
        const node = findNodeAtPath(schema.nodes, ["firstName"])!.node;
        const draft = nodeToDraft(node);
        expect(draft?.kind).toBe("field");
        const next = draftToNode(
            {
                kind: "field",
                draft: {
                    ...(
                        draft as Extract<
                            NonNullable<typeof draft>,
                            { kind: "field" }
                        >
                    ).draft,
                    label: "Updated",
                },
            },
            node,
        );
        expect((next as unknown as Record<string, unknown>)["x-meta"]).toBe(
            "preserve-me",
        );
        expect((next as unknown as Record<string, unknown>)["label"]).toBe(
            "Updated",
        );

        const fieldNode = node as Parameters<typeof nodeToFieldDraft>[0];
        const fDraft = nodeToFieldDraft(fieldNode);
        const updatedField = fieldDraftToNode(
            {
                ...fDraft,
                required: true,
                placeholder: "Enter first name",
                minLength: 2,
                maxLength: 50,
            },
            fieldNode,
        );
        expect(
            (
                (updatedField as unknown as Record<string, unknown>)[
                    "conditions"
                ] as Record<string, unknown>
            )?.["required"],
        ).toBe(true);
        expect(
            (updatedField as unknown as Record<string, unknown>)["placeholder"],
        ).toBe("Enter first name");
        expect(
            (updatedField as unknown as Record<string, unknown>)["minLength"],
        ).toBe(2);

        const validated = validateBuilderSchema({
            schemaVersion: "1.0",
            formId: "draft-check",
            nodes: [updatedField],
        });
        expect(validated.ok).toBe(true);
        expect(validated.diagnostics).toEqual([]);

        const roundTripped = nodeToFieldDraft(updatedField);
        expect(roundTripped.required).toBe(true);
        expect(roundTripped.placeholder).toBe("Enter first name");
        expect(roundTripped.minLength).toBe(2);
        expect(roundTripped.maxLength).toBe(50);

        const metaUpdated = updateFormMetadata(schema, {
            title: "Updated Form",
            tracks: 6,
        });
        expect(
            (metaUpdated.nodes[0] as unknown as Record<string, unknown>)[
                "layout"
            ],
        ).toEqual({ span: 6 });

        // Fractional layout.order survives unrelated edits without rounding
        const fractionalField = {
            kind: "field",
            id: "frac",
            fieldType: "text",
            label: "Before",
            layout: { order: 1.5 },
        } as unknown as Parameters<typeof nodeToFieldDraft>[0];
        const fracEdited = fieldDraftToNode(
            { ...nodeToFieldDraft(fractionalField), label: "After" },
            fractionalField,
        );
        expect(
            (
                (fracEdited as unknown as Record<string, unknown>)[
                    "layout"
                ] as Record<string, unknown>
            )["order"],
        ).toBe(1.5);

        // Moving a transparent group [a, a1] into a scope with `a` preserves `a1`
        const moveSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "move-collision",
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    label: "Root A",
                },
                {
                    kind: "group",
                    id: "holder",
                    dataScope: true,
                    nodes: [
                        {
                            kind: "group",
                            id: "transparent",
                            nodes: [
                                {
                                    kind: "field",
                                    id: "a",
                                    fieldType: "text",
                                    label: "Inner A",
                                },
                                {
                                    kind: "field",
                                    id: "a1",
                                    fieldType: "text",
                                    label: "Inner A1",
                                },
                            ],
                        },
                    ],
                },
            ],
        };
        const moved = moveNode(moveSchema, ["holder"], "transparent", [], 1);
        expect(moved).not.toBeNull();
        const movedGroup = moved!.schema.nodes.find(
            (n) => n.id === "transparent",
        ) as Extract<FormSchema["nodes"][number], { kind: "group" }>;
        expect(movedGroup.nodes.map((n) => n.id)).toEqual(["a2", "a1"]);
    });

    it("updateFormMetadata preserves typed spaces in title and allows clearing formId", () => {
        const base: FormSchema = {
            schemaVersion: "1.0",
            formId: "my-form",
            title: "My",
            nodes: [],
        };
        const withSpace = updateFormMetadata(base, { title: "My " });
        expect(withSpace.title).toBe("My ");

        const blankTitle = updateFormMetadata(withSpace, { title: "   " });
        expect(blankTitle.title).toBeUndefined();

        const clearedId = updateFormMetadata(base, { formId: "" });
        expect(clearedId.formId).toBe("");
    });

    it("preserves extension-only layout maps, localized choice options on type switch, and rejects unsupported field types in nodeToDraft", () => {
        // Extension-only span and start maps survive unrelated edits (with and without order)
        for (const extraLayout of [{}, { order: 2 }]) {
            const field = {
                kind: "field",
                id: "ext",
                fieldType: "text",
                label: "Before",
                layout: {
                    span: { "x-plugin": { width: 4 } },
                    start: { "x-plugin": { offset: 1 } },
                    ...extraLayout,
                },
            } as unknown as Parameters<typeof nodeToFieldDraft>[0];
            const edited = fieldDraftToNode(
                { ...nodeToFieldDraft(field), label: "After" },
                field,
            );
            const layout = (edited as unknown as Record<string, unknown>)[
                "layout"
            ] as Record<string, unknown>;
            expect(layout["span"]).toEqual({ "x-plugin": { width: 4 } });
            expect(layout["start"]).toEqual({ "x-plugin": { offset: 1 } });
        }

        // Switching choice -> multi-choice preserves unchanged localized options
        const choiceField = {
            kind: "field",
            id: "pick",
            fieldType: "choice",
            label: "Pick",
            options: {
                source: "static",
                items: [
                    {
                        value: "a",
                        label: { key: "choice.a", default: "Alpha" },
                    },
                ],
            },
        } as unknown as Parameters<typeof nodeToFieldDraft>[0];
        const switched = fieldDraftToNode(
            { ...nodeToFieldDraft(choiceField), fieldType: "multi-choice" },
            choiceField,
        );
        expect(
            (switched as unknown as Record<string, unknown>)["options"],
        ).toEqual({
            source: "static",
            items: [
                {
                    value: "a",
                    label: { key: "choice.a", default: "Alpha" },
                },
            ],
        });

        // nodeToDraft rejects custom field types outside BuilderFieldType
        const customSlider = {
            kind: "field",
            id: "rating",
            fieldType: "x-slider",
            min: 1,
            max: 5,
        } as unknown as FormSchema["nodes"][number];
        expect(nodeToDraft(customSlider)).toBeNull();
    });

    it("resolves scoped dynamic-group collisions on move, clones updater return values, and avoids duplicate keys when duplicating transparent groups", () => {
        // Scoped dynamic-group data key collision when moving a field into the same scope
        const dynamicMoveSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "dyn-move",
            nodes: [
                {
                    kind: "field",
                    id: "disc",
                    fieldType: "text",
                    label: "Discriminator",
                },
                {
                    kind: "group",
                    id: "transparent",
                    nodes: [
                        {
                            kind: "dynamic-group",
                            id: "a",
                            dataScope: true,
                            discriminator: "/disc",
                            schemaSourceId: "src",
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "holder",
                    dataScope: true,
                    nodes: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            label: "Field A",
                        },
                    ],
                },
            ],
        };

        const movedDyn = moveNode(dynamicMoveSchema, ["holder"], "a", [], 2);
        expect(movedDyn).not.toBeNull();
        expect(movedDyn!.movedPath[0]).not.toBe("a");
        const dynValidation = validateBuilderSchema(movedDyn!.schema, {
            registry: { schemaSources: new Set(["src"]) },
        });
        expect(dynValidation.ok).toBe(true);
        expect(dynValidation.diagnostics).toEqual([]);

        // updateNodeAtPath clones updater return value to prevent external mutation
        const replacement = {
            kind: "field",
            id: "firstName",
            fieldType: "text",
            label: "Initial",
        } as unknown as FormSchema["nodes"][number];
        const updated = updateNodeAtPath(
            baseSchema(),
            ["firstName"],
            () => replacement,
        );
        expect(updated).not.toBeNull();
        (replacement as unknown as Record<string, unknown>)["label"] =
            "Mutated";
        const storedNode = findNodeAtPath(updated!.schema.nodes, [
            "firstName",
        ])!.node;
        expect(
            (storedNode as unknown as Record<string, unknown>)["label"],
        ).toBe("Initial");

        // Duplicating a transparent group renames colliding child data keys
        const dupSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "dup-transparent",
            nodes: [
                {
                    kind: "group",
                    id: "section",
                    nodes: [
                        {
                            kind: "field",
                            id: "name",
                            fieldType: "text",
                            label: "Name",
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "scoped",
                    dataScope: true,
                    nodes: [
                        {
                            kind: "field",
                            id: "inner",
                            fieldType: "text",
                            label: "Inner",
                        },
                    ],
                },
            ],
        };
        const dupTransparent = duplicateNodeAtPath(dupSchema, ["section"]);
        expect(dupTransparent).not.toBeNull();
        const dupGroup = findNodeAtPath(
            dupTransparent!.schema.nodes,
            dupTransparent!.duplicatedPath,
        )!.node as Extract<FormSchema["nodes"][number], { kind: "group" }>;
        expect(dupGroup.nodes[0]!.id).not.toBe("name");
        const dupValidation = validateBuilderSchema(dupTransparent!.schema);
        expect(dupValidation.ok).toBe(true);

        // Duplicating a dataScope: true group preserves its child IDs
        const dupScoped = duplicateNodeAtPath(dupSchema, ["scoped"]);
        expect(dupScoped).not.toBeNull();
        const dupScopedGroup = findNodeAtPath(
            dupScoped!.schema.nodes,
            dupScoped!.duplicatedPath,
        )!.node as Extract<FormSchema["nodes"][number], { kind: "group" }>;
        expect(dupScopedGroup.nodes[0]!.id).toBe("inner");
        expect(validateBuilderSchema(dupScoped!.schema).ok).toBe(true);
    });

    it("computes move capabilities, field data paths, and outline projection", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "profile",
            nodes: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    label: "Email",
                },
                {
                    kind: "group",
                    id: "flat",
                    label: "Flat Group",
                    nodes: [{ kind: "field", id: "phone", fieldType: "text" }],
                },
                {
                    kind: "group",
                    id: "address",
                    dataScope: true,
                    label: "Address",
                    nodes: [
                        {
                            kind: "field",
                            id: "city",
                            fieldType: "text",
                            label: "City",
                        },
                    ],
                },
            ],
        };

        expect(getNodeMoveCapabilities(schema.nodes, ["email"])).toEqual({
            canMoveUp: false,
            canMoveDown: true,
        });
        expect(getNodeMoveCapabilities(schema.nodes, ["flat"])).toEqual({
            canMoveUp: true,
            canMoveDown: true,
        });
        expect(getNodeMoveCapabilities(schema.nodes, ["address"])).toEqual({
            canMoveUp: true,
            canMoveDown: false,
        });
        expect(getNodeMoveCapabilities(schema.nodes, ["missing"])).toEqual({
            canMoveUp: false,
            canMoveDown: false,
        });

        expect(collectFieldDataPaths(schema.nodes)).toEqual([
            "/email",
            "/phone",
            "/address/city",
        ]);

        expect(countBuilderNodes(schema.nodes)).toBe(5);
        expect(collectContainerPaths(schema.nodes)).toEqual([
            ["flat"],
            ["address"],
        ]);

        const outline = buildOutlineTree(schema.nodes);
        expect(outline.items.map((i) => i.value)).toEqual([
            "email",
            "flat",
            "address",
        ]);
        expect(outline.items[1]!.children?.[0]?.label).toBe("phone");
        expect(outline.pathByValue.get("address/city")).toEqual([
            "address",
            "city",
        ]);

        const duplicateOutline = buildOutlineTree([
            {
                kind: "group",
                id: "x",
                nodes: [{ kind: "field", id: "a", fieldType: "text" }],
            },
            {
                kind: "group",
                id: "x",
                nodes: [{ kind: "field", id: "a", fieldType: "text" }],
            },
        ]);
        expect(duplicateOutline.items.map((i) => i.value)).toEqual([
            "x",
            "x#1",
        ]);
        expect(duplicateOutline.items[0]!.children?.[0]?.value).toBe("x/a");
        expect(duplicateOutline.items[1]!.children?.[0]?.value).toBe("x#1/a");
        expect(duplicateOutline.pathByValue.get("x#1/a")).toEqual(["x", "a"]);
    });

    it("resolves and patches layout draft span and start with baseline preservation and clamping", () => {
        const base = { spanAll: 6 as const, startAll: 7 };
        expect(resolveLayoutDraftSpan(base, "md", 12)).toBe(6);
        expect(resolveLayoutDraftStart(base, "md", 12)).toBe(7);

        // Expanding span on md preserves xs baseline from spanAll and clamps start
        const widened = patchLayoutDraftSpan(base, "md", 8, 12);
        expect(widened.spanAll).toBeUndefined();
        expect(widened.spanXs).toBe(6);
        expect(widened.spanMd).toBe(8);
        expect(widened.startXs).toBe(7);
        expect(widened.startMd).toBe(5);

        // Setting start on "all" clears per-breakpoint overrides
        const resetStart = patchLayoutDraftStart(widened, "all", 2);
        expect(resetStart.startAll).toBe(2);
        expect(resetStart.startXs).toBeUndefined();
        expect(resetStart.startMd).toBeUndefined();
    });
});
