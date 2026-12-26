import type {
    DataPath,
    Field,
    Json,
    StandardSchemaV1,
} from "@formgraph/schema";

import type { FieldController } from "../engine.js";
import type {
    FieldPendingState,
    PluginContext,
    PluginFactory,
    PluginRegisters,
} from "../plugins.js";

// ---------------------------------------------------------------------------
// Asset types (docs/design/08-async-data-and-registries.md §2.1, 11 §2)
// ---------------------------------------------------------------------------

export interface AssetAbortSignal {
    readonly aborted: boolean;
    addEventListener?(type: "abort", listener: () => void): void;
    removeEventListener?(type: "abort", listener: () => void): void;
}

export interface AssetFile {
    readonly name: string;
    readonly size: number;
    readonly type: string;
}

export interface AssetUploadResult {
    readonly ref: string;
    readonly meta?: Record<string, Json>;
}

export interface AssetUploadHandle {
    readonly promise: Promise<AssetUploadResult>;
    abort(): void;
}

export interface AssetStore {
    upload(
        file: AssetFile,
        opts: {
            readonly signal: AssetAbortSignal;
            readonly onProgress: (progress: number) => void;
        },
    ): Promise<AssetUploadResult> | AssetUploadHandle;
    remove?(ref: string): Promise<void> | void;
}

export type AssetItemStatus = "queued" | "uploading" | "ready" | "error";

export interface AssetItem {
    readonly id: string;
    readonly status: AssetItemStatus;
    readonly progress?: number;
    readonly ref?: string;
    readonly name?: string;
    readonly size?: number;
    readonly mime?: string;
    readonly error?: string;
    readonly meta?: Record<string, Json>;
    readonly file?: AssetFile;
}

export interface AssetController {
    items(): readonly AssetItem[];
    add(files: readonly AssetFile[] | AssetFile): void;
    retry(id: string): void;
    remove(id: string): void;
}

export interface AssetsPluginOptions {
    readonly concurrency?: number;
}

// ---------------------------------------------------------------------------
// Minimal Standard Schema v1 helpers & field-type hooks
// ---------------------------------------------------------------------------

function isAssetItem(v: unknown): v is AssetItem {
    return (
        Boolean(v) &&
        typeof v === "object" &&
        typeof (v as AssetItem).status === "string"
    );
}

interface StoredAssetRef {
    readonly ref: string;
    readonly id?: string;
    readonly name?: string;
    readonly size?: number;
    readonly mime?: string;
    readonly meta?: Record<string, Json>;
}

function isStoredAssetRef(v: unknown): v is StoredAssetRef {
    return (
        Boolean(v) &&
        typeof v === "object" &&
        typeof (v as StoredAssetRef).ref === "string" &&
        (v as StoredAssetRef).ref.length > 0
    );
}

function normalizeAssetItem(v: unknown, index: number): AssetItem | null {
    if (isAssetItem(v)) return v;
    if (isStoredAssetRef(v)) {
        return {
            id:
                typeof v.id === "string" && v.id.length > 0
                    ? v.id
                    : `ref:${v.ref}:${index}`,
            status: "ready",
            ref: v.ref,
            ...(typeof v.name === "string" ? { name: v.name } : {}),
            ...(typeof v.size === "number" ? { size: v.size } : {}),
            ...(typeof v.mime === "string" ? { mime: v.mime } : {}),
            ...(v.meta ? { meta: v.meta } : {}),
        };
    }
    return null;
}

const stdSchema = <T>(
    validate: (value: unknown) => StandardSchemaV1.Result<T>,
): StandardSchemaV1<T, T> => ({
    "~standard": { version: 1, vendor: "formgraph", validate },
});

const invalid = { issues: [{ message: "Invalid" }] };
const assetValueSchema = stdSchema<AssetItem | null>((v) =>
    v == null || isAssetItem(v) || isStoredAssetRef(v)
        ? { value: (v ?? null) as AssetItem | null }
        : invalid,
);

const multiAssetValueSchema = stdSchema<AssetItem[]>((v) =>
    Array.isArray(v) && v.every((it) => isAssetItem(it) || isStoredAssetRef(it))
        ? { value: v as AssetItem[] }
        : invalid,
);

function toItems(value: unknown): readonly AssetItem[] {
    if (Array.isArray(value)) {
        const out: AssetItem[] = [];
        for (let i = 0; i < value.length; i++) {
            const item = normalizeAssetItem(value[i], i);
            if (item) out.push(item);
        }
        return out;
    }
    const one = normalizeAssetItem(value, 0);
    return one ? [one] : [];
}

function pendingItems(value: unknown): FieldPendingState {
    let failed = false;
    for (const it of toItems(value)) {
        if (it.status === "queued" || it.status === "uploading") return "busy";
        if (it.status === "error") failed = true;
    }
    return failed ? "failed" : "idle";
}

function snapshotItem(item: AssetItem): Json | undefined {
    if (item.status !== "ready" || !item.ref) return undefined;
    return {
        id: item.id,
        status: "ready",
        ref: item.ref,
        ...(item.name !== undefined ? { name: item.name } : {}),
        ...(item.size !== undefined ? { size: item.size } : {}),
        ...(item.mime !== undefined ? { mime: item.mime } : {}),
        ...(item.meta ? { meta: item.meta } : {}),
    } as Json;
}

function matchesAccept(file: AssetFile, patterns: readonly string[]): boolean {
    const mime = (file.type || "").toLowerCase();
    const name = (file.name || "").toLowerCase();
    for (const raw of patterns) {
        const p = raw.trim().toLowerCase();
        if (
            !p ||
            p === "*" ||
            p === "*/*" ||
            (p.startsWith(".")
                ? name.endsWith(p)
                : p.endsWith("/*")
                  ? mime.startsWith(p.slice(0, -1))
                  : mime === p)
        ) {
            return true;
        }
    }
    return false;
}

// ---------------------------------------------------------------------------
// Minimal AbortController fallback for ES2020 hosts without AbortController
// ---------------------------------------------------------------------------

interface LocalAbort {
    readonly signal: AssetAbortSignal;
    abort(): void;
}

function createAbort(): LocalAbort {
    const AC = (globalThis as { AbortController?: new () => LocalAbort })
        .AbortController;
    if (AC) return new AC();
    let aborted = false;
    const ls = new Set<() => void>();
    return {
        signal: {
            get aborted() {
                return aborted;
            },
            addEventListener: (_t, fn) => (aborted ? fn() : void ls.add(fn)),
            removeEventListener: (_t, fn) => void ls.delete(fn),
        },
        abort() {
            if (aborted) return;
            aborted = true;
            for (const fn of ls) fn();
            ls.clear();
        },
    };
}

// ---------------------------------------------------------------------------
// Built-in `assets` Plugin Factory
// ---------------------------------------------------------------------------

const assetRegisters: PluginRegisters = {
    fieldTypes: {
        asset: {
            value: assetValueSchema as StandardSchemaV1<unknown, unknown>,
            empty: null,
            isEmpty: (v) => v == null,
            pending: pendingItems,
            toSnapshot: (v) => {
                const one = normalizeAssetItem(v, 0);
                return one ? snapshotItem(one) : undefined;
            },
        },
        "multi-asset": {
            value: multiAssetValueSchema as StandardSchemaV1<unknown, unknown>,
            empty: [],
            isEmpty: (v) => !Array.isArray(v) || v.length === 0,
            pending: pendingItems,
            toSnapshot: (v) =>
                toItems(v)
                    .map(snapshotItem)
                    .filter((s): s is Json => s !== undefined),
        },
    },
    validators: {
        accept: {
            validate(value, param) {
                const patterns = Array.isArray(param)
                    ? (param as string[])
                    : typeof param === "string"
                      ? [param]
                      : null;
                if (!patterns || patterns.length === 0) return true;
                for (const item of toItems(value)) {
                    if (item.file && !matchesAccept(item.file, patterns)) {
                        return { message: "Invalid type", code: "accept" };
                    }
                }
                return true;
            },
        },
        "max-bytes": {
            validate(value, param) {
                if (typeof param !== "number") return true;
                for (const item of toItems(value)) {
                    if (item.file && item.file.size > param) {
                        return { message: "File too large", code: "max-bytes" };
                    }
                }
                return true;
            },
        },
        "max-files": {
            validate(value, param) {
                return typeof param === "number" &&
                    Array.isArray(value) &&
                    value.length > param
                    ? { message: "Too many files", code: "max-files" }
                    : true;
            },
        },
    },
};

interface QueuedTask {
    readonly key: string;
    readonly id: string;
    readonly file: AssetFile;
    readonly getPath: () => DataPath;
    readonly isMulti: boolean;
    readonly storeId: string;
}

export const assetsPlugin: PluginFactory<
    "assets",
    AssetsPluginOptions | undefined,
    Record<never, never>,
    typeof assetRegisters,
    Record<never, never>
> = {
    name: "assets",
    privileged: true,
    registers: assetRegisters,
    setup(
        ctx: PluginContext<"assets", boolean>,
        opts: AssetsPluginOptions | undefined,
    ): void {
        const concurrency = Math.max(1, opts?.concurrency ?? 3);
        let seq = 0;
        let fieldSeq = 0;
        let activeCount = 0;
        let disposed = false;
        const queue: QueuedTask[] = [];
        const inflight = new Map<string, () => void>();

        const eng = ctx.engine;
        const getStore = (id: string): AssetStore | undefined =>
            eng.getAssetStore(id) as AssetStore | undefined;
        const readItems = (dp: DataPath): AssetItem[] =>
            toItems(eng.getValue(dp)).slice();

        const writeItems = (
            dp: DataPath,
            isMulti: boolean,
            items: readonly AssetItem[],
            origin: "user" | "host",
        ): void => {
            if (disposed) return;
            (
                eng.setValue as (
                    p: DataPath,
                    v: unknown,
                    o?: {
                        readonly origin?: "user" | "host";
                        readonly runEffects?: boolean;
                    },
                ) => void
            )(dp, isMulti ? items.slice() : (items[0] ?? null), {
                origin,
                runEffects: origin === "user",
            });
        };

        const deferred = new Map<
            string,
            [() => DataPath, boolean, string, Partial<AssetItem>]
        >();

        const patchItem = (
            key: string,
            getPath: () => DataPath,
            isMulti: boolean,
            id: string,
            patch: Partial<AssetItem>,
        ): boolean => {
            const dp = getPath();
            const cur = readItems(dp);
            const idx = cur.findIndex((it) => it.id === id);
            if (idx < 0) return false;
            const next = { ...cur[idx]!, ...patch };
            if (patch.status && patch.status !== "error") delete next.error;
            cur[idx] = next;
            try {
                writeItems(dp, isMulti, cur, "host");
            } catch {
                const prev = deferred.get(key);
                deferred.set(key, [
                    getPath,
                    isMulti,
                    id,
                    prev ? { ...prev[3], ...patch } : patch,
                ]);
            }
            return true;
        };

        const unsubForm = eng.subscribeForm(() => {
            if (!deferred.size || eng.getFormState().submitting) return;
            for (const [key, d] of [...deferred]) {
                deferred.delete(key);
                patchItem(key, d[0], d[1], d[2], d[3]);
            }
        });

        const pump = (): void => {
            if (disposed) return;
            while (activeCount < concurrency && queue.length > 0) {
                const task = queue.shift()!;
                const store = getStore(task.storeId);
                if (!store?.upload) {
                    patchItem(task.key, task.getPath, task.isMulti, task.id, {
                        status: "error",
                        error: `No store '${task.storeId}'`,
                    });
                    continue;
                }
                if (
                    !patchItem(task.key, task.getPath, task.isMulti, task.id, {
                        status: "uploading",
                        progress: 0,
                    })
                ) {
                    continue;
                }
                activeCount += 1;
                const ac = createAbort();
                let handleAbort: (() => void) | undefined;
                let cancelled = false;
                let settled = false;
                const releaseSlot = (): void => {
                    if (settled) return;
                    settled = true;
                    inflight.delete(task.key);
                    activeCount -= 1;
                };
                const cancel = (): void => {
                    if (cancelled) return;
                    cancelled = true;
                    ac.abort();
                    handleAbort?.();
                    releaseSlot();
                    pump();
                };
                inflight.set(task.key, cancel);

                let uploadPromise: Promise<AssetUploadResult>;
                try {
                    const res = store.upload(task.file, {
                        signal: ac.signal,
                        onProgress: (p) => {
                            if (cancelled || disposed) return;
                            patchItem(
                                task.key,
                                task.getPath,
                                task.isMulti,
                                task.id,
                                {
                                    progress: p,
                                },
                            );
                        },
                    });
                    if (res && "promise" in res) {
                        handleAbort = () => res.abort();
                        uploadPromise = res.promise;
                    } else {
                        uploadPromise = res;
                    }
                } catch (err) {
                    uploadPromise = Promise.reject(err);
                }

                const finish = (patch: Partial<AssetItem>): void => {
                    if (settled) return;
                    releaseSlot();
                    try {
                        if (!cancelled && !disposed) {
                            patchItem(
                                task.key,
                                task.getPath,
                                task.isMulti,
                                task.id,
                                patch,
                            );
                        }
                    } finally {
                        pump();
                    }
                };
                uploadPromise.then(
                    (r) =>
                        finish({
                            status: "ready",
                            progress: 1,
                            ref: r.ref,
                            ...(r.meta ? { meta: r.meta } : {}),
                        }),
                    (e: unknown) =>
                        finish({
                            status: "error",
                            error: e instanceof Error ? e.message : String(e),
                        }),
                );
            }
        };

        const cancelTask = (key: string): void => {
            const qIdx = queue.findIndex((t) => t.key === key);
            if (qIdx >= 0) queue.splice(qIdx, 1);
            deferred.delete(key);
            inflight.get(key)?.();
            inflight.delete(key);
        };

        ctx.controllers.extend(
            (controller: FieldController<Json>) => {
                const fieldInstanceId = ++fieldSeq;
                const taskKey = (id: string): string =>
                    `${String(fieldInstanceId)}:${id}`;
                const cancelId = (id: string): void => cancelTask(taskKey(id));
                const getPath = (): DataPath => controller.get().path;
                const fieldNode = eng.graph.getNode(controller.get().schemaPath)
                    ?.node as
                    | (Field & {
                          readonly fieldType?: string;
                          readonly storeId?: string;
                      })
                    | undefined;
                const isMulti = fieldNode?.fieldType === "multi-asset";
                const storeId = fieldNode?.storeId ?? "";
                const ownedIds = new Set<string>();

                const enqueue = (id: string, file: AssetFile): void => {
                    queue.push({
                        key: taskKey(id),
                        id,
                        file,
                        getPath,
                        isMulti,
                        storeId,
                    });
                };

                const members: AssetController = {
                    items: () => readItems(getPath()),
                    add(input) {
                        const files = Array.isArray(input)
                            ? input
                            : [input as AssetFile];
                        if (!files.length) return;
                        const dp = getPath();
                        const existing = readItems(dp);
                        const usedIds = new Set<string>(ownedIds);
                        for (const it of existing) usedIds.add(it.id);
                        const nextId = (): string => {
                            let id: string;
                            do {
                                id = `asset-${++seq}`;
                            } while (usedIds.has(id));
                            usedIds.add(id);
                            return id;
                        };
                        const created: AssetItem[] = (
                            isMulti ? files : [files[0]!]
                        ).map((file) => ({
                            id: nextId(),
                            status: "queued",
                            progress: 0,
                            name: file.name,
                            size: file.size,
                            mime: file.type,
                            file,
                        }));
                        const nextItems = isMulti
                            ? [...existing, ...created]
                            : created;
                        // Write first so submit-lock rejection aborts before side effects.
                        writeItems(dp, isMulti, nextItems, "user");
                        if (!isMulti) {
                            for (const old of existing) cancelId(old.id);
                        }
                        for (const item of created) {
                            ownedIds.add(item.id);
                            enqueue(item.id, item.file!);
                        }
                        pump();
                    },
                    retry(id) {
                        const item = readItems(getPath()).find(
                            (it) => it.id === id,
                        );
                        if (!item || item.status !== "error" || !item.file) {
                            return;
                        }
                        patchItem(taskKey(id), getPath, isMulti, id, {
                            status: "queued",
                            progress: 0,
                        });
                        enqueue(id, item.file);
                        pump();
                    },
                    remove(id) {
                        const dp = getPath();
                        const cur = readItems(dp);
                        const item = cur.find((it) => it.id === id);
                        if (!item) return;
                        // Write first so submit-lock rejection aborts before cancelling/deleting.
                        writeItems(
                            dp,
                            isMulti,
                            cur.filter((it) => it.id !== id),
                            "user",
                        );
                        cancelId(id);
                        ownedIds.delete(id);
                        if (item.ref) {
                            Promise.resolve()
                                .then(() =>
                                    getStore(storeId)?.remove?.(item.ref!),
                                )
                                .catch(() => {});
                        }
                    },
                };

                return {
                    members: members as unknown as Record<string, unknown>,
                    dispose() {
                        for (const id of ownedIds) cancelId(id);
                        ownedIds.clear();
                    },
                };
            },
            { fieldTypes: ["asset", "multi-asset"] },
        );

        ctx.onDispose(() => {
            disposed = true;
            unsubForm();
            deferred.clear();
            queue.length = 0;
            for (const cancel of inflight.values()) cancel();
            inflight.clear();
        });
    },
};

export const assets = assetsPlugin;
