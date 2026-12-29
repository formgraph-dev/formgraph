import type { Diagnostic, Node } from "@formgraph/schema";

import type { SchemaValidationResult } from "./validateSchema";

export type NoticeSeverity = "error" | "warning" | "info";

export interface SchemaNotice {
    readonly id: string;
    readonly severity: NoticeSeverity;
    readonly code: string;
    readonly message: string;
    readonly hint?: string;
    readonly pointer?: string;
    readonly schemaPath?: string;
    readonly nodePath: readonly string[] | null;
    readonly nodePathKey: string | null;
}

export interface NodeNoticeSummary {
    readonly count: number;
    readonly highestSeverity: NoticeSeverity;
}

const SEVERITY_RANK: Record<NoticeSeverity, number> = {
    error: 3,
    warning: 2,
    info: 1,
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getChildNodes(node: Node): readonly Node[] {
    const raw = node as unknown as Record<string, unknown>;
    if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
        return raw["nodes"] as readonly Node[];
    }
    if (
        raw["kind"] === "array" &&
        isRecord(raw["item"]) &&
        Array.isArray(raw["item"]["nodes"])
    ) {
        return raw["item"]["nodes"] as readonly Node[];
    }
    return [];
}

function decodePointerSegment(segment: string): string {
    return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

function resolvePointerToNodePath(
    pointer: string,
    rootNodes: readonly Node[],
): readonly string[] | null {
    if (!pointer.startsWith("/")) return null;
    const segments = pointer.slice(1).split("/").map(decodePointerSegment);
    if (segments[0] !== "nodes" || segments.length < 2) return null;

    let currentNodes: readonly Node[] = rootNodes;
    let idx = 1;
    const path: string[] = [];

    while (idx < segments.length) {
        const rawIndex = segments[idx]!;
        if (!/^\d+$/.test(rawIndex)) break;
        const node = currentNodes[Number(rawIndex)];
        if (!node || typeof node.id !== "string" || node.id.length === 0) {
            break;
        }
        path.push(node.id);
        idx += 1;

        if (idx >= segments.length) break;

        const nextKey = segments[idx];
        const rawNode = node as unknown as Record<string, unknown>;
        if (
            nextKey === "nodes" &&
            rawNode["kind"] === "group" &&
            Array.isArray(rawNode["nodes"])
        ) {
            currentNodes = rawNode["nodes"] as readonly Node[];
            idx += 1;
            continue;
        }
        if (nextKey === "item" && rawNode["kind"] === "array") {
            const item = rawNode["item"];
            if (
                isRecord(item) &&
                segments[idx + 1] === "nodes" &&
                Array.isArray(item["nodes"])
            ) {
                currentNodes = item["nodes"] as readonly Node[];
                idx += 2;
                continue;
            }
            break;
        }
        break;
    }

    return path.length > 0 ? path : null;
}

function findNodePathBySegments(
    nodes: readonly Node[],
    segments: readonly string[],
    prefix: readonly string[] = [],
): readonly string[] | null {
    if (segments.length === 0) return null;
    const [head, ...rest] = segments;

    for (const node of nodes) {
        if (node.id === head) {
            const nextPrefix = [...prefix, node.id];
            if (rest.length === 0) return nextPrefix;
            const nested = findNodePathBySegments(
                getChildNodes(node),
                rest,
                nextPrefix,
            );
            return nested ?? nextPrefix;
        }
    }

    // Fallback: a non-dataScope group may be omitted from schemaPath segments
    for (const node of nodes) {
        const children = getChildNodes(node);
        if (children.length === 0) continue;
        const found = findNodePathBySegments(children, segments, [
            ...prefix,
            node.id,
        ]);
        if (found) return found;
    }

    return null;
}

function resolveSchemaPathToNodePath(
    schemaPath: string,
    rootNodes: readonly Node[],
): readonly string[] | null {
    const cleaned = schemaPath
        .trim()
        .replace(/^\/+/, "")
        .replace(/\[[^\]]*\]/g, "");
    if (!cleaned) return null;
    const segments = cleaned
        .split(/[/.]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    if (segments.length === 0) return null;
    return findNodePathBySegments(rootNodes, segments);
}

export function resolveDiagnosticNodePath(
    diagnostic: Diagnostic,
    rootNodes: readonly Node[],
): readonly string[] | null {
    if (rootNodes.length === 0) return null;
    const pointer = diagnostic.location?.pointer;
    if (pointer) {
        const fromPointer = resolvePointerToNodePath(pointer, rootNodes);
        if (fromPointer) return fromPointer;
    }
    const schemaPath = diagnostic.location?.schemaPath;
    if (schemaPath) {
        const fromSchemaPath = resolveSchemaPathToNodePath(
            schemaPath,
            rootNodes,
        );
        if (fromSchemaPath) return fromSchemaPath;
    }
    return null;
}

export function classifyDiagnosticSeverity(code: string): NoticeSeverity {
    if (code.startsWith("E_")) return "error";
    if (code.startsWith("W_")) return "warning";
    return "info";
}

export function buildSchemaNotices(
    validation: SchemaValidationResult,
    rootNodes: readonly Node[],
): readonly SchemaNotice[] {
    const notices: SchemaNotice[] = [];

    if (validation.parseError) {
        notices.push({
            id: `parse:${validation.parseError}`,
            severity: "error",
            code: "JSON",
            message: validation.parseError,
            nodePath: null,
            nodePathKey: null,
        });
    }

    validation.diagnostics.forEach((diag, index) => {
        const nodePath = resolveDiagnosticNodePath(diag, rootNodes);
        const nodePathKey = nodePath ? nodePath.join("/") : null;
        const pointer = diag.location?.pointer || undefined;
        const schemaPath = diag.location?.schemaPath || undefined;
        notices.push({
            id: `${index}:${diag.code}:${pointer ?? schemaPath ?? ""}:${diag.message}`,
            severity: classifyDiagnosticSeverity(diag.code),
            code: diag.code,
            message: diag.message,
            hint: diag.hint,
            pointer,
            schemaPath,
            nodePath,
            nodePathKey,
        });
    });

    return notices;
}

export function summarizeNoticesByNode(
    notices: readonly SchemaNotice[],
): ReadonlyMap<string, NodeNoticeSummary> {
    const map = new Map<
        string,
        { count: number; highestSeverity: NoticeSeverity }
    >();
    for (const notice of notices) {
        if (!notice.nodePathKey) continue;
        const existing = map.get(notice.nodePathKey);
        if (!existing) {
            map.set(notice.nodePathKey, {
                count: 1,
                highestSeverity: notice.severity,
            });
        } else {
            existing.count += 1;
            if (
                SEVERITY_RANK[notice.severity] >
                SEVERITY_RANK[existing.highestSeverity]
            ) {
                existing.highestSeverity = notice.severity;
            }
        }
    }
    return map;
}

export function getHighestSeverity(
    notices: readonly SchemaNotice[],
): NoticeSeverity | null {
    let highest: NoticeSeverity | null = null;
    for (const notice of notices) {
        if (
            !highest ||
            SEVERITY_RANK[notice.severity] > SEVERITY_RANK[highest]
        ) {
            highest = notice.severity;
            if (highest === "error") return "error";
        }
    }
    return highest;
}
