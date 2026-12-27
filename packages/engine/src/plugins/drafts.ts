import {
    asDataPath,
    type CompiledNode,
    type DataPath,
    type Json,
    type RowKey,
} from "@formgraph/schema";

import type { BaselineRowKeys } from "../arrays.js";
import { INTERNAL_ENGINE, type EngineInternals } from "../internal-bridge.js";
import { EngineDiagnosticError } from "../origins.js";
import { definePlugin } from "../plugins.js";
import type { Conflict } from "../serialization.js";

// ---------------------------------------------------------------------------
// Types (docs/design/09-loading-and-submission.md §8, 18-api-reference.md §5)
// ---------------------------------------------------------------------------

export interface Snapshot {
    readonly formId: string;
    readonly version: string;
    readonly schemaHash: string;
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
    readonly overridden?: readonly DataPath[];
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
// Helpers (ESNext / platform-agnostic)
// ---------------------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

function isReservedProtoKey(key: string): boolean {
    return key === "__proto__" || key === "constructor" || key === "prototype";
}

function containsReservedProtoKey(v: unknown): boolean {
    if (v === null || typeof v !== "object") return false;
    if (Array.isArray(v)) {
        return v.some((item) => containsReservedProtoKey(item));
    }
    if (!isPlainObject(v)) return false;
    for (const k of Object.keys(v)) {
        if (isReservedProtoKey(k) || containsReservedProtoKey(v[k])) {
            return true;
        }
    }
    return false;
}

function cloneJson<T>(value: T): T {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
        return value.map((item) => cloneJson(item)) as unknown as T;
    }
    const out = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(value as Record<string, unknown>)) {
        if (isReservedProtoKey(k)) continue;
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
    getNode: (dp: DataPath) => CompiledNode | undefined,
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
    if (prefix !== "") {
        const node = getNode(asDataPath(prefix));
        if (node && node.kind === "field") {
            out.push({ path: asDataPath(prefix), value: obj as Json });
            return;
        }
    }
    const entries = Object.entries(obj as Record<string, unknown>);
    if (entries.length === 0 && prefix !== "") {
        return;
    }
    for (const [key, val] of entries) {
        const next = prefix === "" ? key : `${prefix}.${key}`;
        if (isPlainObject(val)) {
            collectLeafEntries(val, next, out, getNode);
        } else {
            out.push({ path: asDataPath(next), value: val as Json });
        }
    }
}

function pruneUnknownArraySubfields(
    arr: unknown[],
    arrayPath: string,
    getNode: (dp: DataPath) => CompiledNode | undefined,
    onDrop: (dp: DataPath) => void,
): void {
    for (let i = 0; i < arr.length; i++) {
        const item = arr[i];
        const itemPath = `${arrayPath}[${i}]`;
        const itemNode = getNode(asDataPath(itemPath));
        if (itemNode && itemNode.kind === "field") {
            continue;
        }
        if (isPlainObject(item)) {
            const walkObj = (
                obj: Record<string, unknown>,
                prefix: string,
            ): void => {
                for (const key of Object.keys(obj)) {
                    const childPath = asDataPath(`${prefix}.${key}`);
                    const childNode = getNode(childPath);
                    if (!childNode || !childNode.isDataNode) {
                        delete obj[key];
                        onDrop(childPath);
                        continue;
                    }
                    if (childNode.kind === "field") {
                        continue;
                    }
                    const childVal = obj[key];
                    if (Array.isArray(childVal)) {
                        pruneUnknownArraySubfields(
                            childVal,
                            childPath,
                            getNode,
                            onDrop,
                        );
                    } else if (isPlainObject(childVal)) {
                        walkObj(childVal, childPath);
                    }
                }
            };
            walkObj(item, itemPath);
        } else if (Array.isArray(item)) {
            pruneUnknownArraySubfields(item, itemPath, getNode, onDrop);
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
        // Preserve row count & indices for array-item fields (e.g. rejected
        // uploading asset items) by replacing with the empty representation.
        cur[last] = null;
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

const ROW_KEY_RE = /^#k[1-9]\d*$/;

function isUniqueNonEmptyRowKeys(v: unknown): v is readonly string[] {
    if (!isStringArray(v)) return false;
    const seen = new Set<string>();
    for (const k of v) {
        if (!ROW_KEY_RE.test(k) || seen.has(k)) return false;
        seen.add(k);
    }
    return true;
}

function isValidSnapshotShape(v: unknown): v is Snapshot {
    if (!isPlainObject(v) || containsReservedProtoKey(v)) return false;
    if (
        typeof v.formId !== "string" ||
        typeof v.version !== "string" ||
        typeof v.schemaHash !== "string" ||
        typeof v.revision !== "number" ||
        typeof v.takenAt !== "number" ||
        !isPlainObject(v.current) ||
        !isPlainObject(v.rows) ||
        !isPlainObject(v.baselineRows) ||
        !isPlainObject(v.base) ||
        !isStringArray(v.unsent) ||
        !isPlainObject(v.optionDeps) ||
        !isPlainObject(v.stash) ||
        !isStringArray(v.touched) ||
        (v.overridden !== undefined && !isStringArray(v.overridden))
    ) {
        return false;
    }
    for (const [arrPath, rowKeys] of Object.entries(v.rows)) {
        if (!isUniqueNonEmptyRowKeys(rowKeys)) return false;
        const arrVal = getAtNested(v.current, asDataPath(arrPath));
        if (arrVal !== undefined) {
            if (!Array.isArray(arrVal) || arrVal.length !== rowKeys.length) {
                return false;
            }
        }
    }
    for (const [arrPath, baseEntry] of Object.entries(v.baselineRows)) {
        if (
            !isPlainObject(baseEntry) ||
            !isUniqueNonEmptyRowKeys(baseEntry.keys) ||
            (baseEntry.unresolved !== undefined &&
                typeof baseEntry.unresolved !== "boolean")
        ) {
            return false;
        }
        const baseVal = getAtNested(v.base, asDataPath(arrPath));
        if (baseVal === undefined) {
            if (baseEntry.keys.length > 0) {
                return false;
            }
        } else if (
            !Array.isArray(baseVal) ||
            baseVal.length !== baseEntry.keys.length
        ) {
            return false;
        }
    }
    return true;
}

// ---------------------------------------------------------------------------
// Plugin factory
// ---------------------------------------------------------------------------

export const drafts = definePlugin<
    "drafts",
    void,
    DraftsMembers,
    Record<never, never>,
    true
>("drafts", {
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
            const droppedByToSnapshot = new Set<DataPath>();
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
                    droppedByToSnapshot.add(dp);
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
                        if (
                            !droppedByToSnapshot.has(dp) &&
                            getAtNested(current, dp) === undefined
                        ) {
                            const liveVal = internals.store.getValue(dp);
                            if (liveVal !== undefined) {
                                setAtNested(
                                    current as Record<string, unknown>,
                                    dp,
                                    cloneJson(liveVal as Json),
                                );
                            }
                        }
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
                    if (
                        !droppedByToSnapshot.has(dp) &&
                        getAtNested(current, dp) === undefined
                    ) {
                        const liveVal = internals.store.getValue(dp);
                        if (liveVal !== undefined) {
                            setAtNested(
                                current as Record<string, unknown>,
                                dp,
                                cloneJson(liveVal as Json),
                            );
                        }
                    }
                }
            }

            const rows: Record<DataPath, readonly RowKey[]> = {};
            for (const [k, v] of Object.entries(snap.meta.rows)) {
                if (
                    internals.getEffectiveNodeForDataPath(k as DataPath)
                        ?.kind === "array"
                ) {
                    rows[k as DataPath] = [...v];
                }
            }

            const baselineRows: Record<DataPath, BaselineRowKeys> = {};
            for (const [k, v] of Object.entries(snap.meta.baselineRows)) {
                if (
                    internals.getEffectiveNodeForDataPath(k as DataPath)
                        ?.kind === "array"
                ) {
                    baselineRows[k as DataPath] = {
                        keys: [...v.keys],
                        ...(v.unresolved ? { unresolved: true } : {}),
                    };
                }
            }

            return {
                formId: internals.formId,
                version: internals.version,
                schemaHash: internals.schemaHash,
                revision: snap.revision,
                takenAt: internals.now(),
                current,
                rows,
                baselineRows,
                base,
                unsent,
                optionDeps: cloneJson(internals.getOptionDeps()),
                stash: cloneJson(snap.meta.stash) as Record<string, unknown>,
                touched: Array.from(snap.meta.touched),
                overridden: Array.from(snap.meta.overridden),
            };
        };

        let restoreGen = 0;
        let liveStateGen = 0;
        ctx.use({
            onAfterCommit(_entries, origin) {
                if ((origin as string) !== "restore") {
                    liveStateGen += 1;
                }
            },
        });

        const restoreSnapshot = async (
            snapshot: Snapshot,
            opts?: RestoreOptions,
        ): Promise<RestoreResult> => {
            const myRestoreGen = ++restoreGen;
            const startLoadGen = internals.getLoadGen();
            await ctx.engine.ready;
            if (internals.isDisposed()) {
                return {
                    restored: false,
                    stale: false,
                    conflicts: [],
                    droppedPaths: [],
                };
            }
            if (
                myRestoreGen !== restoreGen ||
                startLoadGen !== internals.getLoadGen()
            ) {
                throw new EngineDiagnosticError(
                    "E_SUPERSEDED",
                    "Draft restore was superseded by a newer operation before commit.",
                );
            }
            const startLiveGen = liveStateGen;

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

            let stale = snapshot.schemaHash !== internals.schemaHash;

            const isStaleDropped = (dp: DataPath): boolean => {
                if (onStale !== "drop") return false;
                if (
                    !deepEqual(
                        getAtNested(snapshot.base, dp),
                        internals.store.getBaselineValue(dp),
                    )
                ) {
                    return true;
                }
                const segRe = /\[(\d+)\]/g;
                let m = segRe.exec(dp);
                while (m !== null) {
                    const anc = dp.slice(0, m.index) as DataPath;
                    if (
                        !deepEqual(
                            getAtNested(snapshot.base, anc),
                            internals.store.getBaselineValue(anc),
                        )
                    ) {
                        return true;
                    }
                    m = segRe.exec(dp);
                }
                return false;
            };
            let stagedRowsForDg:
                | Readonly<Record<DataPath, readonly RowKey[]>>
                | undefined = snapshot.rows;
            if (onStale === "drop") {
                const filtered: Record<DataPath, readonly RowKey[]> = {};
                for (const [k, v] of Object.entries(snapshot.rows)) {
                    const arrDp = k as DataPath;
                    if (!isStaleDropped(arrDp)) {
                        filtered[arrDp] = v;
                    }
                }
                stagedRowsForDg = filtered;
            }

            // Stage dynamic-group sub-schemas off-store using the draft's
            // retained discriminator values so live store state and live
            // schema remain untouched until the final atomic commit.
            const myLoadGen = internals.bumpLoadGen();
            const stagedDg = await internals.stageDynamicGroups((dp) => {
                if (isStaleDropped(dp)) {
                    return undefined;
                }
                const v = getAtNested(nextCurrent, dp);
                return v !== undefined ? (v as Json) : undefined;
            }, stagedRowsForDg);

            if (internals.isDisposed()) {
                return {
                    restored: false,
                    stale: false,
                    conflicts: [],
                    droppedPaths: [],
                };
            }
            if (
                myRestoreGen !== restoreGen ||
                startLiveGen !== liveStateGen ||
                myLoadGen !== internals.getLoadGen()
            ) {
                throw new EngineDiagnosticError(
                    "E_SUPERSEDED",
                    "Draft restore was superseded by a newer edit, reload, or restore.",
                );
            }

            const getNode = (dp: DataPath): CompiledNode | undefined => {
                const staged = stagedDg.resolveNode(dp);
                if (staged !== undefined) return staged ?? undefined;
                return internals.getEffectiveNodeForDataPath(dp);
            };

            // Validate that every schema array present in `snapshot.current`
            // has a matching `snapshot.rows` entry, and every schema array in
            // `snapshot.base` has a matching `snapshot.baselineRows` entry.
            const validateArrayTopology = (
                val: unknown,
                dp: string,
                isBaseline: boolean,
            ): void => {
                if (dp !== "") {
                    const node = getNode(dp as DataPath);
                    if (node?.kind === "array") {
                        if (val === null) return;
                        if (!Array.isArray(val)) {
                            throw new EngineDiagnosticError(
                                "E_SNAPSHOT_INVALID",
                                `Snapshot ${isBaseline ? "baseline" : "current"} value at array "${dp}" must be an array.`,
                            );
                        }
                        if (isBaseline) {
                            const br = snapshot.baselineRows[dp as DataPath];
                            if (!br || br.keys.length !== val.length) {
                                throw new EngineDiagnosticError(
                                    "E_SNAPSHOT_INVALID",
                                    `Snapshot is missing or has mismatched baselineRows for array "${dp}".`,
                                );
                            }
                        } else {
                            const rk = snapshot.rows[dp as DataPath];
                            if (!rk || rk.length !== val.length) {
                                throw new EngineDiagnosticError(
                                    "E_SNAPSHOT_INVALID",
                                    `Snapshot is missing or has mismatched rows for array "${dp}".`,
                                );
                            }
                        }
                        for (let i = 0; i < val.length; i++) {
                            validateArrayTopology(
                                val[i],
                                `${dp}[${i}]`,
                                isBaseline,
                            );
                        }
                        return;
                    }
                }
                if (!isPlainObject(val)) return;
                for (const [k, child] of Object.entries(val)) {
                    validateArrayTopology(
                        child,
                        dp ? `${dp}.${k}` : k,
                        isBaseline,
                    );
                }
            };
            validateArrayTopology(snapshot.current, "", false);
            validateArrayTopology(snapshot.base, "", true);
            const emitDrop = (dp: DataPath): void => {
                droppedPaths.push(dp);
                droppedDraftPaths.add(dp);
                internals.emitDiagnostic({
                    code: "W_SNAPSHOT_PATH_DROPPED",
                    phase: "runtime",
                    location: {
                        pointer: `/${dp}`,
                        schemaPath: dp,
                    },
                    message: `Draft snapshot path '${dp}' does not exist in the current schema and was dropped.`,
                });
            };

            const leafEntries: Array<{
                readonly path: DataPath;
                readonly value: Json;
            }> = [];
            collectLeafEntries(nextCurrent, "", leafEntries, getNode);

            for (const entry of leafEntries) {
                const node = getNode(entry.path);
                if (!node || !node.isDataNode) {
                    deleteAtNested(nextCurrent, entry.path);
                    emitDrop(entry.path);
                    continue;
                }

                if (node.kind === "array" && Array.isArray(entry.value)) {
                    pruneUnknownArraySubfields(
                        entry.value as unknown[],
                        entry.path,
                        getNode,
                        emitDrop,
                    );
                }

                const snapBase = getAtNested(snapshot.base, entry.path);
                const liveBase = internals.store.getBaselineValue(entry.path);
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
                if (dp !== "" && !getNode(dp)) {
                    continue;
                }
                nextRows[dp] = [...v];
            }

            // Restore `baselineRows` from `snapshot.baselineRows` for
            // restored arrays while preserving live `baselineRows` for
            // unmodified or dropped arrays.
            const nextBaselineRows: Record<DataPath, BaselineRowKeys> = {};
            for (const [k, v] of Object.entries(liveSnap.meta.baselineRows)) {
                if (!isUnderRestoredArray(k)) {
                    nextBaselineRows[k as DataPath] = {
                        keys: [...v.keys],
                        ...(v.unresolved ? { unresolved: true } : {}),
                    };
                }
            }
            for (const [k, v] of Object.entries(snapshot.baselineRows)) {
                if (!isUnderRestoredArray(k)) continue;
                const dp = k as DataPath;
                if (dp !== "" && !getNode(dp)) continue;
                nextBaselineRows[dp] = {
                    keys: [...v.keys],
                    ...(v.unresolved ? { unresolved: true } : {}),
                };
            }
            const nextTouched: DataPath[] = [];
            for (const tp of snapshot.touched) {
                if (getNode(tp)) {
                    nextTouched.push(tp);
                }
            }
            const nextOverridden: DataPath[] | undefined =
                snapshot.overridden !== undefined
                    ? snapshot.overridden.filter((op) => Boolean(getNode(op)))
                    : undefined;

            // Restore acknowledged baseline for unsent dirty paths whose
            // recorded baseline matches the live baseline (preserving
            // acknowledgement-only dirty status without masking stale
            // live server updates).
            let nextAcknowledged: Record<string, unknown> | undefined;
            if (snapshot.unsent.length > 0) {
                const ack = cloneJson(liveSnap.meta.acknowledged) as Record<
                    string,
                    unknown
                >;
                let modifiedAck = false;
                for (const up of snapshot.unsent) {
                    if (droppedDraftPaths.has(up) || !getNode(up)) continue;
                    const snapBase = getAtNested(snapshot.base, up);
                    const liveBase = internals.store.getBaselineValue(up);
                    if (
                        snapBase !== undefined &&
                        deepEqual(snapBase, liveBase) &&
                        getAtNested(ack, up) === undefined
                    ) {
                        setAtNested(ack, up, snapBase as Json);
                        modifiedAck = true;
                    }
                }
                if (modifiedAck) {
                    nextAcknowledged = ack;
                }
            }

            if (internals.isSubmitting()) {
                throw new EngineDiagnosticError(
                    "E_RESTORE_BUSY",
                    "Cannot restore a draft snapshot while submission is in progress.",
                );
            }
            if (myRestoreGen !== restoreGen || startLiveGen !== liveStateGen) {
                throw new EngineDiagnosticError(
                    "E_SUPERSEDED",
                    "Draft restore was superseded by a newer edit or restore.",
                );
            }

            const committed = internals.store.applyRestoreSnapshot(
                {
                    currentLayer: nextCurrent,
                    rows: nextRows,
                    baselineRows: nextBaselineRows,
                    stash: cloneJson(snapshot.stash) as Record<string, unknown>,
                    conflict: nextConflicts,
                    touched: nextTouched,
                    ...(nextOverridden !== undefined
                        ? { overridden: nextOverridden }
                        : {}),
                    ...(nextAcknowledged !== undefined
                        ? { acknowledged: nextAcknowledged }
                        : {}),
                },
                "restore",
            );
            if (!committed) {
                return {
                    restored: false,
                    stale,
                    droppedPaths,
                    conflicts: conflictPaths,
                };
            }

            stagedDg.commit();
            internals.reconcileAfterRestore(snapshot.optionDeps);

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
});
