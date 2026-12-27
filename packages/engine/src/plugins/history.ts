import type { DataPath, Json, RowKey } from "@formgraph/schema";

import { EngineDiagnosticError } from "../diagnostic-error.js";
import { INTERNAL_ENGINE, type EngineInternals } from "../internal-bridge.js";
import { formatDataPath, parseDataPath } from "../layers.js";
import type { HistoryOriginPolicy, WriteOrigin } from "../origins.js";
import { definePlugin } from "../plugin-def.js";
import { trackRead, type Readable } from "../readable.js";

// ---------------------------------------------------------------------------
// Types (docs/design/03-state-model.md §6.2, 18-api-reference.md §5)
// ---------------------------------------------------------------------------

export interface HistoryOptions {
    /** Maximum number of undo entries to retain. Defaults to `100`. */
    readonly limit?: number;
    /**
     * Window in milliseconds during which consecutive single-path edits from
     * the same origin coalesce into one undo entry. Defaults to `300`.
     * Set to `0` to disable coalescing.
     */
    readonly coalesceMs?: number;
}

export interface HistoryApi {
    undo(): boolean;
    redo(): boolean;
    clear(): void;
    readonly canUndo: Readable<boolean>;
    readonly canRedo: Readable<boolean>;
}

export type HistoryMembers = {
    readonly history: HistoryApi;
};

interface LayerSnapshot {
    readonly currentLayer: Record<string, unknown>;
    readonly rows: Readonly<Record<DataPath, readonly RowKey[]>>;
    readonly stash: Readonly<Record<string, unknown>>;
}

interface HistoryEntry {
    readonly before: LayerSnapshot;
    after: LayerSnapshot;
    readonly paths: Set<DataPath>;
    readonly origin: WriteOrigin;
    timestamp: number;
}

// ---------------------------------------------------------------------------
// Helpers (ESNext / platform-agnostic cloning — no structuredClone)
// ---------------------------------------------------------------------------

function cloneValue<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => cloneValue(item)) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>)) {
        out[key] = cloneValue((value as Record<string, unknown>)[key]);
    }
    return out as T;
}

function captureLayers(internals: EngineInternals): LayerSnapshot {
    const snap = internals.store.snapshot();
    const rows: Record<DataPath, readonly RowKey[]> = {};
    for (const [k, v] of Object.entries(snap.meta.rows)) {
        rows[k as DataPath] = [...v];
    }
    return {
        currentLayer: cloneValue(snap.values.current) as Record<
            string,
            unknown
        >,
        rows,
        stash: cloneValue(snap.meta.stash) as Record<string, unknown>,
    };
}

function pathsOverlap(
    a: ReadonlySet<DataPath>,
    b: ReadonlySet<DataPath>,
): boolean {
    for (const pa of a) {
        for (const pb of b) {
            if (
                pa === pb ||
                pa === "" ||
                pb === "" ||
                pa.startsWith(`${pb}.`) ||
                pa.startsWith(`${pb}[`) ||
                pb.startsWith(`${pa}.`) ||
                pb.startsWith(`${pa}[`)
            ) {
                return true;
            }
        }
    }
    return false;
}

function createBooleanReadable(getValue: () => boolean): {
    readonly readable: Readable<boolean>;
    notify(): void;
} {
    const subs = new Set<() => void>();
    let last = getValue();
    const readable: Readable<boolean> = {
        get: () => {
            trackRead(readable);
            return getValue();
        },
        subscribe: (listener) => {
            subs.add(listener);
            return () => {
                subs.delete(listener);
            };
        },
    };
    return {
        readable,
        notify: () => {
            const next = getValue();
            if (next === last) return;
            last = next;
            for (const fn of Array.from(subs)) {
                fn();
            }
        },
    };
}

// ---------------------------------------------------------------------------
// Plugin factory
// ---------------------------------------------------------------------------

export const history = definePlugin<
    "history",
    HistoryOptions | void,
    HistoryMembers,
    Record<never, never>,
    true
>("history", {
    privileged: true,
    setup(ctx, opts) {
        const internals = (
            ctx.engine as unknown as {
                readonly [INTERNAL_ENGINE]: EngineInternals;
            }
        )[INTERNAL_ENGINE];

        const limit =
            typeof opts?.limit === "number" &&
            Number.isInteger(opts.limit) &&
            opts.limit > 0
                ? opts.limit
                : 100;
        const coalesceMs =
            typeof opts?.coalesceMs === "number" &&
            Number.isFinite(opts.coalesceMs) &&
            opts.coalesceMs >= 0
                ? opts.coalesceMs
                : 300;

        ctx.origins.register("history", {
            targetLayer: "current",
            triggersEffects: false,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: false,
            emitsValueEvent: true,
            clearsDirty: false,
            updatesBaseline: false,
            invalidate: false,
            history: "skip",
        });

        const undoStack: HistoryEntry[] = [];
        const redoStack: HistoryEntry[] = [];
        let currentState: LayerSnapshot = captureLayers(internals);

        const canUndoSignal = createBooleanReadable(() => undoStack.length > 0);
        const canRedoSignal = createBooleanReadable(() => redoStack.length > 0);
        let lastRootRecorded = false;
        let coalescingOpen = false;

        const notifyFlags = (): void => {
            canUndoSignal.notify();
            canRedoSignal.notify();
        };

        const clearStacks = (): void => {
            lastRootRecorded = false;
            coalescingOpen = false;
            if (undoStack.length === 0 && redoStack.length === 0) return;
            undoStack.length = 0;
            redoStack.length = 0;
            notifyFlags();
        };

        // Dynamic-group grafts clear both history stacks (03 §6.2) without
        // activating the inspection probe fast-path flag.
        const detachGraft = internals.onDynamicGroupGraft(() => {
            clearStacks();
            currentState = captureLayers(internals);
        });
        ctx.onDispose(detachGraft);

        ctx.use({
            onAfterCommit(entries, origin) {
                const policy: HistoryOriginPolicy =
                    internals.store.origins.resolve(origin).history ?? "skip";

                const changedPaths = new Set<DataPath>();
                let touchesTrackedLayer = false;
                let touchesExternalLayer = false;
                for (const entry of entries) {
                    if (
                        entry.slice === "values.current" ||
                        entry.slice === "meta.rows" ||
                        entry.slice === "meta.stash"
                    ) {
                        touchesTrackedLayer = true;
                        changedPaths.add(entry.path);
                    } else if (
                        entry.slice === "values.loaded" ||
                        entry.slice === "values.default" ||
                        entry.slice === "meta.conflict"
                    ) {
                        touchesExternalLayer = true;
                        changedPaths.add(entry.path);
                    }
                }

                if (
                    policy === "clear" &&
                    (touchesTrackedLayer || touchesExternalLayer)
                ) {
                    currentState = captureLayers(internals);
                    clearStacks();
                    return;
                }

                if (
                    policy === "clear-overlap" &&
                    (touchesTrackedLayer || touchesExternalLayer)
                ) {
                    let overlaps = false;
                    for (const entry of undoStack) {
                        if (pathsOverlap(entry.paths, changedPaths)) {
                            overlaps = true;
                            break;
                        }
                    }
                    if (!overlaps) {
                        for (const entry of redoStack) {
                            if (pathsOverlap(entry.paths, changedPaths)) {
                                overlaps = true;
                                break;
                            }
                        }
                    }
                    currentState = captureLayers(internals);
                    lastRootRecorded = false;
                    coalescingOpen = false;
                    if (overlaps) {
                        clearStacks();
                    }
                    return;
                }

                if (!touchesTrackedLayer) return;

                const nextState = captureLayers(internals);

                if (policy === "skip") {
                    currentState = nextState;
                    lastRootRecorded = false;
                    coalescingOpen = false;
                    return;
                }

                if (policy === "merge") {
                    const top = undoStack[undoStack.length - 1];
                    if (lastRootRecorded && top) {
                        top.after = nextState;
                        for (const p of changedPaths) {
                            top.paths.add(p);
                        }
                    }
                    currentState = nextState;
                    return;
                }

                // policy === "record"
                const now = internals.now();
                const top = undoStack[undoStack.length - 1];
                let sameSinglePath = false;
                if (
                    coalesceMs > 0 &&
                    coalescingOpen &&
                    top !== undefined &&
                    top.origin === origin &&
                    top.paths.size === 1 &&
                    changedPaths.size === 1 &&
                    now - top.timestamp <= coalesceMs
                ) {
                    const topPath = top.paths.values().next().value;
                    const changedPath = changedPaths.values().next().value;
                    sameSinglePath =
                        topPath !== undefined &&
                        topPath !== "" &&
                        topPath === changedPath;
                }

                if (sameSinglePath && top) {
                    top.after = nextState;
                    top.timestamp = now;
                } else {
                    undoStack.push({
                        before: currentState,
                        after: nextState,
                        paths: new Set(changedPaths),
                        origin,
                        timestamp: now,
                    });
                    if (undoStack.length > limit) {
                        undoStack.splice(0, undoStack.length - limit);
                    }
                }
                redoStack.length = 0;
                lastRootRecorded = true;
                coalescingOpen = true;
                currentState = nextState;
                notifyFlags();
            },
        });

        const readAtPath = (
            root: Record<string, unknown>,
            dp: DataPath,
        ): { readonly exists: boolean; readonly value: unknown } => {
            const segs = parseDataPath(dp);
            let cur: unknown = root;
            for (const seg of segs) {
                if (
                    cur === null ||
                    cur === undefined ||
                    typeof cur !== "object"
                ) {
                    return { exists: false, value: undefined };
                }
                if (typeof seg === "number") {
                    if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                        return { exists: false, value: undefined };
                    }
                    cur = cur[seg];
                } else {
                    if (
                        Array.isArray(cur) ||
                        !Object.prototype.hasOwnProperty.call(cur, seg)
                    ) {
                        return { exists: false, value: undefined };
                    }
                    cur = (cur as Record<string, unknown>)[seg];
                }
            }
            return { exists: true, value: cur };
        };

        const writeAtPath = (
            root: Record<string, unknown>,
            dp: DataPath,
            val: unknown,
        ): void => {
            const segs = parseDataPath(dp);
            if (segs.length === 0) return;
            let cur: unknown = root;
            for (let i = 0; i < segs.length - 1; i++) {
                const seg = segs[i]!;
                const nextSeg = segs[i + 1]!;
                if (typeof seg === "number") {
                    if (!Array.isArray(cur)) return;
                    if (
                        cur[seg] === null ||
                        cur[seg] === undefined ||
                        typeof cur[seg] !== "object"
                    ) {
                        cur[seg] = typeof nextSeg === "number" ? [] : {};
                    }
                    cur = cur[seg];
                } else {
                    const rec = cur as Record<string, unknown>;
                    if (
                        rec[seg] === null ||
                        rec[seg] === undefined ||
                        typeof rec[seg] !== "object"
                    ) {
                        rec[seg] = typeof nextSeg === "number" ? [] : {};
                    }
                    cur = rec[seg];
                }
            }
            const last = segs[segs.length - 1]!;
            if (typeof last === "number") {
                if (Array.isArray(cur)) cur[last] = cloneValue(val);
            } else if (cur && typeof cur === "object") {
                (cur as Record<string, unknown>)[last] = cloneValue(val);
            }
        };

        const deleteAtPath = (
            root: Record<string, unknown>,
            dp: DataPath,
            targetRoot: Record<string, unknown>,
        ): void => {
            const segs = parseDataPath(dp);
            if (segs.length === 0) return;
            const parents: {
                container: Record<string, unknown>;
                key: string;
                prefix: DataPath;
            }[] = [];
            let cur: unknown = root;
            for (let i = 0; i < segs.length - 1; i++) {
                const seg = segs[i]!;
                if (
                    cur === null ||
                    cur === undefined ||
                    typeof cur !== "object"
                ) {
                    return;
                }
                if (typeof seg === "string" && !Array.isArray(cur)) {
                    parents.push({
                        container: cur as Record<string, unknown>,
                        key: seg,
                        prefix: formatDataPath(segs.slice(0, i + 1)),
                    });
                }
                cur =
                    typeof seg === "number"
                        ? Array.isArray(cur)
                            ? cur[seg]
                            : undefined
                        : (cur as Record<string, unknown>)[seg];
            }
            const last = segs[segs.length - 1]!;
            if (typeof last === "number") {
                if (Array.isArray(cur) && last >= 0 && last < cur.length) {
                    cur.splice(last, 1);
                }
            } else if (cur && typeof cur === "object" && !Array.isArray(cur)) {
                delete (cur as Record<string, unknown>)[last];
            }
            for (let i = parents.length - 1; i >= 0; i--) {
                const { container, key, prefix } = parents[i]!;
                const child = container[key];
                if (
                    child &&
                    typeof child === "object" &&
                    !Array.isArray(child) &&
                    Object.keys(child).length === 0 &&
                    !readAtPath(targetRoot, prefix).exists
                ) {
                    delete container[key];
                } else {
                    break;
                }
            }
        };

        const sameRowKeys = (
            a: readonly RowKey[] | undefined,
            b: readonly RowKey[] | undefined,
        ): boolean => {
            if (a === b) return true;
            if (!a || !b || a.length !== b.length) return false;
            for (let i = 0; i < a.length; i++) {
                if (a[i] !== b[i]) return false;
            }
            return true;
        };

        const mergeTargetWithLive = (
            target: LayerSnapshot,
            entryPaths: ReadonlySet<DataPath>,
        ): LayerSnapshot => {
            const live = captureLayers(internals);
            if (entryPaths.size === 0 || entryPaths.has("" as DataPath)) {
                return {
                    currentLayer: cloneValue(target.currentLayer),
                    rows: cloneValue(target.rows),
                    stash: cloneValue(target.stash),
                };
            }
            const liveStoreSnap = internals.store.snapshot();
            const isOrHasArray = (dp: DataPath): boolean => {
                const prefixDot = `${dp}.`;
                const prefixBr = `${dp}[`;
                for (const k of Object.keys(live.rows)) {
                    if (
                        k === dp ||
                        k.startsWith(prefixDot) ||
                        k.startsWith(prefixBr)
                    ) {
                        return true;
                    }
                }
                for (const k of Object.keys(target.rows)) {
                    if (
                        k === dp ||
                        k.startsWith(prefixDot) ||
                        k.startsWith(prefixBr)
                    ) {
                        return true;
                    }
                }
                return false;
            };
            const effectivePaths = new Set<DataPath>();
            const cellPaths = new Map<DataPath, DataPath>();
            for (const p of entryPaths) {
                const segs = parseDataPath(p);
                const firstNum = segs.findIndex((s) => typeof s === "number");
                if (firstNum === 0) {
                    return {
                        currentLayer: cloneValue(target.currentLayer),
                        rows: cloneValue(target.rows),
                        stash: cloneValue(target.stash),
                    };
                }
                if (firstNum > 0) {
                    const arrRoot = formatDataPath(segs.slice(0, firstNum));
                    let canReplayCell = !isOrHasArray(p);
                    if (canReplayCell) {
                        for (let i = 1; i < segs.length; i++) {
                            const anc = formatDataPath(segs.slice(0, i));
                            if (entryPaths.has(anc)) {
                                canReplayCell = false;
                                break;
                            }
                            if (
                                typeof segs[i] === "number" &&
                                !sameRowKeys(live.rows[anc], target.rows[anc])
                            ) {
                                canReplayCell = false;
                                break;
                            }
                        }
                    }
                    // Replay only the affected cell when all enclosing array
                    // topologies are unchanged and `p` is not itself an array
                    // or ancestor of an array, preserving unrelated cells.
                    if (canReplayCell) {
                        cellPaths.set(p, arrRoot);
                    } else {
                        effectivePaths.add(arrRoot);
                    }
                } else {
                    effectivePaths.add(p);
                }
            }
            const overlapsEntry = (dp: string): boolean =>
                pathsOverlap(effectivePaths, new Set([dp as DataPath]));

            const mergedCurrent = cloneValue(live.currentLayer);
            for (const p of effectivePaths) {
                const targetVal = readAtPath(target.currentLayer, p);
                if (targetVal.exists) {
                    writeAtPath(mergedCurrent, p, targetVal.value);
                } else {
                    deleteAtPath(mergedCurrent, p, target.currentLayer);
                }
            }
            for (const [cellPath, arrRoot] of cellPaths) {
                if (overlapsEntry(arrRoot)) continue;
                const targetVal = readAtPath(target.currentLayer, cellPath);
                const hasLiveArr = readAtPath(mergedCurrent, arrRoot).exists;
                if (targetVal.exists) {
                    if (!hasLiveArr) {
                        const liveArr = internals.store.getValue(arrRoot);
                        if (liveArr !== undefined) {
                            writeAtPath(
                                mergedCurrent,
                                arrRoot,
                                cloneValue(liveArr),
                            );
                        }
                    }
                    writeAtPath(mergedCurrent, cellPath, targetVal.value);
                } else if (hasLiveArr) {
                    const loadedVal = readAtPath(
                        liveStoreSnap.values.loaded,
                        cellPath,
                    );
                    const defVal = loadedVal.exists
                        ? loadedVal
                        : readAtPath(liveStoreSnap.values.default, cellPath);
                    if (defVal.exists) {
                        writeAtPath(mergedCurrent, cellPath, defVal.value);
                    } else {
                        const cellSegs = parseDataPath(cellPath);
                        if (
                            cellSegs.length > 0 &&
                            typeof cellSegs[cellSegs.length - 1] === "string"
                        ) {
                            deleteAtPath(
                                mergedCurrent,
                                cellPath,
                                target.currentLayer,
                            );
                        }
                    }
                }
            }

            const mergedRows: Record<DataPath, readonly RowKey[]> = {};
            for (const [k, v] of Object.entries(live.rows)) {
                if (!overlapsEntry(k)) {
                    mergedRows[k as DataPath] = [...v];
                }
            }
            for (const [k, v] of Object.entries(target.rows)) {
                if (overlapsEntry(k)) {
                    mergedRows[k as DataPath] = [...v];
                }
            }

            const mergedStash: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(live.stash)) {
                if (!overlapsEntry(k)) {
                    mergedStash[k] = cloneValue(v);
                }
            }
            for (const [k, v] of Object.entries(target.stash)) {
                if (overlapsEntry(k)) {
                    mergedStash[k] = cloneValue(v);
                }
            }

            return {
                currentLayer: mergedCurrent,
                rows: mergedRows,
                stash: mergedStash,
            };
        };

        let replayPending = false;

        const api: HistoryApi = {
            undo(): boolean {
                if (internals.isDisposed()) return false;
                if (internals.isSubmitting()) {
                    throw new EngineDiagnosticError(
                        "E_SUBMIT_BUSY",
                        "Cannot undo while a submission is in progress.",
                    );
                }
                if (replayPending) return false;
                const entry = undoStack[undoStack.length - 1];
                if (!entry) return false;
                const merged = mergeTargetWithLive(entry.before, entry.paths);
                replayPending = true;
                let committed: boolean;
                try {
                    committed = internals.store.applyHistorySnapshot(
                        merged,
                        "history",
                        () => {
                            if (undoStack[undoStack.length - 1] === entry) {
                                undoStack.pop();
                                redoStack.push(entry);
                            }
                            currentState = merged;
                            lastRootRecorded = false;
                            coalescingOpen = false;
                        },
                        () => {
                            replayPending = false;
                        },
                    );
                } catch (err) {
                    replayPending = false;
                    throw err;
                }
                if (!committed) return false;
                internals.reconcileAfterRestore();
                notifyFlags();
                return true;
            },
            redo(): boolean {
                if (internals.isDisposed()) return false;
                if (internals.isSubmitting()) {
                    throw new EngineDiagnosticError(
                        "E_SUBMIT_BUSY",
                        "Cannot redo while a submission is in progress.",
                    );
                }
                if (replayPending) return false;
                const entry = redoStack[redoStack.length - 1];
                if (!entry) return false;
                const merged = mergeTargetWithLive(entry.after, entry.paths);
                replayPending = true;
                let committed: boolean;
                try {
                    committed = internals.store.applyHistorySnapshot(
                        merged,
                        "history",
                        () => {
                            if (redoStack[redoStack.length - 1] === entry) {
                                redoStack.pop();
                                undoStack.push(entry);
                            }
                            currentState = merged;
                            lastRootRecorded = false;
                            coalescingOpen = false;
                        },
                        () => {
                            replayPending = false;
                        },
                    );
                } catch (err) {
                    replayPending = false;
                    throw err;
                }
                if (!committed) return false;
                internals.reconcileAfterRestore();
                notifyFlags();
                return true;
            },
            clear(): void {
                clearStacks();
            },
            canUndo: canUndoSignal.readable,
            canRedo: canRedoSignal.readable,
        };

        return {
            methods: { history: api },
        };
    },
});

export type { Json };
