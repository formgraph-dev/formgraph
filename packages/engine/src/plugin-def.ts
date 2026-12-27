import { EngineDiagnosticError } from "./diagnostic-error.js";
import type {
    PluginContext,
    PluginDefinition,
    PluginFactory,
    PluginInstance,
    PluginRegisters,
} from "./plugins.js";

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
