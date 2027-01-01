// Schema compiler: resolves explicit paths, enforces limits and allow-lists,
// synthesizes implied rules, builds the dependency graph, detects cycles via
// Tarjan's SCC, and outputs a CompiledSchema (docs/design/01 §7.3–§7.4, 04 §5).

import type { CompiledNodeId } from "./debug-protocol.js";
import { asCompiledNodeId, type DebugEdgeKind } from "./debug-protocol.js";
import {
    createDiagnostic,
    hasErrors,
    type Diagnostic,
    type Json,
    type MacroSource,
} from "./diagnostics.js";
import {
    parsePluginOptionKey,
    type AllowableRegistry,
    type DiagnosticPhase,
    type Facet,
    type NodeKind,
} from "./enums.js";
import type { schemaTypes } from "./inference.js";
import {
    checkAllowId,
    measureExpressionStats,
    resolveLimits,
    type CompiledRefs,
    type CompiledStats,
} from "./limits.js";
import {
    joinSchemaPath,
    parsePathRef,
    resolvePathRef,
    ROOT_SCHEMA_PATH,
    type DataPath,
    type SchemaPath,
} from "./paths.js";
import type { SchemaVersion } from "./schemas.js";
import {
    formatStandardPath,
    type StandardSchemaV1,
} from "./standard-schema.js";
import type {
    AllowList,
    ArrayNode,
    DynamicGroup,
    Effect,
    Expression,
    Field,
    FieldOf,
    FieldPolicies,
    FormSchema,
    Group,
    Limits,
    Node,
    OptionsSource,
    SelectOption,
    Text,
    ValidationRule,
} from "./types.js";

function isExpression(value: unknown): value is Expression {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const keys = Object.keys(value);
    if (keys.length !== 2) {
        return false;
    }
    const rec = value as Record<string, unknown>;
    return typeof rec["lang"] === "string" && "expr" in rec;
}

export interface EvalScopeMeta {
    dirty(path: DataPath): boolean;
    touched(path: DataPath): boolean;
    visible(path: DataPath): boolean;
}

export interface EvalScope {
    readonly values: Json;
    readonly scopePath: DataPath;
    readonly row?: Json;
    readonly index?: number;
    readonly option?: SelectOption;
    readonly selected?: SelectOption;
    readonly context: Readonly<Record<string, Json>>;
    readonly meta: EvalScopeMeta;
}

export type CompiledExpr = (scope: EvalScope) => Json;

export interface Evaluator {
    readonly id: string;
    compile(expr: Json): CompiledExpr;
    collectDeps(expr: Json): string[];
}

export interface RegexEngine {
    readonly linear?: boolean;
    compile(
        pattern: string,
        flags?: "u",
    ): RegExp | { test(input: string): boolean };
}

export interface PluginOptionSpec {
    readonly form?: StandardSchemaV1;
    readonly node?: StandardSchemaV1;
    /** Allowed node kinds. When omitted, all node kinds are allowed. */
    readonly nodeKinds?: readonly NodeKind[];
}

export interface CompileRegistry {
    readonly evaluators?: ReadonlyMap<string, Evaluator>;
    readonly functions?: ReadonlySet<string>;
    readonly validators?: ReadonlySet<string>;
    readonly validationSources?: ReadonlySet<string>;
    readonly optionsProviders?: ReadonlySet<string>;
    readonly queryTransformers?: ReadonlySet<string>;
    readonly resultTransformers?: ReadonlySet<string>;
    readonly selectedResolvers?: ReadonlySet<string>;
    readonly schemaSources?: ReadonlySet<string>;
    readonly entitySources?: ReadonlySet<string>;
    readonly inboundTransformers?: ReadonlySet<string>;
    readonly outboundTransformers?: ReadonlySet<string>;
    readonly submitTargets?: ReadonlySet<string>;
    readonly assetStores?: ReadonlySet<string>;
    readonly localeSources?: ReadonlySet<string>;
    readonly textFormatters?: ReadonlySet<string>;
    readonly effectHandlers?: ReadonlySet<string>;
    readonly fieldTypes?: ReadonlySet<string>;
    readonly pluginOptions?: ReadonlyMap<string, PluginOptionSpec>;
    readonly regex?: RegexEngine;
}

export interface CompiledRule {
    readonly type: string;
    readonly implied: boolean;
    readonly param?: CompiledExpr | Json;
    readonly when?: CompiledExpr;
    readonly rule: ValidationRule;
}

export interface CompiledNode<N extends Node = Node> {
    readonly id: CompiledNodeId;
    readonly schemaPath: SchemaPath;
    readonly isDataNode: boolean;
    readonly node: Readonly<N>;
    readonly kind: N["kind"];
    readonly fieldType?: string;
    readonly parent?: SchemaPath;
    readonly children: readonly SchemaPath[];
    readonly dataScope: SchemaPath;
    readonly scopeAncestors: readonly SchemaPath[];
    readonly pointer: string;
    readonly facets: Partial<Record<Facet, CompiledExpr>>;
    readonly rules: readonly CompiledRule[];
    readonly policies: ResolvedFieldPolicies;
    readonly source?: MacroSource;
}

export type CompiledWriterKind =
    | "computed"
    | "default"
    | "effect"
    | "when-hidden-clear"
    | "cascade"
    | "auto-select"
    | "on-select";

export interface CompiledEdge {
    readonly from: string;
    readonly fromFacet: Facet;
    readonly to: SchemaPath;
    readonly toFacet: Facet;
    readonly kind: DebugEdgeKind;
    readonly writerKind?: CompiledWriterKind;
    readonly aggregate?: boolean;
}

export type GraphNodeKey = `${string}::${Facet}`;

export interface SubtreeCompileOptions {
    /** Compiled parent schema containing the mounted array node. */
    readonly parent: CompiledSchema;
    /** SchemaPath of the array node in `parent` (e.g. `"items"` or `"sections[*].items"`). */
    readonly mountPath: SchemaPath;
}

export interface CompiledSubtreeMount {
    readonly mountPath: SchemaPath;
    readonly rowScope: SchemaPath;
    /** Local root field SchemaPath when the mounted array item is a scalar field. */
    readonly scalarItemPath?: SchemaPath;
}

export interface CompiledExternalEdge {
    readonly from: SchemaPath;
    readonly to: SchemaPath;
    readonly toFacet: Facet;
    readonly aggregate?: boolean;
}

export interface CompiledExternalEffect {
    readonly source: SchemaPath;
    readonly target: SchemaPath;
    readonly action: Effect["action"];
    readonly on?: Effect["on"];
    readonly isOnSelect: boolean;
}

export interface CompiledSchema<C = unknown> {
    readonly [schemaTypes]?: C;
    readonly formId: string;
    readonly schemaVersion: SchemaVersion;
    readonly schema: Readonly<FormSchema>;
    readonly nodes: ReadonlyMap<SchemaPath, CompiledNode>;
    readonly dataPaths: ReadonlySet<SchemaPath>;
    readonly rootChildren: readonly SchemaPath[];
    readonly edges: readonly CompiledEdge[];
    readonly topoOrder: readonly GraphNodeKey[];
    readonly stats: CompiledStats;
    readonly refs: CompiledRefs;
    readonly pointers: ReadonlyMap<string, string>;
    readonly textFormat?: unknown;
    readonly textFormatCustom?: boolean;
    readonly subtreeMount?: CompiledSubtreeMount;
    readonly externalDeps?: ReadonlySet<SchemaPath>;
    readonly externalEdges?: readonly CompiledExternalEdge[];
    readonly externalEffects?: readonly CompiledExternalEffect[];
}

export interface CompileSchemaOptions {
    readonly registry?: CompileRegistry;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly strict?: boolean;
    /** How to report pluginOptions referencing an unregistered plugin or version. Default: "error". */
    readonly onMissingPlugin?: "error" | "warning";
    readonly pointers?: ReadonlyMap<string, string>;
    readonly sources?: ReadonlyMap<string, MacroSource>;
    readonly textFormat?: unknown;
    readonly textFormatCustom?: boolean;
    /** Compile as an array-item subtree mounted against a parent CompiledSchema. */
    readonly subtree?: SubtreeCompileOptions;
}

export type CompileSchemaResult =
    | {
          readonly ok: true;
          readonly schema: CompiledSchema;
          readonly diagnostics: Diagnostic[];
      }
    | {
          readonly ok: false;
          readonly diagnostics: Diagnostic[];
      };

export interface ResolvedFieldPolicies {
    readonly whenHidden: NonNullable<FieldPolicies["whenHidden"]>;
    readonly whenDisabled: NonNullable<FieldPolicies["whenDisabled"]>;
    readonly validateHidden: boolean;
    readonly validateDisabled: boolean;
}

export const DEFAULT_FIELD_POLICIES: ResolvedFieldPolicies = {
    whenHidden: "keep",
    whenDisabled: "exclude",
    validateHidden: false,
    validateDisabled: false,
};

const BUILTIN_VALIDATORS: ReadonlySet<string> = new Set([
    "required",
    "min",
    "max",
    "min-length",
    "max-length",
    "min-items",
    "max-items",
    "pattern",
    "email",
    "url",
    "step",
    "in-options",
    "accept",
    "max-bytes",
    "expr",
    "equals",
]);

function escapeJsonPointerSegment(seg: string): string {
    return seg.replace(/~/g, "~0").replace(/\//g, "~1");
}

function validatePluginOptionsEntry(
    pluginOptions: Readonly<Record<string, Json>> | undefined,
    basePointer: string,
    nodeKind: NodeKind | undefined,
    schemaPath: SchemaPath | undefined,
    ctx: {
        readonly diagnostics: Diagnostic[];
        readonly registered?: ReadonlyMap<string, PluginOptionSpec> | undefined;
        readonly onMissingPlugin: "error" | "warning";
        readonly phase: DiagnosticPhase;
        readonly pointers?: ReadonlyMap<string, string> | undefined;
        readonly fixedPointer?: string | undefined;
    },
): void {
    if (!pluginOptions) {
        return;
    }
    const {
        diagnostics,
        registered,
        onMissingPlugin,
        phase,
        pointers,
        fixedPointer,
    } = ctx;
    for (const [rawKey, rawValue] of Object.entries(pluginOptions)) {
        const keyPtr =
            fixedPointer ??
            mapPointer(
                `${basePointer}/${escapeJsonPointerSegment(rawKey)}`,
                pointers,
            );
        const parsed = parsePluginOptionKey(rawKey);
        if (!parsed) {
            diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_OPTION_KEY",
                    phase,
                    `Invalid pluginOptions key '${rawKey}'. Expected '<pluginName>@<major>' where <major> is a positive integer and non-built-in plugin names start with 'x-'.`,
                    {
                        location: {
                            pointer: keyPtr,
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: { key: rawKey },
                    },
                ),
            );
            continue;
        }

        const spec = registered?.get(rawKey);
        if (!spec) {
            const registeredVersions: number[] = [];
            if (registered) {
                for (const regKey of registered.keys()) {
                    const regParsed = parsePluginOptionKey(regKey);
                    if (regParsed && regParsed.name === parsed.name) {
                        registeredVersions.push(regParsed.version);
                    }
                }
            }
            const versionNote =
                registeredVersions.length > 0
                    ? ` (registered version${registeredVersions.length > 1 ? "s" : ""}: ${registeredVersions.join(", ")}; requested: ${String(parsed.version)})`
                    : "";
            diagnostics.push(
                createDiagnostic(
                    onMissingPlugin === "warning"
                        ? "W_UNKNOWN_PLUGIN_OPTION"
                        : "E_UNKNOWN_PLUGIN_OPTION",
                    phase,
                    `Plugin option '${rawKey}' references an unregistered plugin or version${versionNote}.`,
                    {
                        location: {
                            pointer: keyPtr,
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: {
                            key: rawKey,
                            plugin: parsed.name,
                            requestedVersion: parsed.version,
                            ...(registeredVersions.length > 0
                                ? { registeredVersions }
                                : {}),
                        },
                    },
                ),
            );
            continue;
        }

        if (
            nodeKind !== undefined &&
            spec.nodeKinds !== undefined &&
            !spec.nodeKinds.includes(nodeKind)
        ) {
            diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_OPTION_NODE_KIND",
                    phase,
                    `Plugin '${rawKey}' options are not allowed on '${nodeKind}' nodes (allowed: ${spec.nodeKinds.join(", ")}).`,
                    {
                        location: {
                            pointer: keyPtr,
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: {
                            key: rawKey,
                            nodeKind,
                            allowedKinds: [...spec.nodeKinds],
                        },
                    },
                ),
            );
            continue;
        }

        const optionSchema = nodeKind === undefined ? spec.form : spec.node;
        if (!optionSchema) {
            diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_OPTIONS",
                    phase,
                    nodeKind === undefined
                        ? `Plugin '${rawKey}' does not accept form-level pluginOptions.`
                        : `Plugin '${rawKey}' does not accept node-level pluginOptions.`,
                    {
                        location: {
                            pointer: keyPtr,
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: { key: rawKey },
                    },
                ),
            );
            continue;
        }

        let result:
            | StandardSchemaV1.Result<unknown>
            | Promise<StandardSchemaV1.Result<unknown>>;
        try {
            result = optionSchema["~standard"].validate(rawValue);
        } catch (err) {
            diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_OPTIONS",
                    phase,
                    `Plugin '${rawKey}' option validator threw: ${err instanceof Error ? err.message : String(err)}`,
                    {
                        location: {
                            pointer: keyPtr,
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: { key: rawKey },
                    },
                ),
            );
            continue;
        }
        if (typeof result !== "object" || result === null) {
            diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_OPTIONS",
                    phase,
                    `Plugin '${rawKey}' option validator returned an invalid result.`,
                    {
                        location: {
                            pointer: keyPtr,
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: { key: rawKey },
                    },
                ),
            );
            continue;
        }
        if (
            "then" in result &&
            typeof (result as PromiseLike<unknown>).then === "function"
        ) {
            (result as PromiseLike<unknown>).then(undefined, () => {});
            diagnostics.push(
                createDiagnostic(
                    "E_PLUGIN_OPTIONS",
                    phase,
                    `Plugin '${rawKey}' option validator must be synchronous.`,
                    {
                        location: {
                            pointer: keyPtr,
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: { key: rawKey },
                    },
                ),
            );
            continue;
        }

        const syncResult = result as StandardSchemaV1.Result<unknown>;
        if (syncResult.issues && syncResult.issues.length > 0) {
            for (const issue of syncResult.issues) {
                const issuePtr =
                    fixedPointer ??
                    `${keyPtr}${formatStandardPath(issue.path)}`;
                diagnostics.push(
                    createDiagnostic(
                        "E_PLUGIN_OPTIONS",
                        phase,
                        `Invalid options for plugin '${rawKey}': ${issue.message}`,
                        {
                            location: {
                                pointer: issuePtr,
                                ...(schemaPath !== undefined
                                    ? { schemaPath }
                                    : {}),
                            },
                            detail: { key: rawKey },
                        },
                    ),
                );
            }
        }
    }
}

/**
 * Validates form-level and node-level `pluginOptions` on an already-compiled
 * schema against a runtime registry. Used by `FormEngine` when accepting a
 * precompiled schema so option payloads, scopes, and node kinds are checked
 * even if the schema was originally compiled with `onMissingPlugin: "warning"`.
 */
export function checkCompiledPluginOptions(
    compiled: CompiledSchema,
    registry?: CompileRegistry,
    options?: {
        readonly onMissingPlugin?: "error" | "warning";
        readonly phase?: DiagnosticPhase;
    },
): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const onMissingPlugin = options?.onMissingPlugin ?? "error";
    const phase = options?.phase ?? "call";
    validatePluginOptionsEntry(
        compiled.schema.pluginOptions,
        "/pluginOptions",
        undefined,
        undefined,
        {
            diagnostics,
            registered: registry?.pluginOptions,
            onMissingPlugin,
            phase,
        },
    );
    for (const compiledNode of compiled.nodes.values()) {
        validatePluginOptionsEntry(
            compiledNode.node.pluginOptions,
            `${compiledNode.pointer}/pluginOptions`,
            compiledNode.node.kind,
            compiledNode.schemaPath,
            {
                diagnostics,
                registered: registry?.pluginOptions,
                onMissingPlugin,
                phase,
                ...(compiledNode.source !== undefined
                    ? { fixedPointer: compiledNode.source.pointer }
                    : {}),
            },
        );
    }
    return diagnostics;
}

function mapPointer(
    pointer: string,
    pointers?: ReadonlyMap<string, string>,
): string {
    return pointers?.get(pointer) ?? pointer;
}

function mergePolicies(
    base: ResolvedFieldPolicies,
    override?: FieldPolicies,
): ResolvedFieldPolicies {
    if (!override) {
        return base;
    }
    return {
        whenHidden: override.whenHidden ?? base.whenHidden,
        whenDisabled: override.whenDisabled ?? base.whenDisabled,
        validateHidden: override.validateHidden ?? base.validateHidden,
        validateDisabled: override.validateDisabled ?? base.validateDisabled,
    };
}

function hasIsoOffset(value: string): boolean {
    return /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
}

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_NO_OFFSET_RE =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

function normalizeTemporalBound(
    value: string,
    granularity?: "date" | "time" | "date-time",
    timezone?: string,
): string {
    if (granularity === "date-time") {
        if (ISO_DATE_ONLY_RE.test(value)) {
            if (timezone === "utc") {
                return `${value}T00:00:00Z`;
            }
            if (timezone === "local" || timezone === undefined) {
                return `${value}T00:00:00`;
            }
        } else if (
            ISO_DATETIME_NO_OFFSET_RE.test(value) &&
            timezone === "utc"
        ) {
            return `${value}Z`;
        }
    }
    return value;
}

function compareDateTimeBounds(
    min: string,
    max: string,
    granularity?: "date" | "time" | "date-time",
    timezone?: string,
): number | null {
    const normMin = normalizeTemporalBound(min, granularity, timezone);
    const normMax = normalizeTemporalBound(max, granularity, timezone);
    if (hasIsoOffset(normMin) && hasIsoOffset(normMax)) {
        const minMs = Date.parse(normMin);
        const maxMs = Date.parse(normMax);
        if (Number.isNaN(minMs) || Number.isNaN(maxMs)) {
            return null;
        }
        return minMs - maxMs;
    }
    if (!hasIsoOffset(normMin) && !hasIsoOffset(normMax)) {
        return normMin < normMax ? -1 : normMin > normMax ? 1 : 0;
    }
    return null;
}

interface MutableCompiledNode {
    readonly id: CompiledNodeId;
    readonly schemaPath: SchemaPath;
    readonly isDataNode: boolean;
    readonly node: Node;
    readonly kind: Node["kind"];
    readonly fieldType?: string;
    readonly parent?: SchemaPath;
    readonly children: SchemaPath[];
    readonly dataScope: SchemaPath;
    readonly scopeAncestors: readonly SchemaPath[];
    readonly pointer: string;
    readonly facets: Partial<Record<Facet, CompiledExpr>>;
    readonly rules: CompiledRule[];
    readonly policies: ResolvedFieldPolicies;
    readonly source?: MacroSource;
}

function graphKey(node: string, facet: Facet): GraphNodeKey {
    return `${node}::${facet}`;
}

interface TarjanResult {
    readonly cycles: GraphNodeKey[][];
    readonly topoOrder: GraphNodeKey[];
}

function analyzeGraph(
    allNodes: ReadonlySet<GraphNodeKey>,
    edges: ReadonlyArray<{
        readonly from: GraphNodeKey;
        readonly to: GraphNodeKey;
    }>,
): TarjanResult {
    const adj = new Map<GraphNodeKey, GraphNodeKey[]>();
    const selfLoops = new Set<GraphNodeKey>();
    for (const node of allNodes) {
        adj.set(node, []);
    }
    for (const edge of edges) {
        if (!adj.has(edge.from)) {
            adj.set(edge.from, []);
        }
        if (!adj.has(edge.to)) {
            adj.set(edge.to, []);
        }
        adj.get(edge.from)?.push(edge.to);
        if (edge.from === edge.to) {
            selfLoops.add(edge.from);
        }
    }

    let index = 0;
    const indices = new Map<GraphNodeKey, number>();
    const lowlink = new Map<GraphNodeKey, number>();
    const onStack = new Set<GraphNodeKey>();
    const stack: GraphNodeKey[] = [];
    const sccs: GraphNodeKey[][] = [];

    interface Frame {
        readonly v: GraphNodeKey;
        readonly neighbors: readonly GraphNodeKey[];
        edgeIdx: number;
    }

    // Iterative Tarjan's SCC to avoid call-stack overflow on deep dependency chains.
    for (const root of adj.keys()) {
        if (indices.has(root)) {
            continue;
        }
        indices.set(root, index);
        lowlink.set(root, index);
        index++;
        stack.push(root);
        onStack.add(root);

        const callStack: Frame[] = [
            { v: root, neighbors: adj.get(root) ?? [], edgeIdx: 0 },
        ];

        while (callStack.length > 0) {
            const frame = callStack[callStack.length - 1];
            if (!frame) {
                break;
            }
            const { v, neighbors } = frame;
            if (frame.edgeIdx < neighbors.length) {
                const w = neighbors[frame.edgeIdx++];
                if (w === undefined) {
                    continue;
                }
                if (!indices.has(w)) {
                    indices.set(w, index);
                    lowlink.set(w, index);
                    index++;
                    stack.push(w);
                    onStack.add(w);
                    callStack.push({
                        v: w,
                        neighbors: adj.get(w) ?? [],
                        edgeIdx: 0,
                    });
                } else if (onStack.has(w)) {
                    lowlink.set(
                        v,
                        Math.min(lowlink.get(v) ?? 0, indices.get(w) ?? 0),
                    );
                }
            } else {
                callStack.pop();
                if (lowlink.get(v) === indices.get(v)) {
                    const component: GraphNodeKey[] = [];
                    while (stack.length > 0) {
                        const w = stack.pop();
                        if (!w) {
                            break;
                        }
                        onStack.delete(w);
                        component.push(w);
                        if (w === v) {
                            break;
                        }
                    }
                    sccs.push(component);
                }
                const parentFrame = callStack[callStack.length - 1];
                if (parentFrame) {
                    lowlink.set(
                        parentFrame.v,
                        Math.min(
                            lowlink.get(parentFrame.v) ?? 0,
                            lowlink.get(v) ?? 0,
                        ),
                    );
                }
            }
        }
    }

    const cycles: GraphNodeKey[][] = [];
    for (const scc of sccs) {
        if (scc.length > 1) {
            cycles.push(scc);
        } else if (scc.length === 1 && scc[0] && selfLoops.has(scc[0])) {
            cycles.push(scc);
        }
    }

    // Tarjan's algorithm emits SCCs in reverse topological order.
    const topoOrder: GraphNodeKey[] = [];
    for (let i = sccs.length - 1; i >= 0; i--) {
        const scc = sccs[i];
        if (scc) {
            for (const item of scc) {
                topoOrder.push(item);
            }
        }
    }

    return { cycles, topoOrder };
}

function isReachable(
    start: SchemaPath,
    target: SchemaPath,
    adjacency: ReadonlyMap<SchemaPath, ReadonlySet<SchemaPath>>,
): boolean {
    const visited = new Set<SchemaPath>();
    const queue: SchemaPath[] = [start];
    while (queue.length > 0) {
        const cur = queue.shift();
        if (cur === undefined || visited.has(cur)) {
            continue;
        }
        visited.add(cur);
        const nexts = adjacency.get(cur);
        if (!nexts) {
            continue;
        }
        for (const next of nexts) {
            if (next === target) {
                return true;
            }
            if (!visited.has(next)) {
                queue.push(next);
            }
        }
    }
    return false;
}

/**
 * Compile a validated, normalized FormSchema into a CompiledSchema (step 7 of
 * the schema load pipeline, 01 §7.3).
 */
export function compileSchema(
    schema: FormSchema,
    opts: CompileSchemaOptions = {},
): CompileSchemaResult {
    const limits = resolveLimits(opts.limits);
    const strict = opts.strict ?? false;
    const onMissingPlugin = opts.onMissingPlugin ?? "error";
    const registry = opts.registry;
    const allow = opts.allow;
    const pointers = opts.pointers;
    const sources = opts.sources;
    const subtree = opts.subtree;
    const diagnostics: Diagnostic[] = [];

    const EXT_PREFIX = "\0ext:";
    let subtreeMount: CompiledSubtreeMount | undefined;
    let subtreeParentAncestors: readonly SchemaPath[] | undefined;
    let subtreeRowScope: SchemaPath | undefined;
    let subtreeScalarItemPath: SchemaPath | undefined;
    const externalDeps = new Set<SchemaPath>();
    const externalEdges: CompiledExternalEdge[] = [];
    const externalEffects: CompiledExternalEffect[] = [];

    if (subtree !== undefined) {
        const mountNode = subtree.parent.nodes.get(subtree.mountPath);
        if (!mountNode || mountNode.kind !== "array") {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_PATH",
                    "compile",
                    `Subtree mountPath '${subtree.mountPath}' does not match an array node in the parent schema.`,
                    {
                        location: {
                            pointer: "/nodes",
                            schemaPath: subtree.mountPath,
                        },
                    },
                ),
            );
            return { ok: false, diagnostics };
        }
        subtreeRowScope = joinSchemaPath(subtree.mountPath, "[*]");
        subtreeParentAncestors = [...mountNode.scopeAncestors, subtreeRowScope];
        if (
            mountNode.node.kind === "array" &&
            mountNode.node.item.kind === "field"
        ) {
            subtreeScalarItemPath = mountNode.node.item.id as SchemaPath;
        }
        subtreeMount = {
            mountPath: subtree.mountPath,
            rowScope: subtreeRowScope,
            ...(subtreeScalarItemPath !== undefined
                ? { scalarItemPath: subtreeScalarItemPath }
                : {}),
        };
    }

    const nodes = new Map<SchemaPath, MutableCompiledNode>();
    const dataPaths = new Set<SchemaPath>();
    const rootChildren: SchemaPath[] = [];
    const firstPointerByDataPath = new Map<SchemaPath, string>();
    const refSets = new Map<AllowableRegistry, Set<string>>();

    let nextNodeSeq = 1;
    let maxExprDepth = 0;
    let maxExprSize = 0;
    let maxRegexLength = 0;

    function recordRef(
        kind: AllowableRegistry,
        id: string,
        pointer: string,
        schemaPath?: SchemaPath,
        registeredSet?: ReadonlySet<string>,
    ): boolean {
        let set = refSets.get(kind);
        if (!set) {
            set = new Set<string>();
            refSets.set(kind, set);
        }
        set.add(id);

        const allowErr = checkAllowId(
            kind,
            id,
            allow,
            "compile",
            mapPointer(pointer, pointers),
            schemaPath,
        );
        if (allowErr) {
            diagnostics.push(allowErr);
            return false;
        }

        if (registeredSet !== undefined && !registeredSet.has(id)) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_REGISTRY_ID",
                    "compile",
                    `Unknown ${kind} id '${id}'.`,
                    {
                        location: {
                            pointer: mapPointer(pointer, pointers),
                            ...(schemaPath !== undefined ? { schemaPath } : {}),
                        },
                        detail: { registry: kind, id },
                    },
                ),
            );
        }
        return true;
    }

    function validatePluginOptionsMap(
        pluginOptions: Readonly<Record<string, Json>> | undefined,
        basePointer: string,
        nodeKind: NodeKind | undefined,
        schemaPath: SchemaPath | undefined,
        fixedPointer?: string,
    ): void {
        validatePluginOptionsEntry(
            pluginOptions,
            basePointer,
            nodeKind,
            schemaPath,
            {
                diagnostics,
                registered: registry?.pluginOptions,
                onMissingPlugin,
                phase: "compile",
                ...(pointers !== undefined ? { pointers } : {}),
                ...(fixedPointer !== undefined ? { fixedPointer } : {}),
            },
        );
    }

    // Check top-level schema registry references.
    validatePluginOptionsMap(
        schema.pluginOptions,
        "/pluginOptions",
        undefined,
        undefined,
    );
    if (schema.localeSourceId !== undefined) {
        recordRef(
            "localeSources",
            schema.localeSourceId,
            "/localeSourceId",
            undefined,
            registry?.localeSources,
        );
    }
    if (schema.load?.entitySourceId !== undefined) {
        recordRef(
            "entitySources",
            schema.load.entitySourceId,
            "/load/entitySourceId",
            undefined,
            registry?.entitySources,
        );
    }
    if (schema.load?.transformerId !== undefined) {
        recordRef(
            "inboundTransformers",
            schema.load.transformerId,
            "/load/transformerId",
            undefined,
            registry?.inboundTransformers,
        );
    }
    if (schema.submission?.targetId !== undefined) {
        recordRef(
            "submitTargets",
            schema.submission.targetId,
            "/submission/targetId",
            undefined,
            registry?.submitTargets,
        );
    }
    if (schema.submission?.transformerId !== undefined) {
        recordRef(
            "outboundTransformers",
            schema.submission.transformerId,
            "/submission/transformerId",
            undefined,
            registry?.outboundTransformers,
        );
    }

    const basePolicies = mergePolicies(DEFAULT_FIELD_POLICIES, schema.policies);

    // Pass 1: Walk structure tree, assign SchemaPaths, detect duplicate data keys, inherit policies.
    function walkNode(
        node: Node,
        pointer: string,
        parent: SchemaPath | undefined,
        dataScope: SchemaPath,
        scopeAncestors: readonly SchemaPath[],
        inheritedPolicies: ResolvedFieldPolicies,
        arrayItemPath?: SchemaPath,
    ): SchemaPath | null {
        const mappedPtr = mapPointer(pointer, pointers);
        const source = sources?.get(pointer);
        const nodeId = asCompiledNodeId(`n${String(nextNodeSeq++)}`);
        const effectivePolicies =
            node.kind === "content"
                ? inheritedPolicies
                : mergePolicies(inheritedPolicies, {
                      ...(node.whenHidden !== undefined
                          ? { whenHidden: node.whenHidden }
                          : {}),
                      ...(node.whenDisabled !== undefined
                          ? { whenDisabled: node.whenDisabled }
                          : {}),
                      ...(node.validateHidden !== undefined
                          ? { validateHidden: node.validateHidden }
                          : {}),
                      ...(node.validateDisabled !== undefined
                          ? { validateDisabled: node.validateDisabled }
                          : {}),
                  });

        if (node.kind === "content") {
            const internalPath = `__content__:${pointer}` as SchemaPath;
            nodes.set(internalPath, {
                id: nodeId,
                schemaPath: internalPath,
                isDataNode: false,
                node,
                kind: "content",
                ...(parent !== undefined ? { parent } : {}),
                children: [],
                dataScope,
                scopeAncestors,
                pointer: mappedPtr,
                facets: {},
                rules: [],
                policies: effectivePolicies,
                ...(source ? { source } : {}),
            });
            return internalPath;
        }

        if (node.kind === "group") {
            if (arrayItemPath !== undefined && node.dataScope === false) {
                diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "compile",
                        "Array item groups always create a row data scope; 'dataScope: false' is not allowed.",
                        {
                            location: {
                                pointer: `${mappedPtr}/dataScope`,
                                schemaPath: arrayItemPath,
                                ...(source ? { source } : {}),
                            },
                        },
                    ),
                );
            }
            const createsScope = node.dataScope === true;
            const groupPath = createsScope
                ? (arrayItemPath ?? joinSchemaPath(dataScope, node.id))
                : (arrayItemPath ?? (`__group__:${pointer}` as SchemaPath));
            const isDataNode = createsScope || arrayItemPath !== undefined;

            if (isDataNode) {
                const existingPtr = firstPointerByDataPath.get(groupPath);
                if (existingPtr !== undefined) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_DUPLICATE_DATA_KEY",
                            "compile",
                            `Duplicate data path '${groupPath}'.`,
                            {
                                location: {
                                    pointer: mappedPtr,
                                    schemaPath: groupPath,
                                    ...(source ? { source } : {}),
                                },
                                related: [
                                    {
                                        pointer: existingPtr,
                                        note: "First declared here.",
                                    },
                                ],
                            },
                        ),
                    );
                } else {
                    firstPointerByDataPath.set(groupPath, mappedPtr);
                    dataPaths.add(groupPath);
                }
            }

            const childDataScope = createsScope
                ? groupPath
                : (arrayItemPath ?? dataScope);
            const childAncestors =
                createsScope && arrayItemPath === undefined
                    ? [...scopeAncestors, groupPath]
                    : scopeAncestors;

            const compiled: MutableCompiledNode = {
                id: nodeId,
                schemaPath: groupPath,
                isDataNode,
                node,
                kind: "group",
                ...(parent !== undefined ? { parent } : {}),
                children: [],
                dataScope: childDataScope,
                scopeAncestors: childAncestors,
                pointer: mappedPtr,
                facets: {},
                rules: [],
                policies: effectivePolicies,
                ...(source ? { source } : {}),
            };
            nodes.set(groupPath, compiled);

            for (let i = 0; i < node.nodes.length; i++) {
                const child = node.nodes[i];
                if (!child) {
                    continue;
                }
                const childPath = walkNode(
                    child,
                    `${pointer}/nodes/${String(i)}`,
                    groupPath,
                    childDataScope,
                    childAncestors,
                    effectivePolicies,
                );
                if (childPath !== null) {
                    compiled.children.push(childPath);
                }
            }

            return groupPath;
        }

        if (node.kind === "dynamic-group") {
            const createsScope = node.dataScope === true;
            const dgPath = createsScope
                ? (arrayItemPath ?? joinSchemaPath(dataScope, node.id))
                : (arrayItemPath ??
                  (`__dynamic_group__:${pointer}` as SchemaPath));
            const isDataNode = createsScope || arrayItemPath !== undefined;

            if (isDataNode) {
                const existingPtr = firstPointerByDataPath.get(dgPath);
                if (existingPtr !== undefined) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_DUPLICATE_DATA_KEY",
                            "compile",
                            `Duplicate data path '${dgPath}'.`,
                            {
                                location: {
                                    pointer: mappedPtr,
                                    schemaPath: dgPath,
                                    ...(source ? { source } : {}),
                                },
                                related: [
                                    {
                                        pointer: existingPtr,
                                        note: "First declared here.",
                                    },
                                ],
                            },
                        ),
                    );
                } else {
                    firstPointerByDataPath.set(dgPath, mappedPtr);
                    dataPaths.add(dgPath);
                }
            }

            const dgScope = createsScope
                ? dgPath
                : (arrayItemPath ?? dataScope);
            const dgAncestors =
                createsScope && arrayItemPath === undefined
                    ? [...scopeAncestors, dgPath]
                    : scopeAncestors;

            nodes.set(dgPath, {
                id: nodeId,
                schemaPath: dgPath,
                isDataNode,
                node,
                kind: "dynamic-group",
                ...(parent !== undefined ? { parent } : {}),
                children: [],
                dataScope: dgScope,
                scopeAncestors: dgAncestors,
                pointer: mappedPtr,
                facets: {},
                rules: [],
                policies: effectivePolicies,
                ...(source ? { source } : {}),
            });

            return dgPath;
        }

        if (node.kind === "array") {
            const arrayPath =
                arrayItemPath ?? joinSchemaPath(dataScope, node.id);
            const existingPtr = firstPointerByDataPath.get(arrayPath);
            if (existingPtr !== undefined) {
                diagnostics.push(
                    createDiagnostic(
                        "E_DUPLICATE_DATA_KEY",
                        "compile",
                        `Duplicate data path '${arrayPath}'.`,
                        {
                            location: {
                                pointer: mappedPtr,
                                schemaPath: arrayPath,
                                ...(source ? { source } : {}),
                            },
                            related: [
                                {
                                    pointer: existingPtr,
                                    note: "First declared here.",
                                },
                            ],
                        },
                    ),
                );
            } else {
                firstPointerByDataPath.set(arrayPath, mappedPtr);
                dataPaths.add(arrayPath);
            }

            const compiled: MutableCompiledNode = {
                id: nodeId,
                schemaPath: arrayPath,
                isDataNode: true,
                node,
                kind: "array",
                ...(parent !== undefined ? { parent } : {}),
                children: [],
                dataScope,
                scopeAncestors,
                pointer: mappedPtr,
                facets: {},
                rules: [],
                policies: effectivePolicies,
                ...(source ? { source } : {}),
            };
            nodes.set(arrayPath, compiled);

            const rowScope = joinSchemaPath(arrayPath, "[*]");
            dataPaths.add(rowScope);
            const rowAncestors = [...scopeAncestors, rowScope];

            const itemPath = walkNode(
                node.item,
                `${pointer}/item`,
                arrayPath,
                rowScope,
                rowAncestors,
                effectivePolicies,
                rowScope,
            );
            if (itemPath !== null) {
                compiled.children.push(itemPath);
            }

            return arrayPath;
        }

        // Field node
        const fieldPath = arrayItemPath ?? joinSchemaPath(dataScope, node.id);
        const existingPtr = firstPointerByDataPath.get(fieldPath);
        if (existingPtr !== undefined) {
            diagnostics.push(
                createDiagnostic(
                    "E_DUPLICATE_DATA_KEY",
                    "compile",
                    `Duplicate data path '${fieldPath}'.`,
                    {
                        location: {
                            pointer: mappedPtr,
                            schemaPath: fieldPath,
                            ...(source ? { source } : {}),
                        },
                        related: [
                            {
                                pointer: existingPtr,
                                note: "First declared here.",
                            },
                        ],
                    },
                ),
            );
        } else {
            firstPointerByDataPath.set(fieldPath, mappedPtr);
            dataPaths.add(fieldPath);
        }

        nodes.set(fieldPath, {
            id: nodeId,
            schemaPath: fieldPath,
            isDataNode: true,
            node,
            kind: "field",
            fieldType: node.fieldType,
            ...(parent !== undefined ? { parent } : {}),
            children: [],
            dataScope,
            scopeAncestors,
            pointer: mappedPtr,
            facets: {},
            rules: [],
            policies: effectivePolicies,
            ...(source ? { source } : {}),
        });

        return fieldPath;
    }

    for (let i = 0; i < schema.nodes.length; i++) {
        const node = schema.nodes[i];
        if (!node) {
            continue;
        }
        const path = walkNode(
            node,
            `/nodes/${String(i)}`,
            undefined,
            ROOT_SCHEMA_PATH,
            [ROOT_SCHEMA_PATH],
            basePolicies,
        );
        if (path !== null) {
            rootChildren.push(path);
        }
    }

    const totalNodes = nodes.size;
    if (totalNodes > limits.nodes) {
        diagnostics.push(
            createDiagnostic(
                "E_LIMIT_EXCEEDED",
                "compile",
                `Compiled node count (${String(totalNodes)}) exceeds limit ${String(limits.nodes)}.`,
                {
                    location: { pointer: "/nodes" },
                    detail: {
                        limit: "nodes",
                        max: limits.nodes,
                        actual: totalNodes,
                    },
                },
            ),
        );
    }

    // Pass 2: Resolve expressions, paths, implied rules, registry IDs, ranges, regexes, and build edges.
    const knownPathsForResolve: ReadonlySet<SchemaPath> = (() => {
        if (!subtree || !subtreeRowScope) {
            return dataPaths;
        }
        const merged = new Set<SchemaPath>(subtree.parent.dataPaths);
        merged.add(subtreeRowScope);
        for (const dp of dataPaths) {
            if (dp === ROOT_SCHEMA_PATH || dp === subtreeScalarItemPath) {
                merged.add(subtreeRowScope);
            } else {
                merged.add(joinSchemaPath(subtreeRowScope, dp));
            }
        }
        return merged;
    })();

    function effectiveAncestors(
        compiledNode: MutableCompiledNode,
    ): readonly SchemaPath[] {
        if (!subtreeParentAncestors || !subtreeRowScope) {
            return compiledNode.scopeAncestors;
        }
        if (compiledNode.scopeAncestors.length <= 1) {
            return subtreeParentAncestors;
        }
        return [
            ...subtreeParentAncestors,
            ...compiledNode.scopeAncestors
                .slice(1)
                .map((anc) => joinSchemaPath(subtreeRowScope!, anc)),
        ];
    }

    function toLocalSubtreePath(parentPath: SchemaPath): SchemaPath | null {
        if (!subtreeRowScope) {
            return parentPath;
        }
        if (parentPath === subtreeRowScope) {
            return subtreeScalarItemPath ?? ROOT_SCHEMA_PATH;
        }
        const prefix = `${subtreeRowScope}.`;
        if (parentPath.startsWith(prefix)) {
            const local = parentPath.slice(prefix.length) as SchemaPath;
            return dataPaths.has(local) ? local : null;
        }
        return null;
    }

    const edges: CompiledEdge[] = [];
    const optionsDepsByNode = new Map<SchemaPath, Set<SchemaPath>>();
    const onSelectTargets: Array<{
        readonly from: SchemaPath;
        readonly target: SchemaPath;
        readonly pointer: string;
    }> = [];

    function addOptionsDep(nodePath: SchemaPath, dep: SchemaPath): void {
        let set = optionsDepsByNode.get(nodePath);
        if (!set) {
            set = new Set<SchemaPath>();
            optionsDepsByNode.set(nodePath, set);
        }
        set.add(dep);
    }

    function compilePattern(
        pattern: string,
        pointer: string,
        schemaPath: SchemaPath,
    ): void {
        if (pattern.length > maxRegexLength) {
            maxRegexLength = pattern.length;
        }
        if (pattern.length > limits.regexLength) {
            diagnostics.push(
                createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    "compile",
                    `Regex pattern length (${String(pattern.length)}) exceeds limit ${String(limits.regexLength)}.`,
                    {
                        location: {
                            pointer: mapPointer(pointer, pointers),
                            schemaPath,
                        },
                        detail: {
                            limit: "regexLength",
                            max: limits.regexLength,
                            actual: pattern.length,
                        },
                    },
                ),
            );
            return;
        }
        try {
            if (registry?.regex) {
                registry.regex.compile(pattern, "u");
            } else {
                new RegExp(pattern, "u");
            }
        } catch (err) {
            const rawCode =
                err && typeof err === "object"
                    ? ((err as { diagnostic?: { code?: unknown } }).diagnostic
                          ?.code ?? (err as { code?: unknown }).code)
                    : undefined;
            const diagCode =
                rawCode === "E_UNSAFE_PATTERN" ||
                rawCode === "E_LIMIT_EXCEEDED" ||
                rawCode === "E_INVALID_PATTERN"
                    ? rawCode
                    : "E_INVALID_PATTERN";
            diagnostics.push(
                createDiagnostic(
                    diagCode,
                    "compile",
                    `Invalid regex pattern '${pattern}': ${err instanceof Error ? err.message : "unknown error"}`,
                    {
                        location: {
                            pointer: mapPointer(pointer, pointers),
                            schemaPath,
                        },
                    },
                ),
            );
        }
    }

    interface CompileExprContext {
        readonly compiledNode: MutableCompiledNode;
        readonly pointer: string;
        readonly allowOptionRoot?: boolean;
        readonly allowSelectedRoot?: boolean;
    }

    interface CompileExprOutput {
        readonly compiled?: CompiledExpr;
        readonly resolvedDeps: readonly string[];
        readonly aggregateDeps: ReadonlySet<string>;
    }

    function compileExpression(
        expr: Expression,
        ctx: CompileExprContext,
    ): CompileExprOutput {
        const mappedPtr = mapPointer(ctx.pointer, pointers);
        const exprStats = measureExpressionStats(expr.expr);
        if (exprStats.depth > maxExprDepth) {
            maxExprDepth = exprStats.depth;
        }
        if (exprStats.size > maxExprSize) {
            maxExprSize = exprStats.size;
        }
        if (exprStats.depth > limits.exprDepth) {
            diagnostics.push(
                createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    "compile",
                    `Expression nesting depth (${String(exprStats.depth)}) exceeds limit ${String(limits.exprDepth)}.`,
                    {
                        location: {
                            pointer: mappedPtr,
                            schemaPath: ctx.compiledNode.schemaPath,
                        },
                        detail: {
                            limit: "exprDepth",
                            max: limits.exprDepth,
                            actual: exprStats.depth,
                        },
                    },
                ),
            );
        }
        if (exprStats.size > limits.exprSize) {
            diagnostics.push(
                createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    "compile",
                    `Expression size (${String(exprStats.size)}) exceeds limit ${String(limits.exprSize)}.`,
                    {
                        location: {
                            pointer: mappedPtr,
                            schemaPath: ctx.compiledNode.schemaPath,
                        },
                        detail: {
                            limit: "exprSize",
                            max: limits.exprSize,
                            actual: exprStats.size,
                        },
                    },
                ),
            );
        }

        // Check `fn` language registered function reference.
        if (
            expr.lang === "fn" &&
            expr.expr !== null &&
            typeof expr.expr === "object" &&
            !Array.isArray(expr.expr) &&
            typeof expr.expr["name"] === "string"
        ) {
            recordRef(
                "functions",
                expr.expr["name"],
                `${ctx.pointer}/expr/name`,
                ctx.compiledNode.schemaPath,
                registry?.functions,
            );
        }

        const evaluatorAllowed = recordRef(
            "evaluators",
            expr.lang,
            `${ctx.pointer}/lang`,
            ctx.compiledNode.schemaPath,
        );
        const evaluator = registry?.evaluators?.get(expr.lang);
        const resolvedDeps: string[] = [];
        const aggregateDeps = new Set<string>();
        let compiled: CompiledExpr | undefined;

        if (!evaluatorAllowed) {
            return { resolvedDeps, aggregateDeps };
        }

        if (!evaluator) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_REGISTRY_ID",
                    "compile",
                    `Unknown evaluators id '${expr.lang}'.`,
                    {
                        location: {
                            pointer: mapPointer(
                                `${ctx.pointer}/lang`,
                                pointers,
                            ),
                            schemaPath: ctx.compiledNode.schemaPath,
                        },
                        detail: { registry: "evaluators", id: expr.lang },
                    },
                ),
            );
            return { resolvedDeps, aggregateDeps };
        }

        if (evaluator) {
            try {
                compiled = evaluator.compile(expr.expr);
                const rawDeps = evaluator.collectDeps(expr.expr);
                for (const rawDep of rawDeps) {
                    const parsed = parsePathRef(rawDep, {
                        ...(ctx.allowOptionRoot
                            ? { allowOptionRoot: true }
                            : {}),
                        ...(ctx.allowSelectedRoot
                            ? { allowSelectedRoot: true }
                            : {}),
                        inExpression: true,
                        pointer: mappedPtr,
                        schemaPath: ctx.compiledNode.schemaPath,
                    });
                    if (!parsed.ok) {
                        diagnostics.push(parsed.diagnostic);
                        continue;
                    }
                    const resolved = resolvePathRef(
                        parsed.parsed,
                        effectiveAncestors(ctx.compiledNode),
                        {
                            mode: "read",
                            pointer: mappedPtr,
                            schemaPath: ctx.compiledNode.schemaPath,
                            knownPaths: knownPathsForResolve,
                        },
                    );
                    if (!resolved.ok) {
                        diagnostics.push(resolved.diagnostic);
                        continue;
                    }
                    if (resolved.resolved.kind === "node") {
                        const isAggregate =
                            parsed.parsed.kind === "absolute" &&
                            parsed.parsed.hasWildcard;
                        if (subtree) {
                            const local = toLocalSubtreePath(
                                resolved.resolved.schemaPath,
                            );
                            if (local !== null) {
                                resolvedDeps.push(local);
                                if (isAggregate) {
                                    aggregateDeps.add(local);
                                    const extToken = `${EXT_PREFIX}${resolved.resolved.schemaPath}`;
                                    resolvedDeps.push(extToken);
                                    aggregateDeps.add(extToken);
                                }
                            } else {
                                const extToken = `${EXT_PREFIX}${resolved.resolved.schemaPath}`;
                                resolvedDeps.push(extToken);
                                if (isAggregate) {
                                    aggregateDeps.add(extToken);
                                }
                            }
                        } else {
                            resolvedDeps.push(resolved.resolved.schemaPath);
                            if (isAggregate) {
                                aggregateDeps.add(resolved.resolved.schemaPath);
                            }
                        }
                    } else if (resolved.resolved.root === "context") {
                        resolvedDeps.push(resolved.resolved.target);
                    } else if (subtree && resolved.resolved.root === "index") {
                        resolvedDeps.push(`${EXT_PREFIX}$index`);
                    }
                }
            } catch (err) {
                diagnostics.push(
                    createDiagnostic(
                        "E_DYNAMIC_PATH",
                        "compile",
                        `Failed to compile '${expr.lang}' expression: ${err instanceof Error ? err.message : "unknown error"}`,
                        {
                            location: {
                                pointer: mappedPtr,
                                schemaPath: ctx.compiledNode.schemaPath,
                            },
                        },
                    ),
                );
            }
        }

        return {
            ...(compiled ? { compiled } : {}),
            resolvedDeps,
            aggregateDeps,
        };
    }

    function resolveSchemaPath(
        rawPath: string,
        compiledNode: MutableCompiledNode,
        pointer: string,
        mode: "read" | "write",
        extra?: {
            allowOptionRoot?: boolean;
            allowSelectedRoot?: boolean;
            allowWildcardWrite?: boolean;
        },
    ): SchemaPath | string | null {
        const mappedPtr = mapPointer(pointer, pointers);
        if (mode === "write" && rawPath === "$index") {
            diagnostics.push(
                createDiagnostic(
                    "E_READ_ONLY_PATH",
                    "compile",
                    `'$index' is read-only and cannot be used as a write target.`,
                    {
                        location: {
                            pointer: mappedPtr,
                            schemaPath: compiledNode.schemaPath,
                        },
                    },
                ),
            );
            return null;
        }
        const parsed = parsePathRef(rawPath, {
            ...(extra?.allowOptionRoot ? { allowOptionRoot: true } : {}),
            ...(extra?.allowSelectedRoot ? { allowSelectedRoot: true } : {}),
            pointer: mappedPtr,
            schemaPath: compiledNode.schemaPath,
        });
        if (!parsed.ok) {
            diagnostics.push(parsed.diagnostic);
            return null;
        }
        const resolved = resolvePathRef(
            parsed.parsed,
            effectiveAncestors(compiledNode),
            {
                mode,
                ...(extra?.allowWildcardWrite
                    ? { allowWildcardWrite: true }
                    : {}),
                pointer: mappedPtr,
                schemaPath: compiledNode.schemaPath,
                knownPaths: knownPathsForResolve,
            },
        );
        if (!resolved.ok) {
            diagnostics.push(resolved.diagnostic);
            return null;
        }
        if (resolved.resolved.kind !== "node") {
            return resolved.resolved.target;
        }
        if (subtree) {
            const local = toLocalSubtreePath(resolved.resolved.schemaPath);
            if (local === null) {
                return `${EXT_PREFIX}${resolved.resolved.schemaPath}`;
            }
            return local;
        }
        return resolved.resolved.schemaPath;
    }

    function compileTextParams(
        text: Text | undefined,
        compiledNode: MutableCompiledNode,
        pointer: string,
        facet: "label" | "message" | "options",
    ): void {
        if (!text || typeof text === "string" || !text.params) {
            return;
        }
        for (const [paramKey, paramVal] of Object.entries(text.params)) {
            if (isExpression(paramVal)) {
                const res = compileExpression(paramVal, {
                    compiledNode,
                    pointer: `${pointer}/params/${paramKey}`,
                });
                for (const dep of res.resolvedDeps) {
                    edges.push({
                        from: dep,
                        fromFacet: "value",
                        to: compiledNode.schemaPath,
                        toFacet: facet,
                        kind: "read",
                    });
                }
            }
        }
    }

    function compileOptionItems(
        items: readonly SelectOption[],
        compiledNode: MutableCompiledNode,
        pointer: string,
    ): void {
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (!item) {
                continue;
            }
            compileTextParams(
                item.label,
                compiledNode,
                `${pointer}/${String(i)}/label`,
                "label",
            );
            if (typeof item.group === "object" && item.group !== null) {
                compileTextParams(
                    item.group.label,
                    compiledNode,
                    `${pointer}/${String(i)}/group/label`,
                    "label",
                );
            }
        }
    }

    function compileOptions(
        options: OptionsSource,
        compiledNode: MutableCompiledNode,
        pointer: string,
    ): void {
        const target = compiledNode.schemaPath;

        if (options.source === "static") {
            compileOptionItems(options.items, compiledNode, `${pointer}/items`);
        } else if (options.source === "map") {
            for (const [mapKey, items] of Object.entries(options.map)) {
                compileOptionItems(
                    items,
                    compiledNode,
                    `${pointer}/map/${mapKey}`,
                );
            }
            if (options.fallback) {
                compileOptionItems(
                    options.fallback,
                    compiledNode,
                    `${pointer}/fallback`,
                );
            }
            if (typeof options.key === "string") {
                const resolved = resolveSchemaPath(
                    options.key,
                    compiledNode,
                    `${pointer}/key`,
                    "read",
                );
                if (resolved !== null) {
                    edges.push({
                        from: resolved,
                        fromFacet: "value",
                        to: target,
                        toFacet: "options",
                        kind: "read",
                    });
                    if (dataPaths.has(resolved as SchemaPath)) {
                        addOptionsDep(target, resolved as SchemaPath);
                    }
                    const parentNode = resolved.startsWith(EXT_PREFIX)
                        ? subtree?.parent.nodes.get(
                              resolved.slice(EXT_PREFIX.length) as SchemaPath,
                          )
                        : nodes.get(resolved as SchemaPath);
                    if (
                        parentNode?.kind === "field" &&
                        parentNode.fieldType === "multi-choice"
                    ) {
                        const seen = new Map<string, string>();
                        for (const [mapKey, items] of Object.entries(
                            options.map,
                        )) {
                            for (const item of items) {
                                const valKey = JSON.stringify(item.value);
                                const firstKey = seen.get(valKey);
                                if (firstKey !== undefined) {
                                    diagnostics.push(
                                        createDiagnostic(
                                            "E_AMBIGUOUS_OPTION",
                                            "compile",
                                            `Duplicate option value ${valKey} in map under keys '${firstKey}' and '${mapKey}' for multi-choice parent '${resolved}'.`,
                                            {
                                                location: {
                                                    pointer: mapPointer(
                                                        `${pointer}/map/${mapKey}`,
                                                        pointers,
                                                    ),
                                                    schemaPath: target,
                                                },
                                                detail: {
                                                    value: item.value,
                                                    keys: [firstKey, mapKey],
                                                },
                                            },
                                        ),
                                    );
                                } else {
                                    seen.set(valKey, mapKey);
                                }
                            }
                        }
                    }
                }
            } else {
                const res = compileExpression(options.key, {
                    compiledNode,
                    pointer: `${pointer}/key`,
                });
                for (const dep of res.resolvedDeps) {
                    edges.push({
                        from: dep,
                        fromFacet: "value",
                        to: target,
                        toFacet: "options",
                        kind: "read",
                    });
                    if (dataPaths.has(dep as SchemaPath)) {
                        addOptionsDep(target, dep as SchemaPath);
                    }
                }
                if (options.key.lang === "json-logic") {
                    const catVarRefs = collectJsonLogicOpVarRefs(
                        options.key.expr,
                        "cat",
                    );
                    let catReadsMultiChoice = false;
                    for (const ref of catVarRefs) {
                        const parsed = parsePathRef(ref, {
                            pointer: mapPointer(`${pointer}/key`, pointers),
                            schemaPath: target,
                        });
                        if (!parsed.ok) continue;
                        const resolved = resolvePathRef(
                            parsed.parsed,
                            effectiveAncestors(compiledNode),
                            {
                                mode: "read",
                                pointer: mapPointer(`${pointer}/key`, pointers),
                                schemaPath: target,
                                knownPaths: knownPathsForResolve,
                            },
                        );
                        if (!resolved.ok || resolved.resolved.kind !== "node") {
                            continue;
                        }
                        const depNode = subtree
                            ? (subtree.parent.nodes.get(
                                  resolved.resolved.schemaPath,
                              ) ??
                              nodes.get(
                                  toLocalSubtreePath(
                                      resolved.resolved.schemaPath,
                                  ) ?? resolved.resolved.schemaPath,
                              ))
                            : nodes.get(resolved.resolved.schemaPath);
                        if (
                            depNode?.kind === "field" &&
                            depNode.fieldType === "multi-choice"
                        ) {
                            catReadsMultiChoice = true;
                            break;
                        }
                    }
                    if (catReadsMultiChoice) {
                        diagnostics.push(
                            createDiagnostic(
                                "W_ARRAY_IN_KEY",
                                "compile",
                                `Map key expression at '${target}' mixes a multi-choice array value into a string operator ('cat').`,
                                {
                                    location: {
                                        pointer: mapPointer(
                                            `${pointer}/key`,
                                            pointers,
                                        ),
                                        schemaPath: target,
                                    },
                                },
                            ),
                        );
                    }
                }
            }
        }

        if (options.source === "provider") {
            recordRef(
                "optionsProviders",
                options.providerId,
                `${pointer}/providerId`,
                target,
                registry?.optionsProviders,
            );
            if (options.queryTransformerId !== undefined) {
                recordRef(
                    "queryTransformers",
                    options.queryTransformerId,
                    `${pointer}/queryTransformerId`,
                    target,
                    registry?.queryTransformers,
                );
            }
            if (options.resultTransformerId !== undefined) {
                recordRef(
                    "resultTransformers",
                    options.resultTransformerId,
                    `${pointer}/resultTransformerId`,
                    target,
                    registry?.resultTransformers,
                );
            }
            if (options.dependsOn === undefined) {
                diagnostics.push(
                    createDiagnostic(
                        "E_PROVIDER_DEPS_REQUIRED",
                        "compile",
                        `Provider option source '${options.providerId}' must declare 'dependsOn' (use [] if independent).`,
                        {
                            location: {
                                pointer: mapPointer(pointer, pointers),
                                schemaPath: target,
                            },
                        },
                    ),
                );
            } else {
                for (let i = 0; i < options.dependsOn.length; i++) {
                    const depRef = options.dependsOn[i];
                    if (depRef === undefined) {
                        continue;
                    }
                    const resolved = resolveSchemaPath(
                        depRef,
                        compiledNode,
                        `${pointer}/dependsOn/${String(i)}`,
                        "read",
                    );
                    if (resolved !== null) {
                        edges.push({
                            from: resolved,
                            fromFacet: "value",
                            to: target,
                            toFacet: "options",
                            kind: "read",
                        });
                        if (dataPaths.has(resolved as SchemaPath)) {
                            addOptionsDep(target, resolved as SchemaPath);
                        }
                    }
                }
            }
        }

        if (options.source === "static" && options.filter) {
            const res = compileExpression(options.filter, {
                compiledNode,
                pointer: `${pointer}/filter`,
                allowOptionRoot: true,
            });
            for (const dep of res.resolvedDeps) {
                edges.push({
                    from: dep,
                    fromFacet: "value",
                    to: target,
                    toFacet: "options",
                    kind: "read",
                });
                if (dataPaths.has(dep as SchemaPath)) {
                    addOptionsDep(target, dep as SchemaPath);
                }
            }
        }

        if (options.disableWhen) {
            const res = compileExpression(options.disableWhen, {
                compiledNode,
                pointer: `${pointer}/disableWhen`,
                allowOptionRoot: true,
            });
            for (const dep of res.resolvedDeps) {
                edges.push({
                    from: dep,
                    fromFacet: "value",
                    to: target,
                    toFacet: "options",
                    kind: "read",
                });
                if (dataPaths.has(dep as SchemaPath)) {
                    addOptionsDep(target, dep as SchemaPath);
                }
            }
        }
    }

    function compileValidations(
        node: Field | ArrayNode<Node> | Group<Node> | DynamicGroup,
        compiledNode: MutableCompiledNode,
        pointer: string,
    ): void {
        const explicitRules = node.validations ?? [];
        const explicitTypes = new Set(explicitRules.map((r) => r.type));
        const impliedRules: ValidationRule[] = [];

        if (node.kind === "field") {
            if (node.fieldType === "text") {
                if (
                    node.minLength !== undefined &&
                    !explicitTypes.has("min-length")
                ) {
                    impliedRules.push({
                        type: "min-length",
                        value: node.minLength,
                    });
                }
                if (
                    node.maxLength !== undefined &&
                    !explicitTypes.has("max-length")
                ) {
                    impliedRules.push({
                        type: "max-length",
                        value: node.maxLength,
                    });
                }
            } else if (node.fieldType === "number") {
                if (node.min !== undefined && !explicitTypes.has("min")) {
                    impliedRules.push({ type: "min", value: node.min });
                }
                if (node.max !== undefined && !explicitTypes.has("max")) {
                    impliedRules.push({ type: "max", value: node.max });
                }
                if (node.step !== undefined && !explicitTypes.has("step")) {
                    impliedRules.push({ type: "step", value: node.step });
                }
            } else if (node.fieldType === "date-time") {
                if (node.min !== undefined && !explicitTypes.has("min")) {
                    impliedRules.push({ type: "min", value: node.min });
                }
                if (node.max !== undefined && !explicitTypes.has("max")) {
                    impliedRules.push({ type: "max", value: node.max });
                }
            } else if (
                node.fieldType === "choice" ||
                node.fieldType === "multi-choice"
            ) {
                if (
                    node.options &&
                    node.validateInOptions !== false &&
                    !explicitTypes.has("in-options")
                ) {
                    impliedRules.push({ type: "in-options" });
                }
                if (node.fieldType === "multi-choice") {
                    if (
                        node.minSelected !== undefined &&
                        !explicitTypes.has("min-items")
                    ) {
                        impliedRules.push({
                            type: "min-items",
                            value: node.minSelected,
                        });
                    }
                    if (
                        node.maxSelected !== undefined &&
                        !explicitTypes.has("max-items")
                    ) {
                        impliedRules.push({
                            type: "max-items",
                            value: node.maxSelected,
                        });
                    }
                }
            } else if (
                node.fieldType === "asset" ||
                node.fieldType === "multi-asset"
            ) {
                if (node.accept !== undefined && !explicitTypes.has("accept")) {
                    impliedRules.push({
                        type: "accept",
                        value: [...node.accept],
                    });
                }
                if (
                    node.maxBytes !== undefined &&
                    !explicitTypes.has("max-bytes")
                ) {
                    impliedRules.push({
                        type: "max-bytes",
                        value: node.maxBytes,
                    });
                }
                if (
                    node.fieldType === "multi-asset" &&
                    node.maxFiles !== undefined &&
                    !explicitTypes.has("max-items")
                ) {
                    impliedRules.push({
                        type: "max-items",
                        value: node.maxFiles,
                    });
                }
            }
        } else if (node.kind === "array") {
            // array node
            const reqCond = node.conditions?.required;
            if (
                reqCond !== undefined &&
                reqCond !== false &&
                (node.minItems === undefined || node.minItems < 1) &&
                !explicitTypes.has("min-items")
            ) {
                impliedRules.push({
                    type: "min-items",
                    value: 1,
                    ...(isExpression(reqCond) ? { when: reqCond } : {}),
                });
            }
            if (
                node.minItems !== undefined &&
                !explicitTypes.has("min-items")
            ) {
                impliedRules.push({ type: "min-items", value: node.minItems });
            }
            if (
                node.maxItems !== undefined &&
                !explicitTypes.has("max-items")
            ) {
                impliedRules.push({ type: "max-items", value: node.maxItems });
            }
        }

        const allRules: Array<{
            readonly rule: ValidationRule;
            readonly implied: boolean;
            readonly rulePtr: string;
        }> = [
            ...impliedRules.map((rule) => ({
                rule,
                implied: true,
                rulePtr: pointer,
            })),
            ...explicitRules.map((rule, idx) => ({
                rule,
                implied: false,
                rulePtr: `${pointer}/validations/${String(idx)}`,
            })),
        ];

        for (const { rule, implied, rulePtr } of allRules) {
            if (!BUILTIN_VALIDATORS.has(rule.type)) {
                recordRef(
                    "validators",
                    rule.type,
                    `${rulePtr}/type`,
                    compiledNode.schemaPath,
                    registry?.validators,
                );
            }

            let compiledParam: CompiledExpr | Json | undefined;
            if (rule.type === "pattern") {
                if (isExpression(rule.value)) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_DYNAMIC_PATTERN",
                            "compile",
                            "A 'pattern' validation rule's 'value' must be a literal string, not an Expression.",
                            {
                                location: {
                                    pointer: mapPointer(
                                        `${rulePtr}/value`,
                                        pointers,
                                    ),
                                    schemaPath: compiledNode.schemaPath,
                                },
                            },
                        ),
                    );
                } else if (typeof rule.value === "string") {
                    compilePattern(
                        rule.value,
                        `${rulePtr}/value`,
                        compiledNode.schemaPath,
                    );
                    compiledParam = rule.value;
                }
            } else if (rule.type === "equals") {
                if (typeof rule.value === "string") {
                    const resolved = resolveSchemaPath(
                        rule.value,
                        compiledNode,
                        `${rulePtr}/value`,
                        "read",
                    );
                    if (resolved !== null) {
                        compiledParam = resolved.startsWith(EXT_PREFIX)
                            ? resolved.slice(EXT_PREFIX.length)
                            : resolved;
                        edges.push({
                            from: resolved,
                            fromFacet: "value",
                            to: compiledNode.schemaPath,
                            toFacet: "validation",
                            kind: "read",
                        });
                    }
                } else if (rule.value !== undefined) {
                    if (isExpression(rule.value)) {
                        const res = compileExpression(rule.value, {
                            compiledNode,
                            pointer: `${rulePtr}/value`,
                        });
                        compiledParam = res.compiled;
                        for (const dep of res.resolvedDeps) {
                            edges.push({
                                from: dep,
                                fromFacet: "value",
                                to: compiledNode.schemaPath,
                                toFacet: "validation",
                                kind: "read",
                                ...(res.aggregateDeps.has(dep)
                                    ? { aggregate: true }
                                    : {}),
                            });
                        }
                    } else {
                        compiledParam = rule.value;
                    }
                }
            } else if (rule.value !== undefined) {
                if (isExpression(rule.value)) {
                    const res = compileExpression(rule.value, {
                        compiledNode,
                        pointer: `${rulePtr}/value`,
                    });
                    compiledParam = res.compiled;
                    for (const dep of res.resolvedDeps) {
                        edges.push({
                            from: dep,
                            fromFacet: "value",
                            to: compiledNode.schemaPath,
                            toFacet: "validation",
                            kind: "read",
                            ...(res.aggregateDeps.has(dep)
                                ? { aggregate: true }
                                : {}),
                        });
                    }
                } else {
                    compiledParam = rule.value;
                }
            }

            let compiledWhen: CompiledExpr | undefined;
            if (rule.when !== undefined && isExpression(rule.when)) {
                const res = compileExpression(rule.when, {
                    compiledNode,
                    pointer: `${rulePtr}/when`,
                });
                compiledWhen = res.compiled;
                for (const dep of res.resolvedDeps) {
                    edges.push({
                        from: dep,
                        fromFacet: "value",
                        to: compiledNode.schemaPath,
                        toFacet: "validation",
                        kind: "read",
                        ...(res.aggregateDeps.has(dep)
                            ? { aggregate: true }
                            : {}),
                    });
                }
            }

            if (rule.dependsOn) {
                for (let i = 0; i < rule.dependsOn.length; i++) {
                    const depRef = rule.dependsOn[i];
                    if (depRef === undefined) {
                        continue;
                    }
                    const resolved = resolveSchemaPath(
                        depRef,
                        compiledNode,
                        `${rulePtr}/dependsOn/${String(i)}`,
                        "read",
                    );
                    if (resolved !== null) {
                        const isAgg =
                            depRef.startsWith("/") &&
                            (resolved.includes("[*]") ||
                                depRef.includes("[*]"));
                        edges.push({
                            from: resolved,
                            fromFacet: "value",
                            to: compiledNode.schemaPath,
                            toFacet: "validation",
                            kind: "read",
                            ...(isAgg ? { aggregate: true } : {}),
                        });
                        if (
                            subtree &&
                            isAgg &&
                            !resolved.startsWith(EXT_PREFIX) &&
                            subtreeRowScope
                        ) {
                            const parentPath =
                                resolved === subtreeScalarItemPath ||
                                resolved === ROOT_SCHEMA_PATH
                                    ? subtreeRowScope
                                    : joinSchemaPath(
                                          subtreeRowScope,
                                          resolved as SchemaPath,
                                      );
                            edges.push({
                                from: `${EXT_PREFIX}${parentPath}`,
                                fromFacet: "value",
                                to: compiledNode.schemaPath,
                                toFacet: "validation",
                                kind: "read",
                                aggregate: true,
                            });
                        }
                    }
                }
            }

            compileTextParams(
                rule.message,
                compiledNode,
                `${rulePtr}/message`,
                "message",
            );

            compiledNode.rules.push({
                type: rule.type,
                implied,
                ...(compiledParam !== undefined
                    ? { param: compiledParam }
                    : {}),
                ...(compiledWhen !== undefined ? { when: compiledWhen } : {}),
                rule,
            });
        }
    }

    function compileEffects(
        effects: readonly Effect[],
        compiledNode: MutableCompiledNode,
        pointer: string,
        isOnSelect: boolean,
    ): void {
        for (let i = 0; i < effects.length; i++) {
            const eff = effects[i];
            if (!eff) {
                continue;
            }
            const effPtr = `${pointer}/${String(i)}`;
            if (eff.action.startsWith("x-")) {
                recordRef(
                    "effectHandlers",
                    eff.action,
                    `${effPtr}/action`,
                    compiledNode.schemaPath,
                    registry?.effectHandlers,
                );
            }

            const target = resolveSchemaPath(
                eff.target,
                compiledNode,
                `${effPtr}/target`,
                "write",
                { allowWildcardWrite: true },
            );

            const extraDeps: string[] = [];
            if (eff.when !== undefined && isExpression(eff.when)) {
                const res = compileExpression(eff.when, {
                    compiledNode,
                    pointer: `${effPtr}/when`,
                    ...(isOnSelect ? { allowSelectedRoot: true } : {}),
                });
                extraDeps.push(...res.resolvedDeps);
            }
            if (eff.value !== undefined && isExpression(eff.value)) {
                const res = compileExpression(eff.value, {
                    compiledNode,
                    pointer: `${effPtr}/value`,
                    ...(isOnSelect ? { allowSelectedRoot: true } : {}),
                });
                extraDeps.push(...res.resolvedDeps);
            }

            if (target !== null && target.startsWith(EXT_PREFIX)) {
                externalEffects.push({
                    source: compiledNode.schemaPath,
                    target: target.slice(EXT_PREFIX.length) as SchemaPath,
                    action: eff.action,
                    ...(eff.on !== undefined ? { on: eff.on } : {}),
                    isOnSelect,
                });
                continue;
            }

            const isValueWriting =
                eff.action === "set" ||
                eff.action === "clear" ||
                eff.action === "reset" ||
                eff.action === "revert";

            if (
                target !== null &&
                dataPaths.has(target as SchemaPath) &&
                isValueWriting
            ) {
                const targetPath = target as SchemaPath;
                if (isOnSelect) {
                    onSelectTargets.push({
                        from: compiledNode.schemaPath,
                        target: targetPath,
                        pointer: effPtr,
                    });
                    edges.push({
                        from: compiledNode.schemaPath,
                        fromFacet: "value",
                        to: targetPath,
                        toFacet: "value",
                        kind: "event-only",
                        writerKind: "on-select",
                    });
                } else {
                    // Self-effect A -> A is explicitly exempted from static cycle detection (04 §5.2).
                    if (compiledNode.schemaPath !== targetPath) {
                        edges.push({
                            from: compiledNode.schemaPath,
                            fromFacet: "value",
                            to: targetPath,
                            toFacet: "value",
                            kind: "write",
                            writerKind: "effect",
                        });
                    }
                    for (const dep of extraDeps) {
                        if (dep !== targetPath) {
                            edges.push({
                                from: dep,
                                fromFacet: "value",
                                to: targetPath,
                                toFacet: "value",
                                kind: "write",
                                writerKind: "effect",
                            });
                        }
                    }
                }
            }
        }
    }

    // Iterate over every compiled node for Pass 2.
    for (const compiledNode of nodes.values()) {
        const { node, schemaPath, pointer } = compiledNode;

        validatePluginOptionsMap(
            node.pluginOptions,
            `${pointer}/pluginOptions`,
            node.kind,
            schemaPath,
            compiledNode.source?.pointer,
        );

        // Structural visibility/disabled inheritance edges from parent.
        if (compiledNode.parent !== undefined) {
            edges.push({
                from: compiledNode.parent,
                fromFacet: "visible",
                to: schemaPath,
                toFacet: "visible",
                kind: "structural",
            });
            if (node.kind !== "content") {
                edges.push({
                    from: compiledNode.parent,
                    fromFacet: "disabled",
                    to: schemaPath,
                    toFacet: "disabled",
                    kind: "structural",
                });
                edges.push({
                    from: compiledNode.parent,
                    fromFacet: "read-only",
                    to: schemaPath,
                    toFacet: "read-only",
                    kind: "structural",
                });
            }
        }

        // Conditions
        const conditions = node.conditions;
        if (conditions) {
            if (conditions.visible && isExpression(conditions.visible)) {
                const res = compileExpression(conditions.visible, {
                    compiledNode,
                    pointer: `${pointer}/conditions/visible`,
                });
                if (res.compiled) {
                    compiledNode.facets.visible = res.compiled;
                }
                for (const dep of res.resolvedDeps) {
                    edges.push({
                        from: dep,
                        fromFacet: "value",
                        to: schemaPath,
                        toFacet: "visible",
                        kind: "read",
                        ...(res.aggregateDeps.has(dep)
                            ? { aggregate: true }
                            : {}),
                    });
                }
            }

            if (node.kind !== "content") {
                const fullCond = conditions as NonNullable<Field["conditions"]>;
                if (fullCond.disabled && isExpression(fullCond.disabled)) {
                    const res = compileExpression(fullCond.disabled, {
                        compiledNode,
                        pointer: `${pointer}/conditions/disabled`,
                    });
                    if (res.compiled) {
                        compiledNode.facets.disabled = res.compiled;
                    }
                    for (const dep of res.resolvedDeps) {
                        edges.push({
                            from: dep,
                            fromFacet: "value",
                            to: schemaPath,
                            toFacet: "disabled",
                            kind: "read",
                            ...(res.aggregateDeps.has(dep)
                                ? { aggregate: true }
                                : {}),
                        });
                    }
                }
                if (fullCond.readOnly && isExpression(fullCond.readOnly)) {
                    const res = compileExpression(fullCond.readOnly, {
                        compiledNode,
                        pointer: `${pointer}/conditions/readOnly`,
                    });
                    if (res.compiled) {
                        compiledNode.facets["read-only"] = res.compiled;
                    }
                    for (const dep of res.resolvedDeps) {
                        edges.push({
                            from: dep,
                            fromFacet: "value",
                            to: schemaPath,
                            toFacet: "read-only",
                            kind: "read",
                            ...(res.aggregateDeps.has(dep)
                                ? { aggregate: true }
                                : {}),
                        });
                    }
                }
                if (fullCond.required && isExpression(fullCond.required)) {
                    const res = compileExpression(fullCond.required, {
                        compiledNode,
                        pointer: `${pointer}/conditions/required`,
                    });
                    if (res.compiled) {
                        compiledNode.facets.required = res.compiled;
                    }
                    for (const dep of res.resolvedDeps) {
                        edges.push({
                            from: dep,
                            fromFacet: "value",
                            to: schemaPath,
                            toFacet: "required",
                            kind: "read",
                            ...(res.aggregateDeps.has(dep)
                                ? { aggregate: true }
                                : {}),
                        });
                    }
                }
            }
        }

        // whenHidden: 'clear' writes T.value when T.visible changes (04 §5.2).
        if (
            compiledNode.isDataNode &&
            compiledNode.policies.whenHidden === "clear"
        ) {
            edges.push({
                from: schemaPath,
                fromFacet: "visible",
                to: schemaPath,
                toFacet: "value",
                kind: "write",
                writerKind: "when-hidden-clear",
            });
        }

        if (node.kind === "content") {
            compileTextParams(
                node.label,
                compiledNode,
                `${pointer}/label`,
                "label",
            );
            compileTextParams(
                node.description,
                compiledNode,
                `${pointer}/description`,
                "label",
            );
            if (typeof node.ui?.textFormat === "string") {
                recordRef(
                    "textFormatters",
                    node.ui.textFormat,
                    `${pointer}/ui/textFormat`,
                    schemaPath,
                    registry?.textFormatters,
                );
            }
            continue;
        }

        if (node.kind === "group") {
            compileTextParams(
                node.label,
                compiledNode,
                `${pointer}/label`,
                "label",
            );
            compileTextParams(
                node.description,
                compiledNode,
                `${pointer}/description`,
                "label",
            );
            compileValidations(node, compiledNode, pointer);
            continue;
        }

        if (node.kind === "dynamic-group") {
            const dg: DynamicGroup = node;
            compileTextParams(
                dg.label,
                compiledNode,
                `${pointer}/label`,
                "label",
            );
            compileTextParams(
                dg.description,
                compiledNode,
                `${pointer}/description`,
                "label",
            );
            recordRef(
                "schemaSources",
                dg.schemaSourceId,
                `${pointer}/schemaSourceId`,
                schemaPath,
                registry?.schemaSources,
            );
            const disc = resolveSchemaPath(
                dg.discriminator,
                compiledNode,
                `${pointer}/discriminator`,
                "read",
            );
            if (disc !== null) {
                edges.push({
                    from: disc,
                    fromFacet: "value",
                    to: schemaPath,
                    toFacet: "visible",
                    kind: "read",
                });
            }
            compileValidations(dg, compiledNode, pointer);
            continue;
        }

        if (node.kind === "array") {
            compileTextParams(
                node.label,
                compiledNode,
                `${pointer}/label`,
                "label",
            );
            compileTextParams(
                node.description,
                compiledNode,
                `${pointer}/description`,
                "label",
            );
            compileTextParams(
                node.ui?.addLabel,
                compiledNode,
                `${pointer}/ui/addLabel`,
                "label",
            );
            compileTextParams(
                node.ui?.emptyText,
                compiledNode,
                `${pointer}/ui/emptyText`,
                "label",
            );
            if (
                node.minItems !== undefined &&
                node.maxItems !== undefined &&
                node.minItems > node.maxItems
            ) {
                diagnostics.push(
                    createDiagnostic(
                        "E_MIN_MAX",
                        "compile",
                        `Array 'minItems' (${String(node.minItems)}) exceeds 'maxItems' (${String(node.maxItems)}).`,
                        {
                            location: {
                                pointer: mapPointer(pointer, pointers),
                                schemaPath,
                            },
                        },
                    ),
                );
            }
            if (node.newItem !== undefined && isExpression(node.newItem)) {
                compileExpression(node.newItem, {
                    compiledNode,
                    pointer: `${pointer}/newItem`,
                });
            }
            compileValidations(node, compiledNode, pointer);
            continue;
        }

        // Field node
        compileTextParams(
            node.label,
            compiledNode,
            `${pointer}/label`,
            "label",
        );
        compileTextParams(
            node.description,
            compiledNode,
            `${pointer}/description`,
            "label",
        );
        compileTextParams(
            node.placeholder,
            compiledNode,
            `${pointer}/placeholder`,
            "label",
        );

        // node.kind === "field"
        recordRef(
            "fieldTypes",
            node.fieldType,
            `${pointer}/fieldType`,
            schemaPath,
        );
        if (
            "fallback" in node &&
            node.fallback !== undefined &&
            typeof node.fallback.fieldType === "string"
        ) {
            recordRef(
                "fieldTypes",
                node.fallback.fieldType,
                `${pointer}/fallback/fieldType`,
                schemaPath,
            );
        }

        // defaultValue expression
        if (
            node.defaultValue !== undefined &&
            isExpression(node.defaultValue)
        ) {
            const res = compileExpression(node.defaultValue, {
                compiledNode,
                pointer: `${pointer}/defaultValue`,
            });
            if (res.compiled) {
                compiledNode.facets.default = res.compiled;
            }
            for (const dep of res.resolvedDeps) {
                const agg = res.aggregateDeps.has(dep)
                    ? { aggregate: true as const }
                    : {};
                edges.push({
                    from: dep,
                    fromFacet: "value",
                    to: schemaPath,
                    toFacet: "default",
                    kind: "read",
                    ...agg,
                });
                edges.push({
                    from: dep,
                    fromFacet: "value",
                    to: schemaPath,
                    toFacet: "value",
                    kind: "write",
                    writerKind: "default",
                    ...agg,
                });
            }
        }

        // computed expression
        if (node.computed) {
            const res = compileExpression(node.computed.expr, {
                compiledNode,
                pointer: `${pointer}/computed/expr`,
            });
            if (res.compiled) {
                compiledNode.facets.computed = res.compiled;
            }
            for (const dep of res.resolvedDeps) {
                const agg = res.aggregateDeps.has(dep)
                    ? { aggregate: true as const }
                    : {};
                edges.push({
                    from: dep,
                    fromFacet: "value",
                    to: schemaPath,
                    toFacet: "computed",
                    kind: "read",
                    ...agg,
                });
                edges.push({
                    from: dep,
                    fromFacet: "value",
                    to: schemaPath,
                    toFacet: "value",
                    kind: "write",
                    writerKind: "computed",
                    ...agg,
                });
            }
        }

        // Field-type specific range checks and registry refs
        if (node.fieldType === "text") {
            compileTextParams(
                node.ui?.prefix,
                compiledNode,
                `${pointer}/ui/prefix`,
                "label",
            );
            compileTextParams(
                node.ui?.suffix,
                compiledNode,
                `${pointer}/ui/suffix`,
                "label",
            );
            if (
                node.minLength !== undefined &&
                node.maxLength !== undefined &&
                node.minLength > node.maxLength
            ) {
                diagnostics.push(
                    createDiagnostic(
                        "E_MIN_MAX",
                        "compile",
                        `Text 'minLength' (${String(node.minLength)}) exceeds 'maxLength' (${String(node.maxLength)}).`,
                        {
                            location: {
                                pointer: mapPointer(pointer, pointers),
                                schemaPath,
                            },
                        },
                    ),
                );
            }
        } else if (node.fieldType === "number") {
            compileTextParams(
                node.ui?.prefix,
                compiledNode,
                `${pointer}/ui/prefix`,
                "label",
            );
            compileTextParams(
                node.ui?.suffix,
                compiledNode,
                `${pointer}/ui/suffix`,
                "label",
            );
            if (
                typeof node.min === "number" &&
                typeof node.max === "number" &&
                node.min > node.max
            ) {
                diagnostics.push(
                    createDiagnostic(
                        "E_MIN_MAX",
                        "compile",
                        `Number 'min' (${String(node.min)}) exceeds 'max' (${String(node.max)}).`,
                        {
                            location: {
                                pointer: mapPointer(pointer, pointers),
                                schemaPath,
                            },
                        },
                    ),
                );
            }
        } else if (node.fieldType === "date-time") {
            if (typeof node.min === "string" && typeof node.max === "string") {
                const cmp = compareDateTimeBounds(
                    node.min,
                    node.max,
                    node.granularity,
                    node.timezone,
                );
                if (cmp !== null && cmp > 0) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_MIN_MAX",
                            "compile",
                            `Date-time 'min' ('${node.min}') is after 'max' ('${node.max}').`,
                            {
                                location: {
                                    pointer: mapPointer(pointer, pointers),
                                    schemaPath,
                                },
                            },
                        ),
                    );
                }
            }
        } else if (
            node.fieldType === "choice" ||
            node.fieldType === "multi-choice"
        ) {
            const choiceNode: FieldOf<"choice"> | FieldOf<"multi-choice"> =
                node;
            if (choiceNode.options) {
                compileOptions(
                    choiceNode.options,
                    compiledNode,
                    `${pointer}/options`,
                );
            }
            if (choiceNode.selectedResolverId !== undefined) {
                recordRef(
                    "selectedResolvers",
                    choiceNode.selectedResolverId,
                    `${pointer}/selectedResolverId`,
                    schemaPath,
                    registry?.selectedResolvers,
                );
            }
            if (choiceNode.cascade?.dependsOn) {
                for (let i = 0; i < choiceNode.cascade.dependsOn.length; i++) {
                    const depPath = choiceNode.cascade.dependsOn[i];
                    if (depPath === undefined) {
                        continue;
                    }
                    const resolved = resolveSchemaPath(
                        depPath,
                        compiledNode,
                        `${pointer}/cascade/dependsOn/${String(i)}`,
                        "read",
                    );
                    if (resolved !== null) {
                        edges.push({
                            from: resolved,
                            fromFacet: "value",
                            to: schemaPath,
                            toFacet: "options",
                            kind: "read",
                        });
                        if (dataPaths.has(resolved as SchemaPath)) {
                            addOptionsDep(schemaPath, resolved as SchemaPath);
                        }
                    }
                }
            }
            if (
                choiceNode.fieldType === "multi-choice" &&
                choiceNode.minSelected !== undefined &&
                choiceNode.maxSelected !== undefined &&
                choiceNode.minSelected > choiceNode.maxSelected
            ) {
                diagnostics.push(
                    createDiagnostic(
                        "E_MIN_MAX",
                        "compile",
                        `Multi-choice 'minSelected' (${String(choiceNode.minSelected)}) exceeds 'maxSelected' (${String(choiceNode.maxSelected)}).`,
                        {
                            location: {
                                pointer: mapPointer(pointer, pointers),
                                schemaPath,
                            },
                        },
                    ),
                );
            }
            if (choiceNode.autoSelectSingle) {
                edges.push({
                    from: schemaPath,
                    fromFacet: "options",
                    to: schemaPath,
                    toFacet: "value",
                    kind: "write",
                    writerKind: "auto-select",
                });
            }
            const onChange = choiceNode.cascade?.onChange ?? "keep-if-valid";
            if (
                choiceNode.options?.source === "provider" &&
                choiceNode.options.dependsOn !== undefined &&
                choiceNode.options.dependsOn.length > 0 &&
                onChange === "keep-if-valid" &&
                choiceNode.selectedResolverId === undefined &&
                choiceNode.options.trigger === "query"
            ) {
                diagnostics.push(
                    createDiagnostic(
                        "W_CASCADE_UNVERIFIABLE",
                        "compile",
                        `Search-based provider at '${schemaPath}' uses onChange='keep-if-valid' without 'selectedResolverId'; cascading will fall back to clearing the value.`,
                        {
                            location: {
                                pointer: mapPointer(pointer, pointers),
                                schemaPath,
                            },
                        },
                    ),
                );
            }
            if (onChange === "clear" || onChange === "reset") {
                const deps = optionsDepsByNode.get(schemaPath);
                if (deps) {
                    for (const dep of deps) {
                        edges.push({
                            from: dep,
                            fromFacet: "value",
                            to: schemaPath,
                            toFacet: "value",
                            kind: "write",
                            writerKind: "cascade",
                        });
                    }
                }
            }
            if (choiceNode.onSelect && choiceNode.onSelect.length > 0) {
                compileEffects(
                    choiceNode.onSelect,
                    compiledNode,
                    `${pointer}/onSelect`,
                    true,
                );
            }
        } else if (
            node.fieldType === "asset" ||
            node.fieldType === "multi-asset"
        ) {
            if (
                registry?.fieldTypes !== undefined &&
                !registry.fieldTypes.has(node.fieldType)
            ) {
                diagnostics.push(
                    createDiagnostic(
                        "E_PLUGIN_MISSING",
                        "compile",
                        `Field type '${node.fieldType}' requires the 'assets' plugin.`,
                        {
                            location: {
                                pointer: mapPointer(
                                    `${pointer}/fieldType`,
                                    pointers,
                                ),
                                schemaPath,
                            },
                            detail: {
                                fieldType: node.fieldType,
                                plugin: "assets",
                            },
                        },
                    ),
                );
            }
            recordRef(
                "assetStores",
                node.storeId,
                `${pointer}/storeId`,
                schemaPath,
                registry?.assetStores,
            );
        }

        compileValidations(node, compiledNode, pointer);

        if (node.asyncValidations) {
            for (let i = 0; i < node.asyncValidations.length; i++) {
                const asyncRule = node.asyncValidations[i];
                if (!asyncRule) {
                    continue;
                }
                const rulePtr = `${pointer}/asyncValidations/${String(i)}`;
                recordRef(
                    "validationSources",
                    asyncRule.sourceId,
                    `${rulePtr}/sourceId`,
                    schemaPath,
                    registry?.validationSources,
                );
                compileTextParams(
                    asyncRule.pendingMessage,
                    compiledNode,
                    `${rulePtr}/pendingMessage`,
                    "message",
                );
                if (asyncRule.include) {
                    for (let j = 0; j < asyncRule.include.length; j++) {
                        const inc = asyncRule.include[j];
                        if (inc === undefined) {
                            continue;
                        }
                        const resolved = resolveSchemaPath(
                            inc,
                            compiledNode,
                            `${rulePtr}/include/${String(j)}`,
                            "read",
                        );
                        if (resolved !== null) {
                            edges.push({
                                from: resolved,
                                fromFacet: "value",
                                to: schemaPath,
                                toFacet: "validation",
                                kind: "read",
                            });
                        }
                    }
                }
                if (
                    asyncRule.when !== undefined &&
                    isExpression(asyncRule.when)
                ) {
                    const res = compileExpression(asyncRule.when, {
                        compiledNode,
                        pointer: `${rulePtr}/when`,
                    });
                    for (const dep of res.resolvedDeps) {
                        edges.push({
                            from: dep,
                            fromFacet: "value",
                            to: schemaPath,
                            toFacet: "validation",
                            kind: "read",
                        });
                    }
                }
            }
        }

        if (node.effects && node.effects.length > 0) {
            compileEffects(
                node.effects,
                compiledNode,
                `${pointer}/effects`,
                false,
            );
        }
    }

    // Verify onSelect targets are transitive options dependencies (04 §5.2, 13 §7).
    for (const entry of onSelectTargets) {
        if (!isReachable(entry.from, entry.target, optionsDepsByNode)) {
            diagnostics.push(
                createDiagnostic(
                    "E_ON_SELECT_TARGET",
                    "compile",
                    `'onSelect' target '${entry.target}' is not a transitive options dependency of '${entry.from}'.`,
                    {
                        location: {
                            pointer: mapPointer(entry.pointer, pointers),
                            schemaPath: entry.from,
                        },
                    },
                ),
            );
        }
    }

    // Partition external dependency edges out of the local propagation graph
    // when compiling a mounted subtree.
    const localEdges: CompiledEdge[] = [];
    for (const edge of edges) {
        if (edge.from.startsWith(EXT_PREFIX)) {
            const extPath = edge.from.slice(EXT_PREFIX.length) as SchemaPath;
            if (extPath !== ("$index" as SchemaPath)) {
                externalDeps.add(extPath);
            }
            externalEdges.push({
                from: extPath,
                to: edge.to,
                toFacet: edge.toFacet,
                ...(edge.aggregate ? { aggregate: true } : {}),
            });
        } else {
            localEdges.push(edge);
        }
    }

    // Run Tarjan's SCC on the propagation graph (all non-`event-only` edges).
    const allGraphNodes = new Set<GraphNodeKey>();
    const propagationEdges: Array<{
        readonly from: GraphNodeKey;
        readonly to: GraphNodeKey;
    }> = [];
    for (const edge of localEdges) {
        if (edge.kind === "event-only") {
            continue;
        }
        const fromKey = graphKey(edge.from, edge.fromFacet);
        const toKey = graphKey(edge.to, edge.toFacet);
        allGraphNodes.add(fromKey);
        allGraphNodes.add(toKey);
        propagationEdges.push({ from: fromKey, to: toKey });
    }

    const { cycles, topoOrder } = analyzeGraph(allGraphNodes, propagationEdges);
    const reportedCycles = new Set<string>();
    const emitCycleDiagnostic = (cycle: readonly GraphNodeKey[]): void => {
        const canonical = [...cycle].sort().join("|");
        if (reportedCycles.has(canonical)) {
            return;
        }
        reportedCycles.add(canonical);
        const firstKey = cycle[0];
        const firstPath = firstKey
            ? (firstKey.slice(0, firstKey.lastIndexOf("::")) as SchemaPath)
            : undefined;
        const firstNode = firstPath ? nodes.get(firstPath) : undefined;
        diagnostics.push(
            createDiagnostic(
                "E_CYCLE",
                "compile",
                `Dependency cycle detected: ${cycle.join(" -> ")}.`,
                {
                    location: {
                        pointer: firstNode?.pointer ?? "",
                        ...(firstPath !== undefined
                            ? { schemaPath: firstPath }
                            : {}),
                    },
                    detail: { cycle: [...cycle] },
                },
            ),
        );
    };

    for (const cycle of cycles) {
        emitCycleDiagnostic(cycle);
    }

    // Enforce onSelect reverse-fill certificate per selection batch (04 §5.2):
    // When selecting field `S` runs its `onSelect` batch, ONLY built-in `cascade`
    // invalidations whose destination is protected by that same batch (`S` or one of
    // `S`'s own `onSelect` targets) are suppressed. Any cascade into an unprotected
    // intermediate node (which may then trigger an ordinary effect, computed/default
    // writer, auto-select, or another field's selection batch) remains active and
    // must be checked for cycles.
    if (onSelectTargets.length > 0) {
        const targetsBySender = new Map<SchemaPath, Set<SchemaPath>>();
        for (const entry of onSelectTargets) {
            let set = targetsBySender.get(entry.from);
            if (!set) {
                set = new Set<SchemaPath>();
                targetsBySender.set(entry.from, set);
            }
            set.add(entry.target);
        }

        const reportedBatchCycles = new Set<string>();
        for (const [sender, senderTargets] of targetsBySender.entries()) {
            const senderKey = graphKey(sender, "value");
            const protectedTargets = new Set<SchemaPath>([
                sender,
                ...senderTargets,
            ]);
            const batchGraphNodes = new Set<GraphNodeKey>();
            const batchGraphEdges: Array<{
                readonly from: GraphNodeKey;
                readonly to: GraphNodeKey;
            }> = [];
            for (const edge of edges) {
                if (
                    edge.kind === "write" &&
                    edge.writerKind === "cascade" &&
                    protectedTargets.has(edge.to)
                ) {
                    continue;
                }
                if (
                    edge.kind === "event-only" &&
                    edge.writerKind !== "on-select"
                ) {
                    continue;
                }
                const fromKey = graphKey(edge.from, edge.fromFacet);
                const toKey = graphKey(edge.to, edge.toFacet);
                batchGraphNodes.add(fromKey);
                batchGraphNodes.add(toKey);
                batchGraphEdges.push({ from: fromKey, to: toKey });
            }
            const { cycles: batchCycles } = analyzeGraph(
                batchGraphNodes,
                batchGraphEdges,
            );
            for (const cycle of batchCycles) {
                // Only report cycles that actually involve the current sender's
                // batch so unrelated certified reverse-fill pairs do not trigger
                // false positives, while cross-batch return paths still fail.
                if (!cycle.includes(senderKey)) {
                    continue;
                }
                const dedupKey = [...cycle].sort().join("|");
                if (reportedBatchCycles.has(dedupKey)) {
                    continue;
                }
                reportedBatchCycles.add(dedupKey);
                emitCycleDiagnostic(cycle);
            }
        }
    }

    if (sources && sources.size > 0) {
        // Index macro sources by their *input* pointer for diagnostics that
        // lack a schemaPath (never mix input pointers with expanded pointers).
        const inputMacroSources = new Map<string, MacroSource>();
        for (const src of sources.values()) {
            if (!inputMacroSources.has(src.pointer)) {
                inputMacroSources.set(src.pointer, src);
            }
        }
        for (let i = 0; i < diagnostics.length; i++) {
            const diag = diagnostics[i];
            if (
                !diag?.location ||
                diag.location.source !== undefined ||
                diag.code === "E_DUPLICATE_DATA_KEY"
            ) {
                continue;
            }
            let attributed: MacroSource | undefined;
            if (diag.location.schemaPath !== undefined) {
                // Ground truth: only macro-generated nodes carry `.source`.
                // Never fall back to pointer lookup for known hand-written nodes.
                attributed = nodes.get(
                    diag.location.schemaPath as SchemaPath,
                )?.source;
            } else {
                let ptr = diag.location.pointer;
                while (ptr.length > 0) {
                    const hit = inputMacroSources.get(ptr);
                    if (hit !== undefined) {
                        attributed = hit;
                        break;
                    }
                    const slash = ptr.lastIndexOf("/");
                    if (slash <= 0) {
                        break;
                    }
                    ptr = ptr.slice(0, slash);
                }
            }
            if (attributed !== undefined) {
                diagnostics[i] = {
                    ...diag,
                    location: {
                        ...diag.location,
                        source: attributed,
                    },
                };
            }
        }
    }

    if (hasErrors(diagnostics, strict)) {
        return { ok: false, diagnostics };
    }

    const refs: Partial<Record<AllowableRegistry, readonly string[]>> = {};
    for (const [kind, set] of refSets.entries()) {
        if (set.size > 0) {
            refs[kind] = [...set].sort();
        }
    }

    const compiledNodes = new Map<SchemaPath, CompiledNode>();
    for (const [path, mut] of nodes.entries()) {
        compiledNodes.set(path, mut);
    }

    const compiled: CompiledSchema = {
        formId: schema.formId,
        schemaVersion: schema.schemaVersion,
        schema,
        nodes: compiledNodes,
        dataPaths,
        rootChildren,
        edges: localEdges,
        topoOrder,
        stats: {
            nodes: totalNodes,
            exprDepth: maxExprDepth,
            exprSize: maxExprSize,
            regexLength: maxRegexLength,
        },
        refs,
        pointers: pointers ?? new Map<string, string>(),
        ...(opts.textFormat !== undefined
            ? { textFormat: opts.textFormat }
            : {}),
        ...(opts.textFormatCustom !== undefined
            ? { textFormatCustom: opts.textFormatCustom }
            : {}),
        ...(subtreeMount !== undefined
            ? {
                  subtreeMount,
                  externalDeps,
                  externalEdges,
                  externalEffects,
              }
            : {}),
    };

    return { ok: true, schema: compiled, diagnostics };
}

function collectJsonLogicVarRefs(expr: Json, out: Set<string>): void {
    if (expr === null || typeof expr !== "object") {
        return;
    }
    if (Array.isArray(expr)) {
        for (const item of expr) {
            collectJsonLogicVarRefs(item, out);
        }
        return;
    }
    for (const [k, v] of Object.entries(expr)) {
        if (k === "var") {
            if (typeof v === "string") {
                out.add(v);
            } else if (Array.isArray(v) && typeof v[0] === "string") {
                out.add(v[0]);
            }
        } else {
            collectJsonLogicVarRefs(v, out);
        }
    }
}

function collectJsonLogicOpVarRefs(expr: Json, opName: string): Set<string> {
    const out = new Set<string>();
    const visit = (node: Json): void => {
        if (node === null || typeof node !== "object") {
            return;
        }
        if (Array.isArray(node)) {
            for (const item of node) {
                visit(item);
            }
            return;
        }
        for (const [k, v] of Object.entries(node)) {
            if (k === opName) {
                collectJsonLogicVarRefs(v, out);
            } else {
                visit(v);
            }
        }
    };
    visit(expr);
    return out;
}
