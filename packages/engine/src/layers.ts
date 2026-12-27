import { asDataPath, type DataPath, ROOT_DATA_PATH } from "@formgraph/schema";

import { EngineDiagnosticError } from "./origins.js";

export type DataSegment = string | number;

const DIGITS_REGEX = /^(?:0|[1-9]\d*)$/;

export function isPlainObject(
    value: unknown,
): value is Record<string, unknown> {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value) as unknown;
    return proto === Object.prototype || proto === null;
}

/**
 * Parses a concrete DataPath (e.g. `addresses[2].city`, `matrix[0][1]`, `""`)
 * into property keys and numeric array indices.
 */
export function parseDataPath(path: DataPath): readonly DataSegment[] {
    if (path === "") {
        return [];
    }
    const segments: DataSegment[] = [];
    let i = 0;
    const len = path.length;
    while (i < len) {
        if (path[i] === ".") {
            i++;
            continue;
        }
        if (path[i] === "[") {
            const close = path.indexOf("]", i + 1);
            if (close === -1) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_PATH",
                    `Invalid data path '${path}': unclosed '['.`,
                    { path },
                );
            }
            const raw = path.slice(i + 1, close);
            if (!DIGITS_REGEX.test(raw)) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_PATH",
                    `Invalid array index '[${raw}]' in data path '${path}'.`,
                    { path },
                );
            }
            segments.push(Number(raw));
            i = close + 1;
            continue;
        }
        let end = i;
        while (end < len && path[end] !== "." && path[end] !== "[") {
            end++;
        }
        const key = path.slice(i, end);
        if (key === "") {
            throw new EngineDiagnosticError(
                "E_UNKNOWN_PATH",
                `Invalid empty segment in data path '${path}'.`,
                { path },
            );
        }
        segments.push(key);
        i = end;
    }
    return segments;
}

export function formatDataPath(segments: readonly DataSegment[]): DataPath {
    if (segments.length === 0) {
        return ROOT_DATA_PATH;
    }
    let out = "";
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (typeof seg === "number") {
            out += `[${String(seg)}]`;
        } else {
            out += out === "" ? seg : `.${seg}`;
        }
    }
    return asDataPath(out);
}

export function parentDataPath(path: DataPath): DataPath | null {
    if (path === "") {
        return null;
    }
    const segs = parseDataPath(path);
    if (segs.length <= 1) {
        return ROOT_DATA_PATH;
    }
    return formatDataPath(segs.slice(0, -1));
}

/**
 * Returns all ancestor DataPaths from immediate parent up to `""` (root).
 */
export function ancestorDataPaths(path: DataPath): readonly DataPath[] {
    if (path === "") {
        return [];
    }
    const segs = parseDataPath(path);
    const ancestors: DataPath[] = [];
    for (let i = segs.length - 1; i >= 1; i--) {
        ancestors.push(formatDataPath(segs.slice(0, i)));
    }
    ancestors.push(ROOT_DATA_PATH);
    return ancestors;
}

export function isAncestorOrSelf(
    ancestor: DataPath,
    descendant: DataPath,
): boolean {
    if (ancestor === descendant) {
        return true;
    }
    if (ancestor === "") {
        return true;
    }
    if (!descendant.startsWith(ancestor)) {
        return false;
    }
    const nextChar = descendant[ancestor.length];
    return nextChar === "." || nextChar === "[";
}

/**
 * Recursively rejects `undefined` in any written value (`E_UNDEFINED_VALUE`, 03 §3).
 */
export function assertNoUndefined(value: unknown, path: DataPath): void {
    if (value === undefined) {
        throw new EngineDiagnosticError(
            "E_UNDEFINED_VALUE",
            `Value at '${path}' cannot be undefined; use null for an explicitly empty value or delete/revert to clear an override.`,
            { path },
        );
    }
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            assertNoUndefined(value[i], asDataPath(`${path}[${String(i)}]`));
        }
        return;
    }
    if (isPlainObject(value)) {
        for (const key of Object.keys(value)) {
            const childPath =
                path === "" ? asDataPath(key) : asDataPath(`${path}.${key}`);
            assertNoUndefined(value[key], childPath);
        }
    }
}

/**
 * Structural equality for JSON-like values (`Object.is` for primitives).
 */
export function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) {
        return true;
    }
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
            if (!deepEqual(a[i], b[i])) {
                return false;
            }
        }
        return true;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) {
            return false;
        }
        for (let i = 0; i < keysA.length; i++) {
            const key = keysA[i]!;
            if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key])) {
                return false;
            }
        }
        return true;
    }
    return false;
}

export function hasAtPath(
    root: unknown,
    segments: readonly DataSegment[],
): boolean {
    let cur: unknown = root;
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]!;
        if (typeof seg === "number") {
            if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                return false;
            }
            cur = cur[seg];
        } else {
            if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) {
                return false;
            }
            cur = cur[seg];
        }
    }
    return true;
}

export function getAtPath(
    root: unknown,
    segments: readonly DataSegment[],
): unknown {
    let cur: unknown = root;
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]!;
        if (typeof seg === "number") {
            if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                return undefined;
            }
            cur = cur[seg];
        } else {
            if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) {
                return undefined;
            }
            cur = cur[seg];
        }
    }
    return cur;
}

export function isReservedProtoKey(key: string): boolean {
    return key === "__proto__" || key === "constructor" || key === "prototype";
}

/**
 * Recursively clones plain objects into null-prototype objects (`Object.create(null)`),
 * dropping reserved prototype keys (`__proto__`, `constructor`, `prototype`).
 */
export function toNullProtoValue<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => toNullProtoValue(item)) as unknown as T;
    }
    if (!isPlainObject(value)) {
        return value;
    }
    const out = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(value)) {
        if (isReservedProtoKey(k)) continue;
        out[k] = toNullProtoValue(value[k]);
    }
    return out as T;
}

export function toNullProtoRecord(
    value?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
    if (!value) {
        return Object.create(null) as Record<string, unknown>;
    }
    return toNullProtoValue(value as Record<string, unknown>);
}

/**
 * Structural-sharing immutable set at `segments`.
 */
export function setAtPath(
    root: unknown,
    segments: readonly DataSegment[],
    value: unknown,
): unknown {
    if (segments.length === 0) {
        return toNullProtoValue(value);
    }
    const [head, ...rest] = segments;
    if (typeof head === "number") {
        const arr = Array.isArray(root) ? [...root] : [];
        arr[head] = setAtPath(arr[head], rest, value);
        return arr;
    }
    const key = head!;
    if (isReservedProtoKey(key)) {
        return isPlainObject(root) ? root : Object.create(null);
    }
    const obj = Object.create(null) as Record<string, unknown>;
    if (isPlainObject(root)) {
        for (const k of Object.keys(root)) {
            if (!isReservedProtoKey(k)) {
                obj[k] = root[k];
            }
        }
    }
    obj[key] = setAtPath(
        Object.hasOwn(obj, key) ? obj[key] : undefined,
        rest,
        value,
    );
    return obj;
}

/**
 * Structural-sharing immutable delete at `segments`, pruning plain-object
 * containers that become empty as a result of deleting a descendant key.
 */
export function deleteAtPath(
    root: unknown,
    segments: readonly DataSegment[],
): { readonly root: unknown; readonly deleted: boolean } {
    if (segments.length === 0) {
        return { root: Object.create(null), deleted: true };
    }
    const [head, ...rest] = segments;
    if (typeof head === "number") {
        if (!Array.isArray(root) || head < 0 || head >= root.length) {
            return { root, deleted: false };
        }
        if (rest.length === 0) {
            const next = [...root];
            next.splice(head, 1);
            return { root: next, deleted: true };
        }
        const child = deleteAtPath(root[head], rest);
        if (!child.deleted) {
            return { root, deleted: false };
        }
        const next = [...root];
        next[head] = child.root;
        return { root: next, deleted: true };
    }
    const key = head!;
    if (
        isReservedProtoKey(key) ||
        !isPlainObject(root) ||
        !Object.hasOwn(root, key)
    ) {
        return { root, deleted: false };
    }
    if (rest.length === 0) {
        const next = Object.create(null) as Record<string, unknown>;
        for (const k of Object.keys(root)) {
            if (k !== key && !isReservedProtoKey(k)) {
                next[k] = root[k];
            }
        }
        return { root: next, deleted: true };
    }
    const child = deleteAtPath(root[key], rest);
    if (!child.deleted) {
        return { root, deleted: false };
    }
    const next = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(root)) {
        if (!isReservedProtoKey(k)) {
            next[k] = root[k];
        }
    }
    if (isPlainObject(child.root) && Object.keys(child.root).length === 0) {
        delete next[key];
    } else {
        next[key] = child.root;
    }
    return { root: next, deleted: true };
}

/**
 * Merges multiple value layers (ordered highest-to-lowest precedence) by key
 * presence (`Object.hasOwn`), never nullishness (docs/design/03-state-model.md §3.1).
 * Plain objects merge recursively per key; arrays and scalar/null values are atomic
 * and shadow all lower layers for their path and every descendant path.
 */
export function resolveLayers(
    layers: readonly Record<string, unknown>[],
    segments: readonly DataSegment[],
): { readonly present: boolean; readonly value: unknown } {
    let active: unknown[] = [...layers];
    for (let s = 0; s < segments.length; s++) {
        const seg = segments[s]!;
        const nextActive: unknown[] = [];
        for (let i = 0; i < active.length; i++) {
            const cur = active[i];
            if (typeof seg === "number") {
                if (Array.isArray(cur) && seg >= 0 && seg < cur.length) {
                    nextActive.push(cur[seg]);
                    break;
                }
            } else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) {
                const child = cur[seg];
                if (!isPlainObject(child)) {
                    if (nextActive.length === 0) {
                        nextActive.push(child);
                    }
                    break;
                }
                nextActive.push(child);
            }
        }
        if (nextActive.length === 0) {
            return { present: false, value: undefined };
        }
        active = nextActive;
    }
    const first = active[0];
    if (!isPlainObject(first)) {
        return { present: true, value: first };
    }
    if (active.length === 1) {
        return { present: true, value: first };
    }
    return {
        present: true,
        value: mergePlainObjects(active as Record<string, unknown>[]),
    };
}

function mergePlainObjects(
    objects: readonly Record<string, unknown>[],
): Record<string, unknown> {
    const keys = new Set<string>();
    for (let i = objects.length - 1; i >= 0; i--) {
        const obj = objects[i]!;
        for (const k of Object.keys(obj)) {
            if (!isReservedProtoKey(k)) {
                keys.add(k);
            }
        }
    }
    const result = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
        let firstPlain = false;
        const nested: Record<string, unknown>[] = [];
        for (let i = 0; i < objects.length; i++) {
            const obj = objects[i]!;
            if (!Object.hasOwn(obj, key)) {
                continue;
            }
            const val = obj[key];
            if (!firstPlain) {
                if (!isPlainObject(val)) {
                    result[key] = val;
                    nested.length = 0;
                    break;
                }
                firstPlain = true;
                nested.push(val);
            } else if (isPlainObject(val)) {
                nested.push(val);
            } else {
                break;
            }
        }
        if (nested.length === 1) {
            result[key] = nested[0];
        } else if (nested.length > 1) {
            result[key] = mergePlainObjects(nested);
        }
    }
    return result;
}

/**
 * Collects all leaf DataPaths reachable under `value` (arrays and non-plain-object
 * values are treated as leaves; plain objects recurse into their keys).
 */
export function collectLeafPaths(
    value: unknown,
    prefix: DataPath,
    out: Set<DataPath>,
): void {
    if (isPlainObject(value)) {
        const keys = Object.keys(value);
        if (keys.length === 0) {
            if (prefix !== "") {
                out.add(prefix);
            }
            return;
        }
        for (const key of keys) {
            const child =
                prefix === ""
                    ? asDataPath(key)
                    : asDataPath(`${prefix}.${key}`);
            collectLeafPaths(value[key], child, out);
        }
        return;
    }
    if (Array.isArray(value)) {
        out.add(prefix);
        for (let i = 0; i < value.length; i++) {
            const itemPath = asDataPath(`${prefix}[${String(i)}]`);
            collectLeafPaths(value[i], itemPath, out);
        }
        return;
    }
    if (prefix !== "") {
        out.add(prefix);
    }
}

interface DirtyTransactionJournal {
    readonly entries: Map<DataPath, boolean>;
    fullBackup: {
        readonly leafDirty: Set<DataPath>;
        readonly counts: Map<DataPath, number>;
        readonly byAncestor: Map<DataPath, Set<DataPath>>;
        readonly snapshot: ReadonlySet<DataPath> | null;
    } | null;
}

/**
 * Per-leaf dirty bit + O(1) ancestor dirty-count tracker (03 §4), with
 * ancestor-indexed dirty-leaf lookup, copy-on-write snapshots, and a
 * transaction rollback journal that avoids O(N) cloning per transaction.
 */
export class DirtyTracker {
    #leafDirty = new Set<DataPath>();
    #counts = new Map<DataPath, number>();
    #byAncestor = new Map<DataPath, Set<DataPath>>();
    #snapshot: ReadonlySet<DataPath> | null = null;
    #journal: DirtyTransactionJournal | null = null;

    isDirty(path: DataPath = ROOT_DATA_PATH): boolean {
        return (this.#counts.get(path) ?? 0) > 0;
    }

    hasDirtyLeaf(leaf: DataPath): boolean {
        return this.#leafDirty.has(leaf);
    }

    getDirtyLeaves(): ReadonlySet<DataPath> {
        if (this.#snapshot === null) {
            this.#snapshot = new Set(this.#leafDirty);
        }
        return this.#snapshot;
    }

    getDirtyLeavesUnder(prefix: DataPath): ReadonlySet<DataPath> | undefined {
        return this.#byAncestor.get(prefix);
    }

    beginTransaction(): void {
        this.#journal = { entries: new Map(), fullBackup: null };
    }

    commitTransaction(): void {
        this.#journal = null;
    }

    rollbackTransaction(): void {
        const journal = this.#journal;
        this.#journal = null;
        if (!journal) {
            return;
        }
        if (journal.fullBackup !== null) {
            this.#leafDirty = journal.fullBackup.leafDirty;
            this.#counts = journal.fullBackup.counts;
            this.#byAncestor = journal.fullBackup.byAncestor;
            this.#snapshot = journal.fullBackup.snapshot;
        }
        for (const [leaf, originalDirty] of journal.entries) {
            this.setLeafDirty(leaf, originalDirty);
        }
    }

    setLeafDirty(leaf: DataPath, dirty: boolean): boolean {
        const had = this.#leafDirty.has(leaf);
        if (had === dirty) {
            return false;
        }
        if (
            this.#journal !== null &&
            this.#journal.fullBackup === null &&
            !this.#journal.entries.has(leaf)
        ) {
            this.#journal.entries.set(leaf, had);
        }
        this.#snapshot = null;
        const delta = dirty ? 1 : -1;
        if (dirty) {
            this.#leafDirty.add(leaf);
        } else {
            this.#leafDirty.delete(leaf);
        }
        this.#adjustCount(leaf, delta);
        for (const anc of ancestorDataPaths(leaf)) {
            this.#adjustCount(anc, delta);
            if (dirty) {
                let bucket = this.#byAncestor.get(anc);
                if (!bucket) {
                    bucket = new Set();
                    this.#byAncestor.set(anc, bucket);
                }
                bucket.add(leaf);
            } else {
                const bucket = this.#byAncestor.get(anc);
                if (bucket) {
                    bucket.delete(leaf);
                    if (bucket.size === 0) {
                        this.#byAncestor.delete(anc);
                    }
                }
            }
        }
        return true;
    }

    clear(): void {
        if (this.#leafDirty.size === 0 && this.#counts.size === 0) {
            return;
        }
        if (this.#journal !== null && this.#journal.fullBackup === null) {
            const byAncestorCopy = new Map<DataPath, Set<DataPath>>();
            for (const [anc, leaves] of this.#byAncestor) {
                byAncestorCopy.set(anc, new Set(leaves));
            }
            this.#journal.fullBackup = {
                leafDirty: new Set(this.#leafDirty),
                counts: new Map(this.#counts),
                byAncestor: byAncestorCopy,
                snapshot: this.#snapshot,
            };
        }
        this.#leafDirty.clear();
        this.#counts.clear();
        this.#byAncestor.clear();
        this.#snapshot = null;
    }

    clone(): DirtyTracker {
        const copy = new DirtyTracker();
        copy.#leafDirty = new Set(this.#leafDirty);
        copy.#counts = new Map(this.#counts);
        for (const [anc, leaves] of this.#byAncestor) {
            copy.#byAncestor.set(anc, new Set(leaves));
        }
        copy.#snapshot = this.#snapshot;
        return copy;
    }

    /**
     * Returns a DirtyTracker reflecting the committed (pre-transaction) state.
     * O(1) with zero allocation when no dirty mutations occurred in the active transaction.
     */
    committedView(): DirtyTracker {
        const journal = this.#journal;
        if (
            journal === null ||
            (journal.fullBackup === null && journal.entries.size === 0)
        ) {
            return this;
        }
        const copy = new DirtyTracker();
        if (journal.fullBackup !== null) {
            copy.#leafDirty = new Set(journal.fullBackup.leafDirty);
            copy.#counts = new Map(journal.fullBackup.counts);
            for (const [anc, leaves] of journal.fullBackup.byAncestor) {
                copy.#byAncestor.set(anc, new Set(leaves));
            }
            copy.#snapshot = journal.fullBackup.snapshot;
        } else {
            copy.#leafDirty = new Set(this.#leafDirty);
            copy.#counts = new Map(this.#counts);
            for (const [anc, leaves] of this.#byAncestor) {
                copy.#byAncestor.set(anc, new Set(leaves));
            }
            copy.#snapshot = this.#snapshot;
        }
        for (const [leaf, originalDirty] of journal.entries) {
            copy.setLeafDirty(leaf, originalDirty);
        }
        return copy;
    }

    #adjustCount(path: DataPath, delta: number): void {
        const next = (this.#counts.get(path) ?? 0) + delta;
        if (next <= 0) {
            this.#counts.delete(path);
        } else {
            this.#counts.set(path, next);
        }
    }
}
