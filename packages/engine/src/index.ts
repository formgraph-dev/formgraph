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

import type {
    CompiledSchema,
    CoreRegistryEntries,
    FormSchemaInput,
    InferenceLimits,
    PatchPayloadOf,
    PathsOf,
    PayloadOf,
    RegistryEntries,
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
} from "./core.js";
import type { RequiredPluginNames } from "./plugins.js";
import { assetsPlugin } from "./plugins/assets.js";
import type { AnyRegistry, EntriesFromInit } from "./registry.js";

function withDefaultAssets(
    reg: AnyRegistry | EngineRegistry | undefined,
    pluginOpts?: Readonly<Record<string, unknown>>,
): AnyRegistry | EngineRegistry {
    const disabled = pluginOpts?.["assets"] === false;
    if (disabled) {
        return reg ?? coreCreateRegistry();
    }
    if (!reg) {
        return coreCreateRegistry().plugin(assetsPlugin);
    }
    if (isRegistry(reg)) {
        if (reg.plugins.has("assets")) return reg;
        return reg.extend().plugin(assetsPlugin);
    }
    if (reg.fieldTypes?.has("asset") && reg.fieldTypes.has("multi-asset")) {
        return reg;
    }
    const fieldTypes = new Map(reg.fieldTypes ?? []);
    if (assetsPlugin.registers?.fieldTypes) {
        for (const [k, v] of Object.entries(
            assetsPlugin.registers.fieldTypes,
        )) {
            if (!fieldTypes.has(k)) fieldTypes.set(k, v);
        }
    }
    return { ...reg, fieldTypes };
}

export function createRegistry(): Registry<CoreRegistryEntries>;
export function createRegistry<const Init extends RegistryInit>(
    init: Init,
): Registry<EntriesFromInit<CoreRegistryEntries, Init>>;
export function createRegistry(init?: RegistryInit): AnyRegistry {
    const reg = init ? coreCreateRegistry(init) : coreCreateRegistry();
    if (!reg.plugins.has("assets")) {
        reg.plugin(assetsPlugin);
    }
    return reg;
}

export function loadSchema<
    E extends RegistryEntries,
    C,
    L extends InferenceLimits,
>(input: TypedSchema<E, C, L>, opts?: LoadOptions): Promise<LoadResult<C>>;
export function loadSchema(
    input: string | FormSchemaInput | unknown,
    opts?: LoadOptions,
): Promise<LoadResult<unknown>>;
export function loadSchema(
    input: unknown,
    opts?: LoadOptions,
): Promise<LoadResult<unknown>> {
    const registry = withDefaultAssets(opts?.registry);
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
): FormEngineWith<R, ValuesOf<C>, O, PayloadOf<C>, PatchPayloadOf<C>>;
export function createFormEngine<C = unknown>(
    options: CreateFormEngineOptions<EngineRegistry, C>,
): FormEngine<
    ValuesOf<C>,
    PathsOf<ValuesOf<C>>,
    PayloadOf<C>,
    PatchPayloadOf<C>
>;
export function createFormEngine(options: CreateFormEngineOptions): FormEngine {
    const registry = withDefaultAssets(
        options.registry,
        options.plugins as Readonly<Record<string, unknown>> | undefined,
    );
    return coreCreateFormEngine({
        ...options,
        registry: registry as EngineRegistry,
    }) as FormEngine;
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
    } & ([RequiredPluginNames<R>] extends [never]
            ? Record<never, never>
            : { readonly plugins: O & PluginOptionsOf<R> }),
): Promise<FormEngineWith<R, ValuesOf<C>, O, PayloadOf<C>, PatchPayloadOf<C>>>;
export function createFormEngineFrom<C = unknown>(
    input: string | FormSchemaInput | CompiledSchema<C> | unknown,
    options?: Omit<CreateFormEngineOptions<EngineRegistry, C>, "schema">,
): Promise<
    FormEngine<
        ValuesOf<C>,
        PathsOf<ValuesOf<C>>,
        PayloadOf<C>,
        PatchPayloadOf<C>
    >
>;
export function createFormEngineFrom(
    input: unknown,
    options?: Omit<CreateFormEngineOptions, "schema">,
): Promise<FormEngine> {
    const registry = withDefaultAssets(
        options?.registry,
        options?.plugins as Readonly<Record<string, unknown>> | undefined,
    );
    return coreCreateFormEngineFrom(
        input as string,
        {
            ...options,
            registry: registry as EngineRegistry,
        } as Omit<
            CreateFormEngineOptions<EngineRegistry, unknown, undefined>,
            "schema"
        >,
    ) as Promise<FormEngine>;
}
