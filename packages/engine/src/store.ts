import {
    asDataPath,
    type DataPath,
    ROOT_DATA_PATH,
    type RowKey,
} from "@formgraph/schema";

import {
    type ArrayHandle,
    type BaselineRowKeys,
    RowKeyAllocator,
} from "./arrays.js";
import {
    type CommitEntry,
    CoreInspectionHost,
    type InspectionHost,
    type SliceName,
} from "./inspection.js";
import {
    ancestorDataPaths,
    assertNoUndefined,
    collectLeafPaths,
    type DataSegment,
    deepEqual,
    deleteAtPath,
    DirtyTracker,
    formatDataPath,
    getAtPath,
    hasAtPath,
    isAncestorOrSelf,
    isPlainObject,
    parseDataPath,
    resolveLayers,
    setAtPath,
    toNullProtoRecord,
} from "./layers.js";
import {
    type CustomOriginConfig,
    EngineDiagnosticError,
    OriginRegistry,
    type ValueLayer,
    type WriteOrigin,
} from "./origins.js";
import {
    createMemoReadable,
    type Readable,
    type WarningHandler,
} from "./readable.js";
import type { Conflict } from "./serialization.js";

export interface CommitHooks {
    readonly onBeforeCommit?: (
        entries: readonly CommitEntry[],
        origin: WriteOrigin,
    ) => "abort" | void;
    readonly onAfterCommit?: (
        entries: readonly CommitEntry[],
        origin: WriteOrigin,
    ) => void;
}

export interface ValueLayersSnapshot {
    readonly default: Readonly<Record<string, unknown>>;
    readonly loaded: Readonly<Record<string, unknown>>;
    readonly current: Readonly<Record<string, unknown>>;
}

export interface MetaSnapshot {
    readonly touched: ReadonlySet<DataPath>;
    readonly dirty: ReadonlySet<DataPath>;
    readonly focused: DataPath | null;
    readonly overridden: ReadonlySet<DataPath>;
    readonly acknowledged: Readonly<Record<string, unknown>>;
    readonly computedBaseline: Readonly<Record<string, unknown>>;
    readonly defaultCells: Readonly<Record<string, unknown>>;
    readonly rows: Readonly<Record<DataPath, readonly RowKey[]>>;
    readonly baselineRows: Readonly<Record<DataPath, BaselineRowKeys>>;
    readonly stash: Readonly<Record<string, unknown>>;
    readonly conflict: Readonly<Record<DataPath, Conflict>>;
}

export interface FormSnapshot {
    readonly version: number;
    readonly revision: number;
    readonly values: ValueLayersSnapshot;
    readonly meta: MetaSnapshot;
    readonly derived: Readonly<Record<string, unknown>>;
    readonly async: Readonly<Record<string, unknown>>;
    readonly plugins: Readonly<Record<string, unknown>>;
}

export interface FormStoreOptions {
    readonly defaultValues?: Readonly<Record<string, unknown>>;
    readonly loadedValues?: Readonly<Record<string, unknown>>;
    readonly customOrigins?: readonly CustomOriginConfig[];
    readonly hooks?: readonly CommitHooks[];
    readonly onWarning?: WarningHandler;
}

interface StoreState {
    defaultLayer: Record<string, unknown>;
    loadedLayer: Record<string, unknown>;
    currentLayer: Record<string, unknown>;
    touched: Set<DataPath>;
    overridden: Set<DataPath>;
    focused: DataPath | null;
    acknowledged: Record<string, unknown>;
    computedBaseline: Record<string, unknown>;
    defaultCells: Record<string, unknown>;
    rows: Record<DataPath, readonly RowKey[]>;
    baselineRows: Record<DataPath, BaselineRowKeys>;
    loadedBaselineRows: Record<DataPath, BaselineRowKeys>;
    stash: Record<string, unknown>;
    conflict: Record<DataPath, Conflict>;
    derived: Record<string, unknown>;
    asyncState: Record<string, unknown>;
    plugins: Record<string, unknown>;
    dirty: DirtyTracker;
}

interface ActiveTransaction {
    readonly origin: WriteOrigin;
    readonly backup: StoreState;
    readonly entries: CommitEntry[];
    readonly changedPaths: Set<DataPath>;
    readonly dirtyCandidatePaths: Set<DataPath>;
    readonly postCommitCallbacks: Array<() => void>;
    readonly rollbackCallbacks: Array<() => void>;
    hasMutation: boolean;
}

function createNullDict<T = unknown>(): Record<string, T> {
    return Object.create(null) as Record<string, T>;
}

function copyDict<T = unknown>(
    src: Readonly<Record<string, T>>,
): Record<string, T> {
    const out = createNullDict<T>();
    for (const k of Object.keys(src)) {
        out[k] = src[k]!;
    }
    return out;
}

function assertIntegerIndex(index: number, path: DataPath): void {
    if (!Number.isInteger(index)) {
        throw new EngineDiagnosticError(
            "E_UNKNOWN_PATH",
            `Expected integer array index for '${path}', got ${String(index)}.`,
            { path, index },
        );
    }
}

function logHookError(err: unknown): void {
    const logger = (
        globalThis as {
            console?: {
                error?: (...args: unknown[]) => void;
            };
        }
    ).console;
    logger?.error?.(err);
}

function cloneState(state: StoreState): StoreState {
    return {
        defaultLayer: state.defaultLayer,
        loadedLayer: state.loadedLayer,
        currentLayer: state.currentLayer,
        touched: new Set(state.touched),
        overridden: new Set(state.overridden),
        focused: state.focused,
        acknowledged: state.acknowledged,
        computedBaseline: state.computedBaseline,
        defaultCells: state.defaultCells,
        rows: { ...state.rows },
        baselineRows: { ...state.baselineRows },
        loadedBaselineRows: { ...state.loadedBaselineRows },
        stash: copyDict(state.stash),
        conflict: copyDict(state.conflict) as Record<DataPath, Conflict>,
        derived: { ...state.derived },
        asyncState: { ...state.asyncState },
        plugins: { ...state.plugins },
        dirty: state.dirty,
    };
}

/**
 * Transactional layered state container for `@formgraph/engine`
 * (docs/design/03-state-model.md).
 */
export class FormStore {
    readonly origins: OriginRegistry;
    readonly #inspection = new CoreInspectionHost();
    readonly #rowKeys = new RowKeyAllocator();
    readonly #hooks = new Set<CommitHooks>();
    readonly #pathListeners = new Map<DataPath, Set<() => void>>();
    readonly #subscribedByAncestor = new Map<DataPath, Set<DataPath>>();
    readonly #formListeners = new Set<() => void>();
    readonly #onWarning: WarningHandler | undefined;

    #state: StoreState;
    #version = 0;
    #revision = 0;
    #valueVersion = 0;
    #lastTxAborted = false;
    #resolvedCacheVersion = -1;
    readonly #resolvedValueCache = new Map<DataPath, unknown>();
    #cachedSnapshot: FormSnapshot | null = null;
    #activeTx: ActiveTransaction | null = null;
    #txDepth = 0;
    #notifying = false;
    #pendingQueue: Array<() => void> = [];

    constructor(options: FormStoreOptions = {}) {
        this.origins = new OriginRegistry(options.customOrigins);
        this.#onWarning = options.onWarning;
        if (options.hooks) {
            for (const hook of options.hooks) {
                this.#hooks.add(hook);
            }
        }

        const defaultLayer = toNullProtoRecord(options.defaultValues);
        const loadedLayer = toNullProtoRecord(options.loadedValues);

        assertNoUndefined(defaultLayer, ROOT_DATA_PATH);
        assertNoUndefined(loadedLayer, ROOT_DATA_PATH);

        this.#state = {
            defaultLayer,
            loadedLayer,
            currentLayer: toNullProtoRecord(),
            touched: new Set(),
            overridden: new Set(),
            focused: null,
            acknowledged: {},
            computedBaseline: {},
            defaultCells: {},
            rows: {} as Record<DataPath, readonly RowKey[]>,
            baselineRows: {} as Record<DataPath, BaselineRowKeys>,
            loadedBaselineRows: {} as Record<DataPath, BaselineRowKeys>,
            stash: createNullDict(),
            conflict: createNullDict<Conflict>() as Record<DataPath, Conflict>,
            derived: {},
            asyncState: {},
            plugins: {},
            dirty: new DirtyTracker(),
        };

        // Initialize row keys and baseline row keys for any arrays present in loaded/default.
        const initialResolved = this.getValue(ROOT_DATA_PATH);
        this.#initRowsForSubtree(initialResolved, ROOT_DATA_PATH, true);
    }

    get inspection(): InspectionHost {
        return this.#inspection;
    }

    get warningHandler(): WarningHandler | undefined {
        return this.#onWarning;
    }

    getVersion(): number {
        return this.#version;
    }

    getRevision(): number {
        return this.#revision;
    }

    addCommitHook(hook: CommitHooks): () => void {
        this.#hooks.add(hook);
        return () => {
            this.#hooks.delete(hook);
        };
    }

    snapshot(): FormSnapshot {
        if (this.#cachedSnapshot && this.#activeTx === null) {
            return this.#cachedSnapshot;
        }
        const snap: FormSnapshot = Object.freeze({
            version: this.#version,
            revision: this.#revision,
            values: Object.freeze({
                default: this.#state.defaultLayer,
                loaded: this.#state.loadedLayer,
                current: this.#state.currentLayer,
            }),
            meta: Object.freeze({
                touched: this.#state.touched,
                dirty: this.#state.dirty.getDirtyLeaves(),
                focused: this.#state.focused,
                overridden: this.#state.overridden,
                acknowledged: this.#state.acknowledged,
                computedBaseline: this.#state.computedBaseline,
                defaultCells: this.#state.defaultCells,
                rows: this.#state.rows,
                baselineRows: this.#state.baselineRows,
                stash: this.#state.stash,
                conflict: this.#state.conflict,
            }),
            derived: this.#state.derived,
            async: this.#state.asyncState,
            plugins: this.#state.plugins,
        });
        if (this.#activeTx === null) {
            this.#cachedSnapshot = snap;
        }
        return snap;
    }

    getValue(path: DataPath = ROOT_DATA_PATH): unknown {
        if (this.#activeTx === null) {
            if (this.#resolvedCacheVersion !== this.#valueVersion) {
                this.#resolvedValueCache.clear();
                this.#resolvedCacheVersion = this.#valueVersion;
            }
            if (this.#resolvedValueCache.has(path)) {
                return this.#resolvedValueCache.get(path);
            }
        }
        const segments = parseDataPath(path);
        const base = resolveLayers(
            [
                this.#state.currentLayer,
                this.#state.loadedLayer,
                this.#state.defaultLayer,
            ],
            segments,
        );
        const resolved = this.#applyCellOverlays(
            path,
            segments,
            base,
            this.#state.currentLayer,
        );
        if (this.#activeTx === null) {
            this.#resolvedValueCache.set(path, resolved.value);
        }
        return resolved.value;
    }

    hasValue(path: DataPath = ROOT_DATA_PATH): boolean {
        const segments = parseDataPath(path);
        const base = resolveLayers(
            [
                this.#state.currentLayer,
                this.#state.loadedLayer,
                this.#state.defaultLayer,
            ],
            segments,
        );
        return this.#applyCellOverlays(
            path,
            segments,
            base,
            this.#state.currentLayer,
        ).present;
    }

    #applyCellOverlays(
        path: DataPath,
        segments: readonly DataSegment[],
        base: { readonly present: boolean; readonly value: unknown },
        shadowLayer: Record<string, unknown>,
    ): { readonly present: boolean; readonly value: unknown } {
        const cb = this.#state.computedBaseline;
        const dc = this.#state.defaultCells;
        if (Object.hasOwn(cb, path) && !hasAtPath(shadowLayer, segments)) {
            return { present: true, value: cb[path] };
        }
        if (!base.present && Object.hasOwn(dc, path)) {
            return { present: true, value: dc[path] };
        }
        if (
            base.present &&
            !isPlainObject(base.value) &&
            !Array.isArray(base.value)
        ) {
            return base;
        }
        const cbKeys = Object.keys(cb);
        const dcKeys = Object.keys(dc);
        if (cbKeys.length === 0 && dcKeys.length === 0) {
            return base;
        }
        let out: unknown = base.present ? base.value : {};
        let overlaid = false;
        const isStrictDescendant = (cellPath: string): boolean => {
            if (cellPath === path) return false;
            if (path === ROOT_DATA_PATH) return cellPath.length > 0;
            return (
                cellPath.startsWith(`${path}.`) ||
                cellPath.startsWith(`${path}[`)
            );
        };
        const canOverlayInto = (
            root: unknown,
            relSegs: readonly DataSegment[],
        ): boolean => {
            if (relSegs.length === 0) return false;
            let cur: unknown = root;
            for (let i = 0; i < relSegs.length - 1; i++) {
                const seg = relSegs[i]!;
                if (typeof seg === "number") {
                    if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                        return false;
                    }
                    cur = cur[seg];
                } else if (cur === undefined) {
                    // Missing object ancestor can be created as long as no
                    // deeper segment expects an array index.
                    cur = undefined;
                } else if (isPlainObject(cur)) {
                    cur = Object.hasOwn(cur, seg) ? cur[seg] : undefined;
                } else {
                    return false;
                }
            }
            const last = relSegs[relSegs.length - 1]!;
            if (typeof last === "number") {
                return Array.isArray(cur) && last >= 0 && last < cur.length;
            }
            return cur === undefined || isPlainObject(cur);
        };
        for (const cellPath of dcKeys) {
            if (!isStrictDescendant(cellPath)) continue;
            const cellSegs = parseDataPath(cellPath as DataPath);
            const relSegs = cellSegs.slice(segments.length);
            if (!canOverlayInto(out, relSegs)) continue;
            if (hasAtPath(out, relSegs)) continue;
            out = setAtPath(out, relSegs, dc[cellPath]);
            overlaid = true;
        }
        for (const cellPath of cbKeys) {
            if (!isStrictDescendant(cellPath)) continue;
            const cellSegs = parseDataPath(cellPath as DataPath);
            if (hasAtPath(shadowLayer, cellSegs)) {
                continue;
            }
            const relSegs = cellSegs.slice(segments.length);
            if (!canOverlayInto(out, relSegs)) continue;
            out = setAtPath(out, relSegs, cb[cellPath]);
            overlaid = true;
        }
        if (!base.present && !overlaid) {
            return base;
        }
        return { present: true, value: out };
    }

    getLayerValue(layer: ValueLayer, path: DataPath = ROOT_DATA_PATH): unknown {
        const segments = parseDataPath(path);
        const root =
            layer === "current"
                ? this.#state.currentLayer
                : layer === "loaded"
                  ? this.#state.loadedLayer
                  : this.#state.defaultLayer;
        const resolved = resolveLayers([root], segments);
        return resolved.present ? resolved.value : undefined;
    }

    get lastTransactionAborted(): boolean {
        return this.#lastTxAborted;
    }

    getRevertBaselineValue(path: DataPath): {
        readonly present: boolean;
        readonly value: unknown;
    } {
        if (Object.hasOwn(this.#state.computedBaseline, path)) {
            return { present: true, value: this.#state.computedBaseline[path] };
        }
        const allSegments = parseDataPath(path);
        const curPrefix: DataSegment[] = [];
        const basePrefix: DataSegment[] = [];
        let matchedBaseline = true;

        for (let i = 0; i < allSegments.length; i++) {
            const seg = allSegments[i]!;
            if (typeof seg === "number") {
                const curArrPath = formatDataPath(curPrefix);
                const baseArrPath = formatDataPath(basePrefix);
                const rowKey = this.#state.rows[curArrPath]?.[seg];
                const baseEntry = this.#state.loadedBaselineRows[baseArrPath];
                if (baseEntry?.unresolved) {
                    throw new EngineDiagnosticError(
                        "E_ROW_BASELINE_UNKNOWN",
                        `Cannot revert '${path}' because baseline row provenance for '${curArrPath}' is unresolved.`,
                        { path, arrayPath: curArrPath },
                    );
                }
                const baseIdx =
                    rowKey && baseEntry ? baseEntry.keys.indexOf(rowKey) : -1;
                if (baseIdx < 0) {
                    matchedBaseline = false;
                    break;
                }
                curPrefix.push(seg);
                basePrefix.push(baseIdx);
            } else {
                curPrefix.push(seg);
                basePrefix.push(seg);
            }
        }

        if (matchedBaseline) {
            const baseline = resolveLayers(
                [this.#state.loadedLayer, this.#state.defaultLayer],
                basePrefix,
            );
            if (baseline.present) {
                return { present: true, value: baseline.value };
            }
        }
        if (Object.hasOwn(this.#state.defaultCells, path)) {
            return { present: true, value: this.#state.defaultCells[path] };
        }
        return { present: false, value: undefined };
    }

    getBaselineValue(path: DataPath = ROOT_DATA_PATH): unknown {
        const segments = parseDataPath(path);
        const base = resolveLayers(
            [
                this.#state.acknowledged,
                this.#state.loadedLayer,
                this.#state.defaultLayer,
            ],
            segments,
        );
        return this.#applyCellOverlays(
            path,
            segments,
            base,
            this.#state.acknowledged,
        ).value;
    }

    isDirty(path: DataPath = ROOT_DATA_PATH): boolean {
        return this.#state.dirty.isDirty(path);
    }

    isTouched(path: DataPath): boolean {
        return this.#state.touched.has(path);
    }

    isOverridden(path: DataPath): boolean {
        return this.#state.overridden.has(path);
    }

    getFocusedPath(): DataPath | null {
        return this.#state.focused;
    }

    getRows(path: DataPath): readonly RowKey[] {
        return this.#state.rows[path] ?? [];
    }

    getBaselineRows(path: DataPath): BaselineRowKeys | undefined {
        return this.#state.baselineRows[path];
    }

    getStash(key: string): unknown {
        return Object.hasOwn(this.#state.stash, key)
            ? this.#state.stash[key]
            : undefined;
    }

    getPluginSlice(pluginId: string): unknown {
        return Object.hasOwn(this.#state.plugins, pluginId)
            ? this.#state.plugins[pluginId]
            : undefined;
    }

    onTransactionCommit(cb: () => void): void {
        if (this.#activeTx) {
            this.#activeTx.postCommitCallbacks.push(cb);
        } else {
            cb();
        }
    }

    /**
     * Executes `fn` inside a store transaction. Nested calls merge into the
     * outermost transaction. Throwing or returning `"abort"` from `onBeforeCommit`
     * rolls back all mutations atomically.
     */
    transact<T = void>(origin: WriteOrigin, fn: () => T): T | undefined {
        this.origins.resolve(origin);

        if (this.#txDepth > 0) {
            this.#txDepth += 1;
            try {
                return fn();
            } finally {
                this.#txDepth -= 1;
            }
        }

        if (this.#notifying) {
            this.#pendingQueue.push(() => {
                this.transact(origin, fn);
            });
            return undefined;
        }

        this.#lastTxAborted = false;
        const tx: ActiveTransaction = {
            origin,
            backup: cloneState(this.#state),
            entries: [],
            changedPaths: new Set(),
            dirtyCandidatePaths: new Set(),
            postCommitCallbacks: [],
            rollbackCallbacks: [],
            hasMutation: false,
        };
        this.#state.dirty.beginTransaction();
        this.#activeTx = tx;
        this.#txDepth = 1;

        let result: T;
        try {
            result = fn();
        } catch (err) {
            this.#txDepth = 0;
            this.#lastTxAborted = true;
            this.#rollback(tx, "rollback");
            throw err;
        }

        if (!tx.hasMutation || tx.entries.length === 0) {
            this.#state.dirty.commitTransaction();
            this.#txDepth = 0;
            this.#activeTx = null;
            for (const cb of tx.postCommitCallbacks) {
                cb();
            }
            return result;
        }

        // Update dirty bits before onBeforeCommit so hooks observe consistent dirty state.
        this.#recomputeDirtyPaths(tx);

        // Keep #txDepth > 0 and #activeTx active throughout onBeforeCommit so
        // snapshot(), Readable.get(), and nested writes see uncommitted state safely.
        for (const hook of Array.from(this.#hooks)) {
            if (!hook.onBeforeCommit) {
                continue;
            }
            let decision: "abort" | void;
            try {
                decision = hook.onBeforeCommit(tx.entries, origin);
            } catch (err) {
                this.#txDepth = 0;
                this.#lastTxAborted = true;
                this.#rollback(tx, "rollback");
                throw err;
            }
            if (decision === "abort") {
                this.#txDepth = 0;
                this.#lastTxAborted = true;
                this.#rollback(tx, "abort");
                return result;
            }
            // Refresh dirty state immediately if this hook performed nested writes.
            if (tx.dirtyCandidatePaths.size > 0) {
                this.#recomputeDirtyPaths(tx);
            }
        }

        // Commit.
        this.#version += 1;
        if (
            this.#state.currentLayer !== tx.backup.currentLayer ||
            this.#state.computedBaseline !== tx.backup.computedBaseline ||
            this.#state.defaultCells !== tx.backup.defaultCells ||
            this.#state.loadedLayer !== tx.backup.loadedLayer ||
            this.#state.defaultLayer !== tx.backup.defaultLayer
        ) {
            this.#valueVersion += 1;
        }
        const revisionChanged =
            origin !== "resume" &&
            (!deepEqual(this.#state.currentLayer, tx.backup.currentLayer) ||
                !deepEqual(this.#state.rows, tx.backup.rows) ||
                !deepEqual(this.#state.stash, tx.backup.stash));
        if (revisionChanged) {
            this.#revision += 1;
        }
        this.#state.dirty.commitTransaction();
        this.#cachedSnapshot = null;
        this.#txDepth = 0;
        this.#activeTx = null;

        // Disabled-probe fast path: single boolean check, zero allocation when inactive.
        if (this.#inspection.active) {
            const eventType =
                origin === "load"
                    ? "load"
                    : origin === "reset"
                      ? "reset"
                      : "commit";
            this.#inspection.emit({
                type: eventType,
                revision: this.#revision,
                version: this.#version,
                origin,
                entryCount: tx.entries.length,
                entries: tx.entries,
            });
        }

        // Run onAfterCommit hooks and notify subscribers; queue any re-entrant writes.
        this.#notifying = true;
        try {
            for (const hook of Array.from(this.#hooks)) {
                if (hook.onAfterCommit) {
                    try {
                        hook.onAfterCommit(tx.entries, origin);
                    } catch (err) {
                        // 03 §2.5: post-commit hook exceptions are logged and must not affect other hooks.
                        logHookError(err);
                    }
                }
            }
            this.#notifySubscribers(tx.changedPaths);
        } finally {
            this.#notifying = false;
            for (const cb of tx.postCommitCallbacks) {
                try {
                    cb();
                } catch (err) {
                    logHookError(err);
                }
            }
            // Drain queued writes from listeners / hooks in FIFO order, isolating failures.
            while (this.#pendingQueue.length > 0) {
                const next = this.#pendingQueue.shift()!;
                try {
                    next();
                } catch (err) {
                    logHookError(err);
                }
            }
            // Restore the outer transaction's own commit outcome (committed = not aborted).
            this.#lastTxAborted = false;
        }

        return result;
    }

    batch<T = void>(fn: () => T, origin: WriteOrigin = "host"): T | undefined {
        return this.transact(origin, fn);
    }

    setValue(
        path: DataPath,
        value: unknown,
        origin: WriteOrigin = "user",
    ): void {
        assertNoUndefined(value, path);
        const policy = this.origins.resolve(origin);
        this.transact(origin, () => {
            const segments = parseDataPath(path);
            this.#assertValidIndexedTarget(path, segments, policy.targetLayer);
            const slice: SliceName =
                policy.targetLayer === "loaded"
                    ? "values.loaded"
                    : policy.targetLayer === "default"
                      ? "values.default"
                      : "values.current";

            const prev = this.getValue(path);

            if (policy.targetLayer === "current") {
                this.#writeCurrentAtPath(path, segments, value, origin, prev);
            } else if (policy.targetLayer === "loaded") {
                this.#materializeEnclosingArray(segments, "loaded");
                this.#state.loadedLayer = setAtPath(
                    this.#state.loadedLayer,
                    segments,
                    value,
                ) as Record<string, unknown>;
                this.#recordEntry(slice, path, prev, value, origin, true);
                if (policy.updatesBaseline) {
                    this.#replaceAcknowledgedForExternalWrite(
                        path,
                        segments,
                        value,
                        origin,
                    );
                }
            } else {
                this.#state.defaultLayer = setAtPath(
                    this.#state.defaultLayer,
                    segments,
                    value,
                ) as Record<string, unknown>;
                this.#recordEntry(slice, path, prev, value, origin, true);
                if (policy.updatesBaseline) {
                    this.#replaceAcknowledgedForExternalWrite(
                        path,
                        segments,
                        value,
                        origin,
                    );
                }
            }

            if (policy.setsComputedOverride) {
                this.#setOverriddenInternal(path, true, origin);
            } else if (policy.clearsComputedOverride) {
                this.#setOverriddenInternal(path, false, origin);
            }

            this.#reconcileRowsAfterWrite(
                path,
                value,
                origin,
                policy.targetLayer,
                policy.updatesBaseline,
            );
        });
    }

    /**
     * Writes a computed value into the virtual `computedBaseline` layer
     * (docs/design/07-effects-and-computed.md §3).
     *
     * For non-overridable fields, any shadowing `currentLayer` value is kept in
     * sync (for array descendants) or removed (for top-level/object paths).
     * For overridable fields, `currentLayer` overrides win when `isOverridden(path)`
     * is true; otherwise an enclosing array in `currentLayer` is synced so
     * resolved array reads reflect the computed value while remaining clean.
     *
     * Returns `true` if the resolved value at `path` changed.
     */
    setComputedValue(
        path: DataPath,
        value: unknown,
        opts?: { readonly overridable?: boolean },
    ): boolean {
        assertNoUndefined(value, path);
        const overridable = opts?.overridable === true;
        const segments = parseDataPath(path);
        const prevResolved = this.getValue(path);
        let changed = false;

        this.transact("computed", () => {
            const hadBaseline = Object.hasOwn(
                this.#state.computedBaseline,
                path,
            );
            const prevBaselineVal = hadBaseline
                ? this.#state.computedBaseline[path]
                : undefined;
            const baselineChanged =
                !hadBaseline || !deepEqual(prevBaselineVal, value);

            if (baselineChanged) {
                this.#state.computedBaseline = {
                    ...this.#state.computedBaseline,
                    [path]: value,
                };
                this.#recordEntry(
                    "meta.computedBaseline",
                    path,
                    prevBaselineVal,
                    value,
                    "computed",
                    false,
                );
            }

            const isUserOverridden =
                overridable && this.#state.overridden.has(path);
            if (!isUserOverridden) {
                // Find outermost array ancestor in `segments`, if any.
                let firstArrayIdx = -1;
                for (let i = 0; i < segments.length; i++) {
                    if (typeof segments[i] === "number") {
                        firstArrayIdx = i;
                        break;
                    }
                }
                if (firstArrayIdx > 0) {
                    const arrSegs = segments.slice(0, firstArrayIdx);
                    if (hasAtPath(this.#state.currentLayer, arrSegs)) {
                        const prevCur = resolveLayers(
                            [this.#state.currentLayer],
                            segments,
                        );
                        if (
                            !prevCur.present ||
                            !deepEqual(prevCur.value, value)
                        ) {
                            this.#state.currentLayer = setAtPath(
                                this.#state.currentLayer,
                                segments,
                                value,
                            ) as Record<string, unknown>;
                            this.#recordEntry(
                                "values.current",
                                path,
                                prevCur.value,
                                value,
                                "computed",
                                false,
                            );
                        }
                    }
                } else if (hasAtPath(this.#state.currentLayer, segments)) {
                    const del = deleteAtPath(
                        this.#state.currentLayer,
                        segments,
                    );
                    if (del.deleted) {
                        this.#state.currentLayer = del.root as Record<
                            string,
                            unknown
                        >;
                        this.#recordEntry(
                            "values.current",
                            path,
                            prevResolved,
                            value,
                            "computed",
                            false,
                        );
                    }
                }
            }

            const nextResolved = this.getValue(path);
            changed = !deepEqual(prevResolved, nextResolved);
            if (baselineChanged || changed) {
                this.#activeTx?.changedPaths.add(path);
                this.#activeTx?.dirtyCandidatePaths.add(path);
            }
        });

        return changed;
    }

    /**
     * Writes an expression-evaluated default value for `path` without
     * requiring array ancestors to exist in `defaultLayer` and without
     * marking the field dirty.
     */
    setDefaultCell(path: DataPath, value: unknown): void {
        assertNoUndefined(value, path);
        const segments = parseDataPath(path);
        const hasIndex = segments.some((s) => typeof s === "number");
        if (!hasIndex) {
            this.setValue(path, value, "default");
            return;
        }
        this.transact("default", () => {
            const had = Object.hasOwn(this.#state.defaultCells, path);
            const prev = had ? this.#state.defaultCells[path] : undefined;
            if (had && deepEqual(prev, value)) return;
            this.#state.defaultCells = {
                ...this.#state.defaultCells,
                [path]: value,
            };
            this.#recordEntry(
                "values.default",
                path,
                prev,
                value,
                "default",
                false,
            );
            this.#activeTx?.changedPaths.add(path);
            this.#activeTx?.dirtyCandidatePaths.add(path);
        });
    }

    deleteValue(path: DataPath, origin: WriteOrigin = "host"): void {
        const policy = this.origins.resolve(origin);
        this.transact(origin, () => {
            const segments = parseDataPath(path);
            const prev = this.getValue(path);
            let slice: SliceName;
            if (policy.targetLayer === "current") {
                const res = deleteAtPath(this.#state.currentLayer, segments);
                if (!res.deleted) {
                    return;
                }
                this.#state.currentLayer = res.root as Record<string, unknown>;
                slice = "values.current";
            } else if (policy.targetLayer === "loaded") {
                const res = deleteAtPath(this.#state.loadedLayer, segments);
                if (!res.deleted) {
                    return;
                }
                this.#state.loadedLayer = res.root as Record<string, unknown>;
                slice = "values.loaded";
            } else {
                const res = deleteAtPath(this.#state.defaultLayer, segments);
                if (!res.deleted) {
                    return;
                }
                this.#state.defaultLayer = res.root as Record<string, unknown>;
                slice = "values.default";
            }

            const next = this.getValue(path);
            this.#recordEntry(slice, path, prev, next, origin, true);
            if (policy.updatesBaseline) {
                this.#clearAcknowledgedForExternalDelete(
                    path,
                    segments,
                    origin,
                );
            }

            // If deleting an array element (e.g. `items[0]`), reconcile from the enclosing array path.
            const isArrayElementDelete =
                segments.length > 0 &&
                typeof segments[segments.length - 1] === "number";
            const reconcilePath = isArrayElementDelete
                ? formatDataPath(segments.slice(0, -1))
                : path;
            if (isArrayElementDelete) {
                this.#activeTx?.dirtyCandidatePaths.add(reconcilePath);
                this.#activeTx?.changedPaths.add(reconcilePath);
            }
            const affectsBaseline =
                policy.updatesBaseline || policy.targetLayer === "default";
            if (
                isArrayElementDelete &&
                !this.#isArrayShadowedByHigherLayer(
                    reconcilePath,
                    policy.targetLayer,
                )
            ) {
                const delIndex = segments[segments.length - 1] as number;
                const nextArr = this.getValue(reconcilePath);
                if (Array.isArray(nextArr)) {
                    const prevKeys = this.#state.rows[reconcilePath] ?? [];
                    const nextKeys =
                        delIndex >= 0 && delIndex < prevKeys.length
                            ? prevKeys.filter((_, i) => i !== delIndex)
                            : this.#rowKeys.allocate(nextArr.length);
                    this.#reconcileArrayRowsAfterMutation(
                        reconcilePath,
                        prevKeys,
                        nextKeys,
                        nextArr,
                        origin,
                    );
                    if (
                        affectsBaseline &&
                        !this.#isArrayShadowedInLoadedBaseline(
                            reconcilePath,
                            policy.targetLayer,
                        )
                    ) {
                        this.#copyActiveRowsToBaselineMap(
                            reconcilePath,
                            "loadedBaselineRows",
                        );
                    }
                    if (
                        policy.updatesBaseline ||
                        (affectsBaseline &&
                            !this.#isArrayShadowedInBaseline(
                                reconcilePath,
                                policy.targetLayer,
                            ))
                    ) {
                        this.#copyActiveRowsToBaselineMap(
                            reconcilePath,
                            "baselineRows",
                        );
                    }
                    return;
                }
            }
            if (isArrayElementDelete && affectsBaseline) {
                const delIndex = segments[segments.length - 1] as number;
                this.#handleShadowedBaselineArrayElementDelete(
                    reconcilePath,
                    delIndex,
                    policy.targetLayer,
                    policy.updatesBaseline,
                );
                return;
            }
            if (affectsBaseline) {
                this.#pruneBaselineRowsUnder(
                    reconcilePath,
                    policy.targetLayer,
                    policy.updatesBaseline,
                );
            }
            this.#reconcileSubtreeRowsFromBaseline(
                reconcilePath,
                origin,
                policy.targetLayer,
            );
        });
    }

    /**
     * Reverts `path` back to its baseline value (docs/design/03-state-model.md §3.2).
     * When `path` is a descendant of an array with an atomic `current` override,
     * restores only that cell while preserving the enclosing array and other cells.
     */
    revert(path: DataPath): void {
        this.transact("reset", () => {
            const segments = parseDataPath(path);
            if (segments.length === 0) {
                this.#revertRoot();
                return;
            }

            // Check if `path` is strictly inside an array that currently lives in `currentLayer`.
            const enclosing = this.#findEnclosingCurrentArray(segments);
            if (enclosing) {
                this.#revertArrayDescendant(
                    path,
                    enclosing.arrayPath,
                    enclosing.arraySegments,
                    enclosing.rowIndex,
                    enclosing.cellSegments,
                );
                return;
            }

            // Normal revert: remove override from `currentLayer`.
            const prev = this.getValue(path);
            const res = deleteAtPath(this.#state.currentLayer, segments);
            if (res.deleted) {
                this.#state.currentLayer = res.root as Record<string, unknown>;
            }
            const next = this.getValue(path);

            // Reconcile all array row keys under `path` (plain objects, arrays, and nested arrays).
            this.#reconcileSubtreeRowsFromBaseline(
                path,
                "reset",
                "current",
                undefined,
                true,
            );

            if (res.deleted || !deepEqual(prev, next)) {
                this.#recordEntry(
                    "values.current",
                    path,
                    prev,
                    next,
                    "reset",
                    true,
                );
            }
            this.#clearOverriddenUnder(path, "reset");
            this.#clearConflictsUnder(path, "reset");
        });
    }

    load(
        values: Readonly<Record<string, unknown>>,
        options: { readonly preserveCurrent?: boolean } = {},
    ): void {
        assertNoUndefined(values, ROOT_DATA_PATH);
        this.transact("load", () => {
            const prevLoaded = this.#state.loadedLayer;
            this.#state.loadedLayer = toNullProtoRecord(values);
            this.#recordEntry(
                "values.loaded",
                ROOT_DATA_PATH,
                prevLoaded,
                this.#state.loadedLayer,
                "load",
                true,
            );

            if (!options.preserveCurrent) {
                const prevCurrent = this.#state.currentLayer;
                if (Object.keys(prevCurrent).length > 0) {
                    this.#state.currentLayer = toNullProtoRecord();
                    this.#recordEntry(
                        "values.current",
                        ROOT_DATA_PATH,
                        prevCurrent,
                        this.#state.currentLayer,
                        "load",
                        true,
                    );
                }
            }

            if (Object.keys(this.#state.acknowledged).length > 0) {
                const prevAck = this.#state.acknowledged;
                this.#state.acknowledged = toNullProtoRecord();
                this.#recordEntry(
                    "meta.acknowledged",
                    ROOT_DATA_PATH,
                    prevAck,
                    this.#state.acknowledged,
                    "load",
                    true,
                );
            }

            if (Object.keys(this.#state.computedBaseline).length > 0) {
                const prevCb = this.#state.computedBaseline;
                this.#state.computedBaseline = toNullProtoRecord();
                this.#recordEntry(
                    "meta.computedBaseline",
                    ROOT_DATA_PATH,
                    prevCb,
                    this.#state.computedBaseline,
                    "load",
                    false,
                );
            }

            if (Object.keys(this.#state.defaultCells).length > 0) {
                this.#state.defaultCells = toNullProtoRecord();
            }

            if (this.#state.overridden.size > 0) {
                const prevOver = this.#state.overridden;
                this.#state.overridden = new Set();
                this.#recordEntry(
                    "meta.overridden",
                    ROOT_DATA_PATH,
                    prevOver,
                    this.#state.overridden,
                    "load",
                    false,
                );
            }
            if (
                !options?.preserveCurrent &&
                Object.keys(this.#state.conflict).length > 0
            ) {
                this.clearAllConflicts("load");
            }

            // Re-initialize baseline row keys from the baseline (loaded/default) layers,
            // preserving active `meta.rows` for arrays shadowed by `current` when `preserveCurrent` is set.
            const prevRows = { ...this.#state.rows };
            const baselineArrays = new Map<DataPath, number>();
            this.#collectArrayPaths(
                this.getBaselineValue(ROOT_DATA_PATH),
                ROOT_DATA_PATH,
                baselineArrays,
            );
            const resolvedArrays = new Map<DataPath, number>();
            this.#collectArrayPaths(
                this.getValue(ROOT_DATA_PATH),
                ROOT_DATA_PATH,
                resolvedArrays,
            );

            const nextBaselineRows: Record<DataPath, BaselineRowKeys> =
                {} as Record<DataPath, BaselineRowKeys>;
            const nextRows: Record<DataPath, readonly RowKey[]> = {} as Record<
                DataPath,
                readonly RowKey[]
            >;
            const preserveCurrent = options?.preserveCurrent === true;

            for (const [arrPath, baseLen] of baselineArrays) {
                const shadowed =
                    preserveCurrent &&
                    this.#isArrayShadowedByHigherLayer(arrPath, "loaded");
                const baseKeys = this.#rowKeys.allocate(baseLen);
                nextBaselineRows[arrPath] = shadowed
                    ? { keys: baseKeys, unresolved: true }
                    : { keys: baseKeys };
            }

            for (const [arrPath, len] of resolvedArrays) {
                const shadowed =
                    preserveCurrent &&
                    this.#isArrayShadowedByHigherLayer(arrPath, "loaded");
                const prevKeys = prevRows[arrPath];
                if (shadowed && prevKeys && prevKeys.length === len) {
                    nextRows[arrPath] = prevKeys;
                } else {
                    const baseEntry = nextBaselineRows[arrPath];
                    nextRows[arrPath] =
                        baseEntry && baseEntry.keys.length === len
                            ? [...baseEntry.keys]
                            : this.#rowKeys.allocate(len);
                }
            }

            this.#state.baselineRows = nextBaselineRows;
            this.#state.loadedBaselineRows = { ...nextBaselineRows };
            this.#state.rows = nextRows;
            if (!deepEqual(prevRows, this.#state.rows)) {
                this.#recordEntry(
                    "meta.rows",
                    ROOT_DATA_PATH,
                    prevRows,
                    this.#state.rows,
                    "load",
                    false,
                );
            }
        });
    }

    acknowledge(paths?: readonly DataPath[]): void {
        this.transact("host", () => {
            if (!paths || paths.length === 0) {
                const prev = this.#state.acknowledged;
                const currentResolved = this.getValue(ROOT_DATA_PATH);
                this.#state.acknowledged = isPlainObject(currentResolved)
                    ? toNullProtoRecord(currentResolved)
                    : toNullProtoRecord();
                const nextBaselineRows: Record<DataPath, BaselineRowKeys> =
                    {} as Record<DataPath, BaselineRowKeys>;
                for (const arrPath of Object.keys(
                    this.#state.rows,
                ) as DataPath[]) {
                    nextBaselineRows[arrPath] = {
                        keys: [...this.#state.rows[arrPath]!],
                    };
                }
                this.#state.baselineRows = nextBaselineRows;
                this.#recordEntry(
                    "meta.acknowledged",
                    ROOT_DATA_PATH,
                    prev,
                    this.#state.acknowledged,
                    "host",
                    true,
                );
                return;
            }
            for (const path of paths) {
                const segments = parseDataPath(path);
                const val = this.getValue(path);
                if (val === undefined) {
                    continue;
                }
                // Materialize enclosing arrays from the composed baseline and pad
                // intermediate unacknowledged slots with `null` so acknowledging a
                // single cell preserves unacknowledged siblings without creating sparse holes (03 §3.2).
                for (let i = 0; i < segments.length; i++) {
                    const seg = segments[i];
                    if (typeof seg !== "number") {
                        continue;
                    }
                    const arraySegs = segments.slice(0, i);
                    const existingAck = getAtPath(
                        this.#state.acknowledged,
                        arraySegs,
                    );
                    let arr: unknown[];
                    if (Array.isArray(existingAck)) {
                        arr = [...existingAck];
                    } else {
                        const baseArr = resolveLayers(
                            [
                                this.#state.acknowledged,
                                this.#state.loadedLayer,
                                this.#state.defaultLayer,
                            ],
                            arraySegs,
                        ).value;
                        arr = Array.isArray(baseArr) ? [...baseArr] : [];
                    }
                    while (arr.length < seg) {
                        const paddedPath = formatDataPath([
                            ...arraySegs,
                            arr.length,
                        ]);
                        arr.push(null);
                        this.#activeTx?.dirtyCandidatePaths.add(paddedPath);
                    }
                    this.#state.acknowledged = setAtPath(
                        this.#state.acknowledged,
                        arraySegs,
                        arr,
                    ) as Record<string, unknown>;
                }
                const prev = getAtPath(this.#state.acknowledged, segments);
                this.#state.acknowledged = setAtPath(
                    this.#state.acknowledged,
                    segments,
                    val,
                ) as Record<string, unknown>;
                const nextBaselineRows: Record<DataPath, BaselineRowKeys> =
                    {} as Record<DataPath, BaselineRowKeys>;
                for (const arrPath of Object.keys(
                    this.#state.baselineRows,
                ) as DataPath[]) {
                    if (!isAncestorOrSelf(path, arrPath)) {
                        nextBaselineRows[arrPath] =
                            this.#state.baselineRows[arrPath]!;
                    }
                }
                for (const arrPath of Object.keys(
                    this.#state.rows,
                ) as DataPath[]) {
                    if (isAncestorOrSelf(path, arrPath)) {
                        nextBaselineRows[arrPath] = {
                            keys: [...this.#state.rows[arrPath]!],
                        };
                    }
                }
                this.#state.baselineRows = nextBaselineRows;
                this.#recordEntry(
                    "meta.acknowledged",
                    path,
                    prev,
                    val,
                    "host",
                    true,
                );
            }
        });
    }

    /**
     * Acknowledge captured values and optional array row-key topology snapshots.
     * Unlike `acknowledge(paths)`, this records the exact submitted values and row
     * identities rather than reading live state, and allows updating an enclosing
     * array's baseline row keys without acknowledging excluded cells inside it.
     */
    acknowledgeSnapshot(
        entries: ReadonlyArray<{
            readonly path: DataPath;
            readonly value: unknown;
        }>,
        topologyArrays?: ReadonlyArray<{
            readonly path: DataPath;
            readonly keys: readonly RowKey[];
        }>,
    ): void {
        this.transact("host", () => {
            if (topologyArrays && topologyArrays.length > 0) {
                const nextBaselineRows: Record<DataPath, BaselineRowKeys> = {
                    ...this.#state.baselineRows,
                };
                // Process outer arrays before nested arrays so nested baselineRows
                // entries are re-keyed to the reordered outer indices before being read.
                const sortedTopology = [...topologyArrays].sort(
                    (a, b) => a.path.length - b.path.length,
                );
                for (const { path, keys } of sortedTopology) {
                    const prevKeys = nextBaselineRows[path]?.keys;
                    const arrSegs = parseDataPath(path);
                    if (arrSegs.length === 0) {
                        nextBaselineRows[path] = { keys: [...keys] };
                        continue;
                    }
                    const prev = getAtPath(this.#state.acknowledged, arrSegs);
                    let sourceArr: unknown[];
                    if (Array.isArray(prev)) {
                        sourceArr = prev;
                    } else {
                        const baseArr = resolveLayers(
                            [
                                this.#state.acknowledged,
                                this.#state.loadedLayer,
                                this.#state.defaultLayer,
                            ],
                            arrSegs,
                        ).value;
                        sourceArr = Array.isArray(baseArr) ? baseArr : [];
                    }
                    let arr: unknown[];
                    if (prevKeys && prevKeys.length > 0) {
                        const prevIndexByKey = new Map<RowKey, number>();
                        for (let i = 0; i < prevKeys.length; i++) {
                            prevIndexByKey.set(prevKeys[i]!, i);
                        }
                        // Remap nested baselineRows entries under this array to match
                        // the new row order before nested topology entries are processed.
                        const prefix = `${path}[`;
                        const nestedSnapshot: Array<[string, BaselineRowKeys]> =
                            [];
                        for (const k of Object.keys(nextBaselineRows)) {
                            if (k.startsWith(prefix)) {
                                nestedSnapshot.push([
                                    k,
                                    nextBaselineRows[k as DataPath]!,
                                ]);
                                delete nextBaselineRows[k as DataPath];
                            }
                        }
                        if (nestedSnapshot.length > 0) {
                            for (
                                let newIdx = 0;
                                newIdx < keys.length;
                                newIdx++
                            ) {
                                const oldIdx = prevIndexByKey.get(
                                    keys[newIdx]!,
                                );
                                if (oldIdx === undefined) continue;
                                const oldPrefix = `${path}[${String(oldIdx)}]`;
                                const newPrefix = `${path}[${String(newIdx)}]`;
                                for (const [k, entry] of nestedSnapshot) {
                                    if (
                                        k === oldPrefix ||
                                        k.startsWith(`${oldPrefix}.`) ||
                                        k.startsWith(`${oldPrefix}[`)
                                    ) {
                                        const remapped =
                                            `${newPrefix}${k.slice(oldPrefix.length)}` as DataPath;
                                        nextBaselineRows[remapped] = entry;
                                    }
                                }
                            }
                        }
                        arr = keys.map((k) => {
                            const oldIdx = prevIndexByKey.get(k);
                            if (
                                oldIdx !== undefined &&
                                oldIdx < sourceArr.length
                            ) {
                                return sourceArr[oldIdx];
                            }
                            return {};
                        });
                    } else {
                        arr = sourceArr.slice(0, keys.length);
                        while (arr.length < keys.length) {
                            arr.push({});
                        }
                    }
                    nextBaselineRows[path] = { keys: [...keys] };
                    this.#state.acknowledged = setAtPath(
                        this.#state.acknowledged,
                        arrSegs,
                        arr,
                    ) as Record<string, unknown>;
                    this.#recordEntry(
                        "meta.acknowledged",
                        path,
                        prev,
                        arr,
                        "host",
                        true,
                    );
                }
                this.#state.baselineRows = nextBaselineRows;
            }
            for (const { path, value } of entries) {
                const segments = parseDataPath(path);
                if (segments.length === 0) continue;
                for (let i = 0; i < segments.length; i++) {
                    const seg = segments[i];
                    if (typeof seg !== "number") continue;
                    const arraySegs = segments.slice(0, i);
                    const existing = getAtPath(
                        this.#state.acknowledged,
                        arraySegs,
                    );
                    let arr: unknown[];
                    if (Array.isArray(existing)) {
                        arr = [...existing];
                    } else {
                        const baseArr = resolveLayers(
                            [
                                this.#state.acknowledged,
                                this.#state.loadedLayer,
                                this.#state.defaultLayer,
                            ],
                            arraySegs,
                        ).value;
                        arr = Array.isArray(baseArr) ? [...baseArr] : [];
                    }
                    while (arr.length < seg) {
                        const paddedPath = formatDataPath([
                            ...arraySegs,
                            arr.length,
                        ]);
                        arr.push(null);
                        this.#activeTx?.dirtyCandidatePaths.add(paddedPath);
                    }
                    this.#state.acknowledged = setAtPath(
                        this.#state.acknowledged,
                        arraySegs,
                        arr,
                    ) as Record<string, unknown>;
                }
                const prev = getAtPath(this.#state.acknowledged, segments);
                this.#state.acknowledged = setAtPath(
                    this.#state.acknowledged,
                    segments,
                    value,
                ) as Record<string, unknown>;
                this.#recordEntry(
                    "meta.acknowledged",
                    path,
                    prev,
                    value,
                    "host",
                    true,
                );
            }
        });
    }

    /**
     * Resets the whole form or a subtree back to baseline (03 §8).
     * Never resets `revision` or `RowKeyAllocator`.
     */
    reset(path: DataPath = ROOT_DATA_PATH): void {
        if (path !== ROOT_DATA_PATH) {
            this.transact("reset", () => {
                this.revert(path);
                let nextTouched: Set<DataPath> | null = null;
                for (const p of this.#state.touched) {
                    if (isAncestorOrSelf(path, p)) {
                        if (nextTouched === null) {
                            nextTouched = new Set(this.#state.touched);
                        }
                        nextTouched.delete(p);
                        this.#recordEntry(
                            "meta.touched",
                            p,
                            true,
                            false,
                            "reset",
                            false,
                        );
                    }
                }
                if (nextTouched !== null) {
                    this.#state.touched = nextTouched;
                }
                if (
                    this.#state.focused !== null &&
                    isAncestorOrSelf(path, this.#state.focused)
                ) {
                    const prevFocus = this.#state.focused;
                    this.#state.focused = null;
                    this.#recordEntry(
                        "meta.focused",
                        prevFocus,
                        prevFocus,
                        null,
                        "reset",
                        false,
                    );
                }
            });
            return;
        }

        this.transact("reset", () => {
            this.#revertRoot();
            if (this.#state.touched.size > 0) {
                const prev = this.#state.touched;
                this.#state.touched = new Set();
                this.#recordEntry(
                    "meta.touched",
                    ROOT_DATA_PATH,
                    prev,
                    this.#state.touched,
                    "reset",
                    false,
                );
            }
            if (this.#state.overridden.size > 0) {
                const prev = this.#state.overridden;
                this.#state.overridden = new Set();
                this.#recordEntry(
                    "meta.overridden",
                    ROOT_DATA_PATH,
                    prev,
                    this.#state.overridden,
                    "reset",
                    false,
                );
            }
            if (Object.keys(this.#state.stash).length > 0) {
                const prevStash = this.#state.stash;
                this.#state.stash = createNullDict();
                this.#recordEntry(
                    "meta.stash",
                    ROOT_DATA_PATH,
                    prevStash,
                    this.#state.stash,
                    "reset",
                    false,
                );
            }
            if (Object.keys(this.#state.conflict).length > 0) {
                this.clearAllConflicts("reset");
            }
            if (this.#state.focused !== null) {
                const prev = this.#state.focused;
                this.#state.focused = null;
                this.#recordEntry(
                    "meta.focused",
                    prev,
                    prev,
                    null,
                    "reset",
                    false,
                );
            }
        });
    }

    setTouched(
        path: DataPath,
        touched = true,
        origin: WriteOrigin = "user",
    ): void {
        this.origins.resolve(origin);
        this.transact(origin, () => {
            const had = this.#state.touched.has(path);
            if (had === touched) {
                return;
            }
            const next = new Set(this.#state.touched);
            if (touched) {
                next.add(path);
            } else {
                next.delete(path);
            }
            this.#state.touched = next;
            this.#recordEntry(
                "meta.touched",
                path,
                had,
                touched,
                origin,
                false,
            );
        });
    }

    setFocused(path: DataPath | null, origin: WriteOrigin = "user"): void {
        this.origins.resolve(origin);
        this.transact(origin, () => {
            const prev = this.#state.focused;
            if (prev === path) {
                return;
            }
            this.#state.focused = path;
            if (prev !== null) {
                this.#recordEntry(
                    "meta.focused",
                    prev,
                    prev,
                    path,
                    origin,
                    false,
                );
            }
            this.#recordEntry(
                "meta.focused",
                path ?? ROOT_DATA_PATH,
                prev,
                path,
                origin,
                false,
            );
        });
    }

    setStash(key: string, value: unknown, origin: WriteOrigin = "host"): void {
        assertNoUndefined(value, asDataPath(key));
        this.origins.resolve(origin);
        this.transact(origin, () => {
            const prev = Object.hasOwn(this.#state.stash, key)
                ? this.#state.stash[key]
                : undefined;
            if (
                Object.hasOwn(this.#state.stash, key) &&
                deepEqual(prev, value)
            ) {
                return;
            }
            const next = copyDict(this.#state.stash);
            next[key] = value;
            this.#state.stash = next;
            this.#recordEntry(
                "meta.stash",
                asDataPath(key),
                prev,
                value,
                origin,
                false,
            );
        });
    }

    deleteStash(key: string, origin: WriteOrigin = "host"): void {
        this.origins.resolve(origin);
        this.transact(origin, () => {
            if (!Object.hasOwn(this.#state.stash, key)) {
                return;
            }
            const prev = this.#state.stash[key];
            const next = createNullDict();
            for (const k of Object.keys(this.#state.stash)) {
                if (k !== key) {
                    next[k] = this.#state.stash[k];
                }
            }
            this.#state.stash = next;
            this.#recordEntry(
                "meta.stash",
                asDataPath(key),
                prev,
                undefined,
                origin,
                false,
            );
        });
    }

    getConflict(path: DataPath): Conflict | null {
        return Object.hasOwn(this.#state.conflict, path)
            ? this.#state.conflict[path]!
            : null;
    }

    getAllConflicts(): Readonly<Record<DataPath, Conflict>> {
        return this.#state.conflict;
    }

    getConflictCount(): number {
        return Object.keys(this.#state.conflict).length;
    }

    setConflict(
        path: DataPath,
        conflict: Conflict,
        origin: WriteOrigin = "external",
    ): void {
        this.origins.resolve(origin);
        this.transact(origin, () => {
            const prev = Object.hasOwn(this.#state.conflict, path)
                ? this.#state.conflict[path]
                : undefined;
            const next = copyDict(this.#state.conflict) as Record<
                DataPath,
                Conflict
            >;
            next[path] = conflict;
            this.#state.conflict = next;
            this.#recordEntry(
                "meta.conflict",
                path,
                prev,
                conflict,
                origin,
                false,
            );
        });
    }

    clearConflict(path: DataPath, origin: WriteOrigin = "host"): void {
        this.origins.resolve(origin);
        this.transact(origin, () => {
            if (!Object.hasOwn(this.#state.conflict, path)) {
                return;
            }
            const prev = this.#state.conflict[path];
            const next = createNullDict<Conflict>() as Record<
                DataPath,
                Conflict
            >;
            for (const k of Object.keys(this.#state.conflict) as DataPath[]) {
                if (k !== path) {
                    next[k] = this.#state.conflict[k]!;
                }
            }
            this.#state.conflict = next;
            this.#recordEntry(
                "meta.conflict",
                path,
                prev,
                undefined,
                origin,
                false,
            );
        });
    }

    clearAllConflicts(origin: WriteOrigin = "host"): void {
        this.origins.resolve(origin);
        this.transact(origin, () => {
            if (Object.keys(this.#state.conflict).length === 0) {
                return;
            }
            const prev = this.#state.conflict;
            this.#state.conflict = createNullDict<Conflict>() as Record<
                DataPath,
                Conflict
            >;
            this.#recordEntry(
                "meta.conflict",
                ROOT_DATA_PATH,
                prev,
                this.#state.conflict,
                origin,
                false,
            );
        });
    }

    #clearConflictsUnder(path: DataPath, origin: WriteOrigin): void {
        const keys = Object.keys(this.#state.conflict) as DataPath[];
        if (keys.length === 0) return;
        let removedAny = false;
        const next = createNullDict<Conflict>() as Record<DataPath, Conflict>;
        for (const k of keys) {
            if (isAncestorOrSelf(path, k)) {
                removedAny = true;
                this.#recordEntry(
                    "meta.conflict",
                    k,
                    this.#state.conflict[k],
                    undefined,
                    origin,
                    false,
                );
            } else {
                next[k] = this.#state.conflict[k]!;
            }
        }
        if (removedAny) {
            this.#state.conflict = next;
        }
    }

    getLoadedBaselineRows(): Readonly<Record<DataPath, BaselineRowKeys>> {
        return { ...this.#state.loadedBaselineRows };
    }

    /**
     * Removes `path` from all value layers (`default`, `loaded`, `current`,
     * `acknowledged`) and clears associated metadata (used by dynamic-group
     * `orphanPolicy: "discard" | "stash"`).
     */
    deleteFromAllLayers(path: DataPath, origin: WriteOrigin = "host"): void {
        this.origins.resolve(origin);
        const segments = parseDataPath(path);
        if (segments.length === 0) return;
        this.transact(origin, () => {
            const prev = this.getValue(path);
            const defRes = deleteAtPath(this.#state.defaultLayer, segments);
            if (defRes.deleted) {
                this.#state.defaultLayer = defRes.root as Record<
                    string,
                    unknown
                >;
            }
            const loadedRes = deleteAtPath(this.#state.loadedLayer, segments);
            if (loadedRes.deleted) {
                this.#state.loadedLayer = loadedRes.root as Record<
                    string,
                    unknown
                >;
            }
            const curRes = deleteAtPath(this.#state.currentLayer, segments);
            if (curRes.deleted) {
                this.#state.currentLayer = curRes.root as Record<
                    string,
                    unknown
                >;
            }
            const ackRes = deleteAtPath(this.#state.acknowledged, segments);
            if (ackRes.deleted) {
                this.#state.acknowledged = ackRes.root as Record<
                    string,
                    unknown
                >;
            }
            this.#clearConflictsUnder(path, origin);
            this.#clearOverriddenUnder(path, origin);

            // Prune virtual cell maps (computedBaseline & defaultCells) under `path`.
            const cbKeys = Object.keys(this.#state.computedBaseline);
            if (cbKeys.length > 0) {
                let cbChanged = false;
                const nextCb: Record<string, unknown> = {};
                for (const k of cbKeys) {
                    if (isAncestorOrSelf(path, k as DataPath)) {
                        cbChanged = true;
                        continue;
                    }
                    nextCb[k] = this.#state.computedBaseline[k];
                }
                if (cbChanged) {
                    const prevCb = this.#state.computedBaseline;
                    this.#state.computedBaseline = nextCb;
                    this.#recordEntry(
                        "meta.computedBaseline",
                        path,
                        prevCb,
                        nextCb,
                        origin,
                        false,
                    );
                }
            }
            const dcKeys = Object.keys(this.#state.defaultCells);
            if (dcKeys.length > 0) {
                let dcChanged = false;
                const nextDc: Record<string, unknown> = {};
                for (const k of dcKeys) {
                    if (isAncestorOrSelf(path, k as DataPath)) {
                        dcChanged = true;
                        continue;
                    }
                    nextDc[k] = this.#state.defaultCells[k];
                }
                if (dcChanged) {
                    const prevDc = this.#state.defaultCells;
                    this.#state.defaultCells = nextDc;
                    this.#recordEntry(
                        "values.default",
                        path,
                        prevDc,
                        nextDc,
                        origin,
                        false,
                    );
                }
            }

            // Prune touched paths under `path`.
            let nextTouched: Set<DataPath> | null = null;
            for (const tp of this.#state.touched) {
                if (isAncestorOrSelf(path, tp)) {
                    if (nextTouched === null) {
                        nextTouched = new Set(this.#state.touched);
                    }
                    nextTouched.delete(tp);
                    this.#recordEntry(
                        "meta.touched",
                        tp,
                        true,
                        false,
                        origin,
                        false,
                    );
                }
            }
            if (nextTouched !== null) {
                this.#state.touched = nextTouched;
            }

            // Prune active and baseline row maps under `path`.
            const pruneRowMap = <T>(
                map: Record<DataPath, T>,
            ): {
                readonly next: Record<DataPath, T>;
                readonly changed: boolean;
            } => {
                let changed = false;
                const next = {} as Record<DataPath, T>;
                for (const k of Object.keys(map) as DataPath[]) {
                    if (isAncestorOrSelf(path, k)) {
                        changed = true;
                    } else {
                        next[k] = map[k]!;
                    }
                }
                return { next, changed };
            };
            const prunedRows = pruneRowMap(this.#state.rows);
            if (prunedRows.changed) {
                const prevRows = this.#state.rows;
                this.#state.rows = prunedRows.next;
                this.#recordEntry(
                    "meta.rows",
                    path,
                    prevRows,
                    prunedRows.next,
                    origin,
                    false,
                );
            }
            const prunedBase = pruneRowMap(this.#state.baselineRows);
            if (prunedBase.changed) {
                const prevBase = this.#state.baselineRows;
                this.#state.baselineRows = prunedBase.next;
                this.#recordEntry(
                    "meta.baselineRows",
                    path,
                    prevBase,
                    prunedBase.next,
                    origin,
                    false,
                );
            }
            const prunedLoadedBase = pruneRowMap(
                this.#state.loadedBaselineRows,
            );
            if (prunedLoadedBase.changed) {
                this.#state.loadedBaselineRows = prunedLoadedBase.next;
            }

            this.#recordEntry(
                "values.current",
                path,
                prev,
                undefined,
                origin,
                true,
            );
        });
    }

    /**
     * Atomically installs a serialized `EngineState` snapshot inside an
     * `origin: "resume"` transaction (docs/design/09-loading-and-submission.md §7).
     */
    installResumeState(input: {
        readonly defaultLayer: Record<string, unknown>;
        readonly loadedLayer: Record<string, unknown>;
        readonly currentLayer: Record<string, unknown>;
        readonly acknowledged?: Record<string, unknown>;
        readonly touched?: readonly DataPath[];
        readonly overridden?: readonly DataPath[];
        readonly stash?: Readonly<Record<string, unknown>>;
        readonly conflict?: Readonly<Record<DataPath, Conflict>>;
        readonly rows?: Readonly<Record<DataPath, readonly RowKey[]>>;
        readonly baselineRows?: Readonly<Record<DataPath, BaselineRowKeys>>;
        readonly loadedBaselineRows?: Readonly<
            Record<DataPath, BaselineRowKeys>
        >;
        readonly defaultCells?: Readonly<Record<string, unknown>>;
        readonly revision?: number;
    }): void {
        assertNoUndefined(input.defaultLayer, ROOT_DATA_PATH);
        assertNoUndefined(input.loadedLayer, ROOT_DATA_PATH);
        assertNoUndefined(input.currentLayer, ROOT_DATA_PATH);

        this.transact("resume", () => {
            this.#state.defaultLayer = toNullProtoRecord(input.defaultLayer);
            this.#state.loadedLayer = toNullProtoRecord(input.loadedLayer);
            this.#state.currentLayer = toNullProtoRecord(input.currentLayer);
            this.#state.acknowledged = toNullProtoRecord(input.acknowledged);
            this.#state.computedBaseline = toNullProtoRecord();
            this.#state.defaultCells = toNullProtoRecord(input.defaultCells);
            this.#state.touched = new Set(input.touched ?? []);
            this.#state.overridden = new Set(input.overridden ?? []);
            this.#state.stash = input.stash
                ? copyDict(input.stash)
                : createNullDict();
            this.#state.conflict = input.conflict
                ? (copyDict(input.conflict) as Record<DataPath, Conflict>)
                : (createNullDict<Conflict>() as Record<DataPath, Conflict>);
            this.#state.focused = null;

            if (input.rows) {
                this.#state.rows = { ...input.rows };
                for (const keys of Object.values(input.rows)) {
                    this.#rowKeys.observeKeys(keys);
                }
            }
            if (input.baselineRows) {
                this.#state.baselineRows = { ...input.baselineRows };
                for (const entry of Object.values(input.baselineRows)) {
                    this.#rowKeys.observeKeys(entry.keys);
                }
            }
            const loadedBaseInput =
                input.loadedBaselineRows ?? input.baselineRows;
            if (loadedBaseInput) {
                this.#state.loadedBaselineRows = { ...loadedBaseInput };
                for (const entry of Object.values(loadedBaseInput)) {
                    this.#rowKeys.observeKeys(entry.keys);
                }
            }
            if (!input.rows) {
                const resolved = this.getValue(ROOT_DATA_PATH);
                this.#initRowsForSubtree(resolved, ROOT_DATA_PATH, true);
            }

            if (
                typeof input.revision === "number" &&
                Number.isInteger(input.revision) &&
                input.revision >= 0
            ) {
                this.#revision = input.revision;
            }

            // Mark all leaf paths across layers as dirty candidates so dirty set is exact.
            const candidates = new Set<DataPath>();
            collectLeafPaths(
                this.#state.defaultLayer,
                ROOT_DATA_PATH,
                candidates,
            );
            collectLeafPaths(
                this.#state.loadedLayer,
                ROOT_DATA_PATH,
                candidates,
            );
            collectLeafPaths(
                this.#state.currentLayer,
                ROOT_DATA_PATH,
                candidates,
            );
            if (this.#activeTx) {
                for (const p of candidates) {
                    this.#activeTx.dirtyCandidatePaths.add(p);
                }
            }
            this.#recordEntry(
                "values.current",
                ROOT_DATA_PATH,
                undefined,
                this.#state.currentLayer,
                "resume",
                true,
            );
        });
    }

    /**
     * Atomically restores `current`, `rows`, and `stash` for the `history`
     * plugin (docs/design/03-state-model.md §6.2).
     * Returns `true` if committed, `false` if aborted by an `onBeforeCommit` hook.
     */
    applyHistorySnapshot(
        input: {
            readonly currentLayer: Record<string, unknown>;
            readonly rows: Readonly<Record<DataPath, readonly RowKey[]>>;
            readonly stash: Readonly<Record<string, unknown>>;
        },
        origin: WriteOrigin | "history",
        onCommitted?: () => void,
        onSettled?: () => void,
    ): boolean {
        const writeOrigin = origin as WriteOrigin;
        assertNoUndefined(input.currentLayer, ROOT_DATA_PATH);
        this.transact(writeOrigin, () => {
            if (this.#activeTx) {
                if (onCommitted) {
                    this.#activeTx.postCommitCallbacks.push(onCommitted);
                }
                if (onSettled) {
                    this.#activeTx.postCommitCallbacks.push(onSettled);
                    this.#activeTx.rollbackCallbacks.push(onSettled);
                }
            }
            const prevCurrent = this.#state.currentLayer;
            const prevRows = this.#state.rows;
            const prevStash = this.#state.stash;

            const candidates = new Set<DataPath>();
            collectLeafPaths(prevCurrent, ROOT_DATA_PATH, candidates);
            collectLeafPaths(input.currentLayer, ROOT_DATA_PATH, candidates);

            const remapPath = (path: DataPath): DataPath | null => {
                const segs = parseDataPath(path);
                const outSegs: DataSegment[] = [];
                const oldPrefix: DataSegment[] = [];
                let changed = false;
                for (let i = 0; i < segs.length; i++) {
                    const seg = segs[i]!;
                    if (typeof seg === "number") {
                        const oldArrPath = formatDataPath(oldPrefix);
                        const newArrPath = formatDataPath(outSegs);
                        const oldKeys = prevRows[oldArrPath];
                        const newKeys = input.rows[newArrPath];
                        if (oldKeys) {
                            if (!newKeys) return null;
                            const rk = oldKeys[seg];
                            if (rk === undefined) return null;
                            const newIdx = newKeys.indexOf(rk);
                            if (newIdx === -1) return null;
                            if (newIdx !== seg) changed = true;
                            outSegs.push(newIdx);
                            oldPrefix.push(seg);
                            continue;
                        }
                    }
                    outSegs.push(seg);
                    oldPrefix.push(seg);
                }
                return changed ? formatDataPath(outSegs) : path;
            };

            if (!deepEqual(prevRows, input.rows)) {
                const nextTouched = new Set<DataPath>();
                for (const tp of this.#state.touched) {
                    const mapped = remapPath(tp);
                    if (mapped !== null) nextTouched.add(mapped);
                }
                this.#state.touched = nextTouched;

                const nextOverridden = new Set<DataPath>();
                for (const op of this.#state.overridden) {
                    const mapped = remapPath(op);
                    if (mapped !== null) nextOverridden.add(mapped);
                }
                this.#state.overridden = nextOverridden;

                const nextDefaultCells: Record<DataPath, unknown> = {};
                for (const [k, v] of Object.entries(this.#state.defaultCells)) {
                    const mapped = remapPath(k as DataPath);
                    if (mapped !== null) nextDefaultCells[mapped] = v;
                }
                this.#state.defaultCells = nextDefaultCells;

                const nextComputedBaseline: Record<DataPath, unknown> = {};
                for (const [k, v] of Object.entries(
                    this.#state.computedBaseline,
                )) {
                    const mapped = remapPath(k as DataPath);
                    if (mapped !== null) nextComputedBaseline[mapped] = v;
                }
                this.#state.computedBaseline = nextComputedBaseline;
            }

            this.#state.currentLayer = toNullProtoRecord(input.currentLayer);
            this.#state.rows = { ...input.rows };
            for (const keys of Object.values(input.rows)) {
                this.#rowKeys.observeKeys(keys);
            }
            this.#state.stash = copyDict(input.stash);

            if (this.#activeTx) {
                for (const p of candidates) {
                    this.#activeTx.dirtyCandidatePaths.add(p);
                }
            }
            this.#recordEntry(
                "values.current",
                ROOT_DATA_PATH,
                prevCurrent,
                this.#state.currentLayer,
                writeOrigin,
                true,
            );
            if (!deepEqual(prevRows, this.#state.rows)) {
                this.#recordEntry(
                    "meta.rows",
                    ROOT_DATA_PATH,
                    prevRows,
                    this.#state.rows,
                    writeOrigin,
                    true,
                );
            }
            if (!deepEqual(prevStash, this.#state.stash)) {
                this.#recordEntry(
                    "meta.stash",
                    ROOT_DATA_PATH,
                    prevStash,
                    this.#state.stash,
                    writeOrigin,
                    true,
                );
            }
        });
        return !this.#lastTxAborted;
    }

    /**
     * Atomically installs a restored draft snapshot for the `drafts` plugin
     * (docs/design/09-loading-and-submission.md §8.2).
     * Returns `true` if committed, `false` if aborted by an `onBeforeCommit` hook.
     */
    applyRestoreSnapshot(
        input: {
            readonly currentLayer: Record<string, unknown>;
            readonly rows: Readonly<Record<DataPath, readonly RowKey[]>>;
            readonly baselineRows: Readonly<Record<DataPath, BaselineRowKeys>>;
            readonly stash: Readonly<Record<string, unknown>>;
            readonly conflict: Readonly<Record<DataPath, Conflict>>;
            readonly touched: readonly DataPath[];
            readonly overridden?: readonly DataPath[];
            readonly acknowledged?: Record<string, unknown>;
        },
        origin: WriteOrigin | "restore",
    ): boolean {
        const writeOrigin = origin as WriteOrigin;
        assertNoUndefined(input.currentLayer, ROOT_DATA_PATH);
        this.transact(writeOrigin, () => {
            const prevCurrent = this.#state.currentLayer;
            const prevRows = this.#state.rows;
            const prevStash = this.#state.stash;

            const candidates = new Set<DataPath>();
            collectLeafPaths(prevCurrent, ROOT_DATA_PATH, candidates);
            collectLeafPaths(input.currentLayer, ROOT_DATA_PATH, candidates);
            collectLeafPaths(
                this.#state.loadedLayer,
                ROOT_DATA_PATH,
                candidates,
            );
            collectLeafPaths(
                this.#state.defaultLayer,
                ROOT_DATA_PATH,
                candidates,
            );

            this.#state.currentLayer = toNullProtoRecord(input.currentLayer);
            this.#state.rows = { ...input.rows };
            for (const keys of Object.values(input.rows)) {
                this.#rowKeys.observeKeys(keys);
            }
            const prevBaselineRows = this.#state.baselineRows;
            this.#state.baselineRows = { ...input.baselineRows };
            const nextLoadedBaselineRows = {
                ...this.#state.loadedBaselineRows,
            };
            for (const [arrPath, entry] of Object.entries(input.baselineRows)) {
                this.#rowKeys.observeKeys(entry.keys);
                const dp = arrPath as DataPath;
                if (!deepEqual(prevBaselineRows[dp], entry)) {
                    const prevEntry = prevBaselineRows[dp];
                    const liveLoaded = this.#state.loadedBaselineRows[dp];
                    if (
                        liveLoaded !== undefined &&
                        prevEntry !== undefined &&
                        prevEntry.keys.length === entry.keys.length &&
                        liveLoaded.keys.length === entry.keys.length
                    ) {
                        const entryKeySet = new Set(entry.keys);
                        let sharedCount = 0;
                        for (const k of liveLoaded.keys) {
                            if (entryKeySet.has(k)) sharedCount += 1;
                        }
                        if (sharedCount === liveLoaded.keys.length) {
                            // All loaded row identities already exist in the
                            // restored baseline (e.g. reordered shared keys):
                            // preserve their exact loaded order without swapping.
                            nextLoadedBaselineRows[dp] = {
                                keys: [...liveLoaded.keys],
                                ...(liveLoaded.unresolved || entry.unresolved
                                    ? { unresolved: true }
                                    : {}),
                            };
                        } else if (sharedCount === 0) {
                            // Disjoint key namespaces (e.g. fresh allocator):
                            // translate via positional baseline alignment.
                            const liveToRestored = new Map<RowKey, RowKey>();
                            for (let i = 0; i < prevEntry.keys.length; i++) {
                                liveToRestored.set(
                                    prevEntry.keys[i]!,
                                    entry.keys[i]!,
                                );
                            }
                            const mappedKeys: RowKey[] = [];
                            let allMapped = true;
                            for (const k of liveLoaded.keys) {
                                const mapped = liveToRestored.get(k);
                                if (mapped === undefined) {
                                    allMapped = false;
                                    break;
                                }
                                mappedKeys.push(mapped);
                            }
                            if (allMapped) {
                                nextLoadedBaselineRows[dp] = {
                                    keys: mappedKeys,
                                    ...(liveLoaded.unresolved ||
                                    entry.unresolved
                                        ? { unresolved: true }
                                        : {}),
                                };
                            } else {
                                nextLoadedBaselineRows[dp] = {
                                    keys: [...entry.keys],
                                    unresolved: true,
                                };
                            }
                        } else {
                            // Partial overlap: cannot safely map by position.
                            nextLoadedBaselineRows[dp] = {
                                keys: [...entry.keys],
                                unresolved: true,
                            };
                        }
                    } else if (liveLoaded === undefined) {
                        nextLoadedBaselineRows[dp] = {
                            keys: [...entry.keys],
                            ...(entry.unresolved ? { unresolved: true } : {}),
                        };
                    } else {
                        nextLoadedBaselineRows[dp] = {
                            keys: [...entry.keys],
                            unresolved: true,
                        };
                    }
                }
            }
            this.#state.loadedBaselineRows = nextLoadedBaselineRows;
            this.#state.stash = copyDict(input.stash);
            this.#state.conflict = copyDict(input.conflict) as Record<
                DataPath,
                Conflict
            >;
            this.#state.touched = new Set(input.touched);
            if (input.overridden !== undefined) {
                this.#state.overridden = new Set(input.overridden);
            }
            if (input.acknowledged !== undefined) {
                this.#state.acknowledged = toNullProtoRecord(
                    input.acknowledged,
                );
            }

            if (this.#activeTx) {
                for (const p of candidates) {
                    this.#activeTx.dirtyCandidatePaths.add(p);
                }
            }
            this.#recordEntry(
                "values.current",
                ROOT_DATA_PATH,
                prevCurrent,
                this.#state.currentLayer,
                writeOrigin,
                true,
            );
            if (!deepEqual(prevRows, this.#state.rows)) {
                this.#recordEntry(
                    "meta.rows",
                    ROOT_DATA_PATH,
                    prevRows,
                    this.#state.rows,
                    writeOrigin,
                    true,
                );
            }
            if (!deepEqual(prevStash, this.#state.stash)) {
                this.#recordEntry(
                    "meta.stash",
                    ROOT_DATA_PATH,
                    prevStash,
                    this.#state.stash,
                    writeOrigin,
                    true,
                );
            }
        });
        return !this.#lastTxAborted;
    }

    setPluginSlice(
        pluginId: string,
        value: unknown,
        origin: WriteOrigin = "host",
    ): void {
        this.origins.resolve(origin);
        this.transact(origin, () => {
            const prev = this.#state.plugins[pluginId];
            if (
                Object.hasOwn(this.#state.plugins, pluginId) &&
                Object.is(prev, value)
            ) {
                return;
            }
            this.#state.plugins = { ...this.#state.plugins, [pluginId]: value };
            this.#recordEntry(
                "plugins",
                asDataPath(pluginId),
                prev,
                value,
                origin,
                false,
            );
        });
    }

    /**
     * Returns an atomic `ArrayHandle` bound to `path` (docs/design/03-state-model.md §7).
     */
    array(path: DataPath): ArrayHandle {
        const rowsReadable = this.select(path, () => this.getRows(path));
        const segments = parseDataPath(path);
        const readArrayForLayer = (
            targetLayer: "current" | "loaded" | "default",
        ): unknown[] => {
            this.#assertValidIndexedTarget(path, segments, targetLayer);
            const layers =
                targetLayer === "current"
                    ? [
                          this.#state.currentLayer,
                          this.#state.loadedLayer,
                          this.#state.defaultLayer,
                      ]
                    : targetLayer === "loaded"
                      ? [this.#state.loadedLayer, this.#state.defaultLayer]
                      : [this.#state.defaultLayer];
            const val = resolveLayers(layers, segments).value;
            if (val === undefined) {
                return [];
            }
            if (!Array.isArray(val)) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_PATH",
                    `Expected array at '${path}'.`,
                    { path },
                );
            }
            return val;
        };

        const ensureRows = (
            len: number,
            targetLayer: "current" | "loaded" | "default",
        ): RowKey[] => {
            if (targetLayer === "current") {
                const existing = this.#state.rows[path];
                if (existing && existing.length === len) {
                    return [...existing];
                }
                return this.#rowKeys.allocate(len);
            }
            const existingBase = this.#state.loadedBaselineRows[path];
            if (
                existingBase &&
                !existingBase.unresolved &&
                existingBase.keys.length === len
            ) {
                return [...existingBase.keys];
            }
            return this.#rowKeys.allocate(len);
        };

        return {
            path,
            rows: () => rowsReadable.get(),
            rowsReadable: () => rowsReadable,
            keyAt: (index: number) => rowsReadable.get()[index],
            indexOf: (key: RowKey) => rowsReadable.get().indexOf(key),
            insert: (
                index: number,
                item: unknown,
                origin: WriteOrigin = "user",
            ): RowKey => {
                assertIntegerIndex(index, path);
                assertNoUndefined(
                    item,
                    asDataPath(`${path}[${String(index)}]`),
                );
                const policy = this.origins.resolve(origin);
                const insertedKey = this.#rowKeys.next();
                this.transact(origin, () => {
                    const arr = readArrayForLayer(policy.targetLayer);
                    const clamped = Math.max(0, Math.min(index, arr.length));
                    const nextArr = [...arr];
                    nextArr.splice(clamped, 0, item);

                    const prevKeys = ensureRows(arr.length, policy.targetLayer);
                    const nextKeys = [...prevKeys];
                    nextKeys.splice(clamped, 0, insertedKey);

                    this.#commitArrayMutation(
                        path,
                        arr,
                        nextArr,
                        prevKeys,
                        nextKeys,
                        origin,
                        policy.targetLayer,
                        policy.updatesBaseline,
                    );
                });
                return insertedKey;
            },
            remove: (index: number, origin: WriteOrigin = "user"): void => {
                assertIntegerIndex(index, path);
                const policy = this.origins.resolve(origin);
                this.transact(origin, () => {
                    const arr = readArrayForLayer(policy.targetLayer);
                    if (index < 0 || index >= arr.length) {
                        return;
                    }
                    const nextArr = [...arr];
                    nextArr.splice(index, 1);

                    const prevKeys = ensureRows(arr.length, policy.targetLayer);
                    const nextKeys = [...prevKeys];
                    nextKeys.splice(index, 1);

                    this.#commitArrayMutation(
                        path,
                        arr,
                        nextArr,
                        prevKeys,
                        nextKeys,
                        origin,
                        policy.targetLayer,
                        policy.updatesBaseline,
                    );
                });
            },
            move: (
                from: number,
                to: number,
                origin: WriteOrigin = "user",
            ): void => {
                assertIntegerIndex(from, path);
                assertIntegerIndex(to, path);
                const policy = this.origins.resolve(origin);
                this.transact(origin, () => {
                    const arr = readArrayForLayer(policy.targetLayer);
                    if (
                        from < 0 ||
                        from >= arr.length ||
                        to < 0 ||
                        to >= arr.length ||
                        from === to
                    ) {
                        return;
                    }
                    const nextArr = [...arr];
                    const [movedItem] = nextArr.splice(from, 1);
                    nextArr.splice(to, 0, movedItem);

                    const prevKeys = ensureRows(arr.length, policy.targetLayer);
                    const nextKeys = [...prevKeys];
                    const [movedKey] = nextKeys.splice(from, 1);
                    nextKeys.splice(to, 0, movedKey!);

                    this.#commitArrayMutation(
                        path,
                        arr,
                        nextArr,
                        prevKeys,
                        nextKeys,
                        origin,
                        policy.targetLayer,
                        policy.updatesBaseline,
                    );
                });
            },
            set: (
                index: number,
                item: unknown,
                origin: WriteOrigin = "user",
            ): void => {
                assertIntegerIndex(index, path);
                assertNoUndefined(
                    item,
                    asDataPath(`${path}[${String(index)}]`),
                );
                const policy = this.origins.resolve(origin);
                this.transact(origin, () => {
                    const arr = readArrayForLayer(policy.targetLayer);
                    if (index < 0 || index >= arr.length) {
                        throw new EngineDiagnosticError(
                            "E_UNKNOWN_PATH",
                            `Array index ${String(index)} out of bounds for '${path}' (length ${String(arr.length)}).`,
                            { path, index, length: arr.length },
                        );
                    }
                    const nextArr = [...arr];
                    nextArr[index] = item;
                    const keys = ensureRows(arr.length, policy.targetLayer);
                    this.#commitArrayMutation(
                        path,
                        arr,
                        nextArr,
                        keys,
                        keys,
                        origin,
                        policy.targetLayer,
                        policy.updatesBaseline,
                    );
                });
            },
            replace: (
                items: readonly unknown[],
                origin: WriteOrigin = "user",
            ): readonly RowKey[] => {
                assertNoUndefined(items, path);
                const policy = this.origins.resolve(origin);
                const nextKeys = this.#rowKeys.allocate(items.length);
                this.transact(origin, () => {
                    const arr = readArrayForLayer(policy.targetLayer);
                    const prevKeys =
                        policy.targetLayer === "current"
                            ? (this.#state.rows[path] ?? [])
                            : (this.#state.loadedBaselineRows[path]?.keys ??
                              []);
                    this.#commitArrayMutation(
                        path,
                        arr,
                        [...items],
                        prevKeys,
                        nextKeys,
                        origin,
                        policy.targetLayer,
                        policy.updatesBaseline,
                    );
                });
                return nextKeys;
            },
        };
    }

    /**
     * Subscribes to changes affecting `path` (exact path, any ancestor, or any
     * descendant) and returns a lazily memoized `Readable<T>` (03 §2.2).
     */
    select<T>(
        path: DataPath,
        selector: (snapshot: FormSnapshot) => T,
        equals: (a: T, b: T) => boolean = Object.is,
    ): Readable<T> {
        return createMemoReadable(
            () => selector(this.snapshot()),
            (fn) => this.#subscribePath(path, fn),
            () => (this.#activeTx !== null ? -1 : this.#version),
            equals,
            () => this.#withCommittedState(() => selector(this.snapshot())),
        );
    }

    /**
     * Subscribes to any store commit and returns a lazily memoized `Readable<T>`.
     */
    selectForm<T>(
        selector: (snapshot: FormSnapshot) => T,
        equals: (a: T, b: T) => boolean = Object.is,
    ): Readable<T> {
        return createMemoReadable(
            () => selector(this.snapshot()),
            (fn) => this.#subscribeForm(fn),
            () => (this.#activeTx !== null ? -1 : this.#version),
            equals,
            () => this.#withCommittedState(() => selector(this.snapshot())),
        );
    }

    #withCommittedState<T>(fn: () => T): T {
        const tx = this.#activeTx;
        if (!tx) {
            return fn();
        }
        const liveState = this.#state;
        const liveSnapshot = this.#cachedSnapshot;
        const committedDirty = liveState.dirty.committedView();
        this.#state =
            committedDirty === tx.backup.dirty
                ? tx.backup
                : { ...tx.backup, dirty: committedDirty };
        this.#cachedSnapshot = null;
        try {
            return fn();
        } finally {
            this.#state = liveState;
            this.#cachedSnapshot = liveSnapshot;
        }
    }

    valueReadable(path: DataPath): Readable<unknown> {
        return this.select(path, () => this.getValue(path));
    }

    dirtyReadable(path: DataPath = ROOT_DATA_PATH): Readable<boolean> {
        return this.select(path, () => this.isDirty(path));
    }

    #assertValidIndexedTarget(
        path: DataPath,
        segments: readonly DataSegment[],
        targetLayer: "current" | "loaded" | "default",
    ): void {
        const layers =
            targetLayer === "current"
                ? [
                      this.#state.currentLayer,
                      this.#state.loadedLayer,
                      this.#state.defaultLayer,
                  ]
                : targetLayer === "loaded"
                  ? [this.#state.loadedLayer, this.#state.defaultLayer]
                  : [this.#state.defaultLayer];

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i]!;
            if (typeof seg !== "number") {
                continue;
            }
            const arraySegs = segments.slice(0, i);
            const resolved = resolveLayers(layers, arraySegs);
            if (!resolved.present || !Array.isArray(resolved.value)) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_PATH",
                    `Cannot write indexed path '${path}' because '${formatDataPath(arraySegs)}' is not an existing array. Use array(path) to create or resize arrays.`,
                    { path, index: seg },
                );
            }
            if (seg < 0 || seg >= resolved.value.length) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_PATH",
                    `Array index ${String(seg)} out of bounds for '${formatDataPath(arraySegs)}' (length ${String(resolved.value.length)}). Use array(path) to insert or resize.`,
                    {
                        path,
                        index: seg,
                        length: resolved.value.length,
                    },
                );
            }
        }
    }

    #materializeEnclosingArray(
        segments: readonly DataSegment[],
        targetLayer: "current" | "loaded",
    ): void {
        const layerObj =
            targetLayer === "current"
                ? this.#state.currentLayer
                : this.#state.loadedLayer;
        const sourceLayers =
            targetLayer === "current"
                ? [
                      this.#state.currentLayer,
                      this.#state.loadedLayer,
                      this.#state.defaultLayer,
                  ]
                : [this.#state.loadedLayer, this.#state.defaultLayer];

        for (let i = 0; i < segments.length; i++) {
            if (typeof segments[i] === "number") {
                const arraySegs = segments.slice(0, i);
                if (!hasAtPath(layerObj, arraySegs)) {
                    const baseArr = resolveLayers(
                        sourceLayers,
                        arraySegs,
                    ).value;
                    if (Array.isArray(baseArr)) {
                        const updated = setAtPath(layerObj, arraySegs, [
                            ...baseArr,
                        ]) as Record<string, unknown>;
                        if (targetLayer === "current") {
                            this.#state.currentLayer = updated;
                        } else {
                            this.#state.loadedLayer = updated;
                        }
                    }
                }
                break;
            }
        }
    }

    #writeCurrentAtPath(
        path: DataPath,
        segments: readonly DataSegment[],
        value: unknown,
        origin: WriteOrigin,
        prev: unknown,
    ): void {
        this.#materializeEnclosingArray(segments, "current");
        this.#state.currentLayer = setAtPath(
            this.#state.currentLayer,
            segments,
            value,
        ) as Record<string, unknown>;
        this.#recordEntry("values.current", path, prev, value, origin, true);
    }

    #commitArrayMutation(
        path: DataPath,
        prevArr: readonly unknown[],
        nextArr: readonly unknown[],
        prevKeys: readonly RowKey[],
        nextKeys: readonly RowKey[],
        origin: WriteOrigin,
        targetLayer: "current" | "loaded" | "default",
        updatesBaseline: boolean,
    ): void {
        const segments = parseDataPath(path);
        const slice: SliceName =
            targetLayer === "loaded"
                ? "values.loaded"
                : targetLayer === "default"
                  ? "values.default"
                  : "values.current";

        if (targetLayer === "current") {
            this.#materializeEnclosingArray(segments, "current");
            this.#state.currentLayer = setAtPath(
                this.#state.currentLayer,
                segments,
                nextArr,
            ) as Record<string, unknown>;
        } else if (targetLayer === "loaded") {
            this.#materializeEnclosingArray(segments, "loaded");
            this.#state.loadedLayer = setAtPath(
                this.#state.loadedLayer,
                segments,
                nextArr,
            ) as Record<string, unknown>;
        } else {
            this.#state.defaultLayer = setAtPath(
                this.#state.defaultLayer,
                segments,
                nextArr,
            ) as Record<string, unknown>;
        }

        this.#recordEntry(slice, path, prevArr, nextArr, origin, true);
        if (updatesBaseline) {
            this.#replaceAcknowledgedForExternalWrite(
                path,
                segments,
                nextArr,
                origin,
            );
        }

        const shadowed = this.#isArrayShadowedByHigherLayer(path, targetLayer);
        if (!shadowed) {
            this.#reconcileArrayRowsAfterMutation(
                path,
                prevKeys,
                nextKeys,
                nextArr,
                origin,
            );
        }

        const affectsBaseline = updatesBaseline || targetLayer === "default";
        if (affectsBaseline) {
            if (!this.#isArrayShadowedInLoadedBaseline(path, targetLayer)) {
                this.#updateBaselineMapAfterArrayMutation(
                    "loadedBaselineRows",
                    path,
                    nextArr,
                    nextKeys,
                    shadowed,
                );
            }
            if (
                updatesBaseline ||
                !this.#isArrayShadowedInBaseline(path, targetLayer)
            ) {
                this.#updateBaselineMapAfterArrayMutation(
                    "baselineRows",
                    path,
                    nextArr,
                    nextKeys,
                    shadowed,
                );
            }
        }
    }

    #reconcileArrayRowsAfterMutation(
        path: DataPath,
        prevKeys: readonly RowKey[],
        nextKeys: readonly RowKey[],
        nextArr: readonly unknown[],
        origin: WriteOrigin,
    ): void {
        const prevRows = this.#state.rows;
        const nextRows: Record<DataPath, readonly RowKey[]> = {} as Record<
            DataPath,
            readonly RowKey[]
        >;
        for (const existingKey of Object.keys(prevRows) as DataPath[]) {
            if (!isAncestorOrSelf(path, existingKey)) {
                nextRows[existingKey] = prevRows[existingKey]!;
            }
        }
        nextRows[path] = nextKeys;

        // Reconcile nested arrays inside each element, preserving row keys for moved/kept rows.
        const oldIndexByKey = new Map<RowKey, number>();
        for (let i = 0; i < prevKeys.length; i++) {
            oldIndexByKey.set(prevKeys[i]!, i);
        }
        for (let i = 0; i < nextArr.length; i++) {
            const newItemPrefix = asDataPath(`${path}[${String(i)}]`);
            const nestedArrays = new Map<DataPath, number>();
            this.#collectArrayPaths(nextArr[i], newItemPrefix, nestedArrays);
            const rowKey = nextKeys[i];
            const oldIdx =
                rowKey !== undefined ? oldIndexByKey.get(rowKey) : undefined;
            const oldItemPrefix =
                oldIdx !== undefined
                    ? asDataPath(`${path}[${String(oldIdx)}]`)
                    : undefined;

            for (const [nestedPath, len] of nestedArrays) {
                let carried: readonly RowKey[] | undefined;
                if (oldItemPrefix !== undefined) {
                    const suffix = nestedPath.slice(newItemPrefix.length);
                    const prevNestedPath = asDataPath(
                        `${oldItemPrefix}${suffix}`,
                    );
                    const prevNestedKeys = prevRows[prevNestedPath];
                    if (prevNestedKeys && prevNestedKeys.length === len) {
                        carried = prevNestedKeys;
                    }
                }
                nextRows[nestedPath] = carried ?? this.#rowKeys.allocate(len);
            }
        }

        this.#state.rows = nextRows;
        if (!deepEqual(prevRows, nextRows)) {
            this.#recordEntry(
                "meta.rows",
                path,
                prevRows,
                nextRows,
                origin,
                false,
            );
        }

        // Reconcile touched and conflict paths under `path` so metadata follows row identity.
        const conflictKeys = Object.keys(this.#state.conflict) as DataPath[];
        if (
            this.#state.touched.size > 0 ||
            this.#state.overridden.size > 0 ||
            conflictKeys.length > 0 ||
            Object.keys(this.#state.computedBaseline).length > 0 ||
            Object.keys(this.#state.defaultCells).length > 0
        ) {
            const newIndexByOld = new Map<number, number>();
            for (let i = 0; i < nextKeys.length; i++) {
                const oldIdx = oldIndexByKey.get(nextKeys[i]!);
                if (oldIdx !== undefined) {
                    newIndexByOld.set(oldIdx, i);
                }
            }
            const prefix = `${path}[`;

            if (this.#state.touched.size > 0) {
                let touchedChanged = false;
                const nextTouched = new Set<DataPath>();
                for (const tp of this.#state.touched) {
                    if (!tp.startsWith(prefix)) {
                        nextTouched.add(tp);
                        continue;
                    }
                    const closeIdx = tp.indexOf("]", prefix.length);
                    if (closeIdx === -1) {
                        nextTouched.add(tp);
                        continue;
                    }
                    const oldIdx = Number(tp.slice(prefix.length, closeIdx));
                    const newIdx = newIndexByOld.get(oldIdx);
                    if (newIdx === undefined) {
                        touchedChanged = true;
                        continue;
                    }
                    const remapped = asDataPath(
                        `${prefix}${String(newIdx)}${tp.slice(closeIdx)}`,
                    );
                    if (remapped !== tp) {
                        touchedChanged = true;
                    }
                    nextTouched.add(remapped);
                }
                if (touchedChanged) {
                    const prevTouched = this.#state.touched;
                    this.#state.touched = nextTouched;
                    this.#recordEntry(
                        "meta.touched",
                        path,
                        prevTouched,
                        nextTouched,
                        origin,
                        false,
                    );
                }
            }

            if (this.#state.overridden.size > 0) {
                let overriddenChanged = false;
                const nextOverridden = new Set<DataPath>();
                for (const op of this.#state.overridden) {
                    if (!op.startsWith(prefix)) {
                        nextOverridden.add(op);
                        continue;
                    }
                    const closeIdx = op.indexOf("]", prefix.length);
                    if (closeIdx === -1) {
                        nextOverridden.add(op);
                        continue;
                    }
                    const oldIdx = Number(op.slice(prefix.length, closeIdx));
                    const newIdx = newIndexByOld.get(oldIdx);
                    if (newIdx === undefined) {
                        overriddenChanged = true;
                        continue;
                    }
                    const remapped = asDataPath(
                        `${prefix}${String(newIdx)}${op.slice(closeIdx)}`,
                    );
                    if (remapped !== op) {
                        overriddenChanged = true;
                    }
                    nextOverridden.add(remapped);
                }
                if (overriddenChanged) {
                    const prevOverridden = this.#state.overridden;
                    this.#state.overridden = nextOverridden;
                    this.#recordEntry(
                        "meta.overridden",
                        path,
                        prevOverridden,
                        nextOverridden,
                        origin,
                        false,
                    );
                }
            }

            if (conflictKeys.length > 0) {
                let conflictChanged = false;
                const nextConflict = createNullDict<Conflict>() as Record<
                    DataPath,
                    Conflict
                >;
                for (const cp of conflictKeys) {
                    const entry = this.#state.conflict[cp]!;
                    if (!cp.startsWith(prefix)) {
                        nextConflict[cp] = entry;
                        continue;
                    }
                    const closeIdx = cp.indexOf("]", prefix.length);
                    if (closeIdx === -1) {
                        nextConflict[cp] = entry;
                        continue;
                    }
                    const oldIdx = Number(cp.slice(prefix.length, closeIdx));
                    const newIdx = newIndexByOld.get(oldIdx);
                    if (newIdx === undefined) {
                        conflictChanged = true;
                        continue;
                    }
                    const remapped = asDataPath(
                        `${prefix}${String(newIdx)}${cp.slice(closeIdx)}`,
                    );
                    if (remapped !== cp) {
                        conflictChanged = true;
                        nextConflict[remapped] = {
                            ...entry,
                            path: remapped,
                        };
                    } else {
                        nextConflict[cp] = entry;
                    }
                }
                if (conflictChanged) {
                    const prevConflict = this.#state.conflict;
                    this.#state.conflict = nextConflict;
                    this.#recordEntry(
                        "meta.conflict",
                        path,
                        prevConflict,
                        nextConflict,
                        origin,
                        false,
                    );
                }
            }

            const remapCells = (
                source: Record<string, unknown>,
            ): { changed: boolean; next: Record<string, unknown> } => {
                const keys = Object.keys(source);
                if (keys.length === 0) return { changed: false, next: source };
                let changed = false;
                const next: Record<string, unknown> = {};
                for (const k of keys) {
                    if (!k.startsWith(prefix)) {
                        next[k] = source[k];
                        continue;
                    }
                    const closeIdx = k.indexOf("]", prefix.length);
                    if (closeIdx === -1) {
                        next[k] = source[k];
                        continue;
                    }
                    const oldIdx = Number(k.slice(prefix.length, closeIdx));
                    const newIdx = newIndexByOld.get(oldIdx);
                    if (newIdx === undefined) {
                        changed = true;
                        continue;
                    }
                    const remapped = `${prefix}${String(newIdx)}${k.slice(closeIdx)}`;
                    if (remapped !== k) changed = true;
                    next[remapped] = source[k];
                }
                return { changed, next };
            };

            const cbRemap = remapCells(this.#state.computedBaseline);
            if (cbRemap.changed) {
                const prevCb = this.#state.computedBaseline;
                this.#state.computedBaseline = cbRemap.next;
                this.#recordEntry(
                    "meta.computedBaseline",
                    path,
                    prevCb,
                    cbRemap.next,
                    origin,
                    false,
                );
            }
            const dcRemap = remapCells(this.#state.defaultCells);
            if (dcRemap.changed) {
                this.#state.defaultCells = dcRemap.next;
            }
        }
    }

    #findEnclosingCurrentArray(segments: readonly DataSegment[]): {
        readonly arrayPath: DataPath;
        readonly arraySegments: readonly DataSegment[];
        readonly rowIndex: number;
        readonly cellSegments: readonly DataSegment[];
    } | null {
        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (typeof seg === "number") {
                const arraySegments = segments.slice(0, i);
                if (hasAtPath(this.#state.currentLayer, arraySegments)) {
                    const val = getAtPath(
                        this.#state.currentLayer,
                        arraySegments,
                    );
                    if (Array.isArray(val)) {
                        return {
                            arrayPath: formatDataPath(arraySegments),
                            arraySegments,
                            rowIndex: seg,
                            cellSegments: segments.slice(i + 1),
                        };
                    }
                }
            }
        }
        return null;
    }

    #revertArrayDescendant(
        fullPath: DataPath,
        _arrayPath: DataPath,
        arraySegments: readonly DataSegment[],
        rowIndex: number,
        cellSegments: readonly DataSegment[],
    ): void {
        const currentArr = getAtPath(this.#state.currentLayer, arraySegments);
        if (
            !Array.isArray(currentArr) ||
            rowIndex < 0 ||
            rowIndex >= currentArr.length
        ) {
            this.#clearOverriddenUnder(fullPath, "reset");
            return;
        }
        const prevCell = this.getValue(fullPath);

        // Walk every enclosing array boundary in `fullPath` to translate current
        // row indices into loaded/default baseline indices via `rows` -> `loadedBaselineRows`.
        const allSegments = [...arraySegments, rowIndex, ...cellSegments];
        const curPrefix: DataSegment[] = [];
        const basePrefix: DataSegment[] = [];
        let matchedBaseline = true;

        for (let i = 0; i < allSegments.length; i++) {
            const seg = allSegments[i]!;
            if (typeof seg === "number") {
                const curArrPath = formatDataPath(curPrefix);
                const baseArrPath = formatDataPath(basePrefix);
                const rowKey = this.#state.rows[curArrPath]?.[seg];
                const baseEntry = this.#state.loadedBaselineRows[baseArrPath];
                if (baseEntry?.unresolved) {
                    throw new EngineDiagnosticError(
                        "E_ROW_BASELINE_UNKNOWN",
                        `Cannot revert descendant '${fullPath}' because baseline row provenance for '${curArrPath}' is unresolved.`,
                        { path: fullPath, arrayPath: curArrPath },
                    );
                }
                const baseIdx =
                    rowKey && baseEntry ? baseEntry.keys.indexOf(rowKey) : -1;
                if (baseIdx < 0) {
                    matchedBaseline = false;
                    break;
                }
                curPrefix.push(seg);
                basePrefix.push(baseIdx);
            } else {
                curPrefix.push(seg);
                basePrefix.push(seg);
            }
        }

        let baselineFound = false;
        let baselineCell: unknown;
        if (Object.hasOwn(this.#state.computedBaseline, fullPath)) {
            baselineFound = true;
            baselineCell = this.#state.computedBaseline[fullPath];
        } else if (matchedBaseline) {
            const resolved = resolveLayers(
                [this.#state.loadedLayer, this.#state.defaultLayer],
                basePrefix,
            );
            baselineFound = resolved.present;
            baselineCell = resolved.value;
        }
        if (
            !baselineFound &&
            Object.hasOwn(this.#state.defaultCells, fullPath)
        ) {
            baselineFound = true;
            baselineCell = this.#state.defaultCells[fullPath];
        }

        const nextArr = [...currentArr];
        if (baselineFound) {
            if (cellSegments.length === 0) {
                nextArr[rowIndex] = baselineCell;
            } else {
                nextArr[rowIndex] = setAtPath(
                    nextArr[rowIndex],
                    cellSegments,
                    baselineCell,
                );
            }
        } else if (cellSegments.length > 0) {
            const deleted = deleteAtPath(nextArr[rowIndex], cellSegments);
            if (!deleted.deleted) {
                this.#clearOverriddenUnder(fullPath, "reset");
                return;
            }
            nextArr[rowIndex] = deleted.root;
        } else {
            this.#clearOverriddenUnder(fullPath, "reset");
            return;
        }

        this.#state.currentLayer = setAtPath(
            this.#state.currentLayer,
            arraySegments,
            nextArr,
        ) as Record<string, unknown>;
        const baselinePrefix: DataPath | null = matchedBaseline
            ? formatDataPath(basePrefix)
            : null;
        this.#reconcileSubtreeRowsFromBaseline(
            fullPath,
            "reset",
            "current",
            baselinePrefix,
            matchedBaseline,
        );
        const nextCell = this.getValue(fullPath);
        this.#recordEntry(
            "values.current",
            fullPath,
            prevCell,
            nextCell,
            "reset",
            true,
        );
        this.#clearOverriddenUnder(fullPath, "reset");
        this.#clearConflictsUnder(fullPath, "reset");
    }

    #revertRoot(): void {
        const prevCurrent = this.#state.currentLayer;
        if (Object.keys(prevCurrent).length > 0) {
            this.#state.currentLayer = toNullProtoRecord();
            this.#recordEntry(
                "values.current",
                ROOT_DATA_PATH,
                prevCurrent,
                this.#state.currentLayer,
                "reset",
                true,
            );
        }
        if (Object.keys(this.#state.computedBaseline).length > 0) {
            const prevCb = this.#state.computedBaseline;
            this.#state.computedBaseline = toNullProtoRecord();
            this.#recordEntry(
                "meta.computedBaseline",
                ROOT_DATA_PATH,
                prevCb,
                this.#state.computedBaseline,
                "reset",
                false,
            );
        }
        if (Object.keys(this.#state.defaultCells).length > 0) {
            this.#state.defaultCells = toNullProtoRecord();
        }
        if (Object.keys(this.#state.conflict).length > 0) {
            this.clearAllConflicts("reset");
        }
        // Restore rows from loadedBaselineRows while preserving acknowledged baselineRows.
        const prevRows = { ...this.#state.rows };
        const nextRows: Record<DataPath, readonly RowKey[]> = {} as Record<
            DataPath,
            readonly RowKey[]
        >;
        const nextLoadedBaselineRows: Record<DataPath, BaselineRowKeys> = {
            ...this.#state.loadedBaselineRows,
        };
        const prevBaselineRows = this.#state.baselineRows;
        const nextBaselineRows: Record<DataPath, BaselineRowKeys> = {
            ...prevBaselineRows,
        };
        const resolved = this.getValue(ROOT_DATA_PATH);
        this.#restoreAllRowsFromBaseline(
            resolved,
            ROOT_DATA_PATH,
            nextRows,
            nextLoadedBaselineRows,
            nextBaselineRows,
        );
        if (
            !deepEqual(this.#state.loadedBaselineRows, nextLoadedBaselineRows)
        ) {
            this.#state.loadedBaselineRows = nextLoadedBaselineRows;
        }
        if (!deepEqual(prevBaselineRows, nextBaselineRows)) {
            this.#state.baselineRows = nextBaselineRows;
            this.#recordEntry(
                "meta.baselineRows",
                ROOT_DATA_PATH,
                prevBaselineRows,
                nextBaselineRows,
                "reset",
                false,
            );
        }
        if (!deepEqual(prevRows, nextRows)) {
            this.#state.rows = nextRows;
            this.#recordEntry(
                "meta.rows",
                ROOT_DATA_PATH,
                prevRows,
                nextRows,
                "reset",
                false,
            );
        }
        this.#clearOverriddenUnder(ROOT_DATA_PATH, "reset");
    }

    #restoreAllRowsFromBaseline(
        value: unknown,
        prefix: DataPath,
        out: Record<DataPath, readonly RowKey[]>,
        outLoadedBaseline: Record<DataPath, BaselineRowKeys>,
        outBaseline: Record<DataPath, BaselineRowKeys>,
    ): void {
        if (Array.isArray(value)) {
            const loadedBase = this.#state.loadedBaselineRows[prefix];
            let restored: readonly RowKey[];
            if (
                loadedBase &&
                !loadedBase.unresolved &&
                loadedBase.keys.length === value.length
            ) {
                restored = [...loadedBase.keys];
            } else {
                restored = this.#rowKeys.allocate(value.length);
                if (!loadedBase || loadedBase.unresolved) {
                    outLoadedBaseline[prefix] = { keys: [...restored] };
                }
            }
            out[prefix] = restored;
            const ackBase = this.#state.baselineRows[prefix];
            if (
                !this.#isArrayShadowedInBaseline(prefix, "loaded") &&
                (!ackBase || ackBase.unresolved)
            ) {
                outBaseline[prefix] = { keys: [...restored] };
            }
            for (let i = 0; i < value.length; i++) {
                this.#restoreAllRowsFromBaseline(
                    value[i],
                    asDataPath(`${prefix}[${String(i)}]`),
                    out,
                    outLoadedBaseline,
                    outBaseline,
                );
            }
            return;
        }
        if (isPlainObject(value)) {
            for (const key of Object.keys(value)) {
                const child =
                    prefix === ""
                        ? asDataPath(key)
                        : asDataPath(`${prefix}.${key}`);
                this.#restoreAllRowsFromBaseline(
                    value[key],
                    child,
                    out,
                    outLoadedBaseline,
                    outBaseline,
                );
            }
        }
    }

    #initRowsForSubtree(
        value: unknown,
        prefix: DataPath,
        recordBaseline: boolean,
    ): void {
        if (Array.isArray(value)) {
            const keys = this.#rowKeys.allocate(value.length);
            this.#state.rows[prefix] = keys;
            if (recordBaseline) {
                this.#state.baselineRows[prefix] = { keys: [...keys] };
                this.#state.loadedBaselineRows[prefix] = { keys: [...keys] };
            }
            for (let i = 0; i < value.length; i++) {
                this.#initRowsForSubtree(
                    value[i],
                    asDataPath(`${prefix}[${String(i)}]`),
                    recordBaseline,
                );
            }
            return;
        }
        if (isPlainObject(value)) {
            for (const key of Object.keys(value)) {
                const child =
                    prefix === ""
                        ? asDataPath(key)
                        : asDataPath(`${prefix}.${key}`);
                this.#initRowsForSubtree(value[key], child, recordBaseline);
            }
        }
    }

    #isArrayShadowedByHigherLayer(
        arrayPath: DataPath,
        targetLayer: "current" | "loaded" | "default",
    ): boolean {
        if (targetLayer === "current") {
            return false;
        }
        const higherLayers =
            targetLayer === "loaded"
                ? [this.#state.currentLayer]
                : [this.#state.currentLayer, this.#state.loadedLayer];
        const segs = parseDataPath(arrayPath);
        for (const layer of higherLayers) {
            let cur: unknown = layer;
            let matched = true;
            for (let i = 0; i < segs.length; i++) {
                const seg = segs[i]!;
                if (typeof seg === "number") {
                    if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                        matched = false;
                        break;
                    }
                    cur = cur[seg];
                } else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) {
                    cur = cur[seg];
                    if (!isPlainObject(cur) && i < segs.length - 1) {
                        // Non-plain-object ancestor shadows everything beneath it.
                        return true;
                    }
                } else {
                    matched = false;
                    break;
                }
            }
            if (matched && !isPlainObject(cur)) {
                return true;
            }
        }
        return false;
    }

    #isArrayShadowedInBaseline(
        arrayPath: DataPath,
        targetLayer: "current" | "loaded" | "default",
    ): boolean {
        if (targetLayer === "current") {
            return false;
        }
        const higherBaselineLayers =
            targetLayer === "loaded"
                ? [this.#state.acknowledged]
                : [this.#state.acknowledged, this.#state.loadedLayer];
        const segs = parseDataPath(arrayPath);
        for (const layer of higherBaselineLayers) {
            let cur: unknown = layer;
            let matched = true;
            for (let i = 0; i < segs.length; i++) {
                const seg = segs[i]!;
                if (typeof seg === "number") {
                    if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                        matched = false;
                        break;
                    }
                    cur = cur[seg];
                } else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) {
                    cur = cur[seg];
                    if (!isPlainObject(cur) && i < segs.length - 1) {
                        return true;
                    }
                } else {
                    matched = false;
                    break;
                }
            }
            if (matched && !isPlainObject(cur)) {
                return true;
            }
        }
        return false;
    }

    #collectArrayPaths(
        value: unknown,
        prefix: DataPath,
        out: Map<DataPath, number>,
    ): void {
        if (Array.isArray(value)) {
            out.set(prefix, value.length);
            for (let i = 0; i < value.length; i++) {
                this.#collectArrayPaths(
                    value[i],
                    asDataPath(`${prefix}[${String(i)}]`),
                    out,
                );
            }
            return;
        }
        if (isPlainObject(value)) {
            for (const key of Object.keys(value)) {
                const child =
                    prefix === ""
                        ? asDataPath(key)
                        : asDataPath(`${prefix}.${key}`);
                this.#collectArrayPaths(value[key], child, out);
            }
        }
    }

    #isArrayShadowedInLoadedBaseline(
        arrayPath: DataPath,
        targetLayer: "current" | "loaded" | "default",
    ): boolean {
        if (targetLayer !== "default") {
            return false;
        }
        const segs = parseDataPath(arrayPath);
        let cur: unknown = this.#state.loadedLayer;
        for (let i = 0; i < segs.length; i++) {
            const seg = segs[i]!;
            if (typeof seg === "number") {
                if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                    return false;
                }
                cur = cur[seg];
            } else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) {
                cur = cur[seg];
                if (!isPlainObject(cur) && i < segs.length - 1) {
                    return true;
                }
            } else {
                return false;
            }
        }
        return !isPlainObject(cur);
    }

    #copyActiveRowsToBaselineMap(
        reconcilePath: DataPath,
        field: "baselineRows" | "loadedBaselineRows",
    ): void {
        const currentMap = this.#state[field];
        const nextBaseline: Record<DataPath, BaselineRowKeys> = {} as Record<
            DataPath,
            BaselineRowKeys
        >;
        for (const key of Object.keys(currentMap) as DataPath[]) {
            if (!isAncestorOrSelf(reconcilePath, key)) {
                nextBaseline[key] = currentMap[key]!;
            }
        }
        for (const key of Object.keys(this.#state.rows) as DataPath[]) {
            if (isAncestorOrSelf(reconcilePath, key)) {
                nextBaseline[key] = { keys: [...this.#state.rows[key]!] };
            }
        }
        this.#state[field] = nextBaseline;
    }

    #updateBaselineMapAfterArrayMutation(
        field: "baselineRows" | "loadedBaselineRows",
        path: DataPath,
        nextArr: readonly unknown[],
        nextKeys: readonly RowKey[],
        shadowed: boolean,
    ): void {
        const currentMap = this.#state[field];
        const nextBaseline: Record<DataPath, BaselineRowKeys> = {} as Record<
            DataPath,
            BaselineRowKeys
        >;
        for (const key of Object.keys(currentMap) as DataPath[]) {
            if (!isAncestorOrSelf(path, key)) {
                nextBaseline[key] = currentMap[key]!;
            }
        }
        if (shadowed) {
            nextBaseline[path] = { keys: [...nextKeys], unresolved: true };
            const nestedArrays = new Map<DataPath, number>();
            for (let i = 0; i < nextArr.length; i++) {
                this.#collectArrayPaths(
                    nextArr[i],
                    asDataPath(`${path}[${String(i)}]`),
                    nestedArrays,
                );
            }
            for (const [nestedPath, len] of nestedArrays) {
                nextBaseline[nestedPath] = {
                    keys: this.#rowKeys.allocate(len),
                    unresolved: true,
                };
            }
        } else {
            for (const key of Object.keys(this.#state.rows) as DataPath[]) {
                if (isAncestorOrSelf(path, key)) {
                    nextBaseline[key] = {
                        keys: [...this.#state.rows[key]!],
                    };
                }
            }
        }
        this.#state[field] = nextBaseline;
    }

    #handleShadowedBaselineArrayElementDelete(
        reconcilePath: DataPath,
        delIndex: number,
        targetLayer: "current" | "loaded" | "default",
        updatesBaseline: boolean,
    ): void {
        const updateMap = (
            field: "baselineRows" | "loadedBaselineRows",
            resolvedArr: unknown,
        ): void => {
            if (!Array.isArray(resolvedArr)) {
                return;
            }
            const currentMap = this.#state[field];
            const prev = currentMap[reconcilePath];
            const survivingKeys =
                prev &&
                prev.keys.length === resolvedArr.length + 1 &&
                delIndex >= 0 &&
                delIndex < prev.keys.length
                    ? prev.keys.filter((_, i) => i !== delIndex)
                    : field === "baselineRows" &&
                        this.#state.loadedBaselineRows[reconcilePath]?.keys
                            .length === resolvedArr.length
                      ? [...this.#state.loadedBaselineRows[reconcilePath]!.keys]
                      : this.#rowKeys.allocate(resolvedArr.length);
            const nextMap: Record<DataPath, BaselineRowKeys> = {} as Record<
                DataPath,
                BaselineRowKeys
            >;
            for (const key of Object.keys(currentMap) as DataPath[]) {
                if (!isAncestorOrSelf(reconcilePath, key)) {
                    nextMap[key] = currentMap[key]!;
                }
            }
            nextMap[reconcilePath] = {
                keys: survivingKeys,
                unresolved: true,
            };
            const nestedArrays = new Map<DataPath, number>();
            for (let i = 0; i < resolvedArr.length; i++) {
                this.#collectArrayPaths(
                    resolvedArr[i],
                    asDataPath(`${reconcilePath}[${String(i)}]`),
                    nestedArrays,
                );
            }
            for (const [nestedPath, len] of nestedArrays) {
                nextMap[nestedPath] = {
                    keys: this.#rowKeys.allocate(len),
                    unresolved: true,
                };
            }
            this.#state[field] = nextMap;
        };

        if (
            !this.#isArrayShadowedInLoadedBaseline(reconcilePath, targetLayer)
        ) {
            const loadedResolved = resolveLayers(
                [this.#state.loadedLayer, this.#state.defaultLayer],
                parseDataPath(reconcilePath),
            ).value;
            updateMap("loadedBaselineRows", loadedResolved);
        }
        if (
            updatesBaseline ||
            !this.#isArrayShadowedInBaseline(reconcilePath, targetLayer)
        ) {
            updateMap("baselineRows", this.getBaselineValue(reconcilePath));
        }
    }

    #replaceAcknowledgedForExternalWrite(
        path: DataPath,
        segments: readonly DataSegment[],
        value: unknown,
        origin: WriteOrigin,
    ): void {
        if (Object.keys(this.#state.acknowledged).length === 0) {
            return;
        }
        const prevAck = this.#state.acknowledged;
        const commitAck = (
            nextAck: Record<string, unknown>,
            affectedPath: DataPath = path,
        ): void => {
            this.#state.acknowledged = nextAck;
            this.#recordEntry(
                "meta.acknowledged",
                affectedPath,
                prevAck,
                this.#state.acknowledged,
                origin,
                true,
            );
            if (affectedPath !== path) {
                this.#syncBaselineRowsUnder(affectedPath, "loaded");
            }
        };
        const replaceOrDelete = (
            targetSegs: readonly DataSegment[],
            insideAckArray: boolean,
        ): void => {
            const affectedPath = formatDataPath(targetSegs);
            if (!insideAckArray) {
                const res = deleteAtPath(this.#state.acknowledged, targetSegs);
                if (res.deleted) {
                    commitAck(
                        res.root as Record<string, unknown>,
                        affectedPath,
                    );
                }
                return;
            }
            const resolved = resolveLayers(
                [this.#state.loadedLayer, this.#state.defaultLayer],
                targetSegs,
            );
            if (resolved.present) {
                commitAck(
                    setAtPath(
                        this.#state.acknowledged,
                        targetSegs,
                        resolved.value,
                    ) as Record<string, unknown>,
                    affectedPath,
                );
            } else {
                const res = deleteAtPath(this.#state.acknowledged, targetSegs);
                if (res.deleted) {
                    commitAck(
                        res.root as Record<string, unknown>,
                        affectedPath,
                    );
                }
            }
        };

        let cur: unknown = this.#state.acknowledged;
        let hasInBoundsArray = false;
        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i]!;
            if (typeof seg === "number") {
                if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                    replaceOrDelete(segments.slice(0, i), hasInBoundsArray);
                    return;
                }
                hasInBoundsArray = true;
                cur = cur[seg];
                continue;
            }
            if (!isPlainObject(cur)) {
                replaceOrDelete(segments.slice(0, i), hasInBoundsArray);
                return;
            }
            if (!Object.hasOwn(cur, seg)) {
                if (hasInBoundsArray) {
                    const hasRemainingIndex = segments
                        .slice(i + 1)
                        .some((s) => typeof s === "number");
                    if (hasRemainingIndex) {
                        replaceOrDelete(segments.slice(0, i + 1), true);
                    } else {
                        commitAck(
                            setAtPath(
                                this.#state.acknowledged,
                                segments,
                                value,
                            ) as Record<string, unknown>,
                        );
                    }
                }
                return;
            }
            cur = cur[seg];
        }

        if (hasInBoundsArray) {
            commitAck(
                setAtPath(this.#state.acknowledged, segments, value) as Record<
                    string,
                    unknown
                >,
            );
            return;
        }

        const res = deleteAtPath(this.#state.acknowledged, segments);
        if (res.deleted) {
            commitAck(res.root as Record<string, unknown>);
        }
    }

    #findIncompatibleAckAncestor(
        segments: readonly DataSegment[],
    ): readonly DataSegment[] | null {
        let cur: unknown = this.#state.acknowledged;
        for (let i = 0; i < segments.length - 1; i++) {
            const seg = segments[i]!;
            if (typeof seg === "number") {
                if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                    return null;
                }
                cur = cur[seg];
            } else {
                if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) {
                    return null;
                }
                cur = cur[seg];
            }
            const nextSeg = segments[i + 1]!;
            const compatible =
                typeof nextSeg === "number"
                    ? Array.isArray(cur)
                    : isPlainObject(cur);
            if (!compatible) {
                return segments.slice(0, i + 1);
            }
        }
        return null;
    }

    #clearAcknowledgedForExternalDelete(
        path: DataPath,
        segments: readonly DataSegment[],
        origin: WriteOrigin,
    ): void {
        if (Object.keys(this.#state.acknowledged).length === 0) {
            return;
        }
        const prevAck = this.#state.acknowledged;
        const shadowAncestor = this.#findIncompatibleAckAncestor(segments);
        if (shadowAncestor !== null) {
            const affectedPath = formatDataPath(shadowAncestor);
            if (shadowAncestor.some((s) => typeof s === "number")) {
                const resolved = resolveLayers(
                    [this.#state.loadedLayer, this.#state.defaultLayer],
                    shadowAncestor,
                );
                if (resolved.present) {
                    this.#replaceAcknowledgedForExternalWrite(
                        affectedPath,
                        shadowAncestor,
                        resolved.value,
                        origin,
                    );
                    this.#syncBaselineRowsUnder(affectedPath, "loaded");
                    return;
                }
            }
            const res = deleteAtPath(this.#state.acknowledged, shadowAncestor);
            if (res.deleted) {
                this.#state.acknowledged = res.root as Record<string, unknown>;
                this.#recordEntry(
                    "meta.acknowledged",
                    affectedPath,
                    prevAck,
                    this.#state.acknowledged,
                    origin,
                    true,
                );
                this.#syncBaselineRowsUnder(affectedPath, "loaded");
            }
            return;
        }

        const isArrayElementDelete =
            segments.length > 0 &&
            typeof segments[segments.length - 1] === "number";
        const parentSegments = isArrayElementDelete
            ? segments.slice(0, -1)
            : segments;
        const hasOuterArrayAncestor =
            isArrayElementDelete &&
            parentSegments.some((s) => typeof s === "number");
        if (isArrayElementDelete && hasOuterArrayAncestor) {
            const resolvedParent = resolveLayers(
                [this.#state.loadedLayer, this.#state.defaultLayer],
                parentSegments,
            ).value;
            this.#replaceAcknowledgedForExternalWrite(
                formatDataPath(parentSegments),
                parentSegments,
                resolvedParent,
                origin,
            );
            return;
        }
        // For top-level / object-nested array element deletes (e.g. `items[0]`),
        // clear the enclosing acknowledged array so baseline falls through to
        // `loadedLayer` and `baselineRows` stays synchronized.
        const targetSegs = isArrayElementDelete ? parentSegments : segments;
        const res = deleteAtPath(this.#state.acknowledged, targetSegs);
        if (res.deleted) {
            this.#state.acknowledged = res.root as Record<string, unknown>;
            this.#recordEntry(
                "meta.acknowledged",
                path,
                prevAck,
                this.#state.acknowledged,
                origin,
                true,
            );
        }
    }

    #syncBaselineRowsUnder(
        prefix: DataPath,
        targetLayer: "current" | "loaded" | "default",
    ): void {
        const currentMap = this.#state.baselineRows;
        const nextBaseline: Record<DataPath, BaselineRowKeys> = {} as Record<
            DataPath,
            BaselineRowKeys
        >;
        for (const key of Object.keys(currentMap) as DataPath[]) {
            if (!isAncestorOrSelf(prefix, key)) {
                nextBaseline[key] = currentMap[key]!;
            }
        }
        const baseArrays = new Map<DataPath, number>();
        this.#collectArrayPaths(
            this.getBaselineValue(prefix),
            prefix,
            baseArrays,
        );
        for (const [arrPath, len] of baseArrays) {
            const prev = currentMap[arrPath];
            const loaded = this.#state.loadedBaselineRows[arrPath];
            if (prev && !prev.unresolved && prev.keys.length === len) {
                nextBaseline[arrPath] = prev;
            } else if (
                loaded &&
                !loaded.unresolved &&
                loaded.keys.length === len
            ) {
                const shadowed = this.#isArrayShadowedByHigherLayer(
                    arrPath,
                    targetLayer,
                );
                nextBaseline[arrPath] = shadowed
                    ? { keys: [...loaded.keys], unresolved: true }
                    : { keys: [...loaded.keys] };
            } else {
                const shadowed = this.#isArrayShadowedByHigherLayer(
                    arrPath,
                    targetLayer,
                );
                nextBaseline[arrPath] = shadowed
                    ? { keys: this.#rowKeys.allocate(len), unresolved: true }
                    : { keys: this.#rowKeys.allocate(len) };
            }
        }
        this.#state.baselineRows = nextBaseline;
    }

    #pruneBaselineRowsUnder(
        prefix: DataPath,
        targetLayer: "current" | "loaded" | "default",
        updatesBaseline = false,
    ): void {
        const pruneMap = (
            field: "baselineRows" | "loadedBaselineRows",
            resolvedVal: unknown,
        ): void => {
            const currentMap = this.#state[field];
            const nextBaseline: Record<DataPath, BaselineRowKeys> =
                {} as Record<DataPath, BaselineRowKeys>;
            for (const key of Object.keys(currentMap) as DataPath[]) {
                if (!isAncestorOrSelf(prefix, key)) {
                    nextBaseline[key] = currentMap[key]!;
                }
            }
            const baseArrays = new Map<DataPath, number>();
            this.#collectArrayPaths(resolvedVal, prefix, baseArrays);
            for (const [arrPath, len] of baseArrays) {
                const prev = currentMap[arrPath];
                if (prev && !prev.unresolved && prev.keys.length === len) {
                    nextBaseline[arrPath] = prev;
                } else {
                    const shadowed = this.#isArrayShadowedByHigherLayer(
                        arrPath,
                        targetLayer,
                    );
                    nextBaseline[arrPath] = shadowed
                        ? {
                              keys: this.#rowKeys.allocate(len),
                              unresolved: true,
                          }
                        : { keys: this.#rowKeys.allocate(len) };
                }
            }
            this.#state[field] = nextBaseline;
        };

        if (!this.#isArrayShadowedInLoadedBaseline(prefix, targetLayer)) {
            const loadedResolved = resolveLayers(
                [this.#state.loadedLayer, this.#state.defaultLayer],
                parseDataPath(prefix),
            ).value;
            pruneMap("loadedBaselineRows", loadedResolved);
        }
        if (
            updatesBaseline ||
            !this.#isArrayShadowedInBaseline(prefix, targetLayer)
        ) {
            pruneMap("baselineRows", this.getBaselineValue(prefix));
        }
    }

    #reconcileSubtreeRowsFromBaseline(
        path: DataPath,
        origin: WriteOrigin,
        targetLayer: "current" | "loaded" | "default",
        baselinePrefix?: DataPath | null,
        resolveUnresolvedBaseline = false,
    ): void {
        const resolvedArrays = new Map<DataPath, number>();
        this.#collectArrayPaths(this.getValue(path), path, resolvedArrays);

        const prevRows = this.#state.rows;
        const nextRows: Record<DataPath, readonly RowKey[]> = { ...prevRows };
        let rowsChanged = false;
        let nextLoadedBaselineRows: Record<DataPath, BaselineRowKeys> | null =
            null;
        let nextBaselineRows: Record<DataPath, BaselineRowKeys> | null = null;

        for (const existingKey of Object.keys(prevRows) as DataPath[]) {
            if (
                isAncestorOrSelf(path, existingKey) &&
                !resolvedArrays.has(existingKey)
            ) {
                delete nextRows[existingKey];
                rowsChanged = true;
            }
        }

        for (const [arrPath, len] of resolvedArrays) {
            if (
                this.#isArrayShadowedByHigherLayer(arrPath, targetLayer) &&
                Object.hasOwn(nextRows, arrPath)
            ) {
                continue;
            }
            const lookupPath =
                baselinePrefix === null
                    ? undefined
                    : baselinePrefix !== undefined
                      ? asDataPath(
                            `${baselinePrefix}${arrPath.slice(path.length)}`,
                        )
                      : arrPath;
            const loadedBase =
                lookupPath !== undefined
                    ? this.#state.loadedBaselineRows[lookupPath]
                    : undefined;
            let restored: readonly RowKey[];
            if (
                loadedBase &&
                !loadedBase.unresolved &&
                loadedBase.keys.length === len
            ) {
                restored = [...loadedBase.keys];
            } else {
                restored = this.#rowKeys.allocate(len);
                if (
                    resolveUnresolvedBaseline &&
                    lookupPath !== undefined &&
                    (!loadedBase || loadedBase.unresolved)
                ) {
                    if (nextLoadedBaselineRows === null) {
                        nextLoadedBaselineRows = {
                            ...this.#state.loadedBaselineRows,
                        };
                    }
                    nextLoadedBaselineRows[lookupPath] = {
                        keys: [...restored],
                    };
                }
            }
            if (resolveUnresolvedBaseline && lookupPath !== undefined) {
                const ackBase = this.#state.baselineRows[lookupPath];
                if (
                    !this.#isArrayShadowedInBaseline(lookupPath, "loaded") &&
                    (!ackBase || ackBase.unresolved)
                ) {
                    if (nextBaselineRows === null) {
                        nextBaselineRows = { ...this.#state.baselineRows };
                    }
                    nextBaselineRows[lookupPath] = { keys: [...restored] };
                }
            }
            if (!deepEqual(nextRows[arrPath], restored)) {
                nextRows[arrPath] = restored;
                rowsChanged = true;
            }
        }

        if (nextLoadedBaselineRows !== null) {
            this.#state.loadedBaselineRows = nextLoadedBaselineRows;
        }
        if (nextBaselineRows !== null) {
            const prevBaselineRows = this.#state.baselineRows;
            if (!deepEqual(prevBaselineRows, nextBaselineRows)) {
                this.#state.baselineRows = nextBaselineRows;
                this.#recordEntry(
                    "meta.baselineRows",
                    path,
                    prevBaselineRows,
                    nextBaselineRows,
                    origin,
                    false,
                );
            }
        }
        if (rowsChanged) {
            this.#state.rows = nextRows;
            this.#recordEntry(
                "meta.rows",
                path,
                prevRows,
                nextRows,
                origin,
                false,
            );
        }
    }

    #reconcileRowsAfterWrite(
        path: DataPath,
        writtenValue: unknown,
        origin: WriteOrigin,
        targetLayer: "current" | "loaded" | "default",
        updateBaseline: boolean,
    ): void {
        const writtenArrays = new Map<DataPath, number>();
        this.#collectArrayPaths(writtenValue, path, writtenArrays);

        const affectsBaseline = updateBaseline || targetLayer === "default";
        const baselineArrays = affectsBaseline
            ? writtenArrays
            : new Map<DataPath, number>();

        const resolvedArrays = new Map<DataPath, number>();
        this.#collectArrayPaths(this.getValue(path), path, resolvedArrays);

        const prevRows = this.#state.rows;
        const nextRows: Record<DataPath, readonly RowKey[]> = { ...prevRows };
        const replacedArrayPaths: DataPath[] = [];
        let rowsChanged = false;

        // Prune any previously tracked array rows under `path` that are no longer arrays.
        for (const existingKey of Object.keys(prevRows) as DataPath[]) {
            if (
                isAncestorOrSelf(path, existingKey) &&
                !resolvedArrays.has(existingKey)
            ) {
                delete nextRows[existingKey];
                replacedArrayPaths.push(existingKey);
                rowsChanged = true;
            }
        }

        // Sync every resolved array under `path`.
        for (const [arrPath, len] of resolvedArrays) {
            // Leave untouched lower-layer arrays (not present in writtenValue) intact.
            if (
                !writtenArrays.has(arrPath) &&
                Object.hasOwn(nextRows, arrPath) &&
                nextRows[arrPath]!.length === len
            ) {
                continue;
            }
            const shadowed = this.#isArrayShadowedByHigherLayer(
                arrPath,
                targetLayer,
            );
            if (shadowed && Object.hasOwn(nextRows, arrPath)) {
                // Higher layer owns this array: keep active rows, mark baseline unresolved if applicable.
                const baseLen = baselineArrays.get(arrPath);
                if (baseLen !== undefined) {
                    const baseKeys = this.#rowKeys.allocate(baseLen);
                    if (
                        !this.#isArrayShadowedInLoadedBaseline(
                            arrPath,
                            targetLayer,
                        )
                    ) {
                        this.#state.loadedBaselineRows = {
                            ...this.#state.loadedBaselineRows,
                            [arrPath]: {
                                keys: [...baseKeys],
                                unresolved: true,
                            },
                        };
                    }
                    if (
                        updateBaseline ||
                        !this.#isArrayShadowedInBaseline(arrPath, targetLayer)
                    ) {
                        this.#state.baselineRows = {
                            ...this.#state.baselineRows,
                            [arrPath]: {
                                keys: [...baseKeys],
                                unresolved: true,
                            },
                        };
                    }
                }
                continue;
            }
            const freshKeys = this.#rowKeys.allocate(len);
            nextRows[arrPath] = freshKeys;
            replacedArrayPaths.push(arrPath);
            rowsChanged = true;
            if (affectsBaseline && baselineArrays.has(arrPath)) {
                if (
                    !this.#isArrayShadowedInLoadedBaseline(arrPath, targetLayer)
                ) {
                    this.#state.loadedBaselineRows = {
                        ...this.#state.loadedBaselineRows,
                        [arrPath]: { keys: [...freshKeys] },
                    };
                }
                if (
                    updateBaseline ||
                    !this.#isArrayShadowedInBaseline(arrPath, targetLayer)
                ) {
                    this.#state.baselineRows = {
                        ...this.#state.baselineRows,
                        [arrPath]: { keys: [...freshKeys] },
                    };
                }
            }
        }

        // Update baselineRows for any written arrays that were completely shadowed (e.g. replaced by null in current).
        if (affectsBaseline) {
            for (const [arrPath, baseLen] of baselineArrays) {
                if (!resolvedArrays.has(arrPath)) {
                    const baseKeys = this.#rowKeys.allocate(baseLen);
                    if (
                        !this.#isArrayShadowedInLoadedBaseline(
                            arrPath,
                            targetLayer,
                        )
                    ) {
                        this.#state.loadedBaselineRows = {
                            ...this.#state.loadedBaselineRows,
                            [arrPath]: {
                                keys: [...baseKeys],
                                unresolved: true,
                            },
                        };
                    }
                    if (
                        updateBaseline ||
                        !this.#isArrayShadowedInBaseline(arrPath, targetLayer)
                    ) {
                        this.#state.baselineRows = {
                            ...this.#state.baselineRows,
                            [arrPath]: {
                                keys: [...baseKeys],
                                unresolved: true,
                            },
                        };
                    }
                }
            }
        }

        if (rowsChanged) {
            this.#state.rows = nextRows;
            this.#recordEntry(
                "meta.rows",
                path,
                prevRows,
                nextRows,
                origin,
                false,
            );
        }

        // Prune row-descendant conflicts, virtual cells, and override flags under
        // replaced/removed arrays so stale row state cannot leak onto new rows.
        if (replacedArrayPaths.length > 0) {
            const matchesReplaced = (p: string): boolean =>
                replacedArrayPaths.some((arrPath) =>
                    p.startsWith(`${arrPath}[`),
                );

            const conflictKeys = Object.keys(
                this.#state.conflict,
            ) as DataPath[];
            if (conflictKeys.length > 0) {
                let conflictChanged = false;
                const nextConflict = createNullDict<Conflict>() as Record<
                    DataPath,
                    Conflict
                >;
                for (const cp of conflictKeys) {
                    if (matchesReplaced(cp)) {
                        conflictChanged = true;
                        continue;
                    }
                    nextConflict[cp] = this.#state.conflict[cp]!;
                }
                if (conflictChanged) {
                    const prevConflict = this.#state.conflict;
                    this.#state.conflict = nextConflict;
                    this.#recordEntry(
                        "meta.conflict",
                        path,
                        prevConflict,
                        nextConflict,
                        origin,
                        false,
                    );
                }
            }

            if (this.#state.overridden.size > 0) {
                let overriddenChanged = false;
                const nextOverridden = new Set<DataPath>();
                for (const op of this.#state.overridden) {
                    if (matchesReplaced(op)) {
                        overriddenChanged = true;
                        continue;
                    }
                    nextOverridden.add(op);
                }
                if (overriddenChanged) {
                    const prevOverridden = this.#state.overridden;
                    this.#state.overridden = nextOverridden;
                    this.#recordEntry(
                        "meta.overridden",
                        path,
                        prevOverridden,
                        nextOverridden,
                        origin,
                        false,
                    );
                }
            }

            const cbKeys = Object.keys(this.#state.computedBaseline);
            if (cbKeys.length > 0) {
                let cbChanged = false;
                const nextCb: Record<string, unknown> = {};
                for (const k of cbKeys) {
                    if (matchesReplaced(k)) {
                        cbChanged = true;
                        continue;
                    }
                    nextCb[k] = this.#state.computedBaseline[k];
                }
                if (cbChanged) {
                    const prevCb = this.#state.computedBaseline;
                    this.#state.computedBaseline = nextCb;
                    this.#recordEntry(
                        "meta.computedBaseline",
                        path,
                        prevCb,
                        nextCb,
                        origin,
                        false,
                    );
                }
            }

            const dcKeys = Object.keys(this.#state.defaultCells);
            if (dcKeys.length > 0) {
                let dcChanged = false;
                const nextDc: Record<string, unknown> = {};
                for (const k of dcKeys) {
                    if (matchesReplaced(k)) {
                        dcChanged = true;
                        continue;
                    }
                    nextDc[k] = this.#state.defaultCells[k];
                }
                if (dcChanged) {
                    const prevDc = this.#state.defaultCells;
                    this.#state.defaultCells = nextDc;
                    this.#recordEntry(
                        "values.default",
                        path,
                        prevDc,
                        nextDc,
                        origin,
                        false,
                    );
                }
            }
        }
    }

    #setOverriddenInternal(
        path: DataPath,
        overridden: boolean,
        origin: WriteOrigin,
    ): void {
        const had = this.#state.overridden.has(path);
        if (had === overridden) {
            return;
        }
        const next = new Set(this.#state.overridden);
        if (overridden) {
            next.add(path);
        } else {
            next.delete(path);
        }
        this.#state.overridden = next;
        this.#recordEntry(
            "meta.overridden",
            path,
            had,
            overridden,
            origin,
            false,
        );
    }

    #clearOverriddenUnder(prefix: DataPath, origin: WriteOrigin): void {
        let next: Set<DataPath> | null = null;
        for (const p of this.#state.overridden) {
            if (isAncestorOrSelf(prefix, p)) {
                if (next === null) {
                    next = new Set(this.#state.overridden);
                }
                next.delete(p);
                this.#recordEntry(
                    "meta.overridden",
                    p,
                    true,
                    false,
                    origin,
                    false,
                );
            }
        }
        if (next !== null) {
            this.#state.overridden = next;
        }
    }

    #recordEntry(
        slice: SliceName,
        path: DataPath,
        prev: unknown,
        next: unknown,
        origin: WriteOrigin,
        affectsDirty: boolean,
    ): void {
        const tx = this.#activeTx;
        if (!tx) {
            return;
        }
        tx.hasMutation = true;
        tx.entries.push({ slice, path, prev, next, origin });
        if (slice !== "meta.stash" && slice !== "plugins") {
            tx.changedPaths.add(path);
        }
        if (affectsDirty) {
            tx.dirtyCandidatePaths.add(path);
        }
    }

    #recomputeDirtyPaths(tx: ActiveTransaction): void {
        if (tx.dirtyCandidatePaths.size === 0) {
            return;
        }
        const leaves = new Set<DataPath>();
        for (const candidate of tx.dirtyCandidatePaths) {
            if (candidate === ROOT_DATA_PATH) {
                // Full recompute for root-level changes (load / reset / acknowledge).
                collectLeafPaths(
                    this.getValue(ROOT_DATA_PATH),
                    ROOT_DATA_PATH,
                    leaves,
                );
                collectLeafPaths(
                    this.getBaselineValue(ROOT_DATA_PATH),
                    ROOT_DATA_PATH,
                    leaves,
                );
                for (const existing of this.#state.dirty.getDirtyLeaves()) {
                    leaves.add(existing);
                }
                break;
            }
            const curVal = this.getValue(candidate);
            const baseVal = this.getBaselineValue(candidate);
            if (curVal !== undefined) {
                collectLeafPaths(curVal, candidate, leaves);
            } else {
                leaves.add(candidate);
            }
            if (baseVal !== undefined) {
                collectLeafPaths(baseVal, candidate, leaves);
            } else {
                leaves.add(candidate);
            }
            if (this.#state.dirty.hasDirtyLeaf(candidate)) {
                leaves.add(candidate);
            }
            const dirtyUnder = this.#state.dirty.getDirtyLeavesUnder(candidate);
            if (dirtyUnder) {
                for (const existing of dirtyUnder) {
                    leaves.add(existing);
                }
            }
            for (const anc of ancestorDataPaths(candidate)) {
                if (this.#state.dirty.hasDirtyLeaf(anc)) {
                    leaves.add(anc);
                }
            }
        }

        for (const leaf of leaves) {
            const cur = this.getValue(leaf);
            const base = this.getBaselineValue(leaf);
            const isLeafDirty = !deepEqual(cur, base);
            const flipped = this.#state.dirty.setLeafDirty(leaf, isLeafDirty);
            if (flipped) {
                tx.changedPaths.add(leaf);
            }
        }
        tx.dirtyCandidatePaths.clear();
    }

    #rollback(tx: ActiveTransaction, probeType: "rollback" | "abort"): void {
        tx.backup.dirty.rollbackTransaction();
        this.#state = tx.backup;
        this.#activeTx = null;
        this.#cachedSnapshot = null;
        for (const cb of tx.rollbackCallbacks) {
            try {
                cb();
            } catch (err) {
                logHookError(err);
            }
        }
        if (this.#inspection.active) {
            this.#inspection.emit({
                type: probeType,
                revision: this.#revision,
                version: this.#version,
                origin: tx.origin,
                entryCount: tx.entries.length,
                entries: tx.entries,
            });
        }
    }

    #subscribePath(path: DataPath, fn: () => void): () => void {
        let set = this.#pathListeners.get(path);
        if (!set) {
            set = new Set();
            this.#pathListeners.set(path, set);
            for (const anc of ancestorDataPaths(path)) {
                let desc = this.#subscribedByAncestor.get(anc);
                if (!desc) {
                    desc = new Set();
                    this.#subscribedByAncestor.set(anc, desc);
                }
                desc.add(path);
            }
        }
        set.add(fn);
        return () => {
            const bucket = this.#pathListeners.get(path);
            if (bucket) {
                bucket.delete(fn);
                if (bucket.size === 0) {
                    this.#pathListeners.delete(path);
                    for (const anc of ancestorDataPaths(path)) {
                        const desc = this.#subscribedByAncestor.get(anc);
                        if (desc) {
                            desc.delete(path);
                            if (desc.size === 0) {
                                this.#subscribedByAncestor.delete(anc);
                            }
                        }
                    }
                }
            }
        };
    }

    #subscribeForm(fn: () => void): () => void {
        this.#formListeners.add(fn);
        return () => {
            this.#formListeners.delete(fn);
        };
    }

    #notifySubscribers(changedPaths: ReadonlySet<DataPath>): void {
        const toNotify = new Set<() => void>();

        for (const fn of this.#formListeners) {
            toNotify.add(fn);
        }

        for (const changed of changedPaths) {
            // 1. Exact path listeners.
            const exact = this.#pathListeners.get(changed);
            if (exact) {
                for (const fn of exact) {
                    toNotify.add(fn);
                }
            }
            // 2. Ancestor path listeners (including root "").
            for (const anc of ancestorDataPaths(changed)) {
                const bucket = this.#pathListeners.get(anc);
                if (bucket) {
                    for (const fn of bucket) {
                        toNotify.add(fn);
                    }
                }
            }
            // 3. Descendant path listeners via ancestor index.
            const descendants = this.#subscribedByAncestor.get(changed);
            if (descendants) {
                for (const watched of descendants) {
                    const bucket = this.#pathListeners.get(watched);
                    if (bucket) {
                        for (const fn of bucket) {
                            toNotify.add(fn);
                        }
                    }
                }
            }
        }

        for (const fn of toNotify) {
            fn();
        }
    }
}
