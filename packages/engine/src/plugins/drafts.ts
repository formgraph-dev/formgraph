import {
    asDataPath,
    type DataPath,
    type Json,
    type RowKey,
} from "@formgraph/schema";

import type { BaselineRowKeys } from "../arrays.js";
import { INTERNAL_ENGINE, type EngineInternals } from "../internal-bridge.js";
import { EngineDiagnosticError } from "../origins.js";
import { definePlugin, type PluginFactory } from "../plugins.js";
import type { Conflict } from "../serialization.js";

// ---------------------------------------------------------------------------
// Types (docs/design/09-loading-and-submission.md §8, 18-api-reference.md §5)
// ---------------------------------------------------------------------------

export interface Snapshot {
    readonly formId: string;
    readonly version: string;
    readonly contractHash: string;
    readonly revision: number;
    readonly takenAt: number;
    readonly current: Record<string, Json>;
    readonly rows: Readonly<Record<DataPath, readonly RowKey[]>>;
    readonly baselineRows: Readonly<Record<DataPath, BaselineRowKeys>>;
    readonly base: Record<string, Json>;
    readonly unsent: readonly DataPath[];
    readonly optionDeps: Readonly<Record<DataPath, Json>>;
    readonly stash: Readonly<Record<string, unknown>>;
    readonly touched: readonly DataPath[];
}

export interface RestoreOptions {
    /**
     * Policy when live baseline values diverged from `snapshot.base`.
     * Defaults to `"conflict"`.
     */
    readonly onStale?: "conflict" | "keep-draft" | "drop";
}

export interface RestoreResult {
    readonly restored: boolean;
    readonly stale: boolean;
    readonly droppedPaths: readonly DataPath[];
    readonly conflicts: readonly DataPath[];
}

export type DraftsMembers = {
    snapshot(): Snapshot;
    restore(snapshot: Snapshot, opts?: RestoreOptions): Promise<RestoreResult>;
};

// ---------------------------------------------------------------------------
// Helpers (ES2020 / Hermes-safe)
// ---------------------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

function cloneJson<T>(value: T): T {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
        return value.map((item) => cloneJson(item)) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>)) {
        out[k] = cloneJson((value as Record<string, unknown>)[k]);
    }
    return out as T;
}

function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (
        a === null ||
        b === null ||
        typeof a !== "object" ||
        typeof b !== "object"
    ) {
        return false;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
            return false;
        }
        for (let i = 0; i < a.length; i++) {
            if (!deepEqual(a[i], b[i])) return false;
        }
        return true;
    }
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
        if (
            !Object.hasOwn(b as Record<string, unknown>, k) ||
            !deepEqual(
                (a as Record<string, unknown>)[k],
                (b as Record<string, unknown>)[k],
            )
        ) {
            return false;
        }
    }
    return true;
}

function collectLeafEntries(
    obj: unknown,
    prefix: string,
    out: Array<{ readonly path: DataPath; readonly value: Json }>,
): void {
    if (obj === null || typeof obj !== "object") {
        if (prefix !== "") {
            out.push({ path: asDataPath(prefix), value: obj as Json });
        }
        return;
    }
    if (Array.isArray(obj)) {
        if (prefix !== "") {
            out.push({ path: asDataPath(prefix), value: obj as Json });
        }
        return;
    }
    const entries = Object.entries(obj as Record<string, unknown>);
    if (entries.length === 0 && prefix !== "") {
        return;
    }
    for (const [key, val] of entries) {
        const next = prefix === "" ? key : `${prefix}.${key}`;
        if (isPlainObject(val)) {
            collectLeafEntries(val, next, out);
        } else {
            out.push({ path: asDataPath(next), value: val as Json });
        }
    }
}

function parseSegments(path: string): Array<string | number> {
    const out: Array<string | number> = [];
    let i = 0;
    while (i < path.length) {
        if (path[i] === ".") {
            i++;
            continue;
        }
        if (path[i] === "[") {
            const end = path.indexOf("]", i);
            if (end === -1) break;
            out.push(Number(path.slice(i + 1, end)));
            i = end + 1;
            continue;
        }
        let end = i;
        while (end < path.length && path[end] !== "." && path[end] !== "[") {
            end++;
        }
        out.push(path.slice(i, end));
        i = end;
    }
    return out;
}

function setAtNested(
    root: Record<string, unknown>,
    path: DataPath,
    value: Json,
): void {
    const segs = parseSegments(path);
    if (segs.length === 0) return;
    let cur: unknown = root;
    for (let i = 0; i < segs.length - 1; i++) {
        const seg = segs[i]!;
        const nextSeg = segs[i + 1]!;
        const container = cur as Record<string | number, unknown>;
        if (container[seg] === undefined || container[seg] === null) {
            container[seg] = typeof nextSeg === "number" ? [] : {};
        }
        cur = container[seg];
    }
    const last = segs[segs.length - 1]!;
    (cur as Record<string | number, unknown>)[last] = cloneJson(value);
}

function deleteAtNested(root: Record<string, unknown>, path: DataPath): void {
    const segs = parseSegments(path);
    if (segs.length === 0) return;
    let cur: unknown = root;
    for (let i = 0; i < segs.length - 1; i++) {
        const seg = segs[i]!;
        if (cur === null || typeof cur !== "object") return;
        cur = (cur as Record<string | number, unknown>)[seg];
    }
    if (cur === null || typeof cur !== "object") return;
    const last = segs[segs.length - 1]!;
    if (Array.isArray(cur) && typeof last === "number") {
        // Leave array structure intact; only delete object keys.
        return;
    }
    delete (cur as Record<string, unknown>)[String(last)];
}

function getAtNested(root: unknown, path: DataPath): unknown {
    const segs = parseSegments(path);
    let cur: unknown = root;
    for (const seg of segs) {
        if (cur === null || typeof cur !== "object") return undefined;
        cur = (cur as Record<string | number, unknown>)[seg];
    }
    return cur;
}

function isStringArray(v: unknown): v is readonly string[] {
    return Array.isArray(v) && v.every((item) => typeof item === "string");
}

function isValidSnapshotShape(v: unknown): v is Snapshot {
    if (!isPlainObject(v)) return false;
    if (
        typeof v.formId !== "string" ||
        typeof v.version !== "string" ||
        typeof v.contractHash !== "string" ||
        typeof v.revision !== "number" ||
        typeof v.takenAt !== "number" ||
        !isPlainObject(v.current) ||
        !isPlainObject(v.rows) ||
        !isPlainObject(v.baselineRows) ||
        !isPlainObject(v.base) ||
        !isStringArray(v.unsent) ||
        !isPlainObject(v.optionDeps) ||
        !isPlainObject(v.stash) ||
        !isStringArray(v.touched)
    ) {
        return false;
    }
    for (const rowKeys of Object.values(v.rows)) {
        if (!isStringArray(rowKeys)) return false;
    }
    for (const baseEntry of Object.values(v.baselineRows)) {
        if (
            !isPlainObject(baseEntry) ||
            !isStringArray(baseEntry.keys) ||
            (baseEntry.unresolved !== undefined &&
                typeof baseEntry.unresolved !== "boolean")
        ) {
            return false;
        }
    }
    return true;
}

// ---------------------------------------------------------------------------
// Plugin factory
// ---------------------------------------------------------------------------

export const drafts: PluginFactory<
    "drafts",
    void,
    DraftsMembers,
    Record<never, never>,
    DraftsMembers
> = definePlugin<"drafts", void, DraftsMembers, Record<never, never>, true>(
    "drafts",
    {
        privileged: true,
        setup(ctx) {
            const internals = (
                ctx.engine as unknown as {
                    readonly [INTERNAL_ENGINE]: EngineInternals;
                }
            )[INTERNAL_ENGINE];

            ctx.origins.register("restore", {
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
                history: "clear",
            });

            const takeSnapshot = (): Snapshot => {
                const snap = internals.store.snapshot();
                const current = cloneJson(snap.values.current) as Record<
                    string,
                    Json
                >;
                const allPaths = internals.getAllConcreteDataPaths();

                // Filter field values through fieldType.toSnapshot (09 §8.1).
                for (const dp of allPaths) {
                    const node = internals.getEffectiveNodeForDataPath(dp);
                    if (!node || node.kind !== "field" || !node.fieldType) {
                        continue;
                    }
                    const ft = internals.fieldTypes.get(node.fieldType);
                    if (!ft?.toSnapshot) continue;
                    const curVal = getAtNested(current, dp);
                    if (curVal === undefined) continue;
                    const filtered = ft.toSnapshot(curVal);
                    if (filtered === undefined) {
                        deleteAtNested(current as Record<string, unknown>, dp);
                        internals.emitDiagnostic({
                            code: "W_SNAPSHOT_ASSET_DROPPED",
                            phase: "runtime",
                            location: { pointer: `/${dp}`, schemaPath: dp },
                            message: `Non-serializable asset value at '${dp}' was omitted from draft snapshot.`,
                        });
                    } else if (!deepEqual(filtered, curVal)) {
                        setAtNested(
                            current as Record<string, unknown>,
                            dp,
                            filtered,
                        );
                        internals.emitDiagnostic({
                            code: "W_SNAPSHOT_ASSET_DROPPED",
                            phase: "runtime",
                            location: { pointer: `/${dp}`, schemaPath: dp },
                            message: `One or more non-ready asset items at '${dp}' were omitted from draft snapshot.`,
                        });
                    }
                }

                const base: Record<string, Json> = {};
                const unsent: DataPath[] = [];
                for (const dp of allPaths) {
                    const node = internals.getEffectiveNodeForDataPath(dp);
                    if (!node) continue;
                    if (node.kind === "array" && !dp.includes("[")) {
                        const bv = internals.store.getBaselineValue(dp);
                        if (bv !== undefined) {
                            setAtNested(
                                base as Record<string, unknown>,
                                dp,
                                cloneJson(bv as Json),
                            );
                        }
                        if (internals.store.isDirty(dp)) {
                            unsent.push(dp);
                        }
                        continue;
                    }
                    if (node.kind !== "field") continue;
                    if (!dp.includes("[")) {
                        const bv = internals.store.getBaselineValue(dp);
                        if (bv !== undefined) {
                            setAtNested(
                                base as Record<string, unknown>,
                                dp,
                                cloneJson(bv as Json),
                            );
                        }
                    }
                    if (internals.store.isDirty(dp)) {
                        unsent.push(dp);
                    }
                }

                const rows: Record<DataPath, readonly RowKey[]> = {};
                for (const [k, v] of Object.entries(snap.meta.rows)) {
                    rows[k as DataPath] = [...v];
                }

                const baselineRows: Record<DataPath, BaselineRowKeys> = {};
                for (const [k, v] of Object.entries(snap.meta.baselineRows)) {
                    baselineRows[k as DataPath] = {
                        keys: [...v.keys],
                        ...(v.unresolved ? { unresolved: true } : {}),
                    };
                }

                return {
                    formId: internals.formId,
                    version: internals.version,
                    contractHash: internals.contractHash,
                    revision: snap.revision,
                    takenAt: internals.now(),
                    current,
                    rows,
                    baselineRows,
                    base,
                    unsent,
                    optionDeps: cloneJson(internals.getOptionDeps()),
                    stash: cloneJson(snap.meta.stash) as Record<
                        string,
                        unknown
                    >,
                    touched: Array.from(snap.meta.touched),
                };
            };

            const restoreSnapshot = async (
                snapshot: Snapshot,
                opts?: RestoreOptions,
            ): Promise<RestoreResult> => {
                await ctx.engine.ready;

                if (internals.isSubmitting()) {
                    throw new EngineDiagnosticError(
                        "E_RESTORE_BUSY",
                        "Cannot restore a draft snapshot while submission is in progress.",
                    );
                }

                if (!isValidSnapshotShape(snapshot)) {
                    throw new EngineDiagnosticError(
                        "E_SNAPSHOT_INVALID",
                        "Draft snapshot is malformed or missing required fields.",
                    );
                }

                if (
                    snapshot.formId !== internals.formId ||
                    snapshot.version !== internals.version
                ) {
                    throw new EngineDiagnosticError(
                        "E_SNAPSHOT_MISMATCH",
                        `Draft snapshot (${snapshot.formId}@${snapshot.version}) does not match engine schema (${internals.formId}@${internals.version}).`,
                        {
                            expectedFormId: internals.formId,
                            expectedVersion: internals.version,
                            actualFormId: snapshot.formId,
                            actualVersion: snapshot.version,
                        },
                    );
                }

                const onStale = opts?.onStale ?? "conflict";
                if (internals.isDisposed()) {
                    return {
                        restored: false,
                        stale: false,
                        conflicts: [],
                        droppedPaths: [],
                    };
                }
                const nextCurrent = cloneJson(snapshot.current) as Record<
                    string,
                    unknown
                >;
                const droppedPaths: DataPath[] = [];
                const droppedDraftPaths = new Set<DataPath>();
                const conflictPaths: DataPath[] = [];
                const nextConflicts: Record<DataPath, Conflict> = {};

                let stale = snapshot.contractHash !== internals.contractHash;

                const leafEntries: Array<{
                    readonly path: DataPath;
                    readonly value: Json;
                }> = [];
                collectLeafEntries(nextCurrent, "", leafEntries);

                for (const entry of leafEntries) {
                    const node = internals.getEffectiveNodeForDataPath(
                        entry.path,
                    );
                    if (!node || !node.isDataNode) {
                        deleteAtNested(nextCurrent, entry.path);
                        droppedPaths.push(entry.path);
                        droppedDraftPaths.add(entry.path);
                        internals.emitDiagnostic({
                            code: "W_SNAPSHOT_PATH_DROPPED",
                            phase: "runtime",
                            location: {
                                pointer: `/${entry.path}`,
                                schemaPath: entry.path,
                            },
                            message: `Draft snapshot path '${entry.path}' does not exist in the current schema and was dropped.`,
                        });
                        continue;
                    }

                    const snapBase = getAtNested(snapshot.base, entry.path);
                    const liveBase = internals.store.getBaselineValue(
                        entry.path,
                    );
                    const baselineDiverged = !deepEqual(snapBase, liveBase);
                    if (baselineDiverged) {
                        stale = true;
                        if (
                            !deepEqual(entry.value, liveBase) &&
                            onStale === "conflict"
                        ) {
                            nextConflicts[entry.path] = {
                                path: entry.path,
                                base: (snapBase ?? null) as Json,
                                local: entry.value,
                                external: (liveBase ?? null) as Json,
                            };
                            conflictPaths.push(entry.path);
                        } else if (onStale === "drop") {
                            // In `drop` mode, drop stale draft values so live baseline wins.
                            deleteAtNested(nextCurrent, entry.path);
                            droppedDraftPaths.add(entry.path);
                        }
                    }
                }

                // Preserve live rows for unmodified/dropped arrays, and only apply
                // draft row keys for array paths actually restored into `nextCurrent`.
                const liveSnap = internals.store.snapshot();
                const restoredArrayPaths = new Set<string>();
                for (const entry of leafEntries) {
                    if (
                        !droppedDraftPaths.has(entry.path) &&
                        Array.isArray(entry.value)
                    ) {
                        restoredArrayPaths.add(entry.path);
                    }
                }
                const isUnderRestoredArray = (dp: string): boolean => {
                    for (const ap of restoredArrayPaths) {
                        if (
                            dp === ap ||
                            dp.startsWith(`${ap}[`) ||
                            dp.startsWith(`${ap}.`)
                        ) {
                            return true;
                        }
                    }
                    return false;
                };

                const nextRows: Record<DataPath, readonly RowKey[]> = {};
                for (const [k, v] of Object.entries(liveSnap.meta.rows)) {
                    if (!isUnderRestoredArray(k)) {
                        nextRows[k as DataPath] = [...v];
                    }
                }
                for (const [k, v] of Object.entries(snapshot.rows)) {
                    if (!isUnderRestoredArray(k)) continue;
                    const dp = k as DataPath;
                    if (
                        dp !== "" &&
                        !internals.getEffectiveNodeForDataPath(dp)
                    ) {
                        continue;
                    }
                    nextRows[dp] = [...v];
                }

                // `restore()` does not mutate the live baseline layers, so always
                // preserve the live `baselineRows` metadata.
                const nextBaselineRows: Record<DataPath, BaselineRowKeys> = {};
                for (const [k, v] of Object.entries(
                    liveSnap.meta.baselineRows,
                )) {
                    nextBaselineRows[k as DataPath] = {
                        keys: [...v.keys],
                        ...(v.unresolved ? { unresolved: true } : {}),
                    };
                }
                const nextTouched: DataPath[] = [];
                for (const tp of snapshot.touched) {
                    if (internals.getEffectiveNodeForDataPath(tp)) {
                        nextTouched.push(tp);
                    }
                }

                internals.store.applyRestoreSnapshot(
                    {
                        currentLayer: nextCurrent,
                        rows: nextRows,
                        baselineRows: nextBaselineRows,
                        stash: cloneJson(snapshot.stash) as Record<
                            string,
                            unknown
                        >,
                        conflict: nextConflicts,
                        touched: nextTouched,
                    },
                    "restore",
                );

                internals.reconcileAfterRestore();
                internals.invalidateOptionsAfterRestore(snapshot.optionDeps);

                return {
                    restored: true,
                    stale,
                    droppedPaths,
                    conflicts: conflictPaths,
                };
            };

            return {
                methods: {
                    snapshot: takeSnapshot,
                    restore: restoreSnapshot,
                },
            };
        },
    },
);
