import type {
    ContainerColumns,
    FormSchema,
    LayoutBreakpoint,
    LayoutHints,
    Node,
} from "@formgraph/schema";

import {
    type BuilderCatalog,
    canInsertTemplate,
    createDefaultCatalog,
    createNewNode,
    duplicateNode,
} from "./catalog";
import { computeContainerDropGeometry } from "./geometry";
import type {
    BuilderSchemaState,
    CanvasDropPayload,
    ContainerDropOptions,
    DesignSchemaResult,
    FoundNodeInfo,
    NodeDropEdge,
    NodeMoveCapabilities,
    NodePath,
    OutlineTreeNode,
    OutlineTreeResult,
} from "./types";
import {
    applyContainerColumns,
    applyContainerTracks,
    clampNodeLayoutToTracks,
    deepClone,
    extractContainerColumns,
    extractContainerTracks,
    isDescendantOrSelfPath,
    isPlainObject,
    makeUniqueId,
    samePath,
} from "./utils";

const ITEM_LAYOUT_KEYS = [
    "span",
    "start",
    "newRow",
    "justify",
    "align",
    "order",
] as const;

export function findNodeAtPath(
    nodes: readonly Node[],
    path: NodePath,
): FoundNodeInfo | null {
    if (path.length === 0) return null;
    let currentList: readonly Node[] = nodes;
    for (let depth = 0; depth < path.length; depth += 1) {
        const seg = path[depth]!;
        const idx = currentList.findIndex((n) => n.id === seg);
        if (idx === -1) return null;
        const found = currentList[idx]!;
        if (depth === path.length - 1) {
            return {
                node: found,
                siblings: currentList,
                parentPath: path.slice(0, -1),
                index: idx,
            };
        }
        const raw = found as unknown as Record<string, unknown>;
        if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
            currentList = raw["nodes"] as Node[];
        } else if (
            raw["kind"] === "array" &&
            isPlainObject(raw["item"]) &&
            Array.isArray(raw["item"]["nodes"])
        ) {
            currentList = raw["item"]["nodes"] as Node[];
        } else {
            return null;
        }
    }
    return null;
}

function findChildArrayAtPath(
    rootNodes: Node[],
    parentPath: NodePath,
): Node[] | null {
    let currentList = rootNodes;
    for (const seg of parentPath) {
        const found = currentList.find((n) => n.id === seg);
        if (!found) return null;
        const raw = found as unknown as Record<string, unknown>;
        if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
            currentList = raw["nodes"] as Node[];
        } else if (
            raw["kind"] === "array" &&
            isPlainObject(raw["item"]) &&
            Array.isArray(raw["item"]["nodes"])
        ) {
            currentList = raw["item"]["nodes"] as Node[];
        } else {
            return null;
        }
    }
    return currentList;
}

function isDataScopeContainer(node: Node): boolean {
    const raw = node as unknown as Record<string, unknown>;
    if (raw["kind"] === "array") return true;
    if (raw["kind"] === "group" && raw["dataScope"] === true) return true;
    return false;
}

function findDataScopeNodes(
    rootNodes: readonly Node[],
    parentPath: NodePath,
): readonly Node[] {
    let scopeNodes: readonly Node[] = rootNodes;
    let currentList: readonly Node[] = rootNodes;
    for (const seg of parentPath) {
        const found = currentList.find((n) => n.id === seg);
        if (!found) return scopeNodes;
        const raw = found as unknown as Record<string, unknown>;
        if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
            currentList = raw["nodes"] as Node[];
            if (isDataScopeContainer(found)) {
                scopeNodes = currentList;
            }
        } else if (
            raw["kind"] === "array" &&
            isPlainObject(raw["item"]) &&
            Array.isArray(raw["item"]["nodes"])
        ) {
            currentList = raw["item"]["nodes"] as Node[];
            scopeNodes = currentList;
        } else {
            return scopeNodes;
        }
    }
    return scopeNodes;
}

function collectDirectScopeDataKeys(
    nodes: readonly Node[],
    out: Set<string>,
    exclude?: ReadonlySet<Node>,
): void {
    for (const node of nodes) {
        if (exclude?.has(node)) continue;
        const raw = node as unknown as Record<string, unknown>;
        if (raw["kind"] === "field" || raw["kind"] === "array") {
            out.add(node.id);
        } else if (raw["kind"] === "group" || raw["kind"] === "dynamic-group") {
            if (raw["dataScope"] === true) {
                out.add(node.id);
            } else if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
                collectDirectScopeDataKeys(
                    raw["nodes"] as Node[],
                    out,
                    exclude,
                );
            }
        }
    }
}

function resolveMovedNodeCollisions(
    node: Node,
    targetSiblingIds: readonly string[],
    targetScopeKeys: Set<string>,
): Node {
    const raw = deepClone(node as unknown as Record<string, unknown>);
    const siblingSet = new Set(targetSiblingIds);
    const kind = raw["kind"];

    if (
        kind === "field" ||
        kind === "array" ||
        ((kind === "group" || kind === "dynamic-group") &&
            raw["dataScope"] === true)
    ) {
        const combined = new Set<string>([...siblingSet, ...targetScopeKeys]);
        if (combined.has(node.id)) {
            const nextId = makeUniqueId(node.id, combined);
            raw["id"] = nextId;
            targetScopeKeys.add(nextId);
        } else {
            targetScopeKeys.add(node.id);
        }
        return raw as unknown as Node;
    }

    if (kind === "group") {
        if (siblingSet.has(node.id)) {
            raw["id"] = makeUniqueId(node.id, siblingSet);
        }
        if (Array.isArray(raw["nodes"])) {
            const origChildren = raw["nodes"] as Node[];
            const nextChildren: Node[] = [];
            const usedChildIds: string[] = [];
            for (let i = 0; i < origChildren.length; i += 1) {
                const child = origChildren[i]!;
                const remainingIds = origChildren.slice(i + 1).map((n) => n.id);
                const resolved = resolveMovedNodeCollisions(
                    child,
                    [...usedChildIds, ...remainingIds],
                    targetScopeKeys,
                );
                usedChildIds.push(resolved.id);
                nextChildren.push(resolved);
            }
            raw["nodes"] = nextChildren;
        }
        return raw as unknown as Node;
    }

    if (siblingSet.has(node.id)) {
        raw["id"] = makeUniqueId(node.id, siblingSet);
    }
    return raw as unknown as Node;
}

function extractItemLayout(node: Node): Record<string, unknown> {
    const raw = node as unknown as Record<string, unknown>;
    const layout = isPlainObject(raw["layout"]) ? raw["layout"] : undefined;
    if (!layout) return {};
    const result: Record<string, unknown> = {};
    for (const key of ITEM_LAYOUT_KEYS) {
        if (layout[key] !== undefined) {
            result[key] = deepClone(layout[key]);
        }
    }
    return result;
}

function applyItemLayout(
    node: Node,
    itemLayout: Record<string, unknown>,
): Node {
    const raw = deepClone(node as unknown as Record<string, unknown>);
    const nextLayout: Record<string, unknown> = {};
    if (isPlainObject(raw["layout"])) {
        for (const [k, v] of Object.entries(raw["layout"])) {
            if (!(ITEM_LAYOUT_KEYS as readonly string[]).includes(k)) {
                nextLayout[k] = deepClone(v);
            }
        }
    }
    for (const key of ITEM_LAYOUT_KEYS) {
        if (itemLayout[key] !== undefined) {
            nextLayout[key] = deepClone(itemLayout[key]);
        }
    }
    if (Object.keys(nextLayout).length > 0) {
        raw["layout"] = nextLayout;
    } else {
        delete raw["layout"];
    }
    return raw as unknown as Node;
}

export function resolveContainerTracksAtPath(
    schema: FormSchema,
    parentPath: NodePath,
): number {
    const rawSchema = schema as unknown as Record<string, unknown>;
    if (parentPath.length === 0) {
        return extractContainerTracks(rawSchema["layout"]) ?? 12;
    }
    const parentInfo = findNodeAtPath(schema.nodes, parentPath);
    if (!parentInfo) return 12;
    const pRaw = parentInfo.node as unknown as Record<string, unknown>;
    if (pRaw["kind"] === "group") {
        return extractContainerTracks(pRaw["layout"]) ?? 12;
    }
    if (pRaw["kind"] === "array" && isPlainObject(pRaw["item"])) {
        return extractContainerTracks(pRaw["item"]["layout"]) ?? 12;
    }
    return 12;
}

function cloneSchemaForEdit(schema: FormSchema): {
    raw: Record<string, unknown>;
    nodes: Node[];
} {
    const raw = deepClone(schema as unknown as Record<string, unknown>);
    const nodes = Array.isArray(raw["nodes"]) ? (raw["nodes"] as Node[]) : [];
    raw["nodes"] = nodes;
    return { raw, nodes };
}

export function extractBuilderSchemaState(
    schema: FormSchema,
): BuilderSchemaState {
    const raw = schema as unknown as Record<string, unknown>;
    const titleVal = raw["title"];
    let title = "";
    if (typeof titleVal === "string") {
        title = titleVal;
    } else if (
        isPlainObject(titleVal) &&
        typeof titleVal["default"] === "string"
    ) {
        title = titleVal["default"];
    }
    return {
        formId: typeof raw["formId"] === "string" ? raw["formId"] : "",
        title,
        tracks: extractContainerTracks(raw["layout"]),
        columns: extractContainerColumns(raw["layout"]),
        nodes: Array.isArray(schema.nodes) ? schema.nodes : [],
    };
}

export interface FormMetadataPatch {
    readonly formId?: string;
    readonly title?: string;
    readonly tracks?: number | undefined;
    readonly columns?: ContainerColumns | undefined;
}

export function updateFormMetadata(
    schema: FormSchema,
    patch: FormMetadataPatch,
): FormSchema {
    const { raw } = cloneSchemaForEdit(schema);
    if (patch.formId !== undefined) {
        raw["formId"] = patch.formId;
    }
    if (patch.title !== undefined) {
        if (!patch.title.trim()) {
            delete raw["title"];
        } else if (isPlainObject(raw["title"])) {
            raw["title"] = { ...raw["title"], default: patch.title };
        } else {
            raw["title"] = patch.title;
        }
    }
    if ("tracks" in patch) {
        applyContainerTracks(raw, patch.tracks);
    }
    if ("columns" in patch) {
        applyContainerColumns(raw, patch.columns);
    }
    return raw as unknown as FormSchema;
}

export function insertExistingNode(
    schema: FormSchema,
    parentPath: NodePath,
    node: Node,
    index?: number | null,
): { readonly schema: FormSchema; readonly insertedPath: NodePath } | null {
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;

    const existingIds = list.map((n) => n.id);
    const scopeNodes = findDataScopeNodes(nodes, parentPath);
    const scopeKeys = new Set<string>();
    collectDirectScopeDataKeys(scopeNodes, scopeKeys);
    let nextNode = resolveMovedNodeCollisions(node, existingIds, scopeKeys);
    const tracks = resolveContainerTracksAtPath(
        raw as unknown as FormSchema,
        parentPath,
    );
    nextNode = clampNodeLayoutToTracks(nextNode, tracks);

    const insertAt =
        index === undefined || index === null
            ? list.length
            : Math.max(0, Math.min(list.length, index));
    list.splice(insertAt, 0, nextNode);

    return {
        schema: raw as unknown as FormSchema,
        insertedPath: [...parentPath, nextNode.id],
    };
}

export function insertNode(
    schema: FormSchema,
    parentPath: NodePath,
    kind: string,
    options?: {
        readonly index?: number | null;
        readonly catalog?: BuilderCatalog;
    },
): { readonly schema: FormSchema; readonly insertedPath: NodePath } | null {
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;

    const effectiveCatalog = options?.catalog ?? createDefaultCatalog();
    const template = effectiveCatalog.get(kind);
    if (!template) return null;
    const parentNode =
        parentPath.length > 0
            ? (findNodeAtPath(schema.nodes, parentPath)?.node ?? null)
            : null;
    if (!canInsertTemplate(template, { schema, parentPath, parentNode })) {
        return null;
    }

    const scopeNodes = findDataScopeNodes(nodes, parentPath);
    const scopeKeys = new Set<string>();
    collectDirectScopeDataKeys(scopeNodes, scopeKeys);
    const existingIds = Array.from(
        new Set<string>([...list.map((n) => n.id), ...scopeKeys]),
    );

    const created = createNewNode(kind, existingIds, {
        catalog: effectiveCatalog,
        parentPath,
    });
    if (!created) return null;

    const tracks = resolveContainerTracksAtPath(
        raw as unknown as FormSchema,
        parentPath,
    );
    const nextNode = clampNodeLayoutToTracks(created, tracks);

    const insertAt =
        options?.index === undefined || options?.index === null
            ? list.length
            : Math.max(0, Math.min(list.length, options.index));
    list.splice(insertAt, 0, nextNode);

    return {
        schema: raw as unknown as FormSchema,
        insertedPath: [...parentPath, nextNode.id],
    };
}

export function updateNodeAtPath(
    schema: FormSchema,
    nodePath: NodePath,
    nextNodeOrUpdater: Node | ((current: Node) => Node),
): { readonly schema: FormSchema; readonly updatedPath: NodePath } | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;
    const idx = list.findIndex((n) => n.id === targetId);
    if (idx === -1) return null;

    const current = list[idx]!;
    const nextNode =
        typeof nextNodeOrUpdater === "function"
            ? deepClone(nextNodeOrUpdater(deepClone(current)))
            : deepClone(nextNodeOrUpdater);

    if (
        typeof nextNode.id !== "string" ||
        nextNode.id.trim().length === 0 ||
        list.some((n, i) => i !== idx && n.id === nextNode.id)
    ) {
        return null;
    }

    list[idx] = nextNode;
    return {
        schema: raw as unknown as FormSchema,
        updatedPath: [...parentPath, nextNode.id],
    };
}

export function deleteNode(
    schema: FormSchema,
    nodePath: NodePath,
): {
    readonly schema: FormSchema;
    readonly nextSelectedPath: NodePath | null;
} | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;
    const idx = list.findIndex((n) => n.id === targetId);
    if (idx === -1) return null;

    list.splice(idx, 1);

    let nextSelectedPath: NodePath | null = null;
    if (list.length > 0) {
        const nextIdx = Math.min(idx, list.length - 1);
        nextSelectedPath = [...parentPath, list[nextIdx]!.id];
    } else if (parentPath.length > 0) {
        nextSelectedPath = parentPath;
    }

    return {
        schema: raw as unknown as FormSchema,
        nextSelectedPath,
    };
}

export function duplicateNodeAtPath(
    schema: FormSchema,
    nodePath: NodePath,
): { readonly schema: FormSchema; readonly duplicatedPath: NodePath } | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;
    const idx = list.findIndex((n) => n.id === targetId);
    if (idx === -1) return null;

    const scopeNodes = findDataScopeNodes(nodes, parentPath);
    const scopeKeys = new Set<string>();
    collectDirectScopeDataKeys(scopeNodes, scopeKeys);
    const siblingIds = list.map((n) => n.id);
    const existingIds = new Set<string>([...siblingIds, ...scopeKeys]);
    const rawCopy = duplicateNode(list[idx]!, existingIds);
    const copy = resolveMovedNodeCollisions(rawCopy, siblingIds, scopeKeys);
    list.splice(idx + 1, 0, copy);

    return {
        schema: raw as unknown as FormSchema,
        duplicatedPath: [...parentPath, copy.id],
    };
}

export function reorderNode(
    schema: FormSchema,
    parentPath: NodePath,
    nodeId: string,
    direction: "up" | "down",
): { readonly schema: FormSchema; readonly movedPath: NodePath } | null {
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;
    const idx = list.findIndex((n) => n.id === nodeId);
    if (idx === -1) return null;
    const nextIdx = direction === "up" ? idx - 1 : idx + 1;
    if (nextIdx < 0 || nextIdx >= list.length) return null;

    const [item] = list.splice(idx, 1);
    list.splice(nextIdx, 0, item!);

    return {
        schema: raw as unknown as FormSchema,
        movedPath: [...parentPath, nodeId],
    };
}

export function moveNode(
    schema: FormSchema,
    sourceParentPath: NodePath,
    nodeId: string,
    targetParentPath: NodePath,
    targetIndex: number,
): { readonly schema: FormSchema; readonly movedPath: NodePath } | null {
    const sourcePath = [...sourceParentPath, nodeId];
    if (isDescendantOrSelfPath(targetParentPath, sourcePath)) {
        return null;
    }

    const { raw, nodes } = cloneSchemaForEdit(schema);
    const sourceList = findChildArrayAtPath(nodes, sourceParentPath);
    const targetList = findChildArrayAtPath(nodes, targetParentPath);
    if (!sourceList || !targetList) return null;

    const sourceIdx = sourceList.findIndex((n) => n.id === nodeId);
    if (sourceIdx === -1) return null;

    const sameParent = samePath(sourceParentPath, targetParentPath);
    if (sameParent) {
        let adjusted = Math.max(0, Math.min(sourceList.length, targetIndex));
        if (adjusted > sourceIdx) adjusted -= 1;
        if (adjusted === sourceIdx) return null;
        const [item] = sourceList.splice(sourceIdx, 1);
        sourceList.splice(adjusted, 0, item!);
        return {
            schema: raw as unknown as FormSchema,
            movedPath: [...targetParentPath, item!.id],
        };
    }

    const [moved] = sourceList.splice(sourceIdx, 1);
    const targetScopeNodes = findDataScopeNodes(nodes, targetParentPath);
    const targetScopeKeys = new Set<string>();
    collectDirectScopeDataKeys(targetScopeNodes, targetScopeKeys);
    let nextNode = resolveMovedNodeCollisions(
        moved!,
        targetList.map((n) => n.id),
        targetScopeKeys,
    );
    const targetTracks = resolveContainerTracksAtPath(
        raw as unknown as FormSchema,
        targetParentPath,
    );
    nextNode = clampNodeLayoutToTracks(nextNode, targetTracks);

    const clampedIdx = Math.max(0, Math.min(targetList.length, targetIndex));
    targetList.splice(clampedIdx, 0, nextNode);

    return {
        schema: raw as unknown as FormSchema,
        movedPath: [...targetParentPath, nextNode.id],
    };
}

export function swapNodes(
    schema: FormSchema,
    sourceParentPath: NodePath,
    sourceNodeId: string,
    targetParentPath: NodePath,
    targetNodeId: string,
): { readonly schema: FormSchema; readonly activePath: NodePath } | null {
    const sourcePath = [...sourceParentPath, sourceNodeId];
    const targetPath = [...targetParentPath, targetNodeId];
    if (samePath(sourcePath, targetPath)) return null;
    if (
        isDescendantOrSelfPath(targetParentPath, sourcePath) ||
        isDescendantOrSelfPath(sourceParentPath, targetPath)
    ) {
        return null;
    }

    const { raw, nodes } = cloneSchemaForEdit(schema);
    const sourceList = findChildArrayAtPath(nodes, sourceParentPath);
    const targetList = findChildArrayAtPath(nodes, targetParentPath);
    if (!sourceList || !targetList) return null;

    const sourceIdx = sourceList.findIndex((n) => n.id === sourceNodeId);
    const targetIdx = targetList.findIndex((n) => n.id === targetNodeId);
    if (sourceIdx === -1 || targetIdx === -1) return null;

    const sourceNode = sourceList[sourceIdx]!;
    const targetNode = targetList[targetIdx]!;
    const sourceItemLayout = extractItemLayout(sourceNode);
    const targetItemLayout = extractItemLayout(targetNode);

    let nextSource = applyItemLayout(sourceNode, targetItemLayout);
    let nextTarget = applyItemLayout(targetNode, sourceItemLayout);

    if (samePath(sourceParentPath, targetParentPath)) {
        sourceList[sourceIdx] = nextTarget;
        sourceList[targetIdx] = nextSource;
    } else {
        const targetSiblings = targetList
            .filter((_, i) => i !== targetIdx)
            .map((n) => n.id);
        const sourceSiblings = sourceList
            .filter((_, i) => i !== sourceIdx)
            .map((n) => n.id);

        const outgoing = new Set<Node>([sourceNode, targetNode]);
        const targetScopeNodes = findDataScopeNodes(nodes, targetParentPath);
        const targetScopeKeys = new Set<string>();
        collectDirectScopeDataKeys(targetScopeNodes, targetScopeKeys, outgoing);
        nextSource = resolveMovedNodeCollisions(
            nextSource,
            targetSiblings,
            targetScopeKeys,
        );
        nextSource = clampNodeLayoutToTracks(
            nextSource,
            resolveContainerTracksAtPath(
                raw as unknown as FormSchema,
                targetParentPath,
            ),
        );

        const sourceScopeNodes = findDataScopeNodes(nodes, sourceParentPath);
        const sourceScopeKeys = new Set<string>();
        collectDirectScopeDataKeys(sourceScopeNodes, sourceScopeKeys, outgoing);
        if (sourceScopeNodes === targetScopeNodes) {
            collectDirectScopeDataKeys([nextSource], sourceScopeKeys);
        }
        nextTarget = resolveMovedNodeCollisions(
            nextTarget,
            sourceSiblings,
            sourceScopeKeys,
        );
        nextTarget = clampNodeLayoutToTracks(
            nextTarget,
            resolveContainerTracksAtPath(
                raw as unknown as FormSchema,
                sourceParentPath,
            ),
        );

        targetList[targetIdx] = nextSource;
        sourceList[sourceIdx] = nextTarget;
    }

    return {
        schema: raw as unknown as FormSchema,
        activePath: [...targetParentPath, nextSource.id],
    };
}

export function resizeNodeSpan(
    schema: FormSchema,
    nodePath: NodePath,
    span: number,
    breakpoint?: LayoutBreakpoint,
): FormSchema | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;
    const idx = list.findIndex((n) => n.id === targetId);
    if (idx === -1) return null;

    const maxTracks = resolveContainerTracksAtPath(
        raw as unknown as FormSchema,
        parentPath,
    );
    const clampedSpan = Math.max(1, Math.min(maxTracks, Math.round(span)));

    const nodeRaw = deepClone(list[idx] as unknown as Record<string, unknown>);
    const prevLayout = isPlainObject(nodeRaw["layout"])
        ? { ...nodeRaw["layout"] }
        : {};

    if (breakpoint) {
        if (
            typeof prevLayout["span"] === "number" ||
            prevLayout["span"] === "full"
        ) {
            if (breakpoint === "xs") {
                prevLayout["span"] = clampedSpan;
            } else {
                prevLayout["span"] = {
                    xs: prevLayout["span"],
                    [breakpoint]: clampedSpan,
                };
            }
        } else {
            const prevSpan = isPlainObject(prevLayout["span"])
                ? { ...prevLayout["span"] }
                : {};
            prevSpan[breakpoint] = clampedSpan;
            prevLayout["span"] = prevSpan;
        }
    } else if (
        typeof prevLayout["span"] === "number" ||
        prevLayout["span"] === "full"
    ) {
        prevLayout["span"] = clampedSpan;
    } else {
        const prevSpan = isPlainObject(prevLayout["span"])
            ? { ...prevLayout["span"] }
            : {};
        prevSpan["sm"] = clampedSpan;
        if (typeof prevSpan["md"] === "number" || prevSpan["md"] === "full") {
            prevSpan["md"] = clampedSpan;
        }
        if (typeof prevSpan["lg"] === "number" || prevSpan["lg"] === "full") {
            prevSpan["lg"] = clampedSpan;
        }
        if (typeof prevSpan["xl"] === "number" || prevSpan["xl"] === "full") {
            prevSpan["xl"] = clampedSpan;
        }
        prevLayout["span"] = prevSpan;
    }

    nodeRaw["layout"] = prevLayout;
    list[idx] = nodeRaw as unknown as Node;
    return raw as unknown as FormSchema;
}

function applyNodeNewRowFlag(
    schema: FormSchema,
    nodePath: NodePath,
    newRow: boolean,
): FormSchema | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;
    const idx = list.findIndex((n) => n.id === targetId);
    if (idx === -1) return null;

    const nodeRaw = deepClone(list[idx] as unknown as Record<string, unknown>);
    const prevLayout = isPlainObject(nodeRaw["layout"])
        ? { ...nodeRaw["layout"] }
        : {};
    const hadNewRow = prevLayout["newRow"] === true;
    if (newRow === hadNewRow) return null;
    if (newRow) {
        prevLayout["newRow"] = true;
        nodeRaw["layout"] = prevLayout;
    } else {
        delete prevLayout["newRow"];
        if (Object.keys(prevLayout).length > 0) {
            nodeRaw["layout"] = prevLayout;
        } else {
            delete nodeRaw["layout"];
        }
    }
    list[idx] = nodeRaw as unknown as Node;
    return raw as unknown as FormSchema;
}

function readRawNodeOrder(node: Node): number {
    const raw = node as unknown as Record<string, unknown>;
    const layout = isPlainObject(raw["layout"]) ? raw["layout"] : undefined;
    return typeof layout?.["order"] === "number" &&
        Number.isFinite(layout["order"])
        ? layout["order"]
        : 0;
}

function applyDestinationOrder(
    schema: FormSchema,
    nodePath: NodePath,
    afterNodeId?: string,
): FormSchema | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    const { raw, nodes } = cloneSchemaForEdit(schema);
    const list = findChildArrayAtPath(nodes, parentPath);
    if (!list) return null;
    const idx = list.findIndex((n) => n.id === targetId);
    if (idx === -1) return null;

    let desiredOrder: number | undefined;
    if (afterNodeId !== undefined) {
        const afterNode = list.find((n) => n.id === afterNodeId);
        if (!afterNode) return null;
        const afterOrder = readRawNodeOrder(afterNode);
        desiredOrder = afterOrder === 0 ? undefined : afterOrder;
    } else {
        let maxSiblingOrder = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < list.length; i += 1) {
            if (i === idx) continue;
            const ord = readRawNodeOrder(list[i]!);
            if (ord > maxSiblingOrder) maxSiblingOrder = ord;
        }
        desiredOrder = maxSiblingOrder > 0 ? maxSiblingOrder : undefined;
    }

    const nodeRaw = deepClone(list[idx] as unknown as Record<string, unknown>);
    const prevLayout = isPlainObject(nodeRaw["layout"])
        ? { ...nodeRaw["layout"] }
        : {};
    const prevOrder =
        typeof prevLayout["order"] === "number" &&
        Number.isFinite(prevLayout["order"])
            ? prevLayout["order"]
            : undefined;
    if (prevOrder === desiredOrder) return null;
    if (desiredOrder !== undefined) {
        prevLayout["order"] = desiredOrder;
        nodeRaw["layout"] = prevLayout;
    } else {
        delete prevLayout["order"];
        if (Object.keys(prevLayout).length > 0) {
            nodeRaw["layout"] = prevLayout;
        } else {
            delete nodeRaw["layout"];
        }
    }
    list[idx] = nodeRaw as unknown as Node;
    return raw as unknown as FormSchema;
}

function fitNodeSpanToMax(
    schema: FormSchema,
    nodePath: NodePath,
    maxSpan: number,
    breakpoint?: LayoutBreakpoint,
): FormSchema | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    const rawRoot = schema as unknown as Record<string, unknown>;
    let containerLayout: Record<string, unknown> | undefined;
    let siblingNodes: readonly Node[] = schema.nodes;

    if (parentPath.length === 0) {
        containerLayout = isPlainObject(rawRoot["layout"])
            ? rawRoot["layout"]
            : undefined;
    } else {
        const parentInfo = findNodeAtPath(schema.nodes, parentPath);
        if (!parentInfo) return null;
        const pRaw = parentInfo.node as unknown as Record<string, unknown>;
        if (pRaw["kind"] === "group" && Array.isArray(pRaw["nodes"])) {
            containerLayout = isPlainObject(pRaw["layout"])
                ? pRaw["layout"]
                : undefined;
            siblingNodes = pRaw["nodes"] as Node[];
        } else if (
            pRaw["kind"] === "array" &&
            isPlainObject(pRaw["item"]) &&
            Array.isArray(pRaw["item"]["nodes"])
        ) {
            containerLayout = isPlainObject(pRaw["item"]["layout"])
                ? (pRaw["item"]["layout"] as Record<string, unknown>)
                : undefined;
            siblingNodes = pRaw["item"]["nodes"] as Node[];
        } else {
            return null;
        }
    }

    const tracks = extractContainerTracks(containerLayout);
    const columns = containerLayout?.["columns"] as
        | ContainerColumns
        | undefined;
    const defaultSpan =
        typeof containerLayout?.["defaultSpan"] === "number"
            ? containerLayout["defaultSpan"]
            : undefined;
    const geo = computeContainerDropGeometry(
        siblingNodes as readonly {
            readonly id: string;
            readonly layout?: LayoutHints;
        }[],
        {
            ...(tracks !== undefined ? { tracks } : {}),
            ...(columns !== undefined ? { columns } : {}),
            ...(defaultSpan !== undefined ? { defaultSpan } : {}),
            breakpoint: breakpoint ?? "sm",
        },
    );
    const currentSpan = geo.itemSpans.get(targetId);
    if (currentSpan === undefined || currentSpan <= maxSpan) return null;
    return resizeNodeSpan(schema, nodePath, maxSpan, breakpoint);
}

function finalizeContainerDrop(
    schema: FormSchema,
    activePath: NodePath,
    options?: ContainerDropOptions,
): { readonly schema: FormSchema; readonly activePath: NodePath } {
    let next = schema;
    next =
        applyDestinationOrder(next, activePath, options?.afterNodeId) ?? next;
    if (options?.newRow !== undefined) {
        next = applyNodeNewRowFlag(next, activePath, options.newRow) ?? next;
    }
    if (options?.span !== undefined) {
        next =
            resizeNodeSpan(
                next,
                activePath,
                options.span,
                options.breakpoint,
            ) ?? next;
    } else if (options?.maxSpan !== undefined) {
        next =
            fitNodeSpanToMax(
                next,
                activePath,
                options.maxSpan,
                options.breakpoint,
            ) ?? next;
    }
    return { schema: next, activePath };
}

export function applyDropOnNode(
    schema: FormSchema,
    targetParentPath: NodePath,
    targetNodeId: string,
    edge: NodeDropEdge,
    payload: CanvasDropPayload,
    options?: { readonly catalog?: BuilderCatalog },
): { readonly schema: FormSchema; readonly activePath: NodePath } | null {
    if (edge === "swap" && payload.kind === "node") {
        return swapNodes(
            schema,
            payload.parentPath,
            payload.nodeId,
            targetParentPath,
            targetNodeId,
        );
    }

    const found = findNodeAtPath(schema.nodes, [
        ...targetParentPath,
        targetNodeId,
    ]);
    if (!found) return null;
    const targetIndex = edge === "before" ? found.index : found.index + 1;

    if (payload.kind === "palette") {
        const res = insertNode(schema, targetParentPath, payload.addKind, {
            index: targetIndex,
            ...(options?.catalog !== undefined
                ? { catalog: options.catalog }
                : {}),
        });
        return res
            ? { schema: res.schema, activePath: res.insertedPath }
            : null;
    }

    const res = moveNode(
        schema,
        payload.parentPath,
        payload.nodeId,
        targetParentPath,
        targetIndex,
    );
    return res ? { schema: res.schema, activePath: res.movedPath } : null;
}

export function applyDropOnContainer(
    schema: FormSchema,
    targetParentPath: NodePath,
    payload: CanvasDropPayload,
    options?: ContainerDropOptions & { readonly catalog?: BuilderCatalog },
): { readonly schema: FormSchema; readonly activePath: NodePath } | null {
    if (options?.afterNodeId) {
        const res = applyDropOnNode(
            schema,
            targetParentPath,
            options.afterNodeId,
            "after",
            payload,
            options.catalog !== undefined
                ? { catalog: options.catalog }
                : undefined,
        );
        if (res) {
            return finalizeContainerDrop(res.schema, res.activePath, options);
        }
        if (
            payload.kind === "node" &&
            samePath(payload.parentPath, targetParentPath)
        ) {
            const nodePath = [...targetParentPath, payload.nodeId];
            const finalized = finalizeContainerDrop(schema, nodePath, options);
            if (finalized.schema !== schema) {
                return finalized;
            }
        }
        return null;
    }

    if (payload.kind === "palette") {
        const res = insertNode(schema, targetParentPath, payload.addKind, {
            index: null,
            ...(options?.catalog !== undefined
                ? { catalog: options.catalog }
                : {}),
        });
        if (!res) return null;
        return finalizeContainerDrop(res.schema, res.insertedPath, options);
    }

    let targetLength = schema.nodes.length;
    if (targetParentPath.length > 0) {
        const found = findNodeAtPath(schema.nodes, targetParentPath);
        if (!found) return null;
        const raw = found.node as unknown as Record<string, unknown>;
        if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
            targetLength = raw["nodes"].length;
        } else if (
            raw["kind"] === "array" &&
            isPlainObject(raw["item"]) &&
            Array.isArray(raw["item"]["nodes"])
        ) {
            targetLength = raw["item"]["nodes"].length;
        } else {
            return null;
        }
    }

    const res = moveNode(
        schema,
        payload.parentPath,
        payload.nodeId,
        targetParentPath,
        targetLength,
    );
    if (res) {
        return finalizeContainerDrop(res.schema, res.movedPath, options);
    }

    if (samePath(payload.parentPath, targetParentPath)) {
        const nodePath = [...targetParentPath, payload.nodeId];
        const finalized = finalizeContainerDrop(schema, nodePath, options);
        if (finalized.schema !== schema) {
            return finalized;
        }
    }

    return null;
}

function isExpressionObject(value: unknown): boolean {
    return (
        isPlainObject(value) &&
        typeof value["lang"] === "string" &&
        "expr" in value
    );
}

function stripLocalizableExpressions(raw: Record<string, unknown>): void {
    for (const key of [
        "label",
        "description",
        "placeholder",
        "helperText",
        "addLabel",
        "removeLabel",
        "emptyMessage",
    ]) {
        const val = raw[key];
        if (isPlainObject(val) && isPlainObject(val["params"])) {
            const hasExpr = Object.values(val["params"]).some(
                isExpressionObject,
            );
            if (hasExpr) {
                if (typeof val["default"] === "string") {
                    raw[key] = val["default"];
                } else {
                    delete val["params"];
                }
            }
        }
    }
}

function createDesignPlaceholderItem(item: unknown): unknown {
    if (!isPlainObject(item)) return {};
    if (item["kind"] === "group") return {};
    if (item["kind"] === "array") {
        return [createDesignPlaceholderItem(item["item"])];
    }
    if (item["kind"] === "field") {
        const dv = item["defaultValue"];
        if (dv !== undefined && !isExpressionObject(dv)) {
            return deepClone(dv);
        }
        switch (item["fieldType"]) {
            case "text":
                return "";
            case "boolean":
                return false;
            case "multi-choice":
            case "multi-asset":
                return [];
            default:
                return null;
        }
    }
    return null;
}

function stripLogicFromNode(
    raw: Record<string, unknown>,
    parentPath: NodePath,
    conditionalPaths: Set<string>,
    options?: { readonly preserveParentPath?: boolean },
): void {
    const id = typeof raw["id"] === "string" ? raw["id"] : "";
    const currentPath =
        options?.preserveParentPath || !id ? parentPath : [...parentPath, id];

    if (isPlainObject(raw["conditions"])) {
        if ("visible" in raw["conditions"]) {
            conditionalPaths.add(currentPath.join("/"));
        }
        delete raw["conditions"];
    }
    if ("visibleWhen" in raw && raw["visibleWhen"] !== undefined) {
        conditionalPaths.add(currentPath.join("/"));
        delete raw["visibleWhen"];
    }

    delete raw["rules"];
    delete raw["validations"];
    delete raw["validators"];
    delete raw["asyncValidations"];
    delete raw["asyncValidators"];
    delete raw["computed"];
    delete raw["compute"];
    delete raw["derive"];
    delete raw["effects"];
    delete raw["onSelect"];
    delete raw["onChange"];
    delete raw["selectedResolverId"];
    delete raw["cascade"];

    if (isExpressionObject(raw["min"])) delete raw["min"];
    if (isExpressionObject(raw["max"])) delete raw["max"];
    stripLocalizableExpressions(raw);

    if (raw["kind"] === "field" && isPlainObject(raw["options"])) {
        const opts = raw["options"];
        if (opts["source"] === "provider") {
            const providerId =
                typeof opts["providerId"] === "string"
                    ? opts["providerId"]
                    : "provider";
            raw["options"] = {
                source: "static",
                items: [
                    {
                        value: "__preview__",
                        label: `Dynamic options (${providerId})`,
                    },
                ],
            };
        } else {
            delete opts["disableWhen"];
            delete opts["filterWhen"];
        }
    }

    if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
        for (const child of raw["nodes"]) {
            if (isPlainObject(child)) {
                stripLogicFromNode(child, currentPath, conditionalPaths);
            }
        }
    } else if (raw["kind"] === "array") {
        const minItems =
            typeof raw["minItems"] === "number" ? raw["minItems"] : 0;
        if (minItems < 1) {
            raw["minItems"] = 1;
        }
        if (typeof raw["maxItems"] === "number" && raw["maxItems"] < 1) {
            delete raw["maxItems"];
        }
        if (isPlainObject(raw["item"])) {
            stripLogicFromNode(raw["item"], currentPath, conditionalPaths, {
                preserveParentPath: true,
            });
        }
        if (
            !Array.isArray(raw["defaultValue"]) ||
            raw["defaultValue"].length === 0
        ) {
            raw["defaultValue"] = [createDesignPlaceholderItem(raw["item"])];
        }
    }
}

export function createDesignSchema(schema: FormSchema): DesignSchemaResult {
    const cloned = deepClone(schema as unknown as Record<string, unknown>);
    const conditionalPaths = new Set<string>();
    delete cloned["rules"];
    delete cloned["submission"];
    delete cloned["effects"];
    delete cloned["load"];
    delete cloned["localeSourceId"];
    if (isPlainObject(cloned["pluginOptions"])) {
        const wizOpt = cloned["pluginOptions"]["wizard@1"];
        if (isPlainObject(wizOpt) && wizOpt["allowLinearJump"] === false) {
            cloned["pluginOptions"] = {
                ...cloned["pluginOptions"],
                "wizard@1": { ...wizOpt, allowLinearJump: true },
            };
        }
    }
    if (Array.isArray(cloned["nodes"])) {
        for (const node of cloned["nodes"]) {
            if (isPlainObject(node)) {
                stripLogicFromNode(node, [], conditionalPaths);
            }
        }
    }
    return {
        schema: cloned as unknown as FormSchema,
        conditionalPaths,
    };
}

export function getNodeMoveCapabilities(
    nodes: readonly Node[],
    path: NodePath,
): NodeMoveCapabilities {
    const info = findNodeAtPath(nodes, path);
    if (!info) return { canMoveUp: false, canMoveDown: false };
    return {
        canMoveUp: info.index > 0,
        canMoveDown: info.index < info.siblings.length - 1,
    };
}

export function collectFieldDataPaths(
    nodes: readonly Node[],
    prefix = "",
    out: string[] = [],
): readonly string[] {
    for (const node of nodes) {
        if (node.kind === "field") {
            out.push(prefix ? `${prefix}/${node.id}` : `/${node.id}`);
        } else if (node.kind === "group") {
            const nextPrefix =
                node.dataScope === true
                    ? prefix
                        ? `${prefix}/${node.id}`
                        : `/${node.id}`
                    : prefix;
            collectFieldDataPaths(node.nodes, nextPrefix, out);
        }
    }
    return out;
}

export function getNodeChildren(node: Node): readonly Node[] {
    const raw = node as unknown as Record<string, unknown>;
    if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
        return raw["nodes"] as readonly Node[];
    }
    if (
        raw["kind"] === "array" &&
        isPlainObject(raw["item"]) &&
        Array.isArray(raw["item"]["nodes"])
    ) {
        return raw["item"]["nodes"] as readonly Node[];
    }
    return [];
}

export function countBuilderNodes(nodes: readonly Node[]): number {
    let total = 0;
    for (const node of nodes) {
        total += 1;
        total += countBuilderNodes(getNodeChildren(node));
    }
    return total;
}

export function collectContainerPaths(
    nodes: readonly Node[],
    parentPath: NodePath = [],
): readonly NodePath[] {
    const paths: NodePath[] = [];
    for (const node of nodes) {
        const path = [...parentPath, node.id];
        if (node.kind === "group" || node.kind === "array") {
            paths.push(path);
            paths.push(...collectContainerPaths(getNodeChildren(node), path));
        }
    }
    return paths;
}

function readNodeDisplayLabel(node: Node): string {
    const raw = node as unknown as Record<string, unknown>;
    if (typeof raw["label"] === "string" && raw["label"].trim()) {
        return raw["label"];
    }
    return node.id;
}

function buildOutlineTreeNodes(
    nodes: readonly Node[],
    parentPath: NodePath,
    parentValuePrefix: string,
    pathByValue: Map<string, NodePath>,
): readonly OutlineTreeNode[] {
    const seen = new Map<string, number>();
    return nodes.map((node, siblingIndex) => {
        const count = seen.get(node.id) ?? 0;
        seen.set(node.id, count + 1);
        const path = [...parentPath, node.id];
        const baseValue = parentValuePrefix
            ? `${parentValuePrefix}/${node.id}`
            : node.id;
        const value = count === 0 ? baseValue : `${baseValue}#${count}`;
        pathByValue.set(value, path);
        const childNodes = getNodeChildren(node);
        const children =
            childNodes.length > 0
                ? buildOutlineTreeNodes(childNodes, path, value, pathByValue)
                : undefined;
        return {
            value,
            label: readNodeDisplayLabel(node),
            node,
            path,
            parentPath,
            siblings: nodes,
            siblingIndex,
            ...(children ? { children } : {}),
        };
    });
}

export function buildOutlineTree(nodes: readonly Node[]): OutlineTreeResult {
    const pathByValue = new Map<string, NodePath>();
    const items = buildOutlineTreeNodes(nodes, [], "", pathByValue);
    return { items, pathByValue };
}
