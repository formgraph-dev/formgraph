import type {
    DataPath,
    Json,
    PatchOf,
    PathsOf,
    RegistryEntries,
    RegistryLike,
    StandardSchemaV1,
    Text,
} from "@formgraph/schema";

import type { FieldController, FormEngine } from "./engine.js";
import type { Notice, NoticeInput, SeverityConfig } from "./notices.js";
import {
    EngineDiagnosticError,
    type CoreOrigin,
    type OriginPolicy,
    type WriteOrigin,
} from "./origins.js";
import type { Readable } from "./readable.js";
import type { CommitHooks, FormSnapshot, FormStore } from "./store.js";
import type { TextFormat } from "./text.js";
import type { ValidatorRegistration } from "./validation.js";

// ---------------------------------------------------------------------------
// Plugin meta slices & store access (docs/design/03-state-model.md §8.1)
// ---------------------------------------------------------------------------

export interface Slice<T extends Json = Json, Name extends string = string> {
    readonly name: Name;
    readonly init: T;
    get(): T;
}

export type CoreMetaKey =
    | "rows"
    | "baselineRows"
    | "stash"
    | "conflict"
    | "touched"
    | "visited"
    | "field";

export type StoreReader = Pick<FormStore, "snapshot" | "select" | "selectForm">;

export interface SliceAccess {
    readonly values: boolean;
    readonly core: CoreMetaKey;
    readonly notices: boolean;
    readonly slices: string;
}

export type OwnSlices<Name extends string = string> = {
    readonly values: true;
    readonly core: never;
    readonly notices: false;
    readonly slices: `${Name}-${string}`;
};

export type AllSlices = {
    readonly values: true;
    readonly core: CoreMetaKey;
    readonly notices: true;
    readonly slices: string;
};

export type PluginTx<S extends SliceAccess> = (S["values"] extends true
    ? {
          set(path: DataPath, value: Json): void;
          delete(path: DataPath): void;
      }
    : Record<never, never>) &
    ([S["core"]] extends [never]
        ? Record<never, never>
        : {
              meta(key: S["core"], path: DataPath, patch: Json): void;
          }) &
    (S["notices"] extends true
        ? {
              notices(
                  path: DataPath,
                  source: Notice["source"],
                  list: readonly NoticeInput[],
              ): void;
          }
        : Record<never, never>) &
    ([S["slices"]] extends [never]
        ? Record<never, never>
        : {
              slice<N extends S["slices"], T extends Json>(
                  s: Slice<T, N>,
                  next: T,
              ): void;
          });

export interface BasePluginStore<O extends string, S extends SliceAccess> {
    readonly read: StoreReader;
    commit(origin: O, fn: (tx: PluginTx<S>) => void): void;
}

export type PluginStore<Name extends string = string> = BasePluginStore<
    `x-${string}`,
    OwnSlices<Name>
>;

export type PrivilegedPluginStore = BasePluginStore<
    CoreOrigin | "history" | "restore" | `x-${string}`,
    AllSlices
>;

// ---------------------------------------------------------------------------
// Submit hooks, controller extensions & plugin context (03 §8.1)
// ---------------------------------------------------------------------------

export type SubmitHookEvent = "before" | "success" | "failure";

export interface SubmitHookPayload {
    readonly mode: "full" | "patch";
    readonly payload?: Json;
    readonly result?: unknown;
}

export type SubmitHookResult = void | {
    readonly stop: true;
    readonly reason: `x-${string}`;
    readonly notices?: readonly NoticeInput[];
};

export type SubmitHook = (
    payload: SubmitHookPayload,
) => SubmitHookResult | Promise<SubmitHookResult>;

export interface ControllerExtensionResult<
    M extends Record<string, unknown> = Record<string, unknown>,
> {
    readonly members: M;
    dispose?(): void;
}

export interface ControllerExtensionRegistration<
    M extends Record<string, unknown> = Record<string, unknown>,
> {
    readonly pluginName: string;
    readonly fieldTypes?: readonly string[];
    readonly create: (
        controller: FieldController<Json>,
    ) => ControllerExtensionResult<M>;
}

export type FieldPendingState = "idle" | "busy" | "failed";

export interface FieldTypePluginRegistration {
    readonly value: StandardSchemaV1<unknown, unknown>;
    readonly config?: StandardSchemaV1<unknown, unknown>;
    readonly ui?: StandardSchemaV1<unknown, unknown>;
    readonly empty: unknown;
    readonly equals?: (a: unknown, b: unknown) => boolean;
    readonly isEmpty?: (value: unknown) => boolean;
    readonly pending?: (value: unknown) => FieldPendingState;
    readonly toSnapshot?: (value: unknown) => Json | undefined;
}

export interface PluginRegisters {
    readonly fieldTypes?: Readonly<Record<string, FieldTypePluginRegistration>>;
    readonly validators?: Readonly<Record<string, ValidatorRegistration>>;
    readonly severities?: Readonly<Record<string, SeverityConfig>>;
}

export interface PluginContext<
    Name extends string = string,
    Privileged extends boolean = false,
> {
    readonly engine: FormEngine;
    readonly store: Privileged extends true
        ? PrivilegedPluginStore
        : PluginStore<Name>;
    readonly origins: {
        register(name: string, policy: OriginPolicy): void;
    };
    readonly meta: {
        slice<T extends Json>(
            name: Privileged extends true ? string : `${Name}-${string}`,
            init: T,
        ): Slice<T, Privileged extends true ? string : `${Name}-${string}`>;
    };
    use(hooks: CommitHooks): void;
    readonly submission: {
        on(event: SubmitHookEvent, fn: SubmitHook): void;
    };
    readonly notices: {
        set(key: string, notices: readonly NoticeInput[]): void;
    };
    readonly controllers: {
        extend<M extends Record<string, unknown>>(
            create: (
                controller: FieldController<Json>,
            ) => ControllerExtensionResult<M>,
            opts?: { readonly fieldTypes?: readonly string[] },
        ): void;
    };
    readonly text: {
        setFormat(f: TextFormat): void;
        messages(m: Readonly<Record<string, Text>>): void;
    };
    onReveal(fn: (path: DataPath) => void | Promise<void>): void;
    onDispose(fn: () => void): void;
}

export interface PluginInstance<
    Members extends Record<string, unknown> = Record<string, unknown>,
> {
    readonly methods?: Members;
    exportState?(): Json;
    resumeState?(state: Json): void;
}

export interface PluginDefinition<
    Name extends string = string,
    Opts = void,
    Members extends Record<string, unknown> = Record<never, never>,
    R extends PluginRegisters = Record<never, never>,
    Privileged extends boolean = false,
> {
    readonly requires?: readonly string[];
    readonly registers?: R;
    readonly privileged?: Privileged;
    setup(
        ctx: PluginContext<Name, Privileged>,
        opts: Opts,
    ): PluginInstance<Members> | void;
}

export interface PluginFactory<
    Name extends string = string,
    Opts = void,
    Members extends Record<string, unknown> = Record<never, never>,
    R extends PluginRegisters = Record<never, never>,
    TopLevel extends Record<string, unknown> = Record<never, never>,
> {
    readonly name: Name;
    readonly requires?: readonly string[];
    readonly registers?: R;
    readonly privileged?: boolean;
    readonly __types?: {
        readonly opts: Opts;
        readonly members: Members;
        readonly topLevel: TopLevel;
    };
    setup(
        ctx: PluginContext<Name, boolean>,
        opts: Opts,
    ): PluginInstance<Members> | void;
}

export type BuiltInPluginName =
    | "history"
    | "drafts"
    | "wizard"
    | "assets"
    | "icu"
    | "debug";

export const BUILT_IN_PLUGIN_NAMES: ReadonlySet<string> = new Set([
    "history",
    "drafts",
    "wizard",
    "assets",
    "icu",
    "debug",
]);

export function isBuiltInPluginName(name: string): name is BuiltInPluginName {
    return BUILT_IN_PLUGIN_NAMES.has(name);
}

/**
 * Defines a typed plugin factory (docs/design/03-state-model.md §8.1).
 * Third-party plugin names must start with `x-`; built-in names are reserved.
 */
export function definePlugin<
    const Name extends string,
    Opts = void,
    Members extends Record<string, unknown> = Record<never, never>,
    const R extends PluginRegisters = Record<never, never>,
    Privileged extends boolean = false,
>(
    name: Name,
    def: Omit<PluginDefinition<Name, Opts, Members, R, Privileged>, "setup"> & {
        setup(
            ctx: PluginContext<Name, Privileged>,
            opts: Opts,
        ): Omit<PluginInstance<Members>, "methods"> & {
            readonly methods: Members;
        };
    },
): PluginFactory<
    Name,
    Opts,
    Members,
    R,
    Name extends BuiltInPluginName ? Members : Record<never, never>
>;
export function definePlugin<
    const Name extends string,
    Opts = void,
    Members extends Record<string, unknown> = Record<never, never>,
    const R extends PluginRegisters = Record<never, never>,
    Privileged extends boolean = false,
>(
    name: Name,
    def: PluginDefinition<Name, Opts, Members, R, Privileged>,
): PluginFactory<
    Name,
    Opts,
    Members,
    R,
    Name extends BuiltInPluginName ? Members : Record<never, never>
>;
export function definePlugin<
    const Name extends string,
    Opts = void,
    Members extends Record<string, unknown> = Record<never, never>,
    const R extends PluginRegisters = Record<never, never>,
    Privileged extends boolean = false,
>(
    name: Name,
    def: PluginDefinition<Name, Opts, Members, R, Privileged>,
): PluginFactory<
    Name,
    Opts,
    Members,
    R,
    Name extends BuiltInPluginName ? Members : Record<never, never>
> {
    if (!isBuiltInPluginName(name) && !name.startsWith("x-")) {
        throw new EngineDiagnosticError(
            "E_PLUGIN_CONFLICT",
            `Third-party plugin name "${name}" must start with "x-".`,
        );
    }
    return {
        name,
        ...(def.requires ? { requires: def.requires } : {}),
        ...(def.registers ? { registers: def.registers } : {}),
        ...(def.privileged ? { privileged: def.privileged } : {}),
        setup(ctx, opts) {
            return def.setup(ctx as PluginContext<Name, Privileged>, opts);
        },
    };
}

// ---------------------------------------------------------------------------
// Type-level plugin member & option inference (docs/design/18-api-reference.md §5)
// ---------------------------------------------------------------------------

type EntriesOf<R> = R extends RegistryLike<infer E> ? E : RegistryEntries;

type PluginsRecordOf<R> = EntriesOf<R>["plugins"];

export type PluginName<R> = keyof PluginsRecordOf<R> & string;

export type MembersOf<
    R,
    N extends PluginName<R>,
> = PluginsRecordOf<R>[N] extends { readonly members: infer M }
    ? M
    : Record<never, never>;

type TopLevelOf<R, N extends PluginName<R>> = PluginsRecordOf<R>[N] extends {
    readonly topLevel: infer T;
}
    ? T
    : Record<never, never>;

type OptsOf<R, N extends PluginName<R>> = PluginsRecordOf<R>[N] extends {
    readonly opts: infer O;
}
    ? O
    : void;

type IsOptionalPluginOpt<O> = [undefined] extends [O]
    ? true
    : [void] extends [O]
      ? true
      : false;

export type RequiredPluginNames<R> = {
    [N in PluginName<R>]: IsOptionalPluginOpt<OptsOf<R, N>> extends true
        ? never
        : N;
}[PluginName<R>];

export type OptionalPluginNames<R> = Exclude<
    PluginName<R>,
    RequiredPluginNames<R>
>;

export type PluginOptionsOf<R> = {
    [N in RequiredPluginNames<R>]: OptsOf<R, N> | false;
} & {
    [N in OptionalPluginNames<R>]?: OptsOf<R, N> | false;
};

export type PluginOptionAt<O, N extends PropertyKey> = O extends undefined
    ? undefined
    : N extends keyof O
      ? O[N]
      : undefined;

export type DisabledPluginNames<R, O> = {
    [N in PluginName<R>]: [PluginOptionAt<O, N>] extends [false] ? N : never;
}[PluginName<R>];

export type MaybeDisabledPluginNames<R, O> = Exclude<
    {
        [N in PluginName<R>]: false extends PluginOptionAt<O, N> ? N : never;
    }[PluginName<R>],
    DisabledPluginNames<R, O>
>;

export type EnabledPluginNames<R, O> = Exclude<
    PluginName<R>,
    DisabledPluginNames<R, O> | MaybeDisabledPluginNames<R, O>
>;

export type PluginMap<R, O = undefined> = {
    [N in EnabledPluginNames<R, O>]: MembersOf<R, N>;
} & {
    [N in MaybeDisabledPluginNames<R, O>]?: MembersOf<R, N>;
};

type UnionToIntersection<U> = (
    U extends unknown ? (k: U) => void : never
) extends (k: infer I) => void
    ? I
    : never;

type EnabledTopLevel<R, O> = [EnabledPluginNames<R, O>] extends [never]
    ? Record<never, never>
    : UnionToIntersection<
          EnabledPluginNames<R, O> extends infer N
              ? N extends PluginName<R>
                  ? TopLevelOf<R, N>
                  : Record<never, never>
              : Record<never, never>
      >;

type MaybeDisabledTopLevel<R, O> = [MaybeDisabledPluginNames<R, O>] extends [
    never,
]
    ? Record<never, never>
    : UnionToIntersection<
          MaybeDisabledPluginNames<R, O> extends infer N
              ? N extends PluginName<R>
                  ? Partial<TopLevelOf<R, N>>
                  : Record<never, never>
              : Record<never, never>
      >;

export type PluginMembers<R, O = undefined> = EnabledTopLevel<R, O> &
    MaybeDisabledTopLevel<R, O>;

export type FormEngineWith<
    R,
    V = Json,
    O = undefined,
    Payload = Json,
    PatchPayload = PatchOf<Payload>,
> = Omit<FormEngine<V, PathsOf<V>, Payload, PatchPayload>, "plugins"> &
    PluginMembers<R, O> & {
        readonly plugins: PluginMap<R, O>;
    };

// ---------------------------------------------------------------------------
// Runtime PluginStore builder (enforces third-party vs privileged boundaries)
// ---------------------------------------------------------------------------

export interface PluginStoreHost {
    readonly store: FormStore;
    readonly isDisposed?: () => boolean;
    readonly isOriginRegistered: (origin: string) => boolean;
    readonly getSlice: (name: string) => Json;
    readonly setSlice: (name: string, next: Json, origin: WriteOrigin) => void;
    readonly getSliceOwner?: (name: string) => string | undefined;
    readonly setNotices?: (
        path: DataPath,
        source: Notice["source"],
        list: readonly NoticeInput[],
    ) => void;
    readonly onValuesCommitted?: (
        paths: ReadonlySet<DataPath>,
        origin: WriteOrigin,
    ) => void;
}

export function createPluginStore<Name extends string>(
    pluginName: Name,
    privileged: boolean,
    host: PluginStoreHost,
): BasePluginStore<string, AllSlices> {
    const read: StoreReader = {
        snapshot: () => host.store.snapshot(),
        select: <T>(
            path: DataPath,
            selector: (snap: FormSnapshot) => T,
            eq?: (a: T, b: T) => boolean,
        ): Readable<T> => host.store.select(path, selector, eq),
        selectForm: <T>(
            selector: (snap: FormSnapshot) => T,
            eq?: (a: T, b: T) => boolean,
        ): Readable<T> => host.store.selectForm(selector, eq),
    };

    const slicePrefix = `${pluginName}-`;

    return {
        read,
        commit(origin: string, fn: (tx: PluginTx<AllSlices>) => void): void {
            if (host.isDisposed?.()) {
                return;
            }
            if (!privileged && !origin.startsWith("x-")) {
                throw new EngineDiagnosticError(
                    "E_PLUGIN_CONFLICT",
                    `Plugin "${pluginName}" may only commit under "x-" origins, got "${origin}".`,
                );
            }
            if (!host.isOriginRegistered(origin)) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_REGISTRY_ID",
                    `Plugin "${pluginName}" attempted to commit under unregistered origin "${origin}".`,
                );
            }
            const writeOrigin = origin as WriteOrigin;
            const changedValuePaths = new Set<DataPath>();
            const stagedNotices: Array<{
                readonly path: DataPath;
                readonly source: Notice["source"];
                readonly list: readonly NoticeInput[];
            }> = [];

            host.store.transact(writeOrigin, () => {
                const pluginTx: PluginTx<AllSlices> = {
                    set(path: DataPath, value: Json): void {
                        host.store.setValue(path, value, writeOrigin);
                        changedValuePaths.add(path);
                    },
                    delete(path: DataPath): void {
                        host.store.deleteValue(path, writeOrigin);
                        changedValuePaths.add(path);
                    },
                    meta(key: CoreMetaKey, path: DataPath, patch: Json): void {
                        if (!privileged) {
                            throw new EngineDiagnosticError(
                                "E_PLUGIN_CONFLICT",
                                `Plugin "${pluginName}" cannot write core meta key "${key}".`,
                            );
                        }
                        if (key === "touched") {
                            host.store.setTouched(
                                path,
                                Boolean(patch),
                                writeOrigin,
                            );
                            return;
                        }
                        if (key === "stash") {
                            if (patch === null) {
                                host.store.deleteStash(path, writeOrigin);
                            } else {
                                host.store.setStash(path, patch, writeOrigin);
                            }
                            return;
                        }
                        throw new EngineDiagnosticError(
                            "E_PLUGIN_CONFLICT",
                            `Core meta key "${key}" is not writable through plugin transactions.`,
                        );
                    },
                    notices(
                        path: DataPath,
                        source: Notice["source"],
                        list: readonly NoticeInput[],
                    ): void {
                        if (!privileged) {
                            throw new EngineDiagnosticError(
                                "E_PLUGIN_CONFLICT",
                                `Plugin "${pluginName}" cannot write per-path notices directly.`,
                            );
                        }
                        stagedNotices.push({ path, source, list });
                    },
                    slice<N extends string, T extends Json>(
                        s: Slice<T, N>,
                        next: T,
                    ): void {
                        if (!privileged) {
                            const owner = host.getSliceOwner?.(s.name);
                            if (
                                (owner !== undefined && owner !== pluginName) ||
                                !s.name.startsWith(slicePrefix)
                            ) {
                                throw new EngineDiagnosticError(
                                    "E_PLUGIN_CONFLICT",
                                    `Plugin "${pluginName}" cannot write slice "${s.name}"${owner ? ` owned by "${owner}"` : ` (must be prefixed with "${slicePrefix}")`}.`,
                                );
                            }
                        }
                        host.setSlice(s.name, next, writeOrigin);
                    },
                };
                fn(pluginTx);
                host.store.onTransactionCommit(() => {
                    if (changedValuePaths.size > 0) {
                        host.onValuesCommitted?.(
                            changedValuePaths,
                            writeOrigin,
                        );
                    }
                    for (const entry of stagedNotices) {
                        host.setNotices?.(entry.path, entry.source, entry.list);
                    }
                });
            });
        },
    };
}
