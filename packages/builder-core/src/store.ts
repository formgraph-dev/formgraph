import type { Registry } from "@formgraph/engine";
import { type Readable, trackRead } from "@formgraph/engine/interop";
import type {
    CompileRegistry,
    Diagnostic,
    FormSchema,
    LayoutBreakpoint,
    Node,
} from "@formgraph/schema";

import {
    type BuilderCatalog,
    type BuilderNodeTemplate,
    canInsertTemplate,
    createDefaultCatalog,
} from "./catalog";
import {
    buildSchemaNotices,
    getHighestSeverity,
    summarizeNoticesByNode,
} from "./notices";
import type {
    AnyBuilderPlugin,
    BuilderActionDefinition,
    BuilderAfterCommandContext,
    BuilderBeforeCommandContext,
    BuilderCommandEvent,
    BuilderInsertKind,
    BuilderPluginActionsMap,
    BuilderPluginHandlesMap,
    BuilderPluginHooks,
    NodeUpdater,
} from "./plugins";
import {
    applyDropOnContainer,
    applyDropOnNode,
    createDesignSchema,
    deleteNode,
    duplicateNodeAtPath,
    extractBuilderSchemaState,
    findNodeAtPath,
    type FormMetadataPatch,
    insertNode,
    moveNode,
    reorderNode,
    resizeNodeSpan,
    swapNodes,
    updateFormMetadata,
    updateNodeAtPath,
} from "./tree";
import type {
    BuilderCommandResult,
    BuilderFailureReason,
    BuilderSchemaState,
    CanvasDropPayload,
    ContainerDropOptions,
    DesignSchemaResult,
    InsertNodeOptions,
    NodeDropEdge,
    NodeNoticeSummary,
    NodePath,
    NoticeSeverity,
    SchemaNotice,
    SchemaValidationResult,
} from "./types";
import { deepClone, deepEqual, samePath } from "./utils";
import { validateBuilderSchema } from "./validation";

interface MutableSlice<T> {
    readonly readable: Readable<T>;
    get(): T;
    set(next: T): boolean;
    notify(): void;
}

function createSlice<T>(initial: T): MutableSlice<T> {
    let value = initial;
    const listeners = new Set<() => void>();
    const readable: Readable<T> = {
        get() {
            trackRead(readable);
            return value;
        },
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
    return {
        readable,
        get: () => value,
        set(next: T) {
            if (Object.is(value, next)) return false;
            value = next;
            return true;
        },
        notify() {
            for (const listener of listeners) {
                listener();
            }
        },
    };
}

interface HistoryEntry {
    readonly schema: FormSchema;
    readonly selectedPath: NodePath | null;
}

export interface CreateBuilderStoreOptions<
    TPlugins extends readonly AnyBuilderPlugin[] = readonly [],
> {
    readonly initialSchema: FormSchema;
    readonly initialSelectedPath?: NodePath | null;
    readonly registry?: Registry<any> | CompileRegistry;
    readonly validateIcu?: boolean;
    readonly catalog?: BuilderCatalog;
    readonly plugins?: TPlugins;
    readonly historyLimit?: number;
    readonly historyCoalesceMs?: number;
}

export interface ReplaceSchemaOptions {
    readonly recordHistory?: boolean;
    readonly resetSelection?: boolean;
    readonly markClean?: boolean;
    readonly coalesce?: boolean;
}

export interface BuilderStore<
    TPlugins extends readonly AnyBuilderPlugin[] = readonly [],
> {
    readonly schema: Readable<FormSchema>;
    readonly state: Readable<BuilderSchemaState>;
    readonly selectedPath: Readable<NodePath | null>;
    readonly selectedNode: Readable<Node | null>;
    readonly validation: Readable<SchemaValidationResult>;
    readonly notices: Readable<readonly SchemaNotice[]>;
    readonly noticesByNode: Readable<ReadonlyMap<string, NodeNoticeSummary>>;
    readonly highestSeverity: Readable<NoticeSeverity | null>;
    readonly designSchema: Readable<DesignSchemaResult>;
    readonly canUndo: Readable<boolean>;
    readonly canRedo: Readable<boolean>;
    readonly dirty: Readable<boolean>;

    readonly catalog: BuilderCatalog;
    readonly actions: BuilderPluginActionsMap<TPlugins>;
    readonly plugins: BuilderPluginHandlesMap<TPlugins>;

    select(path: NodePath | null): void;
    replaceSchema(
        schema: FormSchema,
        options?: ReplaceSchemaOptions,
    ): BuilderCommandResult;
    updateFormMetadata(patch: FormMetadataPatch): BuilderCommandResult;
    insertNode(
        parentPath: NodePath,
        kind: BuilderInsertKind<TPlugins>,
        options?: InsertNodeOptions,
    ): BuilderCommandResult;
    updateNode(
        nodePath: NodePath,
        nextNodeOrUpdater: NodeUpdater,
    ): BuilderCommandResult;
    deleteNode(nodePath: NodePath): BuilderCommandResult;
    duplicateNode(nodePath: NodePath): BuilderCommandResult;
    reorderNode(
        parentPath: NodePath,
        nodeId: string,
        direction: "up" | "down",
    ): BuilderCommandResult;
    moveNode(
        sourceParentPath: NodePath,
        nodeId: string,
        targetParentPath: NodePath,
        targetIndex: number,
    ): BuilderCommandResult;
    swapNodes(
        sourceParentPath: NodePath,
        sourceNodeId: string,
        targetParentPath: NodePath,
        targetNodeId: string,
    ): BuilderCommandResult;
    resizeNodeSpan(
        nodePath: NodePath,
        span: number,
        breakpoint?: LayoutBreakpoint,
    ): BuilderCommandResult;
    dropOnNode(
        targetParentPath: NodePath,
        targetNodeId: string,
        edge: NodeDropEdge,
        payload: CanvasDropPayload,
    ): BuilderCommandResult;
    dropOnContainer(
        targetParentPath: NodePath,
        payload: CanvasDropPayload,
        options?: ContainerDropOptions,
    ): BuilderCommandResult;
    runAction<TPayload, TMeta>(
        action: BuilderActionDefinition<string, TPayload, TMeta>,
        payload: TPayload,
    ): BuilderCommandResult<TMeta>;
    undo(): boolean;
    redo(): boolean;
    markClean(): void;
    dispose(): void;
}

interface InstalledPlugin {
    readonly id: string;
    readonly hooks: BuilderPluginHooks<any>;
    readonly slice: MutableSlice<any>;
}

export function createBuilderStore<
    const TPlugins extends readonly AnyBuilderPlugin[] = readonly [],
>(options: CreateBuilderStoreOptions<TPlugins>): BuilderStore<TPlugins> {
    const historyLimit = Math.max(1, options.historyLimit ?? 100);
    const historyCoalesceMs = Math.max(0, options.historyCoalesceMs ?? 0);
    let lastCoalesceKey: string | null = null;
    let lastCoalesceAt = 0;

    const getCoalesceKey = (event: BuilderCommandEvent): string | null => {
        if (event.type === "updateNode") {
            return `updateNode:${event.nodePath.join("/")}`;
        }
        if (event.type === "updateFormMetadata") {
            return "updateFormMetadata";
        }
        if (event.type === "replaceSchema") {
            return "replaceSchema";
        }
        return null;
    };
    const pluginList = (options.plugins ?? []) as readonly AnyBuilderPlugin[];

    const pluginTemplates: BuilderNodeTemplate[] = [];
    for (const plugin of pluginList) {
        if (plugin.templates && plugin.templates.length > 0) {
            pluginTemplates.push(...plugin.templates);
        }
    }
    const baseCatalog = options.catalog ?? createDefaultCatalog();
    const catalog =
        pluginTemplates.length > 0
            ? baseCatalog.withTemplates(pluginTemplates)
            : baseCatalog;

    const initialSchema = deepClone(options.initialSchema);
    let cleanSchemaRef = initialSchema;
    const installedPlugins: InstalledPlugin[] = [];

    const computeDerived = (schema: FormSchema, selected: NodePath | null) => {
        const state = extractBuilderSchemaState(schema);
        const resolvedPath =
            selected && findNodeAtPath(state.nodes, selected) ? selected : null;
        const selectedNode = resolvedPath
            ? (findNodeAtPath(state.nodes, resolvedPath)?.node ?? null)
            : null;
        const baseValidation = validateBuilderSchema(schema, {
            ...(options.registry !== undefined
                ? { registry: options.registry }
                : {}),
            ...(options.validateIcu !== undefined
                ? { validateIcu: options.validateIcu }
                : {}),
        });
        let validation = baseValidation;
        if (installedPlugins.length > 0) {
            const extraDiagnostics: Diagnostic[] = [];
            for (const installed of installedPlugins) {
                const hook = installed.hooks.onValidate;
                if (!hook) continue;
                const added = hook({
                    schema,
                    state,
                    diagnostics: [
                        ...baseValidation.diagnostics,
                        ...extraDiagnostics,
                    ],
                    getState: () => installed.slice.get(),
                });
                if (added && added.length > 0) {
                    extraDiagnostics.push(...added);
                }
            }
            if (extraDiagnostics.length > 0) {
                const hasExtraError = extraDiagnostics.some(
                    (d) => !d.code.startsWith("W_"),
                );
                validation = {
                    ...baseValidation,
                    ok: baseValidation.ok && !hasExtraError,
                    diagnostics: [
                        ...baseValidation.diagnostics,
                        ...extraDiagnostics,
                    ],
                };
            }
        }
        const notices = buildSchemaNotices(validation, state.nodes);
        const noticesByNode = summarizeNoticesByNode(notices);
        const highestSeverity = getHighestSeverity(notices);
        const designSchema = createDesignSchema(schema);
        return {
            state,
            resolvedPath,
            selectedNode,
            validation,
            notices,
            noticesByNode,
            highestSeverity,
            designSchema,
        };
    };

    const initialDerived = computeDerived(
        initialSchema,
        options.initialSelectedPath ?? null,
    );

    const schemaSlice = createSlice<FormSchema>(initialSchema);
    const stateSlice = createSlice<BuilderSchemaState>(initialDerived.state);
    const selectedPathSlice = createSlice<NodePath | null>(
        initialDerived.resolvedPath,
    );
    const selectedNodeSlice = createSlice<Node | null>(
        initialDerived.selectedNode,
    );
    const validationSlice = createSlice<SchemaValidationResult>(
        initialDerived.validation,
    );
    const noticesSlice = createSlice<readonly SchemaNotice[]>(
        initialDerived.notices,
    );
    const noticesByNodeSlice = createSlice<
        ReadonlyMap<string, NodeNoticeSummary>
    >(initialDerived.noticesByNode);
    const highestSeveritySlice = createSlice<NoticeSeverity | null>(
        initialDerived.highestSeverity,
    );
    const designSchemaSlice = createSlice<DesignSchemaResult>(
        initialDerived.designSchema,
    );
    const canUndoSlice = createSlice<boolean>(false);
    const canRedoSlice = createSlice<boolean>(false);
    const dirtySlice = createSlice<boolean>(false);

    const undoStack: HistoryEntry[] = [];
    const redoStack: HistoryEntry[] = [];

    const flushSlices = (changed: readonly MutableSlice<any>[]) => {
        for (const slice of changed) {
            slice.notify();
        }
    };

    const applySchemaSnapshot = (
        nextSchema: FormSchema,
        nextSelectedPath: NodePath | null,
        precomputed?: ReturnType<typeof computeDerived>,
    ) => {
        const derived =
            precomputed ?? computeDerived(nextSchema, nextSelectedPath);
        const changed: MutableSlice<any>[] = [];
        if (schemaSlice.set(nextSchema)) changed.push(schemaSlice);
        if (stateSlice.set(derived.state)) changed.push(stateSlice);
        const prevPath = selectedPathSlice.get();
        const pathChanged =
            prevPath === null || derived.resolvedPath === null
                ? prevPath !== derived.resolvedPath
                : !samePath(prevPath, derived.resolvedPath);
        if (pathChanged && selectedPathSlice.set(derived.resolvedPath)) {
            changed.push(selectedPathSlice);
        }
        if (selectedNodeSlice.set(derived.selectedNode)) {
            changed.push(selectedNodeSlice);
        }
        if (validationSlice.set(derived.validation)) {
            changed.push(validationSlice);
        }
        if (noticesSlice.set(derived.notices)) changed.push(noticesSlice);
        if (noticesByNodeSlice.set(derived.noticesByNode)) {
            changed.push(noticesByNodeSlice);
        }
        if (highestSeveritySlice.set(derived.highestSeverity)) {
            changed.push(highestSeveritySlice);
        }
        if (designSchemaSlice.set(derived.designSchema)) {
            changed.push(designSchemaSlice);
        }
        if (canUndoSlice.set(undoStack.length > 0)) changed.push(canUndoSlice);
        if (canRedoSlice.set(redoStack.length > 0)) changed.push(canRedoSlice);
        if (dirtySlice.set(nextSchema !== cleanSchemaRef)) {
            changed.push(dirtySlice);
        }
        flushSlices(changed);
        return derived.resolvedPath;
    };

    const pluginHandlesRecord: Record<string, unknown> = {};
    const boundActionsRecord: Record<string, unknown> = {};

    const runBeforeHooks = (
        event: BuilderCommandEvent,
    ):
        | { readonly ok: true }
        | {
              readonly ok: false;
              readonly reason: BuilderFailureReason;
              readonly message?: string;
          } => {
        const baseCtx: BuilderBeforeCommandContext = {
            event,
            schema: schemaSlice.get(),
            selectedPath: selectedPathSlice.get(),
        };
        for (const inst of installedPlugins) {
            if (!inst.hooks.beforeCommand) continue;
            const res = inst.hooks.beforeCommand({
                ...baseCtx,
                getState: () => inst.slice.get(),
                setState: (next) => {
                    const prev = inst.slice.get();
                    const resolved =
                        typeof next === "function"
                            ? (next as (p: any) => any)(prev)
                            : next;
                    if (inst.slice.set(resolved)) {
                        inst.slice.notify();
                    }
                },
            });
            if (res && res.ok === false) {
                return res;
            }
        }
        return { ok: true };
    };

    const runAfterHooks = (
        event: BuilderCommandEvent,
        prevSchema: FormSchema,
        nextSchema: FormSchema,
        activePath: NodePath | null,
    ) => {
        const baseCtx: BuilderAfterCommandContext = {
            event,
            prevSchema,
            nextSchema,
            activePath,
        };
        for (const inst of installedPlugins) {
            if (!inst.hooks.afterCommand) continue;
            inst.hooks.afterCommand({
                ...baseCtx,
                getState: () => inst.slice.get(),
                setState: (next) => {
                    const prev = inst.slice.get();
                    const resolved =
                        typeof next === "function"
                            ? (next as (p: any) => any)(prev)
                            : next;
                    if (inst.slice.set(resolved)) {
                        inst.slice.notify();
                    }
                },
            });
        }
    };

    const commitMutation = (
        event: BuilderCommandEvent,
        nextSchema: FormSchema,
        nextActivePath: NodePath | null,
        commitOptions?: {
            readonly recordHistory?: boolean;
            readonly markClean?: boolean;
            readonly coalesce?: boolean;
        },
    ): NodePath | null => {
        const prevSchema = schemaSlice.get();
        const prevSelectedPath = selectedPathSlice.get();
        if (deepEqual(prevSchema, nextSchema)) {
            const derived = computeDerived(prevSchema, nextActivePath);
            lastCoalesceKey = null;
            lastCoalesceAt = 0;
            if (commitOptions?.markClean) {
                cleanSchemaRef = prevSchema;
            }
            const resolvedPath = applySchemaSnapshot(
                prevSchema,
                nextActivePath,
                derived,
            );
            runAfterHooks(event, prevSchema, prevSchema, resolvedPath);
            return resolvedPath;
        }
        const derived = computeDerived(nextSchema, nextActivePath);
        const allowCoalesce = commitOptions?.coalesce !== false;
        if (commitOptions?.recordHistory !== false) {
            const key =
                allowCoalesce && historyCoalesceMs > 0
                    ? getCoalesceKey(event)
                    : null;
            const now = Date.now();
            const shouldCoalesce =
                key !== null &&
                key === lastCoalesceKey &&
                undoStack.length > 0 &&
                now - lastCoalesceAt <= historyCoalesceMs;
            if (!shouldCoalesce) {
                undoStack.push({
                    schema: prevSchema,
                    selectedPath: prevSelectedPath,
                });
                if (undoStack.length > historyLimit) {
                    undoStack.shift();
                }
            }
            lastCoalesceKey = allowCoalesce ? key : null;
            lastCoalesceAt = allowCoalesce ? now : 0;
        } else {
            lastCoalesceKey = null;
            lastCoalesceAt = 0;
        }
        redoStack.length = 0;
        if (commitOptions?.markClean) {
            cleanSchemaRef = nextSchema;
            lastCoalesceKey = null;
            lastCoalesceAt = 0;
        }
        const resolvedPath = applySchemaSnapshot(
            nextSchema,
            nextActivePath,
            derived,
        );
        if (
            commitOptions?.recordHistory !== false &&
            allowCoalesce &&
            !commitOptions?.markClean &&
            historyCoalesceMs > 0 &&
            event.type === "updateNode" &&
            resolvedPath
        ) {
            lastCoalesceKey = `updateNode:${resolvedPath.join("/")}`;
        }
        runAfterHooks(event, prevSchema, nextSchema, resolvedPath);
        return resolvedPath;
    };

    const runAction = <TPayload, TMeta>(
        action: BuilderActionDefinition<string, TPayload, TMeta>,
        payload: TPayload,
    ): BuilderCommandResult<TMeta> => {
        const event: BuilderCommandEvent = {
            type: "customAction",
            actionName: action.name,
            payload,
        };
        const guard = runBeforeHooks(event);
        if (!guard.ok) return guard;

        const res = action.execute(
            {
                schema: schemaSlice.get(),
                selectedPath: selectedPathSlice.get(),
                catalog,
            },
            payload,
        );
        if (!res.ok) return res;

        const nextActive =
            res.activePath !== undefined
                ? res.activePath
                : selectedPathSlice.get();
        const resolvedPath = commitMutation(
            event,
            res.schema,
            nextActive,
            res.recordHistory !== undefined
                ? { recordHistory: res.recordHistory }
                : undefined,
        );
        if ("meta" in res) {
            return {
                ok: true,
                activePath: resolvedPath,
                meta: res.meta,
            } as BuilderCommandResult<TMeta>;
        }
        return {
            ok: true,
            activePath: resolvedPath,
        } as BuilderCommandResult<TMeta>;
    };

    for (const plugin of pluginList) {
        const slice = createSlice<any>(plugin.initialState);
        const setupResult = plugin.setup?.({
            getSchema: () => schemaSlice.get(),
            getSelectedPath: () => selectedPathSlice.get(),
            getState: () => slice.get(),
            setState: (next) => {
                const prev = slice.get();
                const resolved =
                    typeof next === "function"
                        ? (next as (p: any) => any)(prev)
                        : next;
                if (slice.set(resolved)) {
                    slice.notify();
                }
            },
            runAction,
        });

        const hooks: BuilderPluginHooks<any> = setupResult ?? {};
        const api =
            setupResult && "api" in setupResult && setupResult.api
                ? setupResult.api
                : {};

        installedPlugins.push({
            id: plugin.id,
            hooks,
            slice,
        });

        pluginHandlesRecord[plugin.id] = {
            state: slice.readable,
            api,
        };

        if (plugin.actions) {
            for (const [key, actionDef] of Object.entries(plugin.actions)) {
                boundActionsRecord[key] = (payload?: unknown) =>
                    runAction(
                        actionDef as BuilderActionDefinition<
                            string,
                            unknown,
                            unknown
                        >,
                        payload,
                    );
            }
        }
    }

    if (installedPlugins.some((p) => p.hooks.onValidate !== undefined)) {
        applySchemaSnapshot(schemaSlice.get(), selectedPathSlice.get());
    }

    const select = (path: NodePath | null): void => {
        const currentNodes = stateSlice.get().nodes;
        const resolved =
            path && findNodeAtPath(currentNodes, path) ? path : null;
        const nextNode = resolved
            ? (findNodeAtPath(currentNodes, resolved)?.node ?? null)
            : null;
        const prev = selectedPathSlice.get();
        const pathChanged =
            prev === null || resolved === null
                ? prev !== resolved
                : !samePath(prev, resolved);
        const changed: MutableSlice<any>[] = [];
        if (pathChanged && selectedPathSlice.set(resolved)) {
            changed.push(selectedPathSlice);
        }
        if (selectedNodeSlice.set(nextNode)) {
            changed.push(selectedNodeSlice);
        }
        flushSlices(changed);
    };

    return {
        schema: schemaSlice.readable,
        state: stateSlice.readable,
        selectedPath: selectedPathSlice.readable,
        selectedNode: selectedNodeSlice.readable,
        validation: validationSlice.readable,
        notices: noticesSlice.readable,
        noticesByNode: noticesByNodeSlice.readable,
        highestSeverity: highestSeveritySlice.readable,
        designSchema: designSchemaSlice.readable,
        canUndo: canUndoSlice.readable,
        canRedo: canRedoSlice.readable,
        dirty: dirtySlice.readable,

        catalog,
        actions: boundActionsRecord as BuilderPluginActionsMap<TPlugins>,
        plugins: pluginHandlesRecord as BuilderPluginHandlesMap<TPlugins>,

        select,

        replaceSchema(nextSchema, replaceOptions) {
            const cloned = deepClone(nextSchema);
            const event: BuilderCommandEvent = {
                type: "replaceSchema",
                schema: cloned,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const nextSelected = replaceOptions?.resetSelection
                ? null
                : selectedPathSlice.get();
            const resolvedPath = commitMutation(event, cloned, nextSelected, {
                ...(replaceOptions?.recordHistory !== undefined
                    ? { recordHistory: replaceOptions.recordHistory }
                    : {}),
                ...(replaceOptions?.markClean !== undefined
                    ? { markClean: replaceOptions.markClean }
                    : {}),
                ...(replaceOptions?.coalesce !== undefined
                    ? { coalesce: replaceOptions.coalesce }
                    : {}),
            });
            return { ok: true, activePath: resolvedPath };
        },

        updateFormMetadata(patch) {
            const event: BuilderCommandEvent = {
                type: "updateFormMetadata",
                patch,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const nextSchema = updateFormMetadata(schemaSlice.get(), patch);
            const resolvedPath = commitMutation(
                event,
                nextSchema,
                selectedPathSlice.get(),
            );
            return { ok: true, activePath: resolvedPath };
        },

        insertNode(parentPath, kind, insertOptions) {
            const event: BuilderCommandEvent = {
                type: "insertNode",
                parentPath,
                kind,
                ...(insertOptions?.index !== undefined
                    ? { index: insertOptions.index }
                    : {}),
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const template = catalog.get(kind);
            if (!template) {
                return {
                    ok: false,
                    reason: "unknown-template",
                    message: `Unknown node template "${kind}".`,
                };
            }
            const currentSchema = schemaSlice.get();
            const parentNode =
                parentPath.length > 0
                    ? (findNodeAtPath(currentSchema.nodes, parentPath)?.node ??
                      null)
                    : null;
            if (
                !canInsertTemplate(template, {
                    schema: currentSchema,
                    parentPath,
                    parentNode,
                })
            ) {
                return {
                    ok: false,
                    reason: "blocked-by-guard",
                    message: `Template "${kind}" cannot be inserted at this location.`,
                };
            }
            const res = insertNode(currentSchema, parentPath, kind, {
                ...(insertOptions?.index !== undefined
                    ? { index: insertOptions.index }
                    : {}),
                catalog,
            });
            if (!res) {
                return {
                    ok: false,
                    reason: "invalid-target",
                    message: "Target container was not found.",
                };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.insertedPath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        updateNode(nodePath, nextNodeOrUpdater) {
            const event: BuilderCommandEvent = {
                type: "updateNode",
                nodePath,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const res = updateNodeAtPath(
                schemaSlice.get(),
                nodePath,
                nextNodeOrUpdater,
            );
            if (!res) {
                return { ok: false, reason: "node-not-found" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.updatedPath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        deleteNode(nodePath) {
            const event: BuilderCommandEvent = {
                type: "deleteNode",
                nodePath,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const res = deleteNode(schemaSlice.get(), nodePath);
            if (!res) {
                return { ok: false, reason: "node-not-found" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.nextSelectedPath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        duplicateNode(nodePath) {
            const event: BuilderCommandEvent = {
                type: "duplicateNode",
                nodePath,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const res = duplicateNodeAtPath(schemaSlice.get(), nodePath);
            if (!res) {
                return { ok: false, reason: "node-not-found" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.duplicatedPath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        reorderNode(parentPath, nodeId, direction) {
            const event: BuilderCommandEvent = {
                type: "reorderNode",
                parentPath,
                nodeId,
                direction,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const res = reorderNode(
                schemaSlice.get(),
                parentPath,
                nodeId,
                direction,
            );
            if (!res) {
                return { ok: false, reason: "no-op" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.movedPath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        moveNode(sourceParentPath, nodeId, targetParentPath, targetIndex) {
            const event: BuilderCommandEvent = {
                type: "moveNode",
                sourceParentPath,
                nodeId,
                targetParentPath,
                targetIndex,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const res = moveNode(
                schemaSlice.get(),
                sourceParentPath,
                nodeId,
                targetParentPath,
                targetIndex,
            );
            if (!res) {
                return { ok: false, reason: "invalid-target" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.movedPath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        swapNodes(
            sourceParentPath,
            sourceNodeId,
            targetParentPath,
            targetNodeId,
        ) {
            const event: BuilderCommandEvent = {
                type: "swapNodes",
                sourceParentPath,
                sourceNodeId,
                targetParentPath,
                targetNodeId,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const res = swapNodes(
                schemaSlice.get(),
                sourceParentPath,
                sourceNodeId,
                targetParentPath,
                targetNodeId,
            );
            if (!res) {
                return { ok: false, reason: "invalid-target" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.activePath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        resizeNodeSpan(nodePath, span, breakpoint) {
            const event: BuilderCommandEvent = {
                type: "resizeNodeSpan",
                nodePath,
                span,
                ...(breakpoint !== undefined ? { breakpoint } : {}),
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const nextSchema = resizeNodeSpan(
                schemaSlice.get(),
                nodePath,
                span,
                breakpoint,
            );
            if (!nextSchema) {
                return { ok: false, reason: "node-not-found" };
            }
            const resolvedPath = commitMutation(
                event,
                nextSchema,
                selectedPathSlice.get(),
            );
            return { ok: true, activePath: resolvedPath };
        },

        dropOnNode(targetParentPath, targetNodeId, edge, payload) {
            const event: BuilderCommandEvent = {
                type: "dropOnNode",
                targetParentPath,
                targetNodeId,
                edge,
                payload,
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const currentSchema = schemaSlice.get();
            if (payload.kind === "palette") {
                const template = catalog.get(payload.addKind);
                if (!template) {
                    return {
                        ok: false,
                        reason: "unknown-template",
                        message: `Unknown node template "${payload.addKind}".`,
                    };
                }
                const parentNode =
                    targetParentPath.length > 0
                        ? (findNodeAtPath(currentSchema.nodes, targetParentPath)
                              ?.node ?? null)
                        : null;
                if (
                    !canInsertTemplate(template, {
                        schema: currentSchema,
                        parentPath: targetParentPath,
                        parentNode,
                    })
                ) {
                    return {
                        ok: false,
                        reason: "blocked-by-guard",
                        message: `Template "${payload.addKind}" cannot be inserted at this location.`,
                    };
                }
            }
            const res = applyDropOnNode(
                currentSchema,
                targetParentPath,
                targetNodeId,
                edge,
                payload,
                { catalog },
            );
            if (!res) {
                return { ok: false, reason: "invalid-target" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.activePath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        dropOnContainer(targetParentPath, payload, dropOptions) {
            const event: BuilderCommandEvent = {
                type: "dropOnContainer",
                targetParentPath,
                payload,
                ...(dropOptions !== undefined ? { options: dropOptions } : {}),
            };
            const guard = runBeforeHooks(event);
            if (!guard.ok) return guard;
            const currentSchema = schemaSlice.get();
            if (payload.kind === "palette") {
                const template = catalog.get(payload.addKind);
                if (!template) {
                    return {
                        ok: false,
                        reason: "unknown-template",
                        message: `Unknown node template "${payload.addKind}".`,
                    };
                }
                const parentNode =
                    targetParentPath.length > 0
                        ? (findNodeAtPath(currentSchema.nodes, targetParentPath)
                              ?.node ?? null)
                        : null;
                if (
                    !canInsertTemplate(template, {
                        schema: currentSchema,
                        parentPath: targetParentPath,
                        parentNode,
                    })
                ) {
                    return {
                        ok: false,
                        reason: "blocked-by-guard",
                        message: `Template "${payload.addKind}" cannot be inserted at this location.`,
                    };
                }
            }
            const res = applyDropOnContainer(
                currentSchema,
                targetParentPath,
                payload,
                {
                    ...dropOptions,
                    catalog,
                },
            );
            if (!res) {
                return { ok: false, reason: "invalid-target" };
            }
            const resolvedPath = commitMutation(
                event,
                res.schema,
                res.activePath,
            );
            return { ok: true, activePath: resolvedPath };
        },

        runAction,

        undo() {
            const entry = undoStack[undoStack.length - 1];
            if (!entry) return false;
            const derived = computeDerived(entry.schema, entry.selectedPath);
            undoStack.pop();
            lastCoalesceKey = null;
            lastCoalesceAt = 0;
            redoStack.push({
                schema: schemaSlice.get(),
                selectedPath: selectedPathSlice.get(),
            });
            applySchemaSnapshot(entry.schema, entry.selectedPath, derived);
            return true;
        },

        redo() {
            const entry = redoStack[redoStack.length - 1];
            if (!entry) return false;
            const derived = computeDerived(entry.schema, entry.selectedPath);
            redoStack.pop();
            lastCoalesceKey = null;
            lastCoalesceAt = 0;
            undoStack.push({
                schema: schemaSlice.get(),
                selectedPath: selectedPathSlice.get(),
            });
            applySchemaSnapshot(entry.schema, entry.selectedPath, derived);
            return true;
        },

        markClean() {
            lastCoalesceKey = null;
            lastCoalesceAt = 0;
            cleanSchemaRef = schemaSlice.get();
            if (dirtySlice.set(false)) {
                dirtySlice.notify();
            }
        },

        dispose() {
            for (const inst of installedPlugins) {
                inst.hooks.dispose?.();
            }
        },
    };
}
