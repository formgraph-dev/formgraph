export * from "./core.js";
export {
    assets,
    assetsPlugin,
    type AssetController,
    type AssetFile,
    type AssetItem,
    type AssetItemStatus,
    type AssetsPluginOptions,
    type AssetStore,
    type AssetUploadHandle,
    type AssetUploadResult,
} from "./plugins/assets.js";
export {
    drafts,
    type DraftsMembers,
    type RestoreOptions,
    type RestoreResult,
    type Snapshot,
} from "./plugins/drafts.js";
export {
    history,
    type HistoryApi,
    type HistoryMembers,
    type HistoryOptions,
} from "./plugins/history.js";
export {
    icu,
    ICU_VALIDATOR_MESSAGES,
    icuFormat,
    icuPlugin,
} from "./plugins/icu.js";
export {
    wizard,
    type StepInfo,
    type WizardController,
    type WizardMembers,
    type WizardNextResult,
} from "./plugins/wizard.js";

import type {
    AllowList,
    CompiledSchema,
    CoreRegistryEntries,
    FormSchemaInput,
    InferenceLimits,
    PatchPayloadOf,
    PathsOf,
    PayloadOf,
    RegistryEntries,
    StandardSchemaV1,
    TypedSchema,
    ValuesOf,
} from "@formgraph/schema";

import {
    createFormEngine as coreCreateFormEngine,
    createFormEngineFrom as coreCreateFormEngineFrom,
    createRegistry as coreCreateRegistry,
    isRegistry,
    loadSchema as coreLoadSchema,
    type CreateFormEngineOptions,
    type EngineRegistry,
    type FormEngine,
    type FormEngineWith,
    type LoadOptions,
    type LoadResult,
    type PluginOptionsOf,
    type Registry,
    type RegistryInit,
    type TextFormat,
} from "./core.js";
import type { RequiredPluginNames } from "./plugins.js";
import { assetsPlugin } from "./plugins/assets.js";
import { drafts, type DraftsMembers } from "./plugins/drafts.js";
import { history, type HistoryMembers } from "./plugins/history.js";
import { icuPlugin } from "./plugins/icu.js";
import { wizard, type WizardMembers } from "./plugins/wizard.js";
import type { AnyRegistry, EntriesFromInit } from "./registry.js";

type BuiltInMemberFor<Name extends string, Members, O> =
    O extends Readonly<Record<string, unknown>>
        ? Name extends keyof O
            ? [O[Name]] extends [false]
                ? unknown
                : false extends O[Name]
                  ? Partial<Members>
                  : Members
            : Members
        : Members;

type DefaultBuiltInMembers<O = undefined> = BuiltInMemberFor<
    "history",
    HistoryMembers,
    O
> &
    BuiltInMemberFor<"drafts", DraftsMembers, O> &
    BuiltInMemberFor<"wizard", WizardMembers, O>;

const DEFAULT_PLUGINS = [
    ["assets", assetsPlugin],
    ["icu", icuPlugin],
    ["history", history],
    ["drafts", drafts],
    ["wizard", wizard],
] as const;

function isCompiledSchemaInput(input: unknown): input is CompiledSchema {
    return (
        typeof input === "object" &&
        input !== null &&
        "nodes" in input &&
        (input as { nodes?: unknown }).nodes instanceof Map &&
        "topoOrder" in input &&
        Array.isArray((input as { topoOrder?: unknown }).topoOrder)
    );
}

function wrapPlainRegistryWithDefaults(
    plain: EngineRegistry,
    pluginOpts?: Readonly<Record<string, unknown>>,
): AnyRegistry {
    // Install built-in plugins on a base registry and layer plain entries on a
    // child via `.extend()` so overlapping custom registrations (e.g. `asset`
    // fieldType or `accept` validator) shadow plugin defaults without throwing
    // E_REGISTRY_DUPLICATE.
    const base = coreCreateRegistry();
    for (const [name, factory] of DEFAULT_PLUGINS) {
        if (pluginOpts?.[name] !== false) {
            base.plugin(factory);
        }
    }
    const wrapped = base.extend();
    if (plain.evaluators) {
        for (const [id, ev] of plain.evaluators) wrapped.evaluator(id, ev);
    }
    if (plain.validators) {
        for (const id of plain.validators.names()) {
            const v = plain.validators.get(id);
            if (v) wrapped.validator(id, v);
        }
    }
    if (plain.severities) {
        for (const [id, cfg] of plain.severities.customEntries()) {
            wrapped.severity(id, cfg);
        }
    }
    if (plain.regex) wrapped.regex(plain.regex);
    if (plain.providers) {
        for (const [id, p] of plain.providers) {
            if (typeof p === "function") {
                wrapped.provider(id, p);
            } else {
                wrapped.provider(id, p.fn, { varies: p.varies });
            }
        }
    }
    if (plain.queryTransformers) {
        for (const [id, fn] of plain.queryTransformers) {
            wrapped.queryTransformer(id, fn);
        }
    }
    if (plain.resultTransformers) {
        for (const [id, fn] of plain.resultTransformers) {
            wrapped.resultTransformer(id, fn);
        }
    }
    if (plain.selectedResolvers) {
        for (const [id, r] of plain.selectedResolvers) {
            if (typeof r === "function") {
                wrapped.selectedResolver(id, r);
            } else {
                wrapped.selectedResolver(id, r.fn, { varies: r.varies });
            }
        }
    }
    if (plain.sources) {
        for (const [id, s] of plain.sources) {
            if (typeof s === "function") {
                wrapped.source(id, s);
            } else {
                wrapped.source(id, s.fn, {
                    cacheSize: s.cacheSize,
                    ...(s.cacheTtlMs !== undefined
                        ? { cacheTtlMs: s.cacheTtlMs }
                        : {}),
                });
            }
        }
    }
    if (plain.schemaSources) {
        for (const [id, fn] of plain.schemaSources)
            wrapped.schemaSource(id, fn);
    }
    if (plain.entitySources) {
        for (const [id, fn] of plain.entitySources)
            wrapped.entitySource(id, fn);
    }
    if (plain.submitTargets) {
        for (const [id, fn] of plain.submitTargets)
            wrapped.submitTarget(id, fn);
    }
    if (plain.inboundTransformers) {
        for (const [id, fn] of plain.inboundTransformers) {
            wrapped.inboundTransformer(id, fn);
        }
    }
    if (plain.outboundTransformers) {
        for (const [id, fn] of plain.outboundTransformers) {
            wrapped.outboundTransformer(id, fn);
        }
    }
    if (plain.effectHandlers) {
        for (const [id, fn] of plain.effectHandlers) {
            wrapped.effectHandler(id as `x-${string}`, fn);
        }
    }
    if (plain.fieldTypes) {
        for (const [id, def] of plain.fieldTypes) {
            wrapped.fieldType(id, def);
        }
    }
    if (plain.assetStores) {
        for (const [id, store] of plain.assetStores) {
            wrapped.assetStore(id, store);
        }
    }
    if (plain.localeSources) {
        for (const [id, src] of plain.localeSources) {
            wrapped.localeSource(id, src);
        }
    }
    if (plain.textResolver) {
        Object.assign(wrapped, { textResolver: plain.textResolver });
    }
    return wrapped;
}

function withDefaultPlugins(
    reg: AnyRegistry | EngineRegistry | undefined,
    pluginOpts?: Readonly<Record<string, unknown>>,
): AnyRegistry | EngineRegistry {
    const enabled = DEFAULT_PLUGINS.filter(
        ([name]) => pluginOpts?.[name] !== false,
    );
    if (enabled.length === 0) {
        return reg ?? coreCreateRegistry();
    }
    if (!reg) {
        const base = coreCreateRegistry();
        for (const [, factory] of enabled) {
            base.plugin(factory);
        }
        return base;
    }
    if (isRegistry(reg)) {
        const missing = enabled.filter(([name]) => !reg.plugins.has(name));
        if (missing.length === 0) return reg;
        const next = reg.extend();
        for (const [, factory] of missing) {
            next.plugin(factory);
        }
        return next;
    }
    return wrapPlainRegistryWithDefaults(reg, pluginOpts);
}

export function createRegistry(): Registry<CoreRegistryEntries>;
export function createRegistry<const Init extends RegistryInit>(
    init: Init,
): Registry<EntriesFromInit<CoreRegistryEntries, Init>>;
export function createRegistry(init?: RegistryInit): AnyRegistry {
    const reg = init ? coreCreateRegistry(init) : coreCreateRegistry();
    for (const [name, factory] of DEFAULT_PLUGINS) {
        if (!reg.plugins.has(name)) {
            reg.plugin(factory);
        }
    }
    return reg;
}

export function loadSchema<
    E extends RegistryEntries,
    C,
    L extends InferenceLimits,
>(input: TypedSchema<E, C, L>, opts?: LoadOptions): Promise<LoadResult<C>>;
export function loadSchema(
    // oxlint-disable-next-line typescript/no-redundant-type-constituents -- keep accepted input types visible in overload docs
    input: string | FormSchemaInput | unknown,
    opts?: LoadOptions,
): Promise<LoadResult<unknown>>;
export function loadSchema(
    input: unknown,
    opts?: LoadOptions,
): Promise<LoadResult<unknown>> {
    const registry = withDefaultPlugins(opts?.registry);
    return coreLoadSchema(input, { ...opts, registry });
}

export function createFormEngine<
    const R extends AnyRegistry,
    C = unknown,
    const O extends PluginOptionsOf<R> | undefined = [
        RequiredPluginNames<R>,
    ] extends [never]
        ? undefined
        : PluginOptionsOf<R>,
>(
    options: CreateFormEngineOptions<R, C, O> & {
        readonly registry: R;
    } & ([RequiredPluginNames<R>] extends [never]
            ? Record<never, never>
            : { readonly plugins: O & PluginOptionsOf<R> }),
): FormEngineWith<R, ValuesOf<C>, O, PayloadOf<C>, PatchPayloadOf<C>> &
    DefaultBuiltInMembers<O>;
export function createFormEngine<C = unknown>(
    options: CreateFormEngineOptions<EngineRegistry, C, undefined> & {
        readonly plugins?: undefined;
    },
): FormEngine<
    ValuesOf<C>,
    PathsOf<ValuesOf<C>>,
    PayloadOf<C>,
    PatchPayloadOf<C>
> &
    DefaultBuiltInMembers<undefined>;
export function createFormEngine<
    C = unknown,
    const O extends Readonly<Record<string, unknown>> | undefined =
        | Readonly<Record<string, unknown>>
        | undefined,
>(
    options: CreateFormEngineOptions<EngineRegistry, C, O>,
): FormEngine<
    ValuesOf<C>,
    PathsOf<ValuesOf<C>>,
    PayloadOf<C>,
    PatchPayloadOf<C>
> &
    DefaultBuiltInMembers<O>;
export function createFormEngine(
    options: CreateFormEngineOptions,
): FormEngine & DefaultBuiltInMembers {
    const registry = withDefaultPlugins(
        options.registry,
        options.plugins as Readonly<Record<string, unknown>> | undefined,
    );
    return coreCreateFormEngine({
        ...options,
        registry: registry as EngineRegistry,
    }) as FormEngine & DefaultBuiltInMembers;
}

export function createFormEngineFrom<
    const R extends AnyRegistry,
    E extends RegistryEntries,
    C,
    L extends InferenceLimits,
    const O extends PluginOptionsOf<R> | undefined = [
        RequiredPluginNames<R>,
    ] extends [never]
        ? undefined
        : PluginOptionsOf<R>,
>(
    input: TypedSchema<E, C, L> | CompiledSchema<C>,
    options: Omit<CreateFormEngineOptions<R, C, O>, "schema"> & {
        readonly registry: R;
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    } & ([RequiredPluginNames<R>] extends [never]
            ? Record<never, never>
            : { readonly plugins: O & PluginOptionsOf<R> }),
): Promise<
    FormEngineWith<R, ValuesOf<C>, O, PayloadOf<C>, PatchPayloadOf<C>> &
        DefaultBuiltInMembers<O>
>;
export function createFormEngineFrom<C = unknown>(
    // oxlint-disable-next-line typescript/no-redundant-type-constituents -- keep accepted input types visible in overload docs
    input: string | FormSchemaInput | CompiledSchema<C> | unknown,
    options?: Omit<
        CreateFormEngineOptions<EngineRegistry, C, undefined>,
        "schema"
    > & {
        readonly plugins?: undefined;
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    },
): Promise<
    FormEngine<
        ValuesOf<C>,
        PathsOf<ValuesOf<C>>,
        PayloadOf<C>,
        PatchPayloadOf<C>
    > &
        DefaultBuiltInMembers<undefined>
>;
export function createFormEngineFrom<
    C = unknown,
    const O extends Readonly<Record<string, unknown>> | undefined =
        | Readonly<Record<string, unknown>>
        | undefined,
>(
    // oxlint-disable-next-line typescript/no-redundant-type-constituents -- keep accepted input types visible in overload docs
    input: string | FormSchemaInput | CompiledSchema<C> | unknown,
    options?: Omit<CreateFormEngineOptions<EngineRegistry, C, O>, "schema"> & {
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    },
): Promise<
    FormEngine<
        ValuesOf<C>,
        PathsOf<ValuesOf<C>>,
        PayloadOf<C>,
        PatchPayloadOf<C>
    > &
        DefaultBuiltInMembers<O>
>;
export function createFormEngineFrom(
    input: unknown,
    options?: Omit<CreateFormEngineOptions, "schema"> & {
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    },
): Promise<FormEngine & DefaultBuiltInMembers> {
    const registry = withDefaultPlugins(
        options?.registry,
        options?.plugins as Readonly<Record<string, unknown>> | undefined,
    );
    if (isCompiledSchemaInput(input)) {
        return Promise.resolve(
            coreCreateFormEngine({
                ...options,
                schema: input,
                registry: registry as EngineRegistry,
            }) as FormEngine & DefaultBuiltInMembers,
        );
    }
    return coreCreateFormEngineFrom(
        input as string,
        {
            ...options,
            registry: registry as EngineRegistry,
        } as Omit<
            CreateFormEngineOptions<EngineRegistry, unknown, undefined>,
            "schema"
        >,
    ) as Promise<FormEngine & DefaultBuiltInMembers>;
}
