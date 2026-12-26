import type { DataPath, Json, RowKey } from "@formgraph/schema";

import { INTERNAL_ENGINE, type EngineInternals } from "../internal-bridge.js";
import { EngineDiagnosticError } from "../origins.js";
import type { HistoryOriginPolicy, WriteOrigin } from "../origins.js";
import { definePlugin, type PluginFactory } from "../plugins.js";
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
// Helpers (ES2020 / Hermes-safe cloning — no structuredClone)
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

export const history: PluginFactory<
    "history",
    HistoryOptions | void,
    HistoryMembers,
    Record<never, never>,
    HistoryMembers
> = definePlugin<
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

        const notifyFlags = (): void => {
            canUndoSignal.notify();
            canRedoSignal.notify();
        };

        const clearStacks = (): void => {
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
                    if (overlaps) {
                        clearStacks();
                    }
                    return;
                }

                if (!touchesTrackedLayer) return;

                const nextState = captureLayers(internals);

                if (policy === "skip") {
                    currentState = nextState;
                    return;
                }

                if (policy === "merge") {
                    const top = undoStack[undoStack.length - 1];
                    if (top) {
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
                currentState = nextState;
                notifyFlags();
            },
        });

        const mergeRowsWithLive = (
            target: LayerSnapshot,
            entryPaths: ReadonlySet<DataPath>,
        ): LayerSnapshot => {
            const liveRows = internals.store.snapshot().meta.rows;
            const mergedRows: Record<DataPath, readonly RowKey[]> = {};
            const overlapsEntry = (dp: string): boolean =>
                pathsOverlap(entryPaths, new Set([dp as DataPath]));
            for (const [k, v] of Object.entries(liveRows)) {
                if (!overlapsEntry(k)) {
                    mergedRows[k as DataPath] = [...v];
                }
            }
            for (const [k, v] of Object.entries(target.rows)) {
                if (overlapsEntry(k)) {
                    mergedRows[k as DataPath] = [...v];
                }
            }
            return {
                ...target,
                rows: mergedRows,
            };
        };

        const api: HistoryApi = {
            undo(): boolean {
                if (internals.isDisposed()) return false;
                if (internals.isSubmitting()) {
                    throw new EngineDiagnosticError(
                        "E_SUBMIT_BUSY",
                        "Cannot undo while a submission is in progress.",
                    );
                }
                const entry = undoStack.pop();
                if (!entry) return false;
                redoStack.push(entry);
                const merged = mergeRowsWithLive(entry.before, entry.paths);
                currentState = merged;
                internals.store.applyHistorySnapshot(merged, "history");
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
                const entry = redoStack.pop();
                if (!entry) return false;
                undoStack.push(entry);
                const merged = mergeRowsWithLive(entry.after, entry.paths);
                currentState = merged;
                internals.store.applyHistorySnapshot(merged, "history");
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
