import {
    applyContainerColumns,
    applyContainerTracks,
    applyDropOnContainer as coreApplyDropOnContainer,
    applyDropOnNode as coreApplyDropOnNode,
    arrayDraftToNode as coreArrayDraftToNode,
    type BuilderAddKind,
    type BuilderArrayDraft,
    type BuilderContentDraft,
    type BuilderFieldDraft,
    type BuilderFieldType,
    type BuilderGroupDraft,
    type BuilderLayoutDraft,
    type BuilderOption,
    type BuilderSchemaState,
    type CanvasDropPayload,
    computeContainerDropGeometry,
    computeRowTrailingSpaces,
    type ContainerDropGeometry,
    type ContainerDropOptions,
    contentDraftToNode as coreContentDraftToNode,
    createBuiltInNode,
    createDesignSchema,
    createNewFieldDraft,
    deleteNode,
    type DesignSchemaResult,
    duplicateNode,
    duplicateNodeAtPath,
    extractBuilderSchemaState,
    extractContainerColumns,
    extractContainerTracks,
    fieldDraftToNode as coreFieldDraftToNode,
    findNodeAtPath,
    type FoundNodeInfo,
    groupDraftToNode as coreGroupDraftToNode,
    insertNode,
    isEditableFieldNode,
    isPlainObject,
    isProviderBackedChoice,
    isWizardStepNode,
    moveNode,
    nodeToArrayDraft as coreNodeToArrayDraft,
    nodeToContentDraft as coreNodeToContentDraft,
    nodeToFieldDraft as coreNodeToFieldDraft,
    nodeToGroupDraft as coreNodeToGroupDraft,
    type NodeDropEdge,
    resizeNodeSpan,
    type RowTrailingSpace,
    swapNodes,
    updateNodeAtPath,
    validateBuilderId,
} from "@formgraph/builder-core";
import type { FormSchema, LayoutBreakpoint, Node } from "@formgraph/schema";

export {
    applyContainerColumns,
    applyContainerTracks,
    type BuilderAddKind,
    type BuilderArrayDraft,
    type BuilderContentDraft,
    type BuilderFieldDraft,
    type BuilderFieldType,
    type BuilderGroupDraft,
    type BuilderLayoutDraft,
    type BuilderOption,
    type BuilderSchemaState,
    type CanvasDropPayload,
    computeContainerDropGeometry,
    computeRowTrailingSpaces,
    type ContainerDropGeometry,
    type ContainerDropOptions,
    createDesignSchema,
    createNewFieldDraft,
    type DesignSchemaResult,
    duplicateNode,
    extractContainerColumns,
    extractContainerTracks,
    findNodeAtPath,
    type FoundNodeInfo,
    isEditableFieldNode,
    isProviderBackedChoice,
    isWizardStepNode,
    type NodeDropEdge,
    type RowTrailingSpace,
    validateBuilderId,
};

function isValidBuilderNode(entry: unknown): boolean {
    if (!isPlainObject(entry)) return false;
    if (typeof entry["kind"] !== "string" || typeof entry["id"] !== "string") {
        return false;
    }
    if (entry["kind"] === "field") {
        const opts = entry["options"];
        if (
            isPlainObject(opts) &&
            opts["source"] === "static" &&
            Array.isArray(opts["items"])
        ) {
            for (const item of opts["items"]) {
                if (!isPlainObject(item) || !("value" in item)) return false;
            }
        }
    }
    if (
        entry["kind"] === "group" &&
        entry["nodes"] !== undefined &&
        !isValidNodeList(entry["nodes"])
    ) {
        return false;
    }
    if (entry["kind"] === "array" && entry["item"] !== undefined) {
        if (!isValidBuilderNode(entry["item"])) return false;
    }
    return true;
}

function isValidNodeList(nodes: unknown): boolean {
    if (!Array.isArray(nodes)) return false;
    for (const item of nodes) {
        if (!isValidBuilderNode(item)) return false;
    }
    return true;
}

function parseRawSchema(schemaText: string): FormSchema | null {
    try {
        const parsed = JSON.parse(schemaText);
        if (!isPlainObject(parsed)) return null;
        if (!isValidNodeList(parsed["nodes"])) {
            return null;
        }
        return parsed as unknown as FormSchema;
    } catch {
        return null;
    }
}

function serializeSchema(schema: FormSchema): string {
    return `${JSON.stringify(schema, null, 2)}\n`;
}

export function parseSchemaForBuilder(
    schemaText: string,
): BuilderSchemaState | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    return extractBuilderSchemaState(schema);
}

export function nodeToBuilderDraft(node: Node): BuilderFieldDraft | null {
    if (!isEditableFieldNode(node) || node.kind !== "field") return null;
    return coreNodeToFieldDraft(node);
}

export function builderDraftToNode(
    draft: BuilderFieldDraft,
    existing?: Node,
): Node {
    return coreFieldDraftToNode(
        draft,
        existing?.kind === "field" ? existing : undefined,
    );
}

export function createNewNode(
    kind: BuilderAddKind,
    existingIds: readonly string[],
): Node {
    return createBuiltInNode(kind, existingIds);
}

export function nodeToGroupDraft(node: Node): BuilderGroupDraft | null {
    if (node.kind !== "group") return null;
    return coreNodeToGroupDraft(node);
}

export function groupDraftToNode(
    draft: BuilderGroupDraft,
    existing?: Node,
): Node {
    return coreGroupDraftToNode(
        draft,
        existing?.kind === "group" ? existing : undefined,
    );
}

export function nodeToContentDraft(node: Node): BuilderContentDraft | null {
    if (node.kind !== "content") return null;
    return coreNodeToContentDraft(node);
}

export function contentDraftToNode(
    draft: BuilderContentDraft,
    existing?: Node,
): Node {
    return coreContentDraftToNode(
        draft,
        existing?.kind === "content" ? existing : undefined,
    );
}

export function nodeToArrayDraft(node: Node): BuilderArrayDraft | null {
    if (node.kind !== "array") return null;
    return coreNodeToArrayDraft(node);
}

export function arrayDraftToNode(
    draft: BuilderArrayDraft,
    existing?: Node,
): Node {
    return coreArrayDraftToNode(
        draft,
        existing?.kind === "array" ? existing : undefined,
    );
}

export function updateSchemaJsonWithNodes(
    schemaText: string,
    updater: (schema: Record<string, unknown>, structure: Node[]) => void,
): string | null {
    try {
        const parsed = JSON.parse(schemaText) as Record<string, unknown>;
        if (!parsed || typeof parsed !== "object") return null;
        const structure = Array.isArray(parsed["nodes"])
            ? ([...(parsed["nodes"] as Node[])] as Node[])
            : [];
        updater(parsed, structure);
        parsed["nodes"] = structure;
        return `${JSON.stringify(parsed, null, 2)}\n`;
    } catch {
        return null;
    }
}

export function resolveContainerTracksAtPath(
    state: BuilderSchemaState,
    parentPath: readonly string[],
): number {
    if (parentPath.length === 0) {
        return state.tracks ?? 12;
    }
    const parentInfo = findNodeAtPath(state.nodes, parentPath);
    if (!parentInfo) return 12;
    const raw = parentInfo.node as unknown as Record<string, unknown>;
    if (raw["kind"] === "group") {
        return extractContainerTracks(raw["layout"]) ?? 12;
    }
    if (raw["kind"] === "array" && isPlainObject(raw["item"])) {
        return extractContainerTracks(raw["item"]["layout"]) ?? 12;
    }
    return 12;
}

export function reorderSchemaNode(
    schemaText: string,
    parentPath: readonly string[],
    fromId: string,
    toId: string,
): string | null {
    if (fromId === toId) return null;
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const fromInfo = findNodeAtPath(schema.nodes, [...parentPath, fromId]);
    const toInfo = findNodeAtPath(schema.nodes, [...parentPath, toId]);
    if (!fromInfo || !toInfo) return null;
    const targetIndex =
        toInfo.index > fromInfo.index ? toInfo.index + 1 : toInfo.index;
    const res = moveNode(schema, parentPath, fromId, parentPath, targetIndex);
    return res ? serializeSchema(res.schema) : null;
}

export function resizeSchemaNodeSpan(
    schemaText: string,
    nodePath: readonly string[],
    span: number,
    breakpoint?: LayoutBreakpoint,
): string | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const next = resizeNodeSpan(schema, nodePath, span, breakpoint);
    return next ? serializeSchema(next) : null;
}

export function insertSchemaNode(
    schemaText: string,
    parentPath: readonly string[],
    index: number | null,
    kind: BuilderAddKind,
): {
    readonly schemaText: string;
    readonly insertedPath: readonly string[];
} | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = insertNode(schema, parentPath, kind, { index });
    return res
        ? {
              schemaText: serializeSchema(res.schema),
              insertedPath: res.insertedPath,
          }
        : null;
}

export function moveSchemaNode(
    schemaText: string,
    sourceParentPath: readonly string[],
    nodeId: string,
    targetParentPath: readonly string[],
    targetIndex: number,
): {
    readonly schemaText: string;
    readonly movedPath: readonly string[];
} | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = moveNode(
        schema,
        sourceParentPath,
        nodeId,
        targetParentPath,
        targetIndex,
    );
    return res
        ? {
              schemaText: serializeSchema(res.schema),
              movedPath: res.movedPath,
          }
        : null;
}

export function deleteSchemaNode(
    schemaText: string,
    nodePath: readonly string[],
): string | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = deleteNode(schema, nodePath);
    return res ? serializeSchema(res.schema) : null;
}

export function duplicateSchemaNode(
    schemaText: string,
    nodePath: readonly string[],
): {
    readonly schemaText: string;
    readonly duplicatedPath: readonly string[];
} | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = duplicateNodeAtPath(schema, nodePath);
    return res
        ? {
              schemaText: serializeSchema(res.schema),
              duplicatedPath: res.duplicatedPath,
          }
        : null;
}

export function updateSchemaNodeAtPath(
    schemaText: string,
    nodePath: readonly string[],
    updater: (node: Node) => Node,
): {
    readonly schemaText: string;
    readonly nextPath: readonly string[];
} | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = updateNodeAtPath(schema, nodePath, updater);
    return res
        ? {
              schemaText: serializeSchema(res.schema),
              nextPath: res.updatedPath,
          }
        : null;
}

export function swapSchemaNodes(
    schemaText: string,
    sourceParentPath: readonly string[],
    sourceNodeId: string,
    targetParentPath: readonly string[],
    targetNodeId: string,
): {
    readonly schemaText: string;
    readonly activePath: readonly string[];
} | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = swapNodes(
        schema,
        sourceParentPath,
        sourceNodeId,
        targetParentPath,
        targetNodeId,
    );
    return res
        ? {
              schemaText: serializeSchema(res.schema),
              activePath: res.activePath,
          }
        : null;
}

export function applyDropOnNode(
    schemaText: string,
    targetParentPath: readonly string[],
    targetNodeId: string,
    edge: NodeDropEdge,
    payload: CanvasDropPayload,
): {
    readonly schemaText: string;
    readonly activePath: readonly string[];
} | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = coreApplyDropOnNode(
        schema,
        targetParentPath,
        targetNodeId,
        edge,
        payload,
    );
    return res
        ? {
              schemaText: serializeSchema(res.schema),
              activePath: res.activePath,
          }
        : null;
}

export function applyDropOnContainer(
    schemaText: string,
    targetParentPath: readonly string[],
    payload: CanvasDropPayload,
    options?: ContainerDropOptions,
): {
    readonly schemaText: string;
    readonly activePath: readonly string[];
} | null {
    const schema = parseRawSchema(schemaText);
    if (!schema) return null;
    const res = coreApplyDropOnContainer(
        schema,
        targetParentPath,
        payload,
        options,
    );
    return res
        ? {
              schemaText: serializeSchema(res.schema),
              activePath: res.activePath,
          }
        : null;
}

export type ArrayDisplayVariant = "cards" | "table";

export function getArrayDisplayVariant(node: Node): ArrayDisplayVariant {
    if (node.kind !== "array") return "cards";
    const ui = node.ui as { readonly variant?: unknown } | undefined;
    return ui?.variant === "table" ? "table" : "cards";
}

export function withArrayDisplayVariant(
    node: Node,
    variant: ArrayDisplayVariant,
): Node {
    if (node.kind !== "array") return node;
    const prevUi =
        node.ui && typeof node.ui === "object" && !Array.isArray(node.ui)
            ? { ...(node.ui as Record<string, unknown>) }
            : {};
    if (variant === "table") {
        prevUi["variant"] = "table";
    } else {
        delete prevUi["variant"];
    }
    const next = { ...node } as Record<string, unknown>;
    if (Object.keys(prevUi).length > 0) {
        next["ui"] = prevUi;
    } else {
        delete next["ui"];
    }
    return next as unknown as Node;
}

export type ArrayDraftRowsMode = "inline" | "dialog" | "sidesheet";

export function getArrayDraftRowsMode(node: Node): ArrayDraftRowsMode {
    if (node.kind !== "array") return "inline";
    const opts = (
        node.pluginOptions as Readonly<Record<string, unknown>> | undefined
    )?.["draft-rows@1"] as { readonly surface?: unknown } | undefined;
    if (!opts) return "inline";
    return opts.surface === "sidesheet" ? "sidesheet" : "dialog";
}

export function withArrayDraftRowsMode(
    node: Node,
    mode: ArrayDraftRowsMode,
): Node {
    if (node.kind !== "array") return node;
    const prevOpts =
        node.pluginOptions &&
        typeof node.pluginOptions === "object" &&
        !Array.isArray(node.pluginOptions)
            ? { ...(node.pluginOptions as Record<string, unknown>) }
            : {};
    if (mode === "inline") {
        delete prevOpts["draft-rows@1"];
    } else {
        const existing =
            prevOpts["draft-rows@1"] &&
            typeof prevOpts["draft-rows@1"] === "object" &&
            !Array.isArray(prevOpts["draft-rows@1"])
                ? { ...(prevOpts["draft-rows@1"] as Record<string, unknown>) }
                : {};
        existing["surface"] = mode;
        prevOpts["draft-rows@1"] = existing;
    }
    const next = { ...node } as Record<string, unknown>;
    if (Object.keys(prevOpts).length > 0) {
        next["pluginOptions"] = prevOpts;
    } else {
        delete next["pluginOptions"];
    }
    return next as unknown as Node;
}
