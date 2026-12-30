import {
    compileSchema,
    runSchemaPipeline,
    type AllowList,
    type CachedMacroExpansion,
    type CompiledSchema,
    type CompileRegistry,
    type Diagnostic,
    type Evaluator,
    type FormSchemaInput,
    type InferenceLimits,
    type Json,
    type Limits,
    type Macro,
    type MacroExpansionProbeEvent,
    type PluginOptionSpec,
    type RegexEngine,
    type RegistryEntries,
    type StandardSchemaV1,
    type TypedSchema,
} from "@formgraph/schema";

import {
    type CreateFormEngineOptions,
    type EngineRegistry,
    FormEngine,
} from "./engine.js";
import type {
    FormEngineWith,
    PluginOptionsOf,
    RequiredPluginNames,
} from "./plugins.js";
import { compileSafeRegex, createDefaultRegexEngine } from "./regex.js";
import { isRegistry, type AnyRegistry, type Registry } from "./registry.js";
import {
    coreTextFormat,
    isTextFormat,
    toTextFormatChecker,
    type TextFormat,
} from "./text.js";

// ---------------------------------------------------------------------------
// SchemaLoadError & LoadResult (docs/design/18-api-reference.md §1–§2)
// ---------------------------------------------------------------------------

export class SchemaLoadError extends Error {
    readonly diagnostics: readonly Diagnostic[];

    constructor(diagnostics: readonly Diagnostic[], message?: string) {
        super(
            message ??
                `Failed to load schema (${String(diagnostics.length)} diagnostic(s)): ${diagnostics[0]?.message ?? "unknown error"}`,
        );
        this.name = "SchemaLoadError";
        this.diagnostics = diagnostics;
    }
}

export interface LoadOptions<
    R extends AnyRegistry | EngineRegistry = AnyRegistry | EngineRegistry,
> {
    readonly registry?: R;
    readonly strict?: boolean;
    readonly onMissingPlugin?: "error" | "warning";
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
    readonly textFormat?: TextFormat;
    readonly macroCache?: Map<string, CachedMacroExpansion>;
    readonly onMacroProbe?: (event: MacroExpansionProbeEvent) => void;
}

export type LoadResult<C = unknown> =
    | {
          readonly ok: true;
          readonly schema: CompiledSchema<C>;
          readonly diagnostics: readonly Diagnostic[];
      }
    | {
          readonly ok: false;
          readonly diagnostics: readonly Diagnostic[];
      };

export function buildCompileRegistry(
    reg?: AnyRegistry | EngineRegistry,
    limits?: Partial<Limits>,
    validatorNamesOverride?: ReadonlySet<string>,
): CompileRegistry {
    const baseRegex = isRegistry(reg)
        ? (reg.regexEngine ?? createDefaultRegexEngine())
        : (reg?.regex ?? createDefaultRegexEngine());

    const safeRegex: RegexEngine = {
        ...(baseRegex.linear !== undefined ? { linear: baseRegex.linear } : {}),
        compile(pattern: string, flags?: "u") {
            return compileSafeRegex(pattern, {
                ...(flags !== undefined ? { flags } : {}),
                engine: baseRegex,
                ...(limits?.regexLength !== undefined
                    ? { maxLength: limits.regexLength }
                    : {}),
            });
        },
    };

    if (isRegistry(reg)) {
        const evaluators = new Map<string, Evaluator>(reg.evaluators.entries());
        const pluginOptions = new Map<string, PluginOptionSpec>();
        for (const [name, factory] of reg.plugins.entries()) {
            if (
                factory.version !== undefined ||
                factory.formOptions !== undefined ||
                factory.nodeOptions !== undefined
            ) {
                const major = factory.version ?? 1;
                pluginOptions.set(`${name}@${String(major)}`, {
                    ...(factory.formOptions !== undefined
                        ? { form: factory.formOptions }
                        : {}),
                    ...(factory.nodeOptions !== undefined
                        ? { node: factory.nodeOptions }
                        : {}),
                    ...(factory.nodeKinds !== undefined
                        ? { nodeKinds: factory.nodeKinds }
                        : {}),
                });
            }
        }
        return {
            evaluators,
            regex: safeRegex,
            validators:
                validatorNamesOverride ?? new Set(reg.validators.keys()),
            functions: new Set(reg.functions.keys()),
            validationSources: new Set(reg.validationSources.keys()),
            optionsProviders: new Set(reg.optionsProviders.keys()),
            queryTransformers: new Set(reg.queryTransformers.keys()),
            resultTransformers: new Set(reg.resultTransformers.keys()),
            selectedResolvers: new Set(reg.selectedResolvers.keys()),
            schemaSources: new Set(reg.schemaSources.keys()),
            entitySources: new Set(reg.entitySources.keys()),
            inboundTransformers: new Set(reg.inboundTransformers.keys()),
            outboundTransformers: new Set(reg.outboundTransformers.keys()),
            submitTargets: new Set(reg.submitTargets.keys()),
            assetStores: new Set(reg.assetStores.keys()),
            localeSources: new Set(reg.localeSources.keys()),
            effectHandlers: new Set(reg.effectHandlers.keys()),
            fieldTypes: new Set(reg.fieldTypes.keys()),
            ...(pluginOptions.size > 0 ? { pluginOptions } : {}),
        };
    }

    return {
        ...(reg?.evaluators ? { evaluators: reg.evaluators } : {}),
        regex: safeRegex,
        fieldTypes: reg?.fieldTypes
            ? new Set(reg.fieldTypes.keys())
            : new Set<string>(),
        ...(validatorNamesOverride
            ? { validators: validatorNamesOverride }
            : reg?.validators
              ? { validators: reg.validators.names() }
              : {}),
        ...(reg?.optionsProviders
            ? { optionsProviders: new Set(reg.optionsProviders.keys()) }
            : {}),
        ...(reg?.queryTransformers
            ? { queryTransformers: new Set(reg.queryTransformers.keys()) }
            : {}),
        ...(reg?.resultTransformers
            ? { resultTransformers: new Set(reg.resultTransformers.keys()) }
            : {}),
        ...(reg?.selectedResolvers
            ? { selectedResolvers: new Set(reg.selectedResolvers.keys()) }
            : {}),
        ...(reg?.validationSources
            ? { validationSources: new Set(reg.validationSources.keys()) }
            : {}),
        ...(reg?.schemaSources
            ? { schemaSources: new Set(reg.schemaSources.keys()) }
            : {}),
        ...(reg?.entitySources
            ? { entitySources: new Set(reg.entitySources.keys()) }
            : {}),
        ...(reg?.submitTargets
            ? { submitTargets: new Set(reg.submitTargets.keys()) }
            : {}),
        ...(reg?.inboundTransformers
            ? { inboundTransformers: new Set(reg.inboundTransformers.keys()) }
            : {}),
        ...(reg?.outboundTransformers
            ? { outboundTransformers: new Set(reg.outboundTransformers.keys()) }
            : {}),
        ...(reg?.effectHandlers
            ? { effectHandlers: new Set(reg.effectHandlers.keys()) }
            : {}),
        ...(reg?.assetStores
            ? { assetStores: new Set(reg.assetStores.keys()) }
            : {}),
        ...(reg?.localeSources
            ? { localeSources: new Set(reg.localeSources.keys()) }
            : {}),
    };
}

function resolveLoadTextFormat(opts: LoadOptions): TextFormat {
    if (opts.textFormat) {
        return opts.textFormat;
    }
    if (isRegistry(opts.registry)) {
        const icuFactory = opts.registry.plugins.get("icu") as
            | { readonly textFormat?: unknown }
            | undefined;
        if (icuFactory && isTextFormat(icuFactory.textFormat)) {
            return icuFactory.textFormat;
        }
    }
    return coreTextFormat;
}

/**
 * Loads, validates, normalizes, and compiles a schema (docs/design/18-api-reference.md §1).
 * Typed schemas retain their phantom type `TypedSchema<E, C, L>` into `CompiledSchema<C>`.
 * Runtime JSON/strings widen to `CompiledSchema<unknown>`.
 */
export async function loadSchema<
    const E extends RegistryEntries,
    const C,
    const L extends InferenceLimits,
>(
    input: TypedSchema<E, C, L>,
    opts?: LoadOptions<Registry<NoInfer<E>>>,
): Promise<LoadResult<TypedSchema<E, C, L>>>;
export async function loadSchema(
    input: unknown,
    opts?: LoadOptions,
): Promise<LoadResult<unknown>>;
export async function loadSchema(
    input: unknown,
    opts: LoadOptions = {},
): Promise<LoadResult<unknown>> {
    let pipelineRegistry:
        | {
              readonly fieldTypes?: Map<
                  string,
                  {
                      readonly config?: StandardSchemaV1<unknown, unknown>;
                      readonly ui?: StandardSchemaV1<unknown, unknown>;
                  }
              >;
              readonly severities?: Set<string>;
              readonly evaluators?: Set<string>;
              readonly macros?: Map<string, Macro>;
          }
        | undefined;
    if (isRegistry(opts.registry)) {
        const fieldTypes = new Map<
            string,
            {
                readonly config?: StandardSchemaV1<unknown, unknown>;
                readonly ui?: StandardSchemaV1<unknown, unknown>;
            }
        >();
        for (const [id, def] of opts.registry.fieldTypes.entries()) {
            const entry: {
                config?: StandardSchemaV1<unknown, unknown>;
                ui?: StandardSchemaV1<unknown, unknown>;
            } = {};
            if (def.config) entry.config = def.config;
            if (def.ui) entry.ui = def.ui;
            fieldTypes.set(id, entry);
        }
        const severities = new Set<string>(opts.registry.severities.keys());
        const evaluatorKeys = opts.registry.evaluators.keys();
        const evaluators =
            evaluatorKeys.length > 0
                ? new Set<string>(["json-logic", "fn", ...evaluatorKeys])
                : undefined;
        const macros = new Map<string, Macro>();
        for (const [id, m] of opts.registry.macros.entries()) {
            if (
                typeof m === "object" &&
                m !== null &&
                "expand" in m &&
                typeof (m as Macro).expand === "function"
            ) {
                macros.set(id, m as Macro);
            }
        }
        pipelineRegistry = {
            fieldTypes,
            severities,
            ...(evaluators ? { evaluators } : {}),
            ...(macros.size > 0 ? { macros } : {}),
        };
    } else if (opts.registry) {
        const plainReg = opts.registry;
        const severities = plainReg.severities
            ? plainReg.severities.names()
            : undefined;
        const evaluators =
            plainReg.evaluators && plainReg.evaluators.size > 0
                ? new Set<string>([
                      "json-logic",
                      "fn",
                      ...plainReg.evaluators.keys(),
                  ])
                : undefined;
        if (
            (severities && severities.size > 0) ||
            (evaluators && evaluators.size > 0)
        ) {
            pipelineRegistry = {
                ...(severities && severities.size > 0 ? { severities } : {}),
                ...(evaluators && evaluators.size > 0 ? { evaluators } : {}),
            };
        }
    }

    const chosenTextFormat = resolveLoadTextFormat(opts);
    const pipelineTextFormat =
        chosenTextFormat !== coreTextFormat
            ? toTextFormatChecker(chosenTextFormat)
            : undefined;

    const pipeRes = await runSchemaPipeline(input, {
        ...(opts.limits ? { limits: opts.limits } : {}),
        ...(opts.allow ? { allow: opts.allow } : {}),
        ...(opts.strict !== undefined ? { strict: opts.strict } : {}),
        ...(opts.inputValidator ? { inputValidator: opts.inputValidator } : {}),
        ...(pipelineRegistry ? { registry: pipelineRegistry } : {}),
        ...(pipelineTextFormat ? { textFormat: pipelineTextFormat } : {}),
        ...(opts.macroCache ? { macroCache: opts.macroCache } : {}),
        ...(opts.onMacroProbe ? { onMacroProbe: opts.onMacroProbe } : {}),
    });

    if (!pipeRes.ok) {
        return { ok: false, diagnostics: pipeRes.diagnostics };
    }

    const compileRes = compileSchema(pipeRes.schema, {
        registry: buildCompileRegistry(opts.registry, opts.limits),
        ...(opts.limits ? { limits: opts.limits } : {}),
        ...(opts.allow ? { allow: opts.allow } : {}),
        ...(opts.strict !== undefined ? { strict: opts.strict } : {}),
        ...(opts.onMissingPlugin !== undefined
            ? { onMissingPlugin: opts.onMissingPlugin }
            : {}),
        pointers: pipeRes.pointers,
        sources: pipeRes.sources,
        textFormat: chosenTextFormat,
        textFormatCustom: opts.textFormat !== undefined,
    });

    const diagnostics = [...pipeRes.diagnostics, ...compileRes.diagnostics];
    if (!compileRes.ok) {
        return { ok: false, diagnostics };
    }

    return {
        ok: true,
        schema: compileRes.schema,
        diagnostics,
    };
}

/**
 * Convenience helper: loads runtime JSON/string input and creates a `FormEngine` (18 §2).
 * Throws `SchemaLoadError` if loading fails.
 */
export async function createFormEngineFrom<
    const R extends AnyRegistry,
    const O extends PluginOptionsOf<R> | undefined = [
        RequiredPluginNames<R>,
    ] extends [never]
        ? undefined
        : PluginOptionsOf<R>,
>(
    input: string | Json,
    opts: Omit<CreateFormEngineOptions<R, unknown, O>, "schema"> & {
        readonly registry: R;
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    } & ([RequiredPluginNames<R>] extends [never]
            ? Record<never, never>
            : { readonly plugins: O & PluginOptionsOf<R> }),
): Promise<FormEngineWith<R, Json, O>>;
export async function createFormEngineFrom(
    input: string | Json,
    opts?: Omit<
        CreateFormEngineOptions<EngineRegistry, unknown, undefined>,
        "schema"
    > & {
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    },
): Promise<FormEngine>;
export async function createFormEngineFrom(
    input: string | Json,
    opts: Omit<CreateFormEngineOptions, "schema"> & {
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    } = {},
): Promise<FormEngine> {
    const res = await loadSchema(input, {
        ...(opts.registry ? { registry: opts.registry } : {}),
        ...(opts.strict !== undefined ? { strict: opts.strict } : {}),
        ...(opts.onMissingPlugin !== undefined
            ? { onMissingPlugin: opts.onMissingPlugin }
            : {}),
        ...(opts.limits ? { limits: opts.limits } : {}),
        ...(opts.allow ? { allow: opts.allow } : {}),
        ...(opts.inputValidator ? { inputValidator: opts.inputValidator } : {}),
        ...(opts.textFormat ? { textFormat: opts.textFormat } : {}),
    });
    if (!res.ok) {
        throw new SchemaLoadError(res.diagnostics);
    }
    return new FormEngine({
        ...opts,
        schema: res.schema,
    } as unknown as CreateFormEngineOptions);
}
