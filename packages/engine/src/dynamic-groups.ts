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

import type { AbortSignalLike } from "./notices.js";
import type { AsyncSource, SourceCtx } from "./options.js";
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
    getValue(dp: DataPath): Json;
    readDiscriminator(dp: DataPath, node: CompiledNode): Json;
    toRowKeyPath(dp: DataPath): RowKeyPath;
    fromRowKeyPath(rk: RowKeyPath): DataPath | null;
    getSchemaSource(id: string): SchemaSource | undefined;
    graftSubSchema(
        groupSchemaPath: SchemaPath,
        subNodes: ReadonlyMap<SchemaPath, CompiledNode>,
        subEdges: readonly CompiledEdge[],
        childSchemaPaths: readonly SchemaPath[],
    ): void;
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
    readonly childSchemaPaths: readonly SchemaPath[];
    readonly nodeCount: number;
}

interface GroupRuntimeEntry {
    readonly schemaPath: SchemaPath;
    readonly dataScope: SchemaPath;
    readonly raw: DynamicGroup;
    status: DynamicGroupStatus;
    discriminator: Json;
    discriminatorKey: string | null;
    activeKey: string | null;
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

    constructor(host: DynamicGroupHost) {
        this.#host = host;
    }

    /**
     * Registers all static `dynamic-group` nodes present in the compiled schema
     * and initiates initial loads when their discriminator already has a value.
     */
    init(): void {
        const schema = this.#host.getBaseSchema();
        for (const node of schema.nodes.values()) {
            if (node.kind !== "dynamic-group") continue;
            if (node.schemaPath.includes("[*]")) continue;
            const dp = asDataPath(node.schemaPath);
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

    #ensureEntry(dp: DataPath, node: CompiledNode): GroupRuntimeEntry {
        const rk = this.#host.toRowKeyPath(dp);
        let entry = this.#groups.get(rk);
        if (!entry) {
            entry = {
                schemaPath: node.schemaPath,
                dataScope: node.dataScope,
                raw: node.node as DynamicGroup,
                status: "idle",
                discriminator: null,
                discriminatorKey: null,
                activeKey: null,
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
     * Called after values change to check if any `dynamic-group` discriminator changed.
     */
    checkDiscriminators(): void {
        if (this.#host.isDisposed()) return;
        const schema = this.#host.getBaseSchema();
        for (const node of schema.nodes.values()) {
            if (node.kind !== "dynamic-group") continue;
            if (node.schemaPath.includes("[*]")) continue;
            const dp = asDataPath(node.schemaPath);
            const entry = this.#ensureEntry(dp, node);
            const disc = this.#host.readDiscriminator(dp, node);
            const discKey =
                disc === null || disc === undefined || disc === ""
                    ? null
                    : JSON.stringify(disc);
            if (discKey === entry.discriminatorKey) continue;
            void this.#loadForDiscriminator(dp, entry, disc, false);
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

    #compileSubNodes(
        entry: GroupRuntimeEntry,
        rawNodes: readonly Node[],
    ):
        | { readonly ok: true; readonly compiled: CompiledSubSchemaEntry }
        | { readonly ok: false; readonly diagnostic: Diagnostic } {
        const base = this.#host.getBaseSchema();
        const hostLimits = this.#host.getLimits?.();
        const hostAllow = this.#host.getAllow?.();
        const limits = resolveLimits(hostLimits);

        // Compute existing node count outside this group's current children.
        const current = this.#host.getCompiledSchema();
        const existingChildren = new Set<SchemaPath>(entry.childSchemaPaths);
        let otherNodes = 0;
        for (const sp of current.nodes.keys()) {
            if (!existingChildren.has(sp)) {
                otherNodes += 1;
            }
        }

        // Build a synthetic FormSchema placing rawNodes under the group's effective dataScope.
        const scopeStr = entry.dataScope as string;
        let structure: Node[];
        let wrapperPath: SchemaPath | undefined;
        if (scopeStr === "") {
            structure = [...rawNodes];
            wrapperPath = undefined;
        } else {
            const segments = scopeStr.split(".");
            let wrapped: Node = {
                kind: "group",
                id: segments[segments.length - 1]!,
                dataScope: true,
                children: [...rawNodes],
            };
            for (let i = segments.length - 2; i >= 0; i--) {
                wrapped = {
                    kind: "group",
                    id: segments[i]!,
                    dataScope: true,
                    children: [wrapped],
                };
            }
            structure = [wrapped];
            wrapperPath = entry.dataScope;
        }

        const safeId = entry.raw.id.replace(/[^A-Za-z0-9_-]/g, "_");
        const synthetic: FormSchema = {
            schemaVersion: base.schemaVersion,
            formId: `${base.formId}__dg__${safeId}`,
            ...(base.schema.title !== undefined
                ? { title: base.schema.title }
                : {}),
            structure,
        };

        const validated = validateSchemaInput(synthetic);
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

        const subNodes = new Map<SchemaPath, CompiledNode>();
        const childSchemaPaths: SchemaPath[] = [];
        const scopePrefix = scopeStr === "" ? "" : `${scopeStr}.`;
        for (const [sp, n] of compiledRes.schema.nodes) {
            if (sp === wrapperPath) continue;
            if (scopePrefix === "" || sp.startsWith(scopePrefix)) {
                subNodes.set(sp, n);
                if (
                    n.isDataNode &&
                    !sp.includes("[*]") &&
                    (n.kind === "field" || n.kind === "array")
                ) {
                    childSchemaPaths.push(sp);
                }
            }
        }

        // Enforce `limits.nodes` across base + all attached sub-schemas.
        if (otherNodes + subNodes.size > limits.nodes) {
            return {
                ok: false,
                diagnostic: createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    "compile",
                    `Sub-schema for '${entry.schemaPath}' exceeds limits.nodes (${limits.nodes}).`,
                    { location: { pointer: "", schemaPath: entry.schemaPath } },
                ),
            };
        }

        const subEdges = compiledRes.schema.edges.filter(
            (e) =>
                scopePrefix === "" ||
                e.to.startsWith(scopePrefix) ||
                e.from.startsWith(scopePrefix),
        );

        return {
            ok: true,
            compiled: {
                rawNodes,
                hash: hashJson(rawNodes),
                nodes: subNodes,
                edges: subEdges,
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
        const oldActiveKey = entry.activeKey;
        const oldChildDataPaths = entry.childSchemaPaths.map((sp) =>
            asDataPath(sp),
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

        if (compiled === null) {
            this.#host.graftSubSchema(entry.schemaPath, new Map(), [], []);
            entry.activeKey = null;
            entry.childSchemaPaths = [];
            entry.rawNodes = null;
            entry.hash = null;
            entry.status = "idle";
            entry.error = null;
            entry.discriminator = discriminator;
            entry.discriminatorKey = discKey;
            this.#notify(entry);
            this.#flushWaiters();
            return;
        }

        this.#host.graftSubSchema(
            entry.schemaPath,
            compiled.nodes,
            compiled.edges,
            compiled.childSchemaPaths,
        );
        entry.activeKey = discKey;
        entry.childSchemaPaths = compiled.childSchemaPaths;
        entry.rawNodes = compiled.rawNodes;
        entry.hash = compiled.hash;
        entry.status = "ready";
        entry.error = null;
        entry.discriminator = discriminator;
        entry.discriminatorKey = discKey;

        this.#host.seedSubSchemaDefaults(dp, compiled.childSchemaPaths);
        this.#host.onProbe("dynamic-group:graft", dp, entry.raw.schemaSourceId);
        this.#notify(entry);
        this.#flushWaiters();
    }

    async #loadForDiscriminator(
        dp: DataPath,
        entry: GroupRuntimeEntry,
        discriminator: Json,
        bypassCache: boolean,
    ): Promise<void> {
        if (this.#host.isDisposed()) return;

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

        // Check per-group LRU schemaCache.
        if (!bypassCache) {
            const cached = this.#getFromCache(entry, discKey);
            if (cached) {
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
                entry.generation !== gen
            ) {
                return;
            }
            entry.abort = null;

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
                dp,
                entry,
                discriminator,
                discKey,
                compiledRes.compiled,
            );
        } catch (err) {
            if (
                this.#host.isDisposed() ||
                controller.signal.aborted ||
                entry.generation !== gen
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
                const node = this.#host
                    .getBaseSchema()
                    .nodes.get(targetEntry.schemaPath);
                if (!node) return;
                const disc = this.#host.readDiscriminator(entryDp, node);
                await this.#loadForDiscriminator(
                    entryDp,
                    targetEntry,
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
                entry.raw.dataScope === true ? entry.schemaPath : entry.raw.id;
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
        const base = this.#host.getBaseSchema();
        for (const [spStr, item] of Object.entries(exported)) {
            const sp = asSchemaPath(spStr);
            let node = base.nodes.get(sp);
            if (!node || node.kind !== "dynamic-group") {
                for (const n of base.nodes.values()) {
                    if (
                        n.kind === "dynamic-group" &&
                        (n.node as DynamicGroup).id === spStr
                    ) {
                        node = n;
                        break;
                    }
                }
            }
            if (!node || node.kind !== "dynamic-group") continue;
            const dp = asDataPath(node.schemaPath);
            const entry = this.#ensureEntry(dp, node);
            const discKey =
                item.discriminator === null ||
                item.discriminator === undefined ||
                item.discriminator === ""
                    ? null
                    : JSON.stringify(item.discriminator);

            if (item.mode === "inline") {
                const compiledRes = this.#compileSubNodes(entry, item.nodes);
                if (!compiledRes.ok) {
                    this.#host.onDiagnostic(
                        createDiagnostic(
                            "W_RESUME_SCHEMA_REJECTED",
                            "runtime",
                            `Resumed inline sub-schema for '${dp}' was rejected; re-fetching.`,
                            { location: { pointer: "", schemaPath: dp } },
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
                            `Resumed sub-schema hash mismatch for '${dp}'.`,
                            { location: { pointer: "", schemaPath: dp } },
                        ),
                    );
                }
                if (discKey !== null) {
                    this.#putInCache(entry, discKey, compiledRes.compiled);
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
                                { location: { pointer: "", schemaPath: dp } },
                            ),
                        );
                    }
                });
            }
        }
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
