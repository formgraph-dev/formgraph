import {
    createFormEngine,
    definePlugin,
    type FormEngine,
    type Notice,
} from "@formgraph/engine/core";
import { trackRead, type Readable } from "@formgraph/engine/interop";
import {
    asDataPath,
    type ArrayNode,
    type DataPath,
    type FormSchema,
    type Group,
    type Json,
    type RowKey,
    type SchemaPath,
} from "@formgraph/schema";
import { z } from "zod";

const DRAFT_ROWS_OPTION_KEY = "draft-rows@1";

function dataPathToSchemaPath(dp: DataPath): SchemaPath {
    return dp.replace(/\[\d+\]/g, "[*]") as SchemaPath;
}

// ---------------------------------------------------------------------------
// Option schemas (Zod v4 — implements Standard Schema v1 synchronously)
// ---------------------------------------------------------------------------

export const draftRowsNodeOptionsSchema = z.strictObject({
    /** Preferred overlay surface for host renderers. Defaults to `"dialog"`. */
    surface: z.enum(["dialog", "sidesheet"]).optional(),
    /** Conflict handling when the underlying parent row mutates while drafting. Defaults to `"reject"`. */
    conflictPolicy: z.enum(["reject", "overwrite"]).optional(),
    /** Optional field IDs to highlight as summary columns in host table renderers. */
    summaryFields: z.array(z.string().min(1)).optional(),
});

export type DraftRowsNodeOptions = Readonly<
    z.infer<typeof draftRowsNodeOptionsSchema>
>;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DraftRowCommitResult {
    readonly ok: boolean;
    readonly reason?:
        | "invalid"
        | "conflict"
        | "removed"
        | "disposed"
        | "aborted";
    readonly index?: number;
    readonly rowKey?: RowKey;
    readonly notices?: readonly (Notice & { readonly path: DataPath })[];
}

export interface DraftRowHandle {
    readonly engine: FormEngine;
    readonly arrayPath: DataPath;
    readonly rowKey: RowKey | null;
    readonly isNew: boolean;
    readonly isScalar: boolean;
    readonly scalarFieldId?: string;
    readonly surface: "dialog" | "sidesheet";
    readonly conflictPolicy: "reject" | "overwrite";
    commit(opts?: {
        readonly confirm?: boolean;
    }): Promise<DraftRowCommitResult>;
    cancel(): void;
    dispose(): void;
}

export interface DraftRowOpenOptions {
    readonly initialValue?: Json;
    readonly surface?: "dialog" | "sidesheet";
    readonly conflictPolicy?: "reject" | "overwrite";
}

export interface DraftRowsController {
    readonly active: Readable<DraftRowHandle | null>;
    open(
        arrayPath: DataPath | string,
        editIndex: number | null,
        opts?: DraftRowOpenOptions,
    ): Promise<DraftRowHandle>;
    close(): void;
}

export type DraftRowsMembers = {
    draftRows(): DraftRowsController;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createSignal<T>(
    getValue: () => T,
    equals: (a: T, b: T) => boolean = Object.is,
): {
    readonly readable: Readable<T>;
    notify(): void;
} {
    const subs = new Set<() => void>();
    let lastNotified = getValue();
    let cached = lastNotified;
    const readable: Readable<T> = {
        get: () => {
            trackRead(readable);
            const fresh = getValue();
            if (!equals(cached, fresh)) {
                cached = fresh;
            }
            return cached;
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
            const fresh = getValue();
            if (equals(lastNotified, fresh)) return;
            if (!equals(cached, fresh)) {
                cached = fresh;
            }
            lastNotified = cached;
            for (const fn of Array.from(subs)) {
                fn();
            }
        },
    };
}

function stableJsonSnapshot(value: unknown): string {
    return JSON.stringify(value === undefined ? null : value);
}

// ---------------------------------------------------------------------------
// Plugin definition (strictly unprivileged — public APIs only)
// ---------------------------------------------------------------------------

export const draftRows = definePlugin("draft-rows", {
    version: 1,
    nodeKinds: ["array"] as const,
    nodeOptions: draftRowsNodeOptionsSchema,
    setup(ctx) {
        let activeHandle: DraftRowHandle | null = null;
        let openEpoch = 0;
        const pendingEngines = new Set<FormEngine>();
        const activeSignal = createSignal<DraftRowHandle | null>(
            () => activeHandle,
        );

        const setActive = (next: DraftRowHandle | null): void => {
            activeHandle = next;
            activeSignal.notify();
        };

        const close = (): void => {
            openEpoch += 1;
            if (pendingEngines.size > 0) {
                for (const engine of Array.from(pendingEngines)) {
                    engine.dispose();
                }
                pendingEngines.clear();
            }
            if (activeHandle !== null) {
                const prev = activeHandle;
                activeHandle = null;
                prev.dispose();
                activeSignal.notify();
            }
        };

        ctx.onDispose(() => {
            close();
        });

        const controller: DraftRowsController = {
            active: activeSignal.readable,
            close,
            async open(arrayPath, editIndex, opts): Promise<DraftRowHandle> {
                if (ctx.isDisposed()) {
                    throw new Error(
                        "Cannot open draft row on a disposed FormEngine.",
                    );
                }

                const dp = asDataPath(arrayPath);
                const sp = dataPathToSchemaPath(dp);
                const compiledNode = ctx.engine.schema.nodes.get(sp);
                if (!compiledNode || compiledNode.kind !== "array") {
                    throw new Error(
                        `Path '${dp}' does not reference an array node in schema '${ctx.engine.schema.formId}'.`,
                    );
                }

                const arrayNode = compiledNode.node as ArrayNode;
                const rawNodeOpts = (
                    arrayNode.pluginOptions as
                        | Readonly<Record<string, unknown>>
                        | undefined
                )?.[DRAFT_ROWS_OPTION_KEY] as DraftRowsNodeOptions | undefined;

                const surface =
                    opts?.surface ?? rawNodeOpts?.surface ?? "dialog";
                const conflictPolicy =
                    opts?.conflictPolicy ??
                    rawNodeOpts?.conflictPolicy ??
                    "reject";

                // Close any prior active or pending draft before opening a new one.
                close();
                const myEpoch = openEpoch;

                const arrayCtrl = ctx.engine.array(dp);
                const isNew = editIndex === null;
                let rowKey: RowKey | null = null;
                let baselineSnapshot: string | null = null;
                let seedValue: Json | undefined = opts?.initialValue;

                if (!isNew) {
                    const existingKey = arrayCtrl.keyAt(editIndex);
                    if (existingKey === undefined) {
                        throw new Error(
                            `Array index ${String(editIndex)} out of bounds for '${dp}'.`,
                        );
                    }
                    rowKey = existingKey;
                    const existingVal = ctx.engine.getValue(
                        `${dp}[${String(editIndex)}]`,
                    );
                    baselineSnapshot = stableJsonSnapshot(existingVal);
                    if (seedValue === undefined) {
                        seedValue =
                            existingVal === undefined
                                ? null
                                : (JSON.parse(baselineSnapshot) as Json);
                    }
                }

                const item = arrayNode.item;
                const isScalar = item.kind === "field";
                const scalarFieldId = isScalar ? item.id : undefined;

                let childNodes: FormSchema["nodes"];
                if (item.kind === "group") {
                    childNodes = (item as Group).nodes;
                } else {
                    childNodes = [item];
                }

                const childSchema: FormSchema = {
                    schemaVersion: ctx.engine.schema.schemaVersion,
                    formId: `${ctx.engine.schema.formId}:${sp}:draft`,
                    nodes: childNodes,
                    ...(ctx.engine.schema.schema.validation
                        ? { validation: ctx.engine.schema.schema.validation }
                        : {}),
                    ...(ctx.engine.schema.schema.policies
                        ? { policies: ctx.engine.schema.schema.policies }
                        : {}),
                };

                let initialValues: Readonly<Record<string, Json>> | undefined;
                if (isScalar && scalarFieldId !== undefined) {
                    if (seedValue !== undefined) {
                        initialValues = { [scalarFieldId]: seedValue };
                    }
                } else if (
                    seedValue !== undefined &&
                    seedValue !== null &&
                    typeof seedValue === "object" &&
                    !Array.isArray(seedValue)
                ) {
                    initialValues = seedValue as Record<string, Json>;
                }

                const childEngine = createFormEngine({
                    schema: childSchema,
                    ...(initialValues !== undefined
                        ? { values: initialValues }
                        : {}),
                    parentScope: {
                        parent: ctx.engine,
                        arrayPath: dp,
                        rowKey,
                    },
                });
                pendingEngines.add(childEngine);
                try {
                    await childEngine.ready;
                } finally {
                    pendingEngines.delete(childEngine);
                }

                const invalidated = myEpoch !== openEpoch || ctx.isDisposed();
                let disposed = invalidated;
                if (invalidated) {
                    childEngine.dispose();
                }

                const dispose = (): void => {
                    if (disposed) return;
                    disposed = true;
                    childEngine.dispose();
                    if (activeHandle === handle) {
                        setActive(null);
                    }
                };

                const runParentArrayWrite = (write: () => void): boolean => {
                    let parentCommitted = false;
                    const unsubCommit = ctx.engine.store.addCommitHook({
                        onAfterCommit: () => {
                            parentCommitted = true;
                        },
                    });
                    try {
                        write();
                    } finally {
                        unsubCommit();
                    }
                    return (
                        parentCommitted ||
                        !ctx.engine.store.lastTransactionAborted
                    );
                };

                const handle: DraftRowHandle = {
                    engine: childEngine,
                    arrayPath: dp,
                    rowKey,
                    isNew,
                    isScalar,
                    ...(scalarFieldId !== undefined ? { scalarFieldId } : {}),
                    surface,
                    conflictPolicy,
                    cancel: () => {
                        dispose();
                    },
                    dispose,
                    async commit(commitOpts): Promise<DraftRowCommitResult> {
                        if (disposed || ctx.isDisposed()) {
                            return { ok: false, reason: "disposed" };
                        }
                        const validation = await childEngine.validateSubtree(
                            () => true,
                            commitOpts,
                        );
                        if (disposed || ctx.isDisposed()) {
                            return { ok: false, reason: "disposed" };
                        }
                        if (!validation.valid) {
                            return {
                                ok: false,
                                reason: "invalid",
                                notices: validation.notices,
                            };
                        }

                        const rawValues = childEngine.getValues() as Json;
                        const committedValue: Json =
                            isScalar &&
                            scalarFieldId !== undefined &&
                            rawValues !== null &&
                            typeof rawValues === "object" &&
                            !Array.isArray(rawValues)
                                ? ((rawValues as Record<string, Json>)[
                                      scalarFieldId
                                  ] ?? null)
                                : rawValues;

                        if (isNew) {
                            const ok = runParentArrayWrite(() => {
                                arrayCtrl.append(committedValue);
                            });
                            if (!ok) {
                                return { ok: false, reason: "aborted" };
                            }
                            const nextIdx = arrayCtrl.get().rows.length - 1;
                            const nextKey = arrayCtrl.keyAt(nextIdx);
                            dispose();
                            return {
                                ok: true,
                                index: nextIdx,
                                ...(nextKey !== undefined
                                    ? { rowKey: nextKey }
                                    : {}),
                            };
                        }

                        const liveIdx = arrayCtrl.indexOf(rowKey!);
                        if (liveIdx === -1) {
                            return {
                                ok: false,
                                reason: "removed",
                                rowKey: rowKey!,
                            };
                        }

                        if (conflictPolicy === "reject") {
                            const currentSnap = stableJsonSnapshot(
                                ctx.engine.getValue(
                                    `${dp}[${String(liveIdx)}]`,
                                ),
                            );
                            if (currentSnap !== baselineSnapshot) {
                                return {
                                    ok: false,
                                    reason: "conflict",
                                    index: liveIdx,
                                    rowKey: rowKey!,
                                };
                            }
                        }

                        const ok = runParentArrayWrite(() => {
                            arrayCtrl.set(rowKey!, committedValue);
                        });
                        if (!ok) {
                            return {
                                ok: false,
                                reason: "aborted",
                                index: liveIdx,
                                rowKey: rowKey!,
                            };
                        }
                        dispose();
                        return {
                            ok: true,
                            index: liveIdx,
                            rowKey: rowKey!,
                        };
                    },
                };

                if (!invalidated) {
                    setActive(handle);
                }
                return handle;
            },
        };

        return {
            methods: {
                draftRows: () => controller,
            } satisfies DraftRowsMembers,
        };
    },
});
