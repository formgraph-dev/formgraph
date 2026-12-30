import {
    BUILTIN_PLUGIN_NAMES,
    type BuiltinPluginName,
    type NodeKind,
    type StandardSchemaV1,
} from "@formgraph/schema";

import { EngineDiagnosticError } from "./diagnostic-error.js";
import type {
    PluginContext,
    PluginDefinition,
    PluginFactory,
    PluginInstance,
    PluginRegisters,
} from "./plugins.js";

export type BuiltInPluginName = BuiltinPluginName;

export const BUILT_IN_PLUGIN_NAMES: ReadonlySet<string> = BUILTIN_PLUGIN_NAMES;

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
    const Version extends number = number,
    FormOpts extends StandardSchemaV1<any, any> | undefined = undefined,
    NodeOpts extends StandardSchemaV1<any, any> | undefined = undefined,
    const Kinds extends readonly NodeKind[] | undefined = undefined,
>(
    name: Name,
    def: Omit<
        PluginDefinition<
            Name,
            Opts,
            Members,
            R,
            Privileged,
            Version,
            FormOpts,
            NodeOpts,
            Kinds
        >,
        "setup"
    > & {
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
    Name extends BuiltInPluginName ? Members : Record<never, never>,
    Version,
    FormOpts,
    NodeOpts,
    Kinds
>;
export function definePlugin<
    const Name extends string,
    Opts = void,
    Members extends Record<string, unknown> = Record<never, never>,
    const R extends PluginRegisters = Record<never, never>,
    Privileged extends boolean = false,
    const Version extends number = number,
    FormOpts extends StandardSchemaV1<any, any> | undefined = undefined,
    NodeOpts extends StandardSchemaV1<any, any> | undefined = undefined,
    const Kinds extends readonly NodeKind[] | undefined = undefined,
>(
    name: Name,
    def: PluginDefinition<
        Name,
        Opts,
        Members,
        R,
        Privileged,
        Version,
        FormOpts,
        NodeOpts,
        Kinds
    >,
): PluginFactory<
    Name,
    Opts,
    Members,
    R,
    Name extends BuiltInPluginName ? Members : Record<never, never>,
    Version,
    FormOpts,
    NodeOpts,
    Kinds
>;
export function definePlugin<
    const Name extends string,
    Opts = void,
    Members extends Record<string, unknown> = Record<never, never>,
    const R extends PluginRegisters = Record<never, never>,
    Privileged extends boolean = false,
    const Version extends number = number,
    FormOpts extends StandardSchemaV1<any, any> | undefined = undefined,
    NodeOpts extends StandardSchemaV1<any, any> | undefined = undefined,
    const Kinds extends readonly NodeKind[] | undefined = undefined,
>(
    name: Name,
    def: PluginDefinition<
        Name,
        Opts,
        Members,
        R,
        Privileged,
        Version,
        FormOpts,
        NodeOpts,
        Kinds
    >,
): PluginFactory<
    Name,
    Opts,
    Members,
    R,
    Name extends BuiltInPluginName ? Members : Record<never, never>,
    Version,
    FormOpts,
    NodeOpts,
    Kinds
> {
    if (!isBuiltInPluginName(name) && !name.startsWith("x-")) {
        throw new EngineDiagnosticError(
            "E_PLUGIN_CONFLICT",
            `Third-party plugin name "${name}" must start with "x-".`,
        );
    }
    if (
        def.version !== undefined &&
        (!Number.isSafeInteger(def.version) || def.version < 1)
    ) {
        throw new EngineDiagnosticError(
            "E_PLUGIN_CONFLICT",
            `Plugin "${name}" version must be a positive integer (got ${String(def.version)}).`,
        );
    }
    return {
        name,
        ...(def.version !== undefined ? { version: def.version } : {}),
        ...(def.formOptions !== undefined
            ? { formOptions: def.formOptions }
            : {}),
        ...(def.nodeOptions !== undefined
            ? { nodeOptions: def.nodeOptions }
            : {}),
        ...(def.nodeKinds !== undefined ? { nodeKinds: def.nodeKinds } : {}),
        ...(def.requires ? { requires: def.requires } : {}),
        ...(def.registers ? { registers: def.registers } : {}),
        ...(def.privileged ? { privileged: def.privileged } : {}),
        setup(ctx, opts) {
            return def.setup(ctx as PluginContext<Name, Privileged>, opts);
        },
    };
}
