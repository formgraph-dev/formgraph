import {
    asDataPath,
    type DataPath,
    ROOT_DATA_PATH,
    type RowKey,
} from "@formgraph/contract";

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
} from "./layers.js";
import {
    type CustomOriginConfig,
    EngineDiagnosticError,
    OriginRegistry,
    type WriteOrigin,
} from "./origins.js";
import {
    createMemoReadable,
    type Readable,
    type WarningHandler,
} from "./readable.js";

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
    readonly rows: Readonly<Record<DataPath, readonly RowKey[]>>;
    readonly baselineRows: Readonly<Record<DataPath, BaselineRowKeys>>;
    readonly stash: Readonly<Record<string, unknown>>;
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
    rows: Record<DataPath, readonly RowKey[]>;
    baselineRows: Record<DataPath, BaselineRowKeys>;
    stash: Record<string, unknown>;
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
    revisionBumped: boolean;
    hasMutation: boolean;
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
        rows: { ...state.rows },
        baselineRows: { ...state.baselineRows },
        stash: { ...state.stash },
        derived: { ...state.derived },
        asyncState: { ...state.asyncState },
        plugins: { ...state.plugins },
        dirty: state.dirty.clone(),
    };
}

function isRevisionSlice(slice: SliceName): boolean {
    return (
        slice === "values.current" ||
        slice === "meta.rows" ||
        slice === "meta.stash"
    );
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
    readonly #formListeners = new Set<() => void>();
    readonly #onWarning: WarningHandler | undefined;

    #state: StoreState;
    #version = 0;
    #revision = 0;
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

        const defaultLayer = options.defaultValues
            ? ({ ...options.defaultValues } as Record<string, unknown>)
            : {};
        const loadedLayer = options.loadedValues
            ? ({ ...options.loadedValues } as Record<string, unknown>)
            : {};

        assertNoUndefined(defaultLayer, ROOT_DATA_PATH);
        assertNoUndefined(loadedLayer, ROOT_DATA_PATH);

        this.#state = {
            defaultLayer,
            loadedLayer,
            currentLayer: {},
            touched: new Set(),
            overridden: new Set(),
            focused: null,
            acknowledged: {},
            computedBaseline: {},
            rows: {} as Record<DataPath, readonly RowKey[]>,
            baselineRows: {} as Record<DataPath, BaselineRowKeys>,
            stash: {},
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
                rows: this.#state.rows,
                baselineRows: this.#state.baselineRows,
                stash: this.#state.stash,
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
        const segments = parseDataPath(path);
        const resolved = resolveLayers(
            [
                this.#state.currentLayer,
                this.#state.loadedLayer,
                this.#state.defaultLayer,
            ],
            segments,
        );
        return resolved.value;
    }

    hasValue(path: DataPath = ROOT_DATA_PATH): boolean {
        const segments = parseDataPath(path);
        return resolveLayers(
            [
                this.#state.currentLayer,
                this.#state.loadedLayer,
                this.#state.defaultLayer,
            ],
            segments,
        ).present;
    }

    getBaselineValue(path: DataPath = ROOT_DATA_PATH): unknown {
        const segments = parseDataPath(path);
        const resolved = resolveLayers(
            [
                this.#state.acknowledged,
                this.#state.computedBaseline,
                this.#state.loadedLayer,
                this.#state.defaultLayer,
            ],
            segments,
        );
        return resolved.value;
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

    /**
     * Executes `fn` inside a store transaction. Nested calls merge into the
     * outermost transaction. Throwing or returning `"abort"` from `onBeforeCommit`
     * rolls back all mutations atomically.
     */
    transact<T>(origin: WriteOrigin, fn: () => T): T {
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
            let result!: T;
            this.#pendingQueue.push(() => {
                result = this.transact(origin, fn);
            });
            return result;
        }

        const tx: ActiveTransaction = {
            origin,
            backup: cloneState(this.#state),
            entries: [],
            changedPaths: new Set(),
            dirtyCandidatePaths: new Set(),
            revisionBumped: false,
            hasMutation: false,
        };
        this.#activeTx = tx;
        this.#txDepth = 1;

        let result: T;
        try {
            result = fn();
        } catch (err) {
            this.#txDepth = 0;
            this.#rollback(tx, "rollback");
            throw err;
        }

        if (!tx.hasMutation || tx.entries.length === 0) {
            this.#txDepth = 0;
            this.#activeTx = null;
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
                this.#rollback(tx, "rollback");
                throw err;
            }
            if (decision === "abort") {
                this.#txDepth = 0;
                this.#rollback(tx, "abort");
                return result;
            }
        }

        // Re-compute dirty bits if any onBeforeCommit hook performed nested writes.
        if (tx.dirtyCandidatePaths.size > 0) {
            this.#recomputeDirtyPaths(tx);
        }

        // Commit.
        this.#version += 1;
        if (tx.revisionBumped) {
            this.#revision += 1;
        }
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
                    hook.onAfterCommit(tx.entries, origin);
                }
            }
            this.#notifySubscribers(tx.changedPaths);
        } finally {
            this.#notifying = false;
        }

        // Drain queued writes from listeners / hooks in FIFO order.
        while (this.#pendingQueue.length > 0) {
            const next = this.#pendingQueue.shift()!;
            next();
        }

        return result;
    }

    batch<T>(fn: () => T, origin: WriteOrigin = "host"): T {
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
                this.#state.loadedLayer = setAtPath(
                    this.#state.loadedLayer,
                    segments,
                    value,
                ) as Record<string, unknown>;
                this.#recordEntry(slice, path, prev, value, origin, true);
            } else {
                this.#state.defaultLayer = setAtPath(
                    this.#state.defaultLayer,
                    segments,
                    value,
                ) as Record<string, unknown>;
                this.#recordEntry(slice, path, prev, value, origin, true);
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
                    if (policy.updatesBaseline) {
                        const nextBaseline: Record<DataPath, BaselineRowKeys> =
                            {} as Record<DataPath, BaselineRowKeys>;
                        for (const key of Object.keys(
                            this.#state.baselineRows,
                        ) as DataPath[]) {
                            if (!isAncestorOrSelf(reconcilePath, key)) {
                                nextBaseline[key] =
                                    this.#state.baselineRows[key]!;
                            }
                        }
                        for (const key of Object.keys(
                            this.#state.rows,
                        ) as DataPath[]) {
                            if (isAncestorOrSelf(reconcilePath, key)) {
                                nextBaseline[key] = {
                                    keys: [...this.#state.rows[key]!],
                                };
                            }
                        }
                        this.#state.baselineRows = nextBaseline;
                    }
                    return;
                }
            }
            if (policy.updatesBaseline) {
                this.#pruneBaselineRowsUnder(reconcilePath);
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
            this.#reconcileSubtreeRowsFromBaseline(path, "reset", "current");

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
            this.#setOverriddenInternal(path, false, "reset");
        });
    }

    load(
        values: Readonly<Record<string, unknown>>,
        options: { readonly preserveCurrent?: boolean } = {},
    ): void {
        assertNoUndefined(values, ROOT_DATA_PATH);
        this.transact("load", () => {
            const prevLoaded = this.#state.loadedLayer;
            this.#state.loadedLayer = { ...values };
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
                    this.#state.currentLayer = {};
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
                this.#state.acknowledged = {};
                this.#recordEntry(
                    "meta.acknowledged",
                    ROOT_DATA_PATH,
                    prevAck,
                    this.#state.acknowledged,
                    "load",
                    true,
                );
            }

            if (this.#state.overridden.size > 0) {
                const prevOver = new Set(this.#state.overridden);
                this.#state.overridden.clear();
                this.#recordEntry(
                    "meta.overridden",
                    ROOT_DATA_PATH,
                    prevOver,
                    this.#state.overridden,
                    "load",
                    false,
                );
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
                    ? { ...currentResolved }
                    : {};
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
                const prev = getAtPath(this.#state.acknowledged, segments);
                this.#state.acknowledged = setAtPath(
                    this.#state.acknowledged,
                    segments,
                    val,
                ) as Record<string, unknown>;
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
     * Resets the whole form or a subtree back to baseline (03 §8).
     * Never resets `revision` or `RowKeyAllocator`.
     */
    reset(path: DataPath = ROOT_DATA_PATH): void {
        if (path !== ROOT_DATA_PATH) {
            this.transact("reset", () => {
                this.revert(path);
                for (const p of Array.from(this.#state.touched)) {
                    if (isAncestorOrSelf(path, p)) {
                        this.#state.touched.delete(p);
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
                const prev = new Set(this.#state.touched);
                this.#state.touched.clear();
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
                const prev = new Set(this.#state.overridden);
                this.#state.overridden.clear();
                this.#recordEntry(
                    "meta.overridden",
                    ROOT_DATA_PATH,
                    prev,
                    this.#state.overridden,
                    "reset",
                    false,
                );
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
            if (touched) {
                this.#state.touched.add(path);
            } else {
                this.#state.touched.delete(path);
            }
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
            const prev = this.#state.stash[key];
            if (
                Object.hasOwn(this.#state.stash, key) &&
                deepEqual(prev, value)
            ) {
                return;
            }
            this.#state.stash = { ...this.#state.stash, [key]: value };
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
            const next: Record<string, unknown> = {};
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
        const readArray = (): unknown[] => {
            const val = this.getValue(path);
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

        const ensureRows = (len: number): RowKey[] => {
            const existing = this.#state.rows[path];
            if (existing && existing.length === len) {
                return [...existing];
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
                assertNoUndefined(
                    item,
                    asDataPath(`${path}[${String(index)}]`),
                );
                this.origins.resolve(origin);
                let insertedKey!: RowKey;
                this.transact(origin, () => {
                    const arr = readArray();
                    const clamped = Math.max(0, Math.min(index, arr.length));
                    const nextArr = [...arr];
                    nextArr.splice(clamped, 0, item);

                    const prevKeys = ensureRows(arr.length);
                    insertedKey = this.#rowKeys.next();
                    const nextKeys = [...prevKeys];
                    nextKeys.splice(clamped, 0, insertedKey);

                    this.#commitArrayMutation(
                        path,
                        arr,
                        nextArr,
                        prevKeys,
                        nextKeys,
                        origin,
                    );
                });
                return insertedKey;
            },
            remove: (index: number, origin: WriteOrigin = "user"): void => {
                this.origins.resolve(origin);
                this.transact(origin, () => {
                    const arr = readArray();
                    if (index < 0 || index >= arr.length) {
                        return;
                    }
                    const nextArr = [...arr];
                    nextArr.splice(index, 1);

                    const prevKeys = ensureRows(arr.length);
                    const nextKeys = [...prevKeys];
                    nextKeys.splice(index, 1);

                    this.#commitArrayMutation(
                        path,
                        arr,
                        nextArr,
                        prevKeys,
                        nextKeys,
                        origin,
                    );
                });
            },
            move: (
                from: number,
                to: number,
                origin: WriteOrigin = "user",
            ): void => {
                this.origins.resolve(origin);
                this.transact(origin, () => {
                    const arr = readArray();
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

                    const prevKeys = ensureRows(arr.length);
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
                    );
                });
            },
            set: (
                index: number,
                item: unknown,
                origin: WriteOrigin = "user",
            ): void => {
                assertNoUndefined(
                    item,
                    asDataPath(`${path}[${String(index)}]`),
                );
                this.origins.resolve(origin);
                this.transact(origin, () => {
                    const arr = readArray();
                    if (index < 0 || index >= arr.length) {
                        throw new EngineDiagnosticError(
                            "E_UNKNOWN_PATH",
                            `Array index ${String(index)} out of bounds for '${path}' (length ${String(arr.length)}).`,
                            { path, index, length: arr.length },
                        );
                    }
                    const nextArr = [...arr];
                    nextArr[index] = item;
                    const keys = ensureRows(arr.length);
                    this.#commitArrayMutation(
                        path,
                        arr,
                        nextArr,
                        keys,
                        keys,
                        origin,
                    );
                });
            },
            replace: (
                items: readonly unknown[],
                origin: WriteOrigin = "user",
            ): readonly RowKey[] => {
                assertNoUndefined(items, path);
                this.origins.resolve(origin);
                let nextKeys!: readonly RowKey[];
                this.transact(origin, () => {
                    const arr = readArray();
                    const prevKeys = this.#state.rows[path] ?? [];
                    nextKeys = this.#rowKeys.allocate(items.length);
                    this.#commitArrayMutation(
                        path,
                        arr,
                        [...items],
                        prevKeys,
                        nextKeys,
                        origin,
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
        );
    }

    valueReadable(path: DataPath): Readable<unknown> {
        return this.select(path, () => this.getValue(path));
    }

    dirtyReadable(path: DataPath = ROOT_DATA_PATH): Readable<boolean> {
        return this.select(path, () => this.isDirty(path));
    }

    #materializeEnclosingArray(segments: readonly DataSegment[]): void {
        // If writing a descendant inside an array that currently lives only in loaded/default,
        // materialize the enclosing array into `current` first so array overrides stay atomic.
        for (let i = 0; i < segments.length; i++) {
            if (typeof segments[i] === "number") {
                const arraySegs = segments.slice(0, i);
                if (!hasAtPath(this.#state.currentLayer, arraySegs)) {
                    const arrayPath = formatDataPath(arraySegs);
                    const baseArr = this.getValue(arrayPath);
                    if (Array.isArray(baseArr)) {
                        this.#state.currentLayer = setAtPath(
                            this.#state.currentLayer,
                            arraySegs,
                            [...baseArr],
                        ) as Record<string, unknown>;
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
        this.#materializeEnclosingArray(segments);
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
    ): void {
        const segments = parseDataPath(path);
        this.#materializeEnclosingArray(segments);
        this.#state.currentLayer = setAtPath(
            this.#state.currentLayer,
            segments,
            nextArr,
        ) as Record<string, unknown>;

        this.#recordEntry(
            "values.current",
            path,
            prevArr,
            nextArr,
            origin,
            true,
        );
        this.#reconcileArrayRowsAfterMutation(
            path,
            prevKeys,
            nextKeys,
            nextArr,
            origin,
        );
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
        arrayPath: DataPath,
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
            return;
        }
        const prevCell = this.getValue(fullPath);
        const rowKey = this.#state.rows[arrayPath]?.[rowIndex];
        const baselineRowKeys = this.#state.baselineRows[arrayPath];
        const baselineIndex =
            rowKey && baselineRowKeys && !baselineRowKeys.unresolved
                ? baselineRowKeys.keys.indexOf(rowKey)
                : -1;

        let baselineFound = false;
        let baselineCell: unknown;
        if (baselineIndex >= 0) {
            const baselinePath = [
                ...arraySegments,
                baselineIndex,
                ...cellSegments,
            ];
            const resolved = resolveLayers(
                [
                    this.#state.acknowledged,
                    this.#state.computedBaseline,
                    this.#state.loadedLayer,
                    this.#state.defaultLayer,
                ],
                baselinePath,
            );
            baselineFound = resolved.present;
            baselineCell = resolved.value;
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
                return;
            }
            nextArr[rowIndex] = deleted.root;
        } else {
            return;
        }

        this.#state.currentLayer = setAtPath(
            this.#state.currentLayer,
            arraySegments,
            nextArr,
        ) as Record<string, unknown>;
        const baselinePrefix: DataPath | null =
            baselineIndex >= 0
                ? formatDataPath([
                      ...arraySegments,
                      baselineIndex,
                      ...cellSegments,
                  ])
                : null;
        this.#reconcileSubtreeRowsFromBaseline(
            fullPath,
            "reset",
            "current",
            baselinePrefix,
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
        this.#setOverriddenInternal(fullPath, false, "reset");
    }

    #revertRoot(): void {
        const prevCurrent = this.#state.currentLayer;
        if (Object.keys(prevCurrent).length > 0) {
            this.#state.currentLayer = {};
            this.#recordEntry(
                "values.current",
                ROOT_DATA_PATH,
                prevCurrent,
                this.#state.currentLayer,
                "reset",
                true,
            );
        }
        // Restore rows from baselineRows for all arrays in baseline.
        const prevRows = { ...this.#state.rows };
        const nextRows: Record<DataPath, readonly RowKey[]> = {} as Record<
            DataPath,
            readonly RowKey[]
        >;
        const resolved = this.getValue(ROOT_DATA_PATH);
        this.#restoreAllRowsFromBaseline(resolved, ROOT_DATA_PATH, nextRows);
        this.#state.rows = nextRows;
        if (!deepEqual(prevRows, nextRows)) {
            this.#recordEntry(
                "meta.rows",
                ROOT_DATA_PATH,
                prevRows,
                nextRows,
                "reset",
                false,
            );
        }
    }

    #restoreAllRowsFromBaseline(
        value: unknown,
        prefix: DataPath,
        out: Record<DataPath, readonly RowKey[]>,
    ): void {
        if (Array.isArray(value)) {
            const baseline = this.#state.baselineRows[prefix];
            out[prefix] =
                baseline &&
                !baseline.unresolved &&
                baseline.keys.length === value.length
                    ? [...baseline.keys]
                    : this.#rowKeys.allocate(value.length);
            for (let i = 0; i < value.length; i++) {
                this.#restoreAllRowsFromBaseline(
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
                this.#restoreAllRowsFromBaseline(value[key], child, out);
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

    #pruneBaselineRowsUnder(prefix: DataPath): void {
        const nextBaseline: Record<DataPath, BaselineRowKeys> = {} as Record<
            DataPath,
            BaselineRowKeys
        >;
        for (const key of Object.keys(this.#state.baselineRows) as DataPath[]) {
            if (!isAncestorOrSelf(prefix, key)) {
                nextBaseline[key] = this.#state.baselineRows[key]!;
            }
        }
        const resolvedBase = this.getBaselineValue(prefix);
        const baseArrays = new Map<DataPath, number>();
        this.#collectArrayPaths(resolvedBase, prefix, baseArrays);
        for (const [arrPath, len] of baseArrays) {
            const prev = this.#state.baselineRows[arrPath];
            nextBaseline[arrPath] =
                prev && !prev.unresolved && prev.keys.length === len
                    ? prev
                    : { keys: this.#rowKeys.allocate(len) };
        }
        this.#state.baselineRows = nextBaseline;
    }

    #reconcileSubtreeRowsFromBaseline(
        path: DataPath,
        origin: WriteOrigin,
        targetLayer: "current" | "loaded" | "default",
        baselinePrefix?: DataPath | null,
    ): void {
        const resolvedArrays = new Map<DataPath, number>();
        this.#collectArrayPaths(this.getValue(path), path, resolvedArrays);

        const prevRows = this.#state.rows;
        const nextRows: Record<DataPath, readonly RowKey[]> = { ...prevRows };
        let rowsChanged = false;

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
            const baseline =
                lookupPath !== undefined
                    ? this.#state.baselineRows[lookupPath]
                    : undefined;
            const restored =
                baseline && !baseline.unresolved && baseline.keys.length === len
                    ? [...baseline.keys]
                    : this.#rowKeys.allocate(len);
            if (!deepEqual(nextRows[arrPath], restored)) {
                nextRows[arrPath] = restored;
                rowsChanged = true;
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

        const baselineArrays = updateBaseline
            ? writtenArrays
            : new Map<DataPath, number>();

        const resolvedArrays = new Map<DataPath, number>();
        this.#collectArrayPaths(this.getValue(path), path, resolvedArrays);

        const prevRows = this.#state.rows;
        const nextRows: Record<DataPath, readonly RowKey[]> = { ...prevRows };
        let rowsChanged = false;

        // Prune any previously tracked array rows under `path` that are no longer arrays.
        for (const existingKey of Object.keys(prevRows) as DataPath[]) {
            if (
                isAncestorOrSelf(path, existingKey) &&
                !resolvedArrays.has(existingKey)
            ) {
                delete nextRows[existingKey];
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
                // Higher layer owns this array: keep active rows, only update baseline if applicable.
                const baseLen = baselineArrays.get(arrPath);
                if (baseLen !== undefined) {
                    const baseKeys = this.#rowKeys.allocate(baseLen);
                    this.#state.baselineRows = {
                        ...this.#state.baselineRows,
                        [arrPath]: { keys: baseKeys },
                    };
                }
                continue;
            }
            const freshKeys = this.#rowKeys.allocate(len);
            nextRows[arrPath] = freshKeys;
            rowsChanged = true;
            if (updateBaseline && baselineArrays.has(arrPath)) {
                this.#state.baselineRows = {
                    ...this.#state.baselineRows,
                    [arrPath]: { keys: [...freshKeys] },
                };
            }
        }

        // Update baselineRows for any written arrays that were completely shadowed (e.g. replaced by null in current).
        if (updateBaseline) {
            for (const [arrPath, baseLen] of baselineArrays) {
                if (!resolvedArrays.has(arrPath)) {
                    const baseKeys = this.#rowKeys.allocate(baseLen);
                    this.#state.baselineRows = {
                        ...this.#state.baselineRows,
                        [arrPath]: { keys: baseKeys },
                    };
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
        if (overridden) {
            this.#state.overridden.add(path);
        } else {
            this.#state.overridden.delete(path);
        }
        this.#recordEntry(
            "meta.overridden",
            path,
            had,
            overridden,
            origin,
            false,
        );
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
        tx.changedPaths.add(path);
        if (affectsDirty) {
            tx.dirtyCandidatePaths.add(path);
        }
        if (isRevisionSlice(slice)) {
            tx.revisionBumped = true;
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
            for (const existing of this.#state.dirty.getDirtyLeaves()) {
                if (
                    isAncestorOrSelf(candidate, existing) ||
                    isAncestorOrSelf(existing, candidate)
                ) {
                    leaves.add(existing);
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
        this.#state = tx.backup;
        this.#activeTx = null;
        this.#cachedSnapshot = null;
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
        }
        set.add(fn);
        return () => {
            const bucket = this.#pathListeners.get(path);
            if (bucket) {
                bucket.delete(fn);
                if (bucket.size === 0) {
                    this.#pathListeners.delete(path);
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
            // 3. Descendant path listeners when a container/root was replaced.
            if (this.#pathListeners.size > 0) {
                for (const [watched, bucket] of this.#pathListeners) {
                    if (
                        watched !== changed &&
                        isAncestorOrSelf(changed, watched)
                    ) {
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
