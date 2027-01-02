import type {
    ContainerColumns,
    LayoutBreakpoint,
    Node,
} from "@formgraph/schema";

import type {
    ArrayNode,
    ContentNode,
    FieldNode,
    GroupNode,
    NodePath,
} from "./types";

export const LAYOUT_BREAKPOINT_KEYS: readonly LayoutBreakpoint[] = [
    "xs",
    "sm",
    "md",
    "lg",
    "xl",
];

export function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Portable deep clone for JSON-compatible schema/node values (avoids
 * `structuredClone` to stay compatible with Hermes / non-DOM ESNext runtimes).
 */
export function deepClone<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => deepClone(item)) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        Object.defineProperty(out, k, {
            value: deepClone(v),
            enumerable: true,
            writable: true,
            configurable: true,
        });
    }
    return out as T;
}

export function isValidBuilderNode(entry: unknown): boolean {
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
    if (entry["kind"] === "group") {
        if (
            entry["nodes"] !== undefined &&
            !isValidBuilderNodeList(entry["nodes"])
        ) {
            return false;
        }
    }
    if (entry["kind"] === "array" && entry["item"] !== undefined) {
        if (!isValidBuilderNode(entry["item"])) return false;
    }
    return true;
}

export function isValidBuilderNodeList(nodes: unknown): boolean {
    if (!Array.isArray(nodes)) return false;
    for (const item of nodes) {
        if (!isValidBuilderNode(item)) return false;
    }
    return true;
}

export function samePath(a: NodePath, b: NodePath): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

export function isDescendantOrSelfPath(
    candidatePath: NodePath,
    ancestorPath: NodePath,
): boolean {
    if (candidatePath.length < ancestorPath.length) return false;
    for (let i = 0; i < ancestorPath.length; i += 1) {
        if (candidatePath[i] !== ancestorPath[i]) return false;
    }
    return true;
}

export function makeUniqueId(
    prefix: string,
    existingIds: Iterable<string>,
): string {
    const clean = prefix.replace(/[^a-zA-Z0-9_-]/g, "") || "node";
    const used =
        existingIds instanceof Set ? existingIds : new Set(existingIds);
    let idx = 1;
    let candidate = `${clean}${idx}`;
    while (used.has(candidate)) {
        idx += 1;
        candidate = `${clean}${idx}`;
    }
    return candidate;
}

export function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (
        typeof a !== "object" ||
        typeof b !== "object" ||
        a === null ||
        b === null
    ) {
        return false;
    }
    const aArr = Array.isArray(a);
    const bArr = Array.isArray(b);
    if (aArr !== bArr) return false;
    if (aArr && bArr) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i += 1) {
            if (!deepEqual(a[i], b[i])) return false;
        }
        return true;
    }
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj);
    const bKeys = Object.keys(bObj);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
        if (!Object.prototype.hasOwnProperty.call(bObj, key)) return false;
        if (!deepEqual(aObj[key], bObj[key])) return false;
    }
    return true;
}

export function isFieldNode(node: Node): node is FieldNode {
    return node.kind === "field";
}

export function isGroupNode(node: Node): node is GroupNode {
    return node.kind === "group";
}

export function isArrayNode(node: Node): node is ArrayNode {
    return node.kind === "array";
}

export function isContentNode(node: Node): node is ContentNode {
    return node.kind === "content";
}

export function isEditableFieldNode(node: Node): boolean {
    if (!node || typeof node !== "object" || node.kind !== "field") {
        return false;
    }
    return (
        node.fieldType === "text" ||
        node.fieldType === "number" ||
        node.fieldType === "boolean" ||
        node.fieldType === "date-time" ||
        node.fieldType === "choice" ||
        node.fieldType === "multi-choice" ||
        node.fieldType === "asset" ||
        node.fieldType === "multi-asset"
    );
}

export function isWizardStepNode(node: unknown): boolean {
    if (!isPlainObject(node)) return false;
    const pluginOptions = node["pluginOptions"];
    if (!isPlainObject(pluginOptions)) return false;
    const wiz = pluginOptions["wizard@1"];
    return isPlainObject(wiz) && wiz["step"] === true;
}

export function isProviderBackedChoice(node: Node): string | null {
    if (node.kind !== "field") return null;
    const raw = node as unknown as Record<string, unknown>;
    const opts = isPlainObject(raw["options"]) ? raw["options"] : undefined;
    if (
        opts?.["source"] === "provider" &&
        typeof opts["providerId"] === "string"
    ) {
        return opts["providerId"];
    }
    return null;
}

const VALID_ID_PATTERN = /^[A-Za-z0-9_.-]+$/;

export function validateBuilderId(
    id: string,
    options?: {
        readonly siblingIds?: readonly string[];
        readonly label?: string;
    },
): string | undefined {
    const label = options?.label ?? "ID";
    if (id.trim().length === 0) {
        return `${label} is required`;
    }
    if (/[\s/]/.test(id)) {
        return `${label} cannot contain spaces or "/"`;
    }
    if (!VALID_ID_PATTERN.test(id)) {
        return `${label} may only use letters, numbers, "_", "-", or "."`;
    }
    if (options?.siblingIds?.includes(id)) {
        return `Duplicate ID "${id}"`;
    }
    return undefined;
}

export function clampLayoutTrackValue(
    value: unknown,
    maxTracks: number,
): unknown {
    if (value === "full") return "full";
    if (typeof value === "number" && Number.isFinite(value)) {
        return Math.min(maxTracks, Math.max(1, Math.round(value)));
    }
    if (isPlainObject(value)) {
        const next: Record<string, unknown> = { ...value };
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = next[bp];
            if (typeof v === "number" && Number.isFinite(v)) {
                next[bp] = Math.min(maxTracks, Math.max(1, Math.round(v)));
            }
        }
        return next;
    }
    return value;
}

export function clampNodeLayoutToTracks(node: Node, maxTracks: number): Node {
    const raw = node as unknown as Record<string, unknown>;
    if (!isPlainObject(raw["layout"])) return node;
    const prevLayout = raw["layout"];
    if (prevLayout["span"] === undefined && prevLayout["start"] === undefined) {
        return node;
    }
    const nextLayout: Record<string, unknown> = { ...prevLayout };
    if (prevLayout["span"] !== undefined) {
        nextLayout["span"] = clampLayoutTrackValue(
            prevLayout["span"],
            maxTracks,
        );
    }
    if (prevLayout["start"] !== undefined) {
        nextLayout["start"] = clampLayoutTrackValue(
            prevLayout["start"],
            maxTracks,
        );
    }
    return { ...raw, layout: nextLayout } as unknown as Node;
}

export function extractContainerTracks(rawLayout: unknown): number | undefined {
    if (!isPlainObject(rawLayout)) return undefined;
    const t = rawLayout["tracks"];
    if (typeof t === "number" && Number.isFinite(t) && t >= 1) {
        return Math.max(1, Math.round(t));
    }
    return undefined;
}

export function applyContainerTracks(
    target: Record<string, unknown>,
    tracks: number | undefined,
): void {
    const existingLayout = isPlainObject(target["layout"])
        ? { ...target["layout"] }
        : {};
    const prevEffectiveTracks = extractContainerTracks(existingLayout) ?? 12;
    const effectiveTracks =
        typeof tracks === "number" && Number.isFinite(tracks) && tracks >= 1
            ? Math.max(1, Math.round(tracks))
            : 12;

    if (typeof tracks === "number" && Number.isFinite(tracks) && tracks >= 1) {
        existingLayout["tracks"] = effectiveTracks;
    } else {
        delete existingLayout["tracks"];
    }

    const effectiveTracksChanged = effectiveTracks !== prevEffectiveTracks;

    if (effectiveTracksChanged && existingLayout["columns"] !== undefined) {
        existingLayout["columns"] = clampLayoutTrackValue(
            existingLayout["columns"],
            effectiveTracks,
        );
    }

    if (Object.keys(existingLayout).length > 0) {
        target["layout"] = existingLayout;
    } else {
        delete target["layout"];
    }

    if (effectiveTracksChanged && Array.isArray(target["nodes"])) {
        target["nodes"] = (target["nodes"] as Node[]).map((child) =>
            clampNodeLayoutToTracks(child, effectiveTracks),
        );
    }
}

export function extractContainerColumns(
    rawLayout: unknown,
): ContainerColumns | undefined {
    if (!isPlainObject(rawLayout)) return undefined;
    const cols = rawLayout["columns"];
    if (typeof cols === "number" && Number.isFinite(cols) && cols >= 1) {
        return Math.round(cols);
    }
    if (isPlainObject(cols)) {
        const result: Record<string, unknown> = {};
        let hasAny = false;
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = cols[bp];
            if (typeof v === "number" && Number.isFinite(v) && v >= 1) {
                result[bp] = Math.round(v);
                hasAny = true;
            }
        }
        for (const [k, v] of Object.entries(cols)) {
            if (k.startsWith("x-")) {
                result[k] = v;
                hasAny = true;
            }
        }
        return hasAny ? (result as ContainerColumns) : undefined;
    }
    return undefined;
}

export function applyContainerColumns(
    target: Record<string, unknown>,
    columns: ContainerColumns | undefined,
): void {
    const existingLayout = isPlainObject(target["layout"])
        ? { ...target["layout"] }
        : {};
    const existingExtensions: Record<string, unknown> = {};
    if (isPlainObject(existingLayout["columns"])) {
        for (const [k, v] of Object.entries(existingLayout["columns"])) {
            if (k.startsWith("x-")) {
                existingExtensions[k] = v;
            }
        }
    }
    if (
        typeof columns === "number" &&
        Number.isFinite(columns) &&
        columns >= 1
    ) {
        existingLayout["columns"] = Math.round(columns);
        target["layout"] = existingLayout;
        return;
    }
    if (isPlainObject(columns)) {
        const normalized: Record<string, unknown> = { ...existingExtensions };
        let hasAny = false;
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = (columns as Record<string, unknown>)[bp];
            if (typeof v === "number" && Number.isFinite(v) && v >= 1) {
                normalized[bp] = Math.round(v);
                hasAny = true;
            }
        }
        for (const [k, v] of Object.entries(columns)) {
            if (k.startsWith("x-")) {
                normalized[k] = v;
                hasAny = true;
            }
        }
        if (hasAny) {
            existingLayout["columns"] = normalized;
            target["layout"] = existingLayout;
            return;
        }
    }
    delete existingLayout["columns"];
    if (Object.keys(existingLayout).length > 0) {
        target["layout"] = existingLayout;
    } else {
        delete target["layout"];
    }
}
