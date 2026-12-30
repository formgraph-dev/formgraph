import type { Readable } from "@formgraph/engine/interop";
import type {
    Diagnostic,
    FormSchema,
    LayoutBreakpoint,
    Node,
} from "@formgraph/schema";

import type { BuilderCatalog, BuilderNodeTemplate } from "./catalog";
import type { FormMetadataPatch } from "./tree";
import type {
    BuilderAddKind,
    BuilderCommandResult,
    BuilderFailureReason,
    BuilderSchemaState,
    CanvasDropPayload,
    ContainerDropOptions,
    NodeDropEdge,
    NodePath,
} from "./types";

export interface BuilderActionExecuteContext {
    readonly schema: FormSchema;
    readonly selectedPath: NodePath | null;
    readonly catalog: BuilderCatalog;
}

export type BuilderActionCommitResult<TMeta = void> =
    | ([TMeta] extends [void]
          ? {
                readonly ok: true;
                readonly schema: FormSchema;
                readonly activePath?: NodePath | null;
                readonly recordHistory?: boolean;
            }
          : {
                readonly ok: true;
                readonly schema: FormSchema;
                readonly activePath?: NodePath | null;
                readonly recordHistory?: boolean;
                readonly meta: TMeta;
            })
    | {
          readonly ok: false;
          readonly reason: BuilderFailureReason;
          readonly message?: string;
      };

export interface BuilderActionDefinition<
    TName extends string = string,
    TPayload = void,
    TMeta = void,
> {
    readonly name: TName;
    readonly execute: (
        ctx: BuilderActionExecuteContext,
        payload: TPayload,
    ) => BuilderActionCommitResult<TMeta>;
}

export function defineBuilderAction<
    const TName extends string,
    TPayload = void,
    TMeta = void,
>(
    def: BuilderActionDefinition<TName, TPayload, TMeta>,
): BuilderActionDefinition<TName, TPayload, TMeta> {
    return def;
}

export type BuilderCommandEvent =
    | {
          readonly type: "replaceSchema";
          readonly schema: FormSchema;
      }
    | {
          readonly type: "updateFormMetadata";
          readonly patch: FormMetadataPatch;
      }
    | {
          readonly type: "insertNode";
          readonly parentPath: NodePath;
          readonly kind: string;
          readonly index?: number | null;
      }
    | {
          readonly type: "updateNode";
          readonly nodePath: NodePath;
      }
    | {
          readonly type: "deleteNode";
          readonly nodePath: NodePath;
      }
    | {
          readonly type: "duplicateNode";
          readonly nodePath: NodePath;
      }
    | {
          readonly type: "reorderNode";
          readonly parentPath: NodePath;
          readonly nodeId: string;
          readonly direction: "up" | "down";
      }
    | {
          readonly type: "moveNode";
          readonly sourceParentPath: NodePath;
          readonly nodeId: string;
          readonly targetParentPath: NodePath;
          readonly targetIndex: number;
      }
    | {
          readonly type: "swapNodes";
          readonly sourceParentPath: NodePath;
          readonly sourceNodeId: string;
          readonly targetParentPath: NodePath;
          readonly targetNodeId: string;
      }
    | {
          readonly type: "resizeNodeSpan";
          readonly nodePath: NodePath;
          readonly span: number;
          readonly breakpoint?: LayoutBreakpoint;
      }
    | {
          readonly type: "dropOnNode";
          readonly targetParentPath: NodePath;
          readonly targetNodeId: string;
          readonly edge: NodeDropEdge;
          readonly payload: CanvasDropPayload;
      }
    | {
          readonly type: "dropOnContainer";
          readonly targetParentPath: NodePath;
          readonly payload: CanvasDropPayload;
          readonly options?: ContainerDropOptions;
      }
    | {
          readonly type: "customAction";
          readonly actionName: string;
          readonly payload: unknown;
      };

export interface BuilderBeforeCommandContext {
    readonly event: BuilderCommandEvent;
    readonly schema: FormSchema;
    readonly selectedPath: NodePath | null;
}

export interface BuilderAfterCommandContext {
    readonly event: BuilderCommandEvent;
    readonly prevSchema: FormSchema;
    readonly nextSchema: FormSchema;
    readonly activePath: NodePath | null;
}

export type BuilderBeforeCommandResult =
    | void
    | { readonly ok: true }
    | {
          readonly ok: false;
          readonly reason: BuilderFailureReason;
          readonly message?: string;
      };

export interface BuilderPluginSetupContext<TState> {
    readonly getSchema: () => FormSchema;
    readonly getSelectedPath: () => NodePath | null;
    readonly getState: () => TState;
    readonly setState: (next: TState | ((prev: TState) => TState)) => void;
    readonly runAction: <TPayload, TMeta>(
        action: BuilderActionDefinition<string, TPayload, TMeta>,
        payload: TPayload,
    ) => BuilderCommandResult<TMeta>;
}

export interface BuilderValidateHookContext<TState> {
    readonly schema: FormSchema;
    readonly state: BuilderSchemaState;
    readonly diagnostics: readonly Diagnostic[];
    readonly getState: () => TState;
}

export interface BuilderPluginHooks<TState> {
    readonly beforeCommand?: (
        ctx: BuilderBeforeCommandContext & {
            readonly getState: () => TState;
            readonly setState: (
                next: TState | ((prev: TState) => TState),
            ) => void;
        },
    ) => BuilderBeforeCommandResult;
    readonly afterCommand?: (
        ctx: BuilderAfterCommandContext & {
            readonly getState: () => TState;
            readonly setState: (
                next: TState | ((prev: TState) => TState),
            ) => void;
        },
    ) => void;
    readonly onValidate?: (
        ctx: BuilderValidateHookContext<TState>,
    ) => readonly Diagnostic[] | void;
    readonly dispose?: () => void;
}

export type BuilderActionMap = Readonly<
    Record<string, BuilderActionDefinition<string, any, any>>
>;

type PluginInitialStateField<TState> = undefined extends TState
    ? { readonly initialState?: TState }
    : { readonly initialState: TState };

export type BuilderPlugin<
    TId extends string = string,
    TState = undefined,
    TActions extends BuilderActionMap = Record<never, never>,
    TTemplateKind extends string = never,
    TApi extends Readonly<Record<string, unknown>> = Record<never, never>,
> = {
    readonly id: TId;
    readonly templates?: readonly BuilderNodeTemplate<TTemplateKind>[];
    readonly actions?: TActions;
    readonly setup?: (
        ctx: BuilderPluginSetupContext<TState>,
    ) => (BuilderPluginHooks<TState> & { readonly api?: TApi }) | void;
} & PluginInitialStateField<TState>;

export function defineBuilderPlugin<
    const TId extends string,
    TState = undefined,
    const TActions extends BuilderActionMap = Record<never, never>,
    const TTemplateKind extends string = never,
    TApi extends Readonly<Record<string, unknown>> = Record<never, never>,
>(
    plugin: BuilderPlugin<TId, TState, TActions, TTemplateKind, TApi>,
): BuilderPlugin<TId, TState, TActions, TTemplateKind, TApi> {
    return plugin;
}

export type UnionToIntersection<U> = (
    U extends unknown ? (k: U) => void : never
) extends (k: infer I) => void
    ? I
    : never;

export type BoundBuilderAction<TAction> =
    TAction extends BuilderActionDefinition<string, infer TPayload, infer TMeta>
        ? [TPayload] extends [void]
            ? () => BuilderCommandResult<TMeta>
            : (payload: TPayload) => BuilderCommandResult<TMeta>
        : never;

export type BoundActionsFromMap<TActions> = {
    readonly [K in keyof TActions]: BoundBuilderAction<TActions[K]>;
};

export type BuilderPluginTemplateKinds<
    TPlugins extends readonly BuilderPlugin<any, any, any, any, any>[],
> =
    TPlugins[number] extends BuilderPlugin<any, any, any, infer TK, any>
        ? TK
        : never;

export type BuilderInsertKind<
    TPlugins extends readonly BuilderPlugin<any, any, any, any, any>[],
> = BuilderAddKind | BuilderPluginTemplateKinds<TPlugins>;

type PluginActionsUnion<
    TPlugins extends readonly BuilderPlugin<any, any, any, any, any>[],
> = {
    [I in keyof TPlugins]: TPlugins[I] extends BuilderPlugin<
        any,
        any,
        infer TActions,
        any,
        any
    >
        ? BoundActionsFromMap<TActions>
        : Record<never, never>;
}[number];

export type BuilderPluginActionsMap<
    TPlugins extends readonly BuilderPlugin<any, any, any, any, any>[],
> = [TPlugins[number]] extends [never]
    ? Readonly<Record<never, never>>
    : UnionToIntersection<PluginActionsUnion<TPlugins>>;

export interface BuilderPluginHandle<
    TState,
    TApi extends Readonly<Record<string, unknown>>,
> {
    readonly state: Readable<TState>;
    readonly api: TApi;
}

type PluginHandleEntry<P> =
    P extends BuilderPlugin<infer TId, infer TState, any, any, infer TApi>
        ? { readonly [K in TId]: BuilderPluginHandle<TState, TApi> }
        : Record<never, never>;

export type BuilderPluginHandlesMap<
    TPlugins extends readonly BuilderPlugin<any, any, any, any, any>[],
> = [TPlugins[number]] extends [never]
    ? Readonly<Record<never, never>>
    : UnionToIntersection<PluginHandleEntry<TPlugins[number]>>;

export type AnyBuilderPlugin = BuilderPlugin<any, any, any, any, any>;

export type NodeUpdater = Node | ((current: Node) => Node);
