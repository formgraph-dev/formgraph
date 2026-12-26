// Runtime dependency graph, wildcard target expansion, and Tarjan SCC cycle detection
// (docs/design/04 §5).

import {
    asDataPath,
    asSchemaPath,
    type CompiledEdge,
    type CompiledNode,
    type CompiledSchema,
    type DataPath,
    type Facet,
    type GraphNodeKey,
    type SchemaPath,
} from "@formgraph/schema";

export interface DirtyTarget {
    readonly dataPath: DataPath;
    readonly schemaPath: SchemaPath;
    readonly facet: Facet;
    readonly topoIndex: number;
}

export interface CycleReport {
    readonly nodes: readonly GraphNodeKey[];
    readonly edges: readonly CompiledEdge[];
}

/**
 * Convert a concrete DataPath (`items[2].tags[0].name`) to its wildcard
 * SchemaPath (`items[*].tags[*].name`). Fast path returns immediately when no `[`.
 */
export function dataPathToSchemaPath(path: DataPath): SchemaPath {
    if (path.indexOf("[") === -1) {
        return asSchemaPath(path);
    }
    return asSchemaPath(path.replace(/\[\d+\]/g, "[*]"));
}

/**
 * Extract numeric array indices from a concrete DataPath (`items[2].tags[0]` → `[2, 0]`).
 */
export function extractArrayIndices(path: DataPath): readonly number[] {
    if (path.indexOf("[") === -1) {
        return [];
    }
    const indices: number[] = [];
    const re = /\[(\d+)\]/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(path)) !== null) {
        indices.push(Number(match[1]));
    }
    return indices;
}

/**
 * Count how many leading wildcard array levels two SchemaPaths share.
 */
export function sharedWildcardPrefixCount(
    a: SchemaPath,
    b: SchemaPath,
): number {
    const aParts = a.split("[*]");
    const bParts = b.split("[*]");
    const maxShared = Math.min(aParts.length - 1, bParts.length - 1);
    let shared = 0;
    for (let i = 0; i < maxShared; i++) {
        if (aParts[i] === bParts[i]) {
            shared++;
        } else {
            break;
        }
    }
    return shared;
}

/**
 * Expand a target SchemaPath into concrete DataPaths, binding the first `boundIndices.length`
 * wildcards to `boundIndices` and expanding any remaining wildcards over current row counts.
 */
export function expandSchemaPath(
    schemaPath: SchemaPath,
    boundIndices: readonly number[],
    getRowCount: (arrayDataPath: DataPath) => number,
): DataPath[] {
    if (schemaPath.indexOf("[*]") === -1) {
        return [asDataPath(schemaPath)];
    }
    const parts = schemaPath.split("[*]");
    const wildcardCount = parts.length - 1;
    const results: DataPath[] = [];

    const walk = (level: number, prefix: string): void => {
        const nextPrefix = prefix + parts[level]!;
        if (level === wildcardCount) {
            results.push(asDataPath(nextPrefix));
            return;
        }
        const bound = boundIndices[level];
        if (bound !== undefined) {
            const count = getRowCount(asDataPath(nextPrefix));
            if (bound >= 0 && bound < count) {
                walk(level + 1, `${nextPrefix}[${String(bound)}]`);
            }
            return;
        }
        const count = getRowCount(asDataPath(nextPrefix));
        for (let i = 0; i < count; i++) {
            walk(level + 1, `${nextPrefix}[${String(i)}]`);
        }
    };

    walk(0, "");
    return results;
}

/**
 * Standalone Tarjan's SCC cycle detector for runtime graph checks (e.g. dynamic sub-schemas).
 */
export function detectCycles(
    nodes: Iterable<GraphNodeKey>,
    edges: readonly CompiledEdge[],
): CycleReport[] {
    const adj = new Map<GraphNodeKey, CompiledEdge[]>();
    for (const n of nodes) {
        adj.set(n, []);
    }
    for (const edge of edges) {
        const fromKey = `${edge.from}::${edge.fromFacet}` as GraphNodeKey;
        const toKey = `${edge.to}::${edge.toFacet}` as GraphNodeKey;
        if (!adj.has(fromKey)) {
            adj.set(fromKey, []);
        }
        if (!adj.has(toKey)) {
            adj.set(toKey, []);
        }
        adj.get(fromKey)!.push(edge);
    }

    let index = 0;
    const indices = new Map<GraphNodeKey, number>();
    const lowlink = new Map<GraphNodeKey, number>();
    const stack: GraphNodeKey[] = [];
    const onStack = new Set<GraphNodeKey>();
    const cycles: CycleReport[] = [];

    const strongConnect = (v: GraphNodeKey): void => {
        indices.set(v, index);
        lowlink.set(v, index);
        index++;
        stack.push(v);
        onStack.add(v);

        for (const edge of adj.get(v) ?? []) {
            const w = `${edge.to}::${edge.toFacet}` as GraphNodeKey;
            if (!indices.has(w)) {
                strongConnect(w);
                lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
            } else if (onStack.has(w)) {
                lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
            }
        }

        if (lowlink.get(v) === indices.get(v)) {
            const scc: GraphNodeKey[] = [];
            let w: GraphNodeKey;
            do {
                w = stack.pop()!;
                onStack.delete(w);
                scc.push(w);
            } while (w !== v);

            const sccSet = new Set(scc);
            const internalEdges: CompiledEdge[] = [];
            for (const node of scc) {
                for (const edge of adj.get(node) ?? []) {
                    const target =
                        `${edge.to}::${edge.toFacet}` as GraphNodeKey;
                    if (sccSet.has(target)) {
                        internalEdges.push(edge);
                    }
                }
            }
            if (scc.length > 1 || internalEdges.length > 0) {
                cycles.push({ nodes: scc, edges: internalEdges });
            }
        }
    };

    for (const n of adj.keys()) {
        if (!indices.has(n)) {
            strongConnect(n);
        }
    }

    return cycles;
}

export class RuntimeGraph {
    readonly schema: CompiledSchema;
    private readonly _topoIndex = new Map<GraphNodeKey, number>();
    private readonly _outEdges = new Map<GraphNodeKey, CompiledEdge[]>();
    private readonly _contextEdges: CompiledEdge[] = [];
    private readonly _nodeOrder: readonly SchemaPath[];

    constructor(schema: CompiledSchema) {
        this.schema = schema;
        for (let i = 0; i < schema.topoOrder.length; i++) {
            this._topoIndex.set(schema.topoOrder[i]!, i);
        }
        for (const edge of schema.edges) {
            if (edge.from.startsWith("$context")) {
                this._contextEdges.push(edge);
            }
            const key = `${edge.from}::${edge.fromFacet}` as GraphNodeKey;
            let list = this._outEdges.get(key);
            if (!list) {
                list = [];
                this._outEdges.set(key, list);
            }
            list.push(edge);
        }

        // Precompute document/form order for summary() and firstInvalid().
        const ordered: SchemaPath[] = [];
        const visit = (sp: SchemaPath): void => {
            ordered.push(sp);
            const node = schema.nodes.get(sp);
            if (!node) return;
            for (const child of node.children) {
                visit(child);
            }
        };
        for (const root of schema.rootChildren) {
            visit(root);
        }
        this._nodeOrder = ordered;
    }

    get nodeOrder(): readonly SchemaPath[] {
        return this._nodeOrder;
    }

    getNode(schemaPath: SchemaPath): CompiledNode | undefined {
        return this.schema.nodes.get(schemaPath);
    }

    getTopoIndex(schemaPath: SchemaPath, facet: Facet): number {
        return (
            this._topoIndex.get(`${schemaPath}::${facet}` as GraphNodeKey) ??
            Number.MAX_SAFE_INTEGER
        );
    }

    getOutEdges(from: string, facet: Facet): readonly CompiledEdge[] {
        return this._outEdges.get(`${from}::${facet}` as GraphNodeKey) ?? [];
    }

    getContextDependents(
        changedKeys: readonly string[],
        getRowCount: (arrayDataPath: DataPath) => number,
    ): DirtyTarget[] {
        const targets: DirtyTarget[] = [];
        const seen = new Set<string>();
        for (const edge of this._contextEdges) {
            const matches =
                edge.from === "$context" ||
                changedKeys.some(
                    (k) =>
                        edge.from === `$context.${k}` ||
                        edge.from.startsWith(`$context.${k}.`),
                );
            if (!matches) continue;
            for (const dp of expandSchemaPath(edge.to, [], getRowCount)) {
                const dedupe = `${dp}::${edge.to}::${edge.toFacet}`;
                if (seen.has(dedupe)) continue;
                seen.add(dedupe);
                targets.push({
                    dataPath: dp,
                    schemaPath: edge.to,
                    facet: edge.toFacet,
                    topoIndex: this.getTopoIndex(edge.to, edge.toFacet),
                });
            }
        }
        targets.sort((a, b) => a.topoIndex - b.topoIndex);
        return targets;
    }

    /**
     * Given a set of changed concrete `(dataPath, facet)` seeds, collect direct and
     * transitive reachable targets in topological order, respecting row-local vs wildcard edges.
     */
    collectReachable(
        seeds: ReadonlyArray<{
            readonly dataPath: DataPath;
            readonly schemaPath: SchemaPath;
            readonly facet: Facet;
        }>,
        getRowCount: (arrayDataPath: DataPath) => number,
    ): DirtyTarget[] {
        const visited = new Set<string>();
        const queue: Array<{
            readonly dataPath: DataPath;
            readonly schemaPath: SchemaPath;
            readonly facet: Facet;
        }> = [];
        const result: DirtyTarget[] = [];

        for (const seed of seeds) {
            queue.push(seed);
        }

        let head = 0;
        while (head < queue.length) {
            const current = queue[head++]!;
            const edges = this.getOutEdges(current.schemaPath, current.facet);
            if (edges.length === 0) {
                continue;
            }
            const srcIndices = extractArrayIndices(current.dataPath);

            for (const edge of edges) {
                if (edge.kind === "event-only") {
                    continue;
                }
                const shared = edge.aggregate
                    ? 0
                    : sharedWildcardPrefixCount(current.schemaPath, edge.to);
                const bound = shared > 0 ? srcIndices.slice(0, shared) : [];
                const targetDataPaths = expandSchemaPath(
                    edge.to,
                    bound,
                    getRowCount,
                );
                for (const targetDp of targetDataPaths) {
                    const key = `${targetDp}::${edge.to}::${edge.toFacet}`;
                    if (visited.has(key)) {
                        continue;
                    }
                    visited.add(key);
                    const target: DirtyTarget = {
                        dataPath: targetDp,
                        schemaPath: edge.to,
                        facet: edge.toFacet,
                        topoIndex: this.getTopoIndex(edge.to, edge.toFacet),
                    };
                    result.push(target);
                    queue.push(target);
                }
            }
        }

        result.sort((a, b) => a.topoIndex - b.topoIndex);
        return result;
    }
}
