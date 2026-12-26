import {
    asDataPath,
    asSchemaPath,
    compileSchema,
    createDiagnostic,
    hasErrors,
    isErrorDiagnostic,
    normalizeSchema,
    resolveLimits,
    validateSchemaInput,
    type AllowList,
    type CompiledEdge,
    type CompiledNode,
    type CompiledSchema,
    type CompileRegistry,
    type DataPath,
    type Diagnostic,
    type DynamicGroup,
    type FormSchema,
    type Json,
    type Limits,
    type LoadingBehavior,
    type Node,
    type RowKeyPath,
    type SchemaPath,
} from "@formgraph/schema";

import { dataPathToSchemaPath } from "./graph.js";
import type { AbortSignalLike } from "./notices.js";
import type { AsyncSource, SourceCtx } from "./options.js";
import { EngineDiagnosticError } from "./origins.js";
import { createMemoReadable, type Readable } from "./readable.js";

// ---------------------------------------------------------------------------
// Dynamic sub-form types (docs/design/08-async-data-and-registries.md §5)
// ---------------------------------------------------------------------------

export type SchemaSource = AsyncSource<
    { readonly discriminator: Json },
    readonly Node[]
>;

export type DynamicGroupStatus = "idle" | "loading" | "ready" | "error";

export interface DynamicGroupState {
    readonly path: DataPath;
    readonly status: DynamicGroupStatus;
    readonly discriminator: Json;
    readonly childPaths: readonly DataPath[];
    readonly rootChildPaths: readonly SchemaPath[];
    readonly loadingBehavior: LoadingBehavior;
    readonly error: Diagnostic | null;
}

export interface DynamicGroupController {
    readonly state: Readable<DynamicGroupState>;
    retry(): Promise<void>;
}

export interface ExportedSubSchemaInline {
    readonly mode: "inline";
    readonly discriminator: Json;
    readonly hash: string;
    readonly nodes: readonly Node[];
}

export interface ExportedSubSchemaRef {
    readonly mode: "ref";
    readonly discriminator: Json;
    readonly hash: string;
}

export type ExportedSubSchema = ExportedSubSchemaInline | ExportedSubSchemaRef;

export interface DynamicGroupHost {
    isDisposed(): boolean;
    getBaseSchema(): CompiledSchema;
    getCompiledSchema(): CompiledSchema;
    getCompileRegistry(): CompileRegistry;
    getLimits?(): Limits | undefined;
    getAllow?(): AllowList | undefined;
    getContext(): Record<string, Json>;
    getLocale(): string;
    getTextFormatChecker?():
        | { readonly id?: string; validate(template: string): void }
        | undefined;
    getValue(dp: DataPath): Json;
    readDiscriminator(dp: DataPath, node: CompiledNode): Json;
    toRowKeyPath(dp: DataPath): RowKeyPath;
    fromRowKeyPath(rk: RowKeyPath): DataPath | null;
    getSchemaSource(id: string): SchemaSource | undefined;
    graftSubSchema(
        groupSchemaPath: SchemaPath,
        subNodes: ReadonlyMap<SchemaPath, CompiledNode>,
        subEdges: readonly CompiledEdge[],
        rootChildPaths: readonly SchemaPath[],
        defaultChildSchemaPaths?: readonly SchemaPath[],
        groupDataPath?: DataPath,
        groupRowKeyPath?: RowKeyPath,
        deferNotify?: boolean,
    ): void;
    flushGraftNotifications?(): void;
    expandSchemaPath?(sp: SchemaPath): readonly DataPath[];
    getEffectiveNodeForDataPath?(dp: DataPath): CompiledNode | undefined;
    applyOrphanPolicy(
        groupDataPath: DataPath,
        policy: "discard" | "stash",
        oldDiscriminatorKey: string | null,
        newDiscriminatorKey: string | null,
        oldChildDataPaths: readonly DataPath[],
    ): void;
    seedSubSchemaDefaults(
        groupDataPath: DataPath,
        childSchemaPaths: readonly SchemaPath[],
    ): void;
    onDiagnostic(diag: Diagnostic): void;
    onProbe(
        type:
            | "dynamic-group:load"
            | "dynamic-group:graft"
            | "dynamic-group:error",
        dp: DataPath,
        sourceId: string,
        diagnostic?: Diagnostic,
    ): void;
}

// ---------------------------------------------------------------------------
// Portable helpers (AbortController & deterministic FNV-1a hash)
// ---------------------------------------------------------------------------

interface AbortControllerLike {
    readonly signal: AbortSignalLike;
    abort(): void;
}

const runtimeGlobals = globalThis as {
    AbortController?: new () => AbortControllerLike;
};

function createAbortController(): AbortControllerLike {
    if (typeof runtimeGlobals.AbortController === "function") {
        return new runtimeGlobals.AbortController();
    }
    let aborted = false;
    const listeners = new Set<() => void>();
    const signal: AbortSignalLike = {
        get aborted() {
            return aborted;
        },
        addEventListener(_type: "abort", fn: () => void) {
            listeners.add(fn);
        },
        removeEventListener(_type: "abort", fn: () => void) {
            listeners.delete(fn);
        },
    };
    return {
        signal,
        abort() {
            if (aborted) return;
            aborted = true;
            for (const fn of Array.from(listeners)) {
                fn();
            }
        },
    };
}

export function hashJson(value: unknown): string {
    const str = JSON.stringify(value) ?? "";
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
}

interface CompiledSubSchemaEntry {
    readonly rawNodes: readonly Node[];
    readonly hash: string;
    readonly nodes: ReadonlyMap<SchemaPath, CompiledNode>;
    readonly edges: readonly CompiledEdge[];
    readonly rootChildPaths: readonly SchemaPath[];
    readonly attachedNodePaths: readonly SchemaPath[];
    readonly childSchemaPaths: readonly SchemaPath[];
    readonly nodeCount: number;
}

interface GroupRuntimeEntry {
    readonly rk: RowKeyPath;
    readonly schemaPath: SchemaPath;
    readonly dataScope: SchemaPath;
    readonly raw: DynamicGroup;
    lastDataPath: DataPath;
    status: DynamicGroupStatus;
    discriminator: Json;
    discriminatorKey: string | null;
    activeKey: string | null;
    rootChildPaths: readonly SchemaPath[];
    attachedNodePaths: readonly SchemaPath[];
    childSchemaPaths: readonly SchemaPath[];
    rawNodes: readonly Node[] | null;
    hash: string | null;
    error: Diagnostic | null;
    generation: number;
    abort: AbortControllerLike | null;
    cache: Map<string, CompiledSubSchemaEntry>;
    version: number;
    listeners: Set<() => void>;
    controller: DynamicGroupController | null;
}

const DEFAULT_SCHEMA_CACHE_SIZE = 10;

// ---------------------------------------------------------------------------
// DynamicGroupManager (docs/design/08-async-data-and-registries.md §5)
// ---------------------------------------------------------------------------

export class DynamicGroupManager {
    readonly #host: DynamicGroupHost;
    readonly #groups = new Map<RowKeyPath, GroupRuntimeEntry>();
    readonly #waiters = new Set<() => void>();
    #checkDepth = 0;
    #suppressAutoDiscovery = false;

    constructor(host: DynamicGroupHost) {
        this.#host = host;
    }

    #collectDynamicGroupInstances(): Array<{
        readonly dp: DataPath;
        readonly node: CompiledNode;
    }> {
        const schema = this.#host.getCompiledSchema();
        const out: Array<{
            readonly dp: DataPath;
            readonly node: CompiledNode;
        }> = [];
        for (const node of schema.nodes.values()) {
            if (node.kind !== "dynamic-group") continue;
            if (!node.schemaPath.includes("[*]")) {
                out.push({ dp: asDataPath(node.schemaPath), node });
            } else if (this.#host.expandSchemaPath) {
                for (const dp of this.#host.expandSchemaPath(node.schemaPath)) {
                    if (this.#host.getEffectiveNodeForDataPath) {
                        const effective =
                            this.#host.getEffectiveNodeForDataPath(dp);
                        if (!effective || effective.kind !== "dynamic-group") {
                            continue;
                        }
                        out.push({ dp, node: effective });
                    } else {
                        out.push({ dp, node });
                    }
                }
            }
        }
        return out;
    }

    #materializeChildDataPath(
        groupSchemaPath: SchemaPath,
        groupDataPath: DataPath,
        childSchemaPath: SchemaPath,
    ): DataPath {
        if (
            groupSchemaPath !== (groupDataPath as string) &&
            childSchemaPath.startsWith(groupSchemaPath)
        ) {
            return asDataPath(
                `${groupDataPath}${childSchemaPath.slice(groupSchemaPath.length)}`,
            );
        }
        return asDataPath(childSchemaPath);
    }

    #pruneStaleGroups(activeRks: ReadonlySet<RowKeyPath>): void {
        let prunedAny = false;
        for (const [rk, entry] of Array.from(this.#groups.entries())) {
            if (!activeRks.has(rk)) {
                entry.generation += 1;
                if (entry.abort !== null) {
                    entry.abort.abort();
                    entry.abort = null;
                }
                const liveDp = this.#host.fromRowKeyPath(rk);
                if (liveDp !== null && entry.childSchemaPaths.length > 0) {
                    const oldChildDps = entry.childSchemaPaths.map((sp) =>
                        this.#materializeChildDataPath(
                            entry.schemaPath,
                            liveDp,
                            sp,
                        ),
                    );
                    this.#host.applyOrphanPolicy(
                        liveDp,
                        entry.raw.orphanPolicy ?? "discard",
                        entry.activeKey,
                        null,
                        oldChildDps,
                    );
                }
                this.#groups.delete(rk);
                this.#host.graftSubSchema(
                    entry.schemaPath,
                    new Map(),
                    [],
                    [],
                    undefined,
                    liveDp ?? entry.lastDataPath,
                    rk,
                );
                prunedAny = true;
            }
        }
        if (prunedAny) {
            this.#flushWaiters();
        }
    }

    /**
     * Registers all `dynamic-group` instances present in the composite schema
     * (including concrete array rows and attached sub-schemas) and initiates
     * initial loads when their discriminator already has a value.
     */
    init(): void {
        const instances = this.#collectDynamicGroupInstances();
        for (const { dp, node } of instances) {
            const entry = this.#ensureEntry(dp, node);
            const disc = this.#host.readDiscriminator(dp, node);
            const discKey =
                disc === null || disc === undefined || disc === ""
                    ? null
                    : JSON.stringify(disc);
            // Do not abort or duplicate work already restored/loading via resumeSubSchemas().
            if (
                discKey !== null &&
                ((entry.status === "ready" && entry.activeKey === discKey) ||
                    (entry.status === "loading" &&
                        entry.discriminatorKey === discKey))
            ) {
                continue;
            }
            if (disc !== null && disc !== undefined && disc !== "") {
                void this.#loadForDiscriminator(dp, entry, disc, false);
            }
        }
    }

    #ensureEntry(
        dp: DataPath,
        node: CompiledNode,
        forRestore = false,
    ): GroupRuntimeEntry {
        const rk = this.#host.toRowKeyPath(dp);
        const incoming = node.node as DynamicGroup;
        let entry = this.#groups.get(rk);
        if (
            entry &&
            (entry.schemaPath !== node.schemaPath ||
                entry.dataScope !== node.dataScope ||
                entry.raw.schemaSourceId !== incoming.schemaSourceId ||
                entry.raw.discriminator !== incoming.discriminator ||
                entry.raw.orphanPolicy !== incoming.orphanPolicy ||
                entry.raw.schemaCache !== incoming.schemaCache)
        ) {
            entry.generation += 1;
            if (entry.abort !== null) {
                entry.abort.abort();
                entry.abort = null;
            }
            if (!forRestore && entry.childSchemaPaths.length > 0) {
                const oldChildDps = entry.childSchemaPaths.map((sp) =>
                    this.#materializeChildDataPath(entry!.schemaPath, dp, sp),
                );
                this.#host.applyOrphanPolicy(
                    dp,
                    entry.raw.orphanPolicy ?? "discard",
                    entry.activeKey,
                    null,
                    oldChildDps,
                );
            }
            this.#groups.delete(rk);
            this.#host.graftSubSchema(
                entry.schemaPath,
                new Map(),
                [],
                [],
                undefined,
                dp,
                rk,
                forRestore,
            );
            entry = undefined;
        }
        if (!entry) {
            entry = {
                rk,
                schemaPath: node.schemaPath,
                dataScope: node.dataScope,
                raw: incoming,
                lastDataPath: dp,
                status: "idle",
                discriminator: null,
                discriminatorKey: null,
                activeKey: null,
                rootChildPaths: [],
                attachedNodePaths: [],
                childSchemaPaths: [],
                rawNodes: null,
                hash: null,
                error: null,
                generation: 0,
                abort: null,
                cache: new Map(),
                version: 0,
                listeners: new Set(),
                controller: null,
            };
            this.#groups.set(rk, entry);
        } else {
            entry.lastDataPath = dp;
        }
        return entry;
    }

    #notify(entry: GroupRuntimeEntry): void {
        entry.version += 1;
        for (const fn of Array.from(entry.listeners)) {
            fn();
        }
    }

    #flushWaiters(): void {
        if (this.hasPending()) return;
        for (const resolve of Array.from(this.#waiters)) {
            this.#waiters.delete(resolve);
            resolve();
        }
    }

    /**
     * Called after values or array rows change to check if any `dynamic-group`
     * discriminator changed (across base schema, concrete rows, and nested sub-schemas).
     */
    checkDiscriminators(): void {
        if (this.#host.isDisposed()) return;
        this.#checkDepth += 1;
        try {
            const instances = this.#collectDynamicGroupInstances();
            for (const { dp, node } of instances) {
                const entry = this.#ensureEntry(dp, node);
                const disc = this.#host.readDiscriminator(dp, node);
                const discKey =
                    disc === null || disc === undefined || disc === ""
                        ? null
                        : JSON.stringify(disc);
                if (discKey === entry.discriminatorKey) continue;
                void this.#loadForDiscriminator(dp, entry, disc, false);
            }
        } finally {
            this.#checkDepth -= 1;
        }
        if (this.#checkDepth === 0) {
            const currentActiveRks = new Set<RowKeyPath>();
            for (const { dp } of this.#collectDynamicGroupInstances()) {
                currentActiveRks.add(this.#host.toRowKeyPath(dp));
            }
            this.#pruneStaleGroups(currentActiveRks);
        }
    }

    #getCacheSize(raw: DynamicGroup): number {
        const size = raw.schemaCache;
        if (typeof size === "number" && Number.isFinite(size)) {
            return Math.max(0, Math.floor(size));
        }
        return DEFAULT_SCHEMA_CACHE_SIZE;
    }

    #getFromCache(
        entry: GroupRuntimeEntry,
        key: string,
    ): CompiledSubSchemaEntry | undefined {
        const found = entry.cache.get(key);
        if (!found) return undefined;
        // Refresh LRU order.
        entry.cache.delete(key);
        entry.cache.set(key, found);
        return found;
    }

    #putInCache(
        entry: GroupRuntimeEntry,
        key: string,
        compiled: CompiledSubSchemaEntry,
    ): void {
        const max = this.#getCacheSize(entry.raw);
        if (max <= 0) return;
        if (entry.cache.has(key)) {
            entry.cache.delete(key);
        } else if (entry.cache.size >= max) {
            const oldest = entry.cache.keys().next().value;
            if (oldest !== undefined) {
                entry.cache.delete(oldest);
            }
        }
        entry.cache.set(key, compiled);
    }

    #checkNodeBudget(
        entry: GroupRuntimeEntry,
        newNodePaths: Iterable<SchemaPath>,
    ): Diagnostic | null {
        const hostLimits = this.#host.getLimits?.();
        const limits = resolveLimits(hostLimits);
        const union = new Set<SchemaPath>(
            this.#host.getBaseSchema().nodes.keys(),
        );
        for (const other of this.#groups.values()) {
            if (other === entry) continue;
            for (const sp of other.attachedNodePaths) {
                union.add(sp);
            }
        }
        for (const sp of newNodePaths) {
            union.add(sp);
        }
        if (union.size > limits.nodes) {
            return createDiagnostic(
                "E_LIMIT_EXCEEDED",
                "compile",
                `Sub-schema for '${entry.schemaPath}' exceeds limits.nodes (${limits.nodes}).`,
                { location: { pointer: "", schemaPath: entry.schemaPath } },
            );
        }
        return null;
    }

    #compileSubNodes(
        entry: GroupRuntimeEntry,
        rawNodes: readonly Node[],
        skipBudgetCheck = false,
    ):
        | { readonly ok: true; readonly compiled: CompiledSubSchemaEntry }
        | { readonly ok: false; readonly diagnostic: Diagnostic } {
        const base = this.#host.getBaseSchema();
        const current = this.#host.getCompiledSchema();
        const hostLimits = this.#host.getLimits?.();
        const hostAllow = this.#host.getAllow?.();

        // Build a synthetic FormSchema placing rawNodes under the group's effective dataScope.
        const scopeStr = entry.dataScope as string;
        let structure: Node[];
        let wrapperPath: SchemaPath | undefined;
        if (scopeStr === "") {
            structure = [...rawNodes];
            wrapperPath = undefined;
        } else {
            const segments = scopeStr.split(".");
            let children: Node[] = [...rawNodes];
            for (let i = segments.length - 1; i >= 0; i--) {
                const seg = segments[i]!;
                if (seg.endsWith("[*]")) {
                    const arrId = seg.slice(0, -3);
                    children = [
                        {
                            kind: "array",
                            id: arrId,
                            item: {
                                kind: "group",
                                id: "__dg_item__",
                                children,
                            },
                        },
                    ];
                } else {
                    children = [
                        {
                            kind: "group",
                            id: seg,
                            dataScope: true,
                            children,
                        },
                    ];
                }
            }
            structure = children;
            wrapperPath = entry.dataScope;
        }

        // Carry effective inherited policies from the dynamic-group node (form + ancestor containers).
        const dgCompiled = current.nodes.get(entry.schemaPath);
        const inheritedPolicies = dgCompiled
            ? {
                  whenHidden: dgCompiled.policies.whenHidden,
                  whenDisabled: dgCompiled.policies.whenDisabled,
                  validateHidden: dgCompiled.policies.validateHidden,
                  validateDisabled: dgCompiled.policies.validateDisabled,
              }
            : base.schema.policies;

        const safeId = entry.raw.id.replace(/[^A-Za-z0-9_-]/g, "_");
        const synthetic: FormSchema = {
            schemaVersion: base.schemaVersion,
            formId: `${base.formId}__dg__${safeId}`,
            ...(base.schema.title !== undefined
                ? { title: base.schema.title }
                : {}),
            ...(inheritedPolicies !== undefined
                ? { policies: inheritedPolicies }
                : {}),
            ...(base.schema.validation !== undefined
                ? { validation: base.schema.validation }
                : {}),
            structure,
        };

        const textFormatChecker = this.#host.getTextFormatChecker?.();
        const validated = validateSchemaInput(
            synthetic,
            textFormatChecker ? { textFormat: textFormatChecker } : undefined,
        );
        if (hasErrors(validated.diagnostics)) {
            const firstErr =
                validated.diagnostics.find((d) => isErrorDiagnostic(d)) ??
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    `Sub-schema for '${entry.schemaPath}' failed validation.`,
                    { location: { pointer: "", schemaPath: entry.schemaPath } },
                );
            return { ok: false, diagnostic: firstErr };
        }

        const normalized = normalizeSchema(validated.sanitized as FormSchema);
        const compiledRes = compileSchema(normalized.schema, {
            registry: this.#host.getCompileRegistry(),
            ...(hostLimits !== undefined ? { limits: hostLimits } : {}),
            ...(hostAllow !== undefined ? { allow: hostAllow } : {}),
        });
        if (!compiledRes.ok) {
            const firstErr =
                compiledRes.diagnostics.find((d) => isErrorDiagnostic(d)) ??
                createDiagnostic(
                    "E_SCHEMA",
                    "compile",
                    `Sub-schema for '${entry.schemaPath}' failed compilation.`,
                    { location: { pointer: "", schemaPath: entry.schemaPath } },
                );
            return { ok: false, diagnostic: firstErr };
        }

        // Select descendants via structural ancestry so non-data-scoped groups
        // and content nodes (`__group__:`, `__content__:`) are retained while
        // synthetic wrapper ancestors are excluded.
        let rootChildPaths: SchemaPath[];
        if (wrapperPath === undefined) {
            rootChildPaths = [...compiledRes.schema.rootChildren];
        } else {
            const wrapperNode = compiledRes.schema.nodes.get(wrapperPath);
            rootChildPaths = wrapperNode ? [...wrapperNode.children] : [];
        }

        const collected = new Map<SchemaPath, CompiledNode>();
        const renameMap = new Map<SchemaPath, SchemaPath>();
        const queue: SchemaPath[] = [...rootChildPaths];
        while (queue.length > 0) {
            const sp = queue.shift()!;
            const n = compiledRes.schema.nodes.get(sp);
            if (!n || collected.has(sp)) continue;
            collected.set(sp, n);
            if (
                !n.isDataNode &&
                (sp.startsWith("__group__:") || sp.startsWith("__content__:"))
            ) {
                renameMap.set(sp, asSchemaPath(`${entry.rk}::${sp}`));
            }
            for (const c of n.children) {
                queue.push(c);
            }
        }
        const mapPath = (sp: SchemaPath): SchemaPath => renameMap.get(sp) ?? sp;

        const rootChildSet = new Set<SchemaPath>(rootChildPaths);
        const subNodes = new Map<SchemaPath, CompiledNode>();
        const attachedNodePaths: SchemaPath[] = [];
        const childSchemaPaths: SchemaPath[] = [];
        for (const [origSp, n] of collected) {
            const mappedSp = mapPath(origSp);
            const mappedParent = rootChildSet.has(origSp)
                ? entry.schemaPath
                : n.parent !== undefined
                  ? mapPath(n.parent)
                  : undefined;
            const mappedChildren = n.children.map(mapPath);
            const rewritten: CompiledNode = {
                ...n,
                schemaPath: mappedSp,
                ...(mappedParent !== undefined ? { parent: mappedParent } : {}),
                children: mappedChildren,
            };
            subNodes.set(mappedSp, rewritten);
            attachedNodePaths.push(mappedSp);
            const rel = mappedSp.startsWith(entry.schemaPath)
                ? mappedSp.slice(entry.schemaPath.length)
                : mappedSp;
            if (
                n.isDataNode &&
                !rel.includes("[*]") &&
                (n.kind === "field" || n.kind === "array")
            ) {
                childSchemaPaths.push(mappedSp);
            }
        }
        const mappedRootChildPaths = rootChildPaths.map(mapPath);

        // Enforce `limits.nodes` across base + all attached sub-schemas.
        if (!skipBudgetCheck) {
            const budgetErr = this.#checkNodeBudget(entry, subNodes.keys());
            if (budgetErr) {
                return { ok: false, diagnostic: budgetErr };
            }
        }

        const subEdges = compiledRes.schema.edges
            .filter(
                (e) =>
                    collected.has(e.to) || collected.has(e.from as SchemaPath),
            )
            .map((e) => ({
                ...e,
                from: mapPath(e.from as SchemaPath),
                to: mapPath(e.to),
            }));

        return {
            ok: true,
            compiled: {
                rawNodes,
                hash: hashJson(rawNodes),
                nodes: subNodes,
                edges: subEdges,
                rootChildPaths: mappedRootChildPaths,
                attachedNodePaths,
                childSchemaPaths,
                nodeCount: subNodes.size,
            },
        };
    }

    #applyCompiled(
        dp: DataPath,
        entry: GroupRuntimeEntry,
        discriminator: Json,
        discKey: string | null,
        compiled: CompiledSubSchemaEntry | null,
    ): void {
        const expectedGen = entry.generation;
        const oldActiveKey = entry.activeKey;
        const oldChildDataPaths = entry.childSchemaPaths.map((sp) =>
            this.#materializeChildDataPath(entry.schemaPath, dp, sp),
        );
        const policy = entry.raw.orphanPolicy ?? "discard";

        // Apply orphan policy before grafting new sub-schema when switching discriminators.
        if (oldActiveKey !== discKey) {
            this.#host.applyOrphanPolicy(
                dp,
                policy,
                oldActiveKey,
                discKey,
                oldChildDataPaths,
            );
        }

        if (entry.generation !== expectedGen) return;

        if (compiled === null) {
            entry.activeKey = null;
            entry.rootChildPaths = [];
            entry.attachedNodePaths = [];
            entry.childSchemaPaths = [];
            entry.rawNodes = null;
            entry.hash = null;
            entry.status = "idle";
            entry.error = null;
            entry.discriminator = discriminator;
            entry.discriminatorKey = discKey;
            this.#host.graftSubSchema(
                entry.schemaPath,
                new Map(),
                [],
                [],
                undefined,
                dp,
                entry.rk,
            );
            if (entry.generation !== expectedGen) return;
            this.#notify(entry);
            this.checkDiscriminators();
            this.#flushWaiters();
            return;
        }

        // Commit entry bookkeeping BEFORE dispatching host graft notifications so
        // any synchronous re-entrant discriminator change inside a subscriber
        // starts a newer generation that is not overwritten when this call unwinds.
        entry.activeKey = discKey;
        entry.rootChildPaths = compiled.rootChildPaths;
        entry.attachedNodePaths = compiled.attachedNodePaths;
        entry.childSchemaPaths = compiled.childSchemaPaths;
        entry.rawNodes = compiled.rawNodes;
        entry.hash = compiled.hash;
        entry.status = "ready";
        entry.error = null;
        entry.discriminator = discriminator;
        entry.discriminatorKey = discKey;

        this.#host.graftSubSchema(
            entry.schemaPath,
            compiled.nodes,
            compiled.edges,
            compiled.rootChildPaths,
            compiled.childSchemaPaths,
            dp,
            entry.rk,
        );
        if (entry.generation !== expectedGen) return;

        this.#host.onProbe("dynamic-group:graft", dp, entry.raw.schemaSourceId);
        this.#notify(entry);

        // Discover any nested dynamic groups introduced by the newly grafted sub-schema
        // BEFORE flushing pending waiters so `awaitPending()` waits for nested loads too.
        if (!this.#suppressAutoDiscovery) {
            this.checkDiscriminators();
        }
        this.#flushWaiters();
    }

    async #loadForDiscriminator(
        dp: DataPath,
        entry: GroupRuntimeEntry,
        discriminator: Json,
        bypassCache: boolean,
    ): Promise<void> {
        if (this.#host.isDisposed()) return;
        if (this.#groups.get(entry.rk) !== entry) return;

        // Abort any in-flight load for this group.
        entry.generation += 1;
        const gen = entry.generation;
        if (entry.abort !== null) {
            entry.abort.abort();
            entry.abort = null;
        }

        const discKey =
            discriminator === null ||
            discriminator === undefined ||
            discriminator === ""
                ? null
                : JSON.stringify(discriminator);
        entry.discriminator = discriminator;
        entry.discriminatorKey = discKey;

        // Empty discriminator clears the sub-schema cleanly.
        if (discKey === null) {
            this.#applyCompiled(dp, entry, discriminator, null, null);
            return;
        }

        // Check per-group LRU schemaCache (re-verifying current composite node budget).
        if (!bypassCache) {
            const cached = this.#getFromCache(entry, discKey);
            if (cached) {
                const budgetErr = this.#checkNodeBudget(
                    entry,
                    cached.attachedNodePaths,
                );
                if (budgetErr) {
                    entry.status = "error";
                    entry.error = budgetErr;
                    this.#host.onDiagnostic(budgetErr);
                    this.#host.onProbe(
                        "dynamic-group:error",
                        dp,
                        entry.raw.schemaSourceId,
                        budgetErr,
                    );
                    this.#notify(entry);
                    this.#flushWaiters();
                    return;
                }
                this.#applyCompiled(dp, entry, discriminator, discKey, cached);
                return;
            }
        }

        const source = this.#host.getSchemaSource(entry.raw.schemaSourceId);
        if (!source) {
            const diag = createDiagnostic(
                "E_UNKNOWN_REGISTRY_ID",
                "runtime",
                `Unknown schema source '${entry.raw.schemaSourceId}' for dynamic-group '${dp}'.`,
                { location: { pointer: "", schemaPath: dp } },
            );
            entry.status = "error";
            entry.error = diag;
            this.#host.onDiagnostic(diag);
            this.#host.onProbe(
                "dynamic-group:error",
                dp,
                entry.raw.schemaSourceId,
                diag,
            );
            this.#notify(entry);
            this.#flushWaiters();
            return;
        }

        entry.status = "loading";
        entry.error = null;
        this.#notify(entry);

        const controller = createAbortController();
        entry.abort = controller;
        const ctx: SourceCtx = {
            signal: controller.signal,
            context: this.#host.getContext(),
            locale: this.#host.getLocale(),
            formId: this.#host.getBaseSchema().formId,
        };
        this.#host.onProbe("dynamic-group:load", dp, entry.raw.schemaSourceId);

        try {
            const rawNodes = await source({ discriminator }, ctx);
            if (
                this.#host.isDisposed() ||
                controller.signal.aborted ||
                entry.generation !== gen ||
                this.#groups.get(entry.rk) !== entry
            ) {
                return;
            }
            entry.abort = null;
            const liveDp = this.#host.fromRowKeyPath(entry.rk);
            if (liveDp === null) {
                return;
            }
            entry.lastDataPath = liveDp;

            if (!Array.isArray(rawNodes)) {
                const diag = createDiagnostic(
                    "E_SCHEMA",
                    "runtime",
                    `SchemaSource '${entry.raw.schemaSourceId}' must return an array of nodes.`,
                    { location: { pointer: "", schemaPath: dp } },
                );
                entry.status = "error";
                entry.error = diag;
                this.#host.onDiagnostic(diag);
                this.#host.onProbe(
                    "dynamic-group:error",
                    dp,
                    entry.raw.schemaSourceId,
                    diag,
                );
                this.#notify(entry);
                this.#flushWaiters();
                return;
            }

            const compiledRes = this.#compileSubNodes(entry, rawNodes);
            if (!compiledRes.ok) {
                entry.status = "error";
                entry.error = compiledRes.diagnostic;
                this.#host.onDiagnostic(compiledRes.diagnostic);
                this.#host.onProbe(
                    "dynamic-group:error",
                    dp,
                    entry.raw.schemaSourceId,
                    compiledRes.diagnostic,
                );
                this.#notify(entry);
                this.#flushWaiters();
                return;
            }

            this.#putInCache(entry, discKey, compiledRes.compiled);
            this.#applyCompiled(
                liveDp,
                entry,
                discriminator,
                discKey,
                compiledRes.compiled,
            );
        } catch (err) {
            if (
                this.#host.isDisposed() ||
                controller.signal.aborted ||
                entry.generation !== gen ||
                this.#groups.get(entry.rk) !== entry
            ) {
                return;
            }
            entry.abort = null;
            const diag = createDiagnostic(
                "W_FUNCTION_THREW",
                "runtime",
                `SchemaSource '${entry.raw.schemaSourceId}' failed: ${
                    err instanceof Error ? err.message : String(err)
                }`,
                { location: { pointer: "", schemaPath: dp } },
            );
            entry.status = "error";
            entry.error = diag;
            this.#host.onDiagnostic(diag);
            this.#host.onProbe(
                "dynamic-group:error",
                dp,
                entry.raw.schemaSourceId,
                diag,
            );
            this.#notify(entry);
            this.#flushWaiters();
        }
    }

    getController(dp: DataPath): DynamicGroupController {
        const rk = this.#host.toRowKeyPath(dp);
        let entry = this.#groups.get(rk);
        if (!entry) {
            for (const candidate of this.#groups.values()) {
                if (
                    candidate.schemaPath === (dp as string) ||
                    candidate.raw.id === (dp as string)
                ) {
                    entry = candidate;
                    break;
                }
            }
        }
        if (!entry) {
            const base = this.#host.getBaseSchema();
            let node = base.nodes.get(asSchemaPath(dp));
            if (!node || node.kind !== "dynamic-group") {
                for (const n of base.nodes.values()) {
                    if (
                        n.kind === "dynamic-group" &&
                        (n.node as DynamicGroup).id === (dp as string)
                    ) {
                        node = n;
                        break;
                    }
                }
            }
            if (!node || node.kind !== "dynamic-group") {
                throw new Error(`No dynamic-group found at '${dp}'.`);
            }
            entry = this.#ensureEntry(asDataPath(node.schemaPath), node);
        }
        if (entry.controller) return entry.controller;

        const targetEntry = entry;
        const entryDp = asDataPath(targetEntry.schemaPath);
        const stateReadable = createMemoReadable<DynamicGroupState>(
            () => ({
                path: dp,
                status: targetEntry.status,
                discriminator: targetEntry.discriminator,
                childPaths: targetEntry.childSchemaPaths.map((sp) =>
                    asDataPath(sp),
                ),
                rootChildPaths: [...targetEntry.rootChildPaths],
                loadingBehavior: targetEntry.raw.loadingBehavior ?? "empty",
                error: targetEntry.error,
            }),
            (listener) => {
                targetEntry.listeners.add(listener);
                return () => {
                    targetEntry.listeners.delete(listener);
                };
            },
            () => targetEntry.version,
        );

        const controller: DynamicGroupController = {
            state: stateReadable,
            retry: async () => {
                const currentEntry = this.#groups.get(targetEntry.rk);
                if (!currentEntry) return;
                const liveDp = this.#host.fromRowKeyPath(currentEntry.rk);
                if (liveDp === null) return;
                currentEntry.lastDataPath = liveDp;
                const node =
                    this.#host.getEffectiveNodeForDataPath?.(liveDp) ??
                    this.#host
                        .getCompiledSchema()
                        .nodes.get(currentEntry.schemaPath) ??
                    this.#host
                        .getBaseSchema()
                        .nodes.get(currentEntry.schemaPath);
                if (!node || node.kind !== "dynamic-group") return;
                const disc = this.#host.readDiscriminator(liveDp, node);
                await this.#loadForDiscriminator(
                    liveDp,
                    currentEntry,
                    disc,
                    true,
                );
            },
        };
        targetEntry.controller = controller;
        return controller;
    }

    hasPending(): boolean {
        for (const entry of this.#groups.values()) {
            if (entry.status === "loading") return true;
        }
        return false;
    }

    awaitPending(signal?: AbortSignalLike): Promise<void> {
        if (!this.hasPending() || signal?.aborted) {
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
            const done = (): void => {
                this.#waiters.delete(done);
                if (signal?.removeEventListener) {
                    signal.removeEventListener("abort", done);
                }
                resolve();
            };
            this.#waiters.add(done);
            if (signal?.addEventListener) {
                signal.addEventListener("abort", done);
            }
        });
    }

    /**
     * Stages dynamic-group sub-schema loads off-store for an impending draft
     * restore so live store state and live schema remain untouched until the
     * caller atomically commits both values and sub-schemas.
     */
    async stageForRestore(
        readDiscriminator: (
            dp: DataPath,
            node: CompiledNode<DynamicGroup>,
        ) => Json,
        expandSchemaPathForRestore?: (sp: SchemaPath) => readonly DataPath[],
        toTargetRowKeyPath?: (dp: DataPath) => RowKeyPath,
    ): Promise<{
        readonly resolveNode: (dp: DataPath) => CompiledNode | null | undefined;
        readonly commit: () => void;
    }> {
        const computeRowPrefix = (dp: DataPath): string | null => {
            const lastBracket = dp.lastIndexOf("]");
            return lastBracket === -1 ? null : dp.slice(0, lastBracket + 1);
        };
        const matchesPrefix = (
            queryDp: DataPath,
            prefix: string | null,
        ): boolean => {
            if (prefix === null) return true;
            return (
                queryDp === prefix ||
                queryDp.startsWith(`${prefix}.`) ||
                queryDp.startsWith(`${prefix}[`)
            );
        };

        const staged: {
            readonly dp: DataPath;
            readonly dgNode: CompiledNode<DynamicGroup>;
            readonly rowPrefix: string | null;
            readonly discriminator: Json;
            readonly discKey: string | null;
            readonly compiled: CompiledSubSchemaEntry | null;
            readonly error: Diagnostic | null;
            readonly replacedOldPaths: ReadonlySet<SchemaPath>;
        }[] = [];

        const configMatches = (
            existing: GroupRuntimeEntry,
            dgNode: CompiledNode<DynamicGroup>,
        ): boolean => {
            const incoming = dgNode.node;
            return (
                existing.schemaPath === dgNode.schemaPath &&
                existing.dataScope === dgNode.dataScope &&
                existing.raw.schemaSourceId === incoming.schemaSourceId &&
                existing.raw.discriminator === incoming.discriminator &&
                existing.raw.orphanPolicy === incoming.orphanPolicy &&
                existing.raw.schemaCache === incoming.schemaCache
            );
        };

        const makeEphemeralEntry = (
            dp: DataPath,
            rk: RowKeyPath,
            dgNode: CompiledNode<DynamicGroup>,
        ): GroupRuntimeEntry => ({
            rk,
            schemaPath: dgNode.schemaPath,
            dataScope: dgNode.dataScope,
            raw: dgNode.node,
            lastDataPath: dp,
            status: "idle",
            discriminator: null,
            discriminatorKey: null,
            activeKey: null,
            rootChildPaths: [],
            attachedNodePaths: [],
            childSchemaPaths: [],
            rawNodes: null,
            hash: null,
            error: null,
            generation: 0,
            abort: null,
            cache: new Map(),
            version: 0,
            listeners: new Set(),
            controller: null,
        });

        const collectReplacedPaths = (
            rootEntry: GroupRuntimeEntry | undefined,
            out: Set<SchemaPath>,
        ): void => {
            if (!rootEntry) return;
            const liveNodes = this.#host.getCompiledSchema().nodes;
            const stack: GroupRuntimeEntry[] = [rootEntry];
            const seenEntries = new Set<GroupRuntimeEntry>([rootEntry]);
            while (stack.length > 0) {
                const cur = stack.pop()!;
                for (const sp of cur.attachedNodePaths) {
                    out.add(sp);
                    const childDp = this.#materializeChildDataPath(
                        cur.schemaPath,
                        cur.lastDataPath,
                        sp,
                    );
                    const concreteDps = childDp.includes("[*]")
                        ? (this.#host.expandSchemaPath?.(
                              childDp as unknown as SchemaPath,
                          ) ?? [])
                        : [childDp];
                    for (const cdp of concreteDps) {
                        const liveNode =
                            this.#host.getEffectiveNodeForDataPath?.(cdp) ??
                            liveNodes.get(sp);
                        if (!liveNode || liveNode.kind !== "dynamic-group") {
                            continue;
                        }
                        const childEntry = this.#groups.get(
                            this.#host.toRowKeyPath(cdp),
                        );
                        if (childEntry && !seenEntries.has(childEntry)) {
                            seenEntries.add(childEntry);
                            stack.push(childEntry);
                        }
                    }
                }
            }
        };

        // Seed only from base-schema dynamic-group instances so stale live
        // nested dynamic groups cannot shadow newly staged nested groups.
        const expandSp =
            expandSchemaPathForRestore ??
            ((sp: SchemaPath): readonly DataPath[] =>
                this.#host.expandSchemaPath
                    ? this.#host.expandSchemaPath(sp)
                    : []);
        const baseSchema = this.#host.getBaseSchema();
        const queue: Array<{
            readonly dp: DataPath;
            readonly node: CompiledNode;
            readonly depth: number;
        }> = [];
        for (const node of baseSchema.nodes.values()) {
            if (node.kind !== "dynamic-group") continue;
            if (!node.schemaPath.includes("[*]")) {
                queue.push({ dp: asDataPath(node.schemaPath), node, depth: 0 });
            } else {
                for (const dp of expandSp(node.schemaPath)) {
                    queue.push({ dp, node, depth: 0 });
                }
            }
        }
        const preservedLive: Array<{
            readonly rowPrefix: string | null;
            readonly paths: ReadonlySet<SchemaPath>;
        }> = [];
        const replacedLiveRks = new Set<RowKeyPath>();
        const visited = new Set<string>();
        const limits = resolveLimits(this.#host.getLimits?.());
        const maxStageDepth = 64;
        const maxStageInstances = Math.max(limits.nodes, 256);

        const checkStagedNodeBudget = (
            entry: GroupRuntimeEntry,
            candidatePaths: Iterable<SchemaPath>,
        ): Diagnostic | null => {
            const union = new Set<SchemaPath>(baseSchema.nodes.keys());
            for (const other of this.#groups.values()) {
                if (other === entry || replacedLiveRks.has(other.rk)) continue;
                for (const sp of other.attachedNodePaths) {
                    union.add(sp);
                }
            }
            for (const prev of staged) {
                if (!prev.compiled) continue;
                for (const sp of prev.compiled.attachedNodePaths) {
                    union.add(sp);
                }
            }
            for (const sp of candidatePaths) {
                union.add(sp);
            }
            if (union.size > limits.nodes) {
                return createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    "compile",
                    `Sub-schema for '${entry.schemaPath}' exceeds limits.nodes (${limits.nodes}).`,
                    { location: { pointer: "", schemaPath: entry.schemaPath } },
                );
            }
            return null;
        };

        while (queue.length > 0) {
            const { dp, node, depth } = queue.shift()!;
            if (node.kind !== "dynamic-group") continue;
            if (visited.has(dp)) continue;
            if (depth > maxStageDepth) {
                throw new EngineDiagnosticError(
                    "E_LIMIT_EXCEEDED",
                    `Dynamic-group staging exceeded max nesting depth (${maxStageDepth}) at '${dp}'.`,
                );
            }
            if (visited.size >= maxStageInstances) {
                throw new EngineDiagnosticError(
                    "E_LIMIT_EXCEEDED",
                    `Dynamic-group staging exceeded max group instances (${maxStageInstances}).`,
                );
            }
            visited.add(dp);

            const dgNode = node as CompiledNode<DynamicGroup>;
            const liveRk = this.#host.toRowKeyPath(dp);
            const targetRk = toTargetRowKeyPath
                ? toTargetRowKeyPath(dp)
                : liveRk;
            const liveExisting = this.#groups.get(liveRk);
            const targetExisting = this.#groups.get(targetRk);
            const reusableEntry =
                targetRk === liveRk &&
                liveExisting &&
                configMatches(liveExisting, dgNode)
                    ? liveExisting
                    : undefined;
            const cacheEntry =
                targetExisting && configMatches(targetExisting, dgNode)
                    ? targetExisting
                    : reusableEntry;
            const entry =
                reusableEntry ?? makeEphemeralEntry(dp, targetRk, dgNode);
            const disc = readDiscriminator(dp, dgNode);
            const discKey =
                disc === null || disc === undefined || disc === ""
                    ? null
                    : JSON.stringify(disc);

            if (
                reusableEntry &&
                discKey === reusableEntry.discriminatorKey &&
                reusableEntry.status === "ready"
            ) {
                // Keep reused live nested dynamic-group paths visible even if
                // an ancestor dynamic group replaced its own branch.
                preservedLive.push({
                    rowPrefix: computeRowPrefix(dp),
                    paths: new Set(reusableEntry.attachedNodePaths),
                });
                // Parent branch is unchanged; inspect its live nested dynamic groups.
                const liveNodes = this.#host.getCompiledSchema().nodes;
                for (const sp of reusableEntry.attachedNodePaths) {
                    const nestedDp = this.#materializeChildDataPath(
                        reusableEntry.schemaPath,
                        dp,
                        sp,
                    );
                    const concreteNested = nestedDp.includes("[*]")
                        ? expandSp(nestedDp as unknown as SchemaPath)
                        : [nestedDp];
                    for (const cdp of concreteNested) {
                        const nestedNode =
                            this.#host.getEffectiveNodeForDataPath?.(cdp) ??
                            liveNodes.get(sp);
                        if (
                            !nestedNode ||
                            nestedNode.kind !== "dynamic-group"
                        ) {
                            continue;
                        }
                        if (!visited.has(cdp)) {
                            queue.push({
                                dp: cdp,
                                node: nestedNode,
                                depth: depth + 1,
                            });
                        }
                    }
                }
                continue;
            }

            if (liveExisting) {
                replacedLiveRks.add(liveExisting.rk);
            }
            const replacedOldPaths = new Set<SchemaPath>();
            collectReplacedPaths(liveExisting, replacedOldPaths);
            const rowPrefix = computeRowPrefix(dp);

            if (discKey === null) {
                staged.push({
                    dp,
                    dgNode,
                    rowPrefix,
                    discriminator: disc,
                    discKey: null,
                    compiled: null,
                    error: null,
                    replacedOldPaths,
                });
                continue;
            }

            const cached = cacheEntry
                ? this.#getFromCache(cacheEntry, discKey)
                : undefined;
            let compiled: CompiledSubSchemaEntry | null = null;
            let error: Diagnostic | null = null;
            if (cached) {
                const budgetErr = checkStagedNodeBudget(
                    entry,
                    cached.attachedNodePaths,
                );
                if (budgetErr) {
                    error = budgetErr;
                } else {
                    compiled = cached;
                }
            } else {
                const source = this.#host.getSchemaSource(
                    entry.raw.schemaSourceId,
                );
                if (!source) {
                    error = createDiagnostic(
                        "E_UNKNOWN_REGISTRY_ID",
                        "runtime",
                        `Unknown schema source '${entry.raw.schemaSourceId}' for dynamic-group '${dp}'.`,
                        { location: { pointer: "", schemaPath: dp } },
                    );
                } else {
                    const ac = createAbortController();
                    const ctx: SourceCtx = {
                        signal: ac.signal,
                        locale: this.#host.getLocale(),
                        context: this.#host.getContext(),
                        formId: this.#host.getBaseSchema().formId,
                    };
                    try {
                        const rawNodes = await source(
                            { discriminator: disc },
                            ctx,
                        );
                        if (this.#host.isDisposed()) break;
                        if (!Array.isArray(rawNodes)) {
                            error = createDiagnostic(
                                "E_SCHEMA",
                                "runtime",
                                `SchemaSource '${entry.raw.schemaSourceId}' must return an array of nodes.`,
                                { location: { pointer: "", schemaPath: dp } },
                            );
                        } else {
                            const res = this.#compileSubNodes(
                                entry,
                                rawNodes,
                                true,
                            );
                            if (res.ok) {
                                const budgetErr = checkStagedNodeBudget(
                                    entry,
                                    res.compiled.attachedNodePaths,
                                );
                                if (budgetErr) {
                                    error = budgetErr;
                                } else {
                                    compiled = res.compiled;
                                }
                            } else {
                                error = res.diagnostic;
                            }
                        }
                    } catch (err) {
                        if (this.#host.isDisposed()) break;
                        error = createDiagnostic(
                            "W_FUNCTION_THREW",
                            "runtime",
                            `SchemaSource '${entry.raw.schemaSourceId}' threw: ${err instanceof Error ? err.message : String(err)}`,
                            { location: { pointer: "", schemaPath: dp } },
                        );
                    }
                }
            }

            staged.push({
                dp,
                dgNode,
                rowPrefix,
                discriminator: disc,
                discKey,
                compiled,
                error,
                replacedOldPaths,
            });

            // Discover nested dynamic-groups introduced by this staged sub-schema.
            if (compiled) {
                for (const nestedNode of compiled.nodes.values()) {
                    if (nestedNode.kind !== "dynamic-group") continue;
                    const nestedDp = this.#materializeChildDataPath(
                        entry.schemaPath,
                        dp,
                        nestedNode.schemaPath,
                    );
                    const concreteNested = nestedDp.includes("[*]")
                        ? expandSp(nestedDp as unknown as SchemaPath)
                        : [nestedDp];
                    for (const cdp of concreteNested) {
                        if (!visited.has(cdp)) {
                            queue.push({
                                dp: cdp,
                                node: nestedNode,
                                depth: depth + 1,
                            });
                        }
                    }
                }
            }
        }

        return {
            resolveNode: (queryDp) => {
                const sp = dataPathToSchemaPath(queryDp);
                let bestNode: CompiledNode | undefined;
                let bestNodeLen = -1;
                let bestReplacedLen = -1;
                for (const item of staged) {
                    if (!matchesPrefix(queryDp, item.rowPrefix)) continue;
                    const pLen = item.rowPrefix?.length ?? 0;
                    const candidate = item.compiled?.nodes.get(sp);
                    if (candidate && pLen >= bestNodeLen) {
                        bestNode = candidate;
                        bestNodeLen = pLen;
                    } else if (
                        item.replacedOldPaths.has(sp) &&
                        pLen >= bestReplacedLen
                    ) {
                        bestReplacedLen = pLen;
                    }
                }
                if (bestNode !== undefined && bestNodeLen >= bestReplacedLen) {
                    return bestNode;
                }
                if (bestReplacedLen >= 0) {
                    for (const preserved of preservedLive) {
                        if (
                            matchesPrefix(queryDp, preserved.rowPrefix) &&
                            preserved.paths.has(sp)
                        ) {
                            return undefined;
                        }
                    }
                    return null;
                }
                return undefined;
            },
            commit: () => {
                if (this.#host.isDisposed()) return;
                const entriesToNotify: GroupRuntimeEntry[] = [];
                let graftedAny = false;
                for (const item of staged) {
                    const {
                        dp,
                        dgNode,
                        discriminator,
                        discKey,
                        compiled,
                        error,
                    } = item;
                    // Re-resolve after applyRestoreSnapshot so restored array
                    // row keys map to the current RowKeyPath entry.
                    const prevEntry = this.#groups.get(
                        this.#host.toRowKeyPath(dp),
                    );
                    const entry = this.#ensureEntry(dp, dgNode, true);
                    if (prevEntry && prevEntry !== entry) {
                        graftedAny = true;
                    }
                    if (entry.abort) {
                        entry.abort.abort();
                        entry.abort = null;
                    }
                    entry.generation += 1;
                    if (error !== null) {
                        entry.status = "error";
                        entry.error = error;
                        entry.discriminator = discriminator;
                        entry.discriminatorKey = discKey;
                        this.#host.onDiagnostic(error);
                        this.#host.onProbe(
                            "dynamic-group:error",
                            dp,
                            entry.raw.schemaSourceId,
                            error,
                        );
                    } else if (compiled === null) {
                        entry.activeKey = null;
                        entry.rootChildPaths = [];
                        entry.attachedNodePaths = [];
                        entry.childSchemaPaths = [];
                        entry.rawNodes = null;
                        entry.hash = null;
                        entry.status = "idle";
                        entry.error = null;
                        entry.discriminator = discriminator;
                        entry.discriminatorKey = discKey;
                        this.#host.graftSubSchema(
                            entry.schemaPath,
                            new Map(),
                            [],
                            [],
                            undefined,
                            dp,
                            entry.rk,
                            true,
                        );
                        graftedAny = true;
                    } else {
                        if (discKey !== null) {
                            this.#putInCache(entry, discKey, compiled);
                        }
                        entry.activeKey = discKey;
                        entry.rootChildPaths = compiled.rootChildPaths;
                        entry.attachedNodePaths = compiled.attachedNodePaths;
                        entry.childSchemaPaths = compiled.childSchemaPaths;
                        entry.rawNodes = compiled.rawNodes;
                        entry.hash = compiled.hash;
                        entry.status = "ready";
                        entry.error = null;
                        entry.discriminator = discriminator;
                        entry.discriminatorKey = discKey;
                        this.#host.graftSubSchema(
                            entry.schemaPath,
                            compiled.nodes,
                            compiled.edges,
                            compiled.rootChildPaths,
                            compiled.childSchemaPaths,
                            dp,
                            entry.rk,
                            true,
                        );
                        graftedAny = true;
                        this.#host.onProbe(
                            "dynamic-group:graft",
                            dp,
                            entry.raw.schemaSourceId,
                        );
                    }
                    entriesToNotify.push(entry);
                }
                if (graftedAny) {
                    this.#host.flushGraftNotifications?.();
                }
                for (const entry of entriesToNotify) {
                    this.#notify(entry);
                }
                this.#flushWaiters();
            },
        };
    }

    getBlockingErrors(): readonly {
        readonly path: DataPath;
        readonly diagnostic: Diagnostic;
    }[] {
        const out: {
            readonly path: DataPath;
            readonly diagnostic: Diagnostic;
        }[] = [];
        for (const entry of this.#groups.values()) {
            if (entry.status === "error" && entry.error !== null) {
                out.push({
                    path: asDataPath(entry.schemaPath),
                    diagnostic: entry.error,
                });
            }
        }
        return out;
    }

    exportSubSchemas(
        mode: "inline" | "ref",
    ): Record<string, ExportedSubSchema> {
        const out: Record<string, ExportedSubSchema> = {};
        for (const entry of this.#groups.values()) {
            if (entry.status !== "ready" || entry.hash === null) continue;
            const exportKey =
                entry.raw.dataScope === true || entry.rk.includes("[#")
                    ? (entry.rk as string)
                    : entry.raw.id;
            if (mode === "inline" && entry.rawNodes !== null) {
                out[exportKey] = {
                    mode: "inline",
                    discriminator: entry.discriminator,
                    hash: entry.hash,
                    nodes: entry.rawNodes,
                };
            } else {
                out[exportKey] = {
                    mode: "ref",
                    discriminator: entry.discriminator,
                    hash: entry.hash,
                };
            }
        }
        return out;
    }

    resumeSubSchemas(
        exported: Readonly<Record<string, ExportedSubSchema>> | undefined,
    ): void {
        if (!exported) return;
        // Restore parent dynamic groups before nested dynamic groups via a
        // fixed-point loop (so nested groups with shorter `id` keys still
        // resolve after their parent grafts), suppressing automatic nested
        // fetches until saved nested entries have been applied.
        let remaining = Object.entries(exported);
        let progressed = true;
        this.#suppressAutoDiscovery = true;
        try {
            while (remaining.length > 0 && progressed) {
                progressed = false;
                const nextRemaining: Array<[string, ExportedSubSchema]> = [];
                for (const [keyStr, item] of remaining) {
                    const composite = this.#host.getCompiledSchema();
                    let dp: DataPath | null = null;
                    let node: CompiledNode | undefined;

                    if (keyStr.includes("[#")) {
                        const resolved = this.#host.fromRowKeyPath(
                            keyStr as RowKeyPath,
                        );
                        if (resolved !== null) {
                            dp = resolved;
                            const sp = dataPathToSchemaPath(resolved);
                            node = this.#host.getEffectiveNodeForDataPath
                                ? this.#host.getEffectiveNodeForDataPath(
                                      resolved,
                                  )
                                : composite.nodes.get(sp);
                        }
                    }
                    if (!node) {
                        const sp = asSchemaPath(keyStr);
                        const direct = composite.nodes.get(sp);
                        if (direct && direct.kind === "dynamic-group") {
                            node = direct;
                            dp = asDataPath(direct.schemaPath);
                        }
                    }
                    if (!node) {
                        for (const n of composite.nodes.values()) {
                            if (
                                n.kind === "dynamic-group" &&
                                (n.node as DynamicGroup).id === keyStr
                            ) {
                                node = n;
                                dp = asDataPath(n.schemaPath);
                                break;
                            }
                        }
                    }
                    if (!node || node.kind !== "dynamic-group" || dp === null) {
                        nextRemaining.push([keyStr, item]);
                        continue;
                    }
                    progressed = true;
                    const entry = this.#ensureEntry(dp, node);
                    const discKey =
                        item.discriminator === null ||
                        item.discriminator === undefined ||
                        item.discriminator === ""
                            ? null
                            : JSON.stringify(item.discriminator);

                    if (item.mode === "inline") {
                        const compiledRes = this.#compileSubNodes(
                            entry,
                            item.nodes,
                        );
                        if (!compiledRes.ok) {
                            this.#host.onDiagnostic(
                                createDiagnostic(
                                    "W_RESUME_SCHEMA_REJECTED",
                                    "runtime",
                                    `Resumed inline sub-schema for '${dp}' was rejected; re-fetching.`,
                                    {
                                        location: {
                                            pointer: "",
                                            schemaPath: dp,
                                        },
                                    },
                                ),
                            );
                            void this.#loadForDiscriminator(
                                dp,
                                entry,
                                item.discriminator,
                                true,
                            );
                            continue;
                        }
                        if (compiledRes.compiled.hash !== item.hash) {
                            this.#host.onDiagnostic(
                                createDiagnostic(
                                    "W_RESUME_SCHEMA_CHANGED",
                                    "runtime",
                                    `Resumed sub-schema hash mismatch for '${dp}'; dropping inline nodes and re-fetching.`,
                                    {
                                        location: {
                                            pointer: "",
                                            schemaPath: dp,
                                        },
                                    },
                                ),
                            );
                            void this.#loadForDiscriminator(
                                dp,
                                entry,
                                item.discriminator,
                                true,
                            );
                            continue;
                        }
                        if (discKey !== null) {
                            this.#putInCache(
                                entry,
                                discKey,
                                compiledRes.compiled,
                            );
                        }
                        this.#applyCompiled(
                            dp,
                            entry,
                            item.discriminator,
                            discKey,
                            compiledRes.compiled,
                        );
                    } else {
                        // Reference mode: re-fetch from SchemaSource and check hash.
                        void this.#loadForDiscriminator(
                            dp,
                            entry,
                            item.discriminator,
                            true,
                        ).then(() => {
                            if (
                                entry.status === "ready" &&
                                entry.hash !== null &&
                                entry.hash !== item.hash
                            ) {
                                this.#host.onDiagnostic(
                                    createDiagnostic(
                                        "W_RESUME_SCHEMA_CHANGED",
                                        "runtime",
                                        `Re-fetched sub-schema for '${dp}' differs from saved hash.`,
                                        {
                                            location: {
                                                pointer: "",
                                                schemaPath: dp,
                                            },
                                        },
                                    ),
                                );
                            }
                        });
                    }
                }
                remaining = nextRemaining;
            }
        } finally {
            this.#suppressAutoDiscovery = false;
        }
        this.checkDiscriminators();
    }

    clearCaches(): void {
        for (const entry of this.#groups.values()) {
            entry.cache.clear();
        }
    }

    dispose(): void {
        for (const entry of this.#groups.values()) {
            entry.generation += 1;
            if (entry.abort !== null) {
                entry.abort.abort();
                entry.abort = null;
            }
            entry.listeners.clear();
            entry.cache.clear();
        }
        this.#groups.clear();
        this.#flushWaiters();
    }
}
