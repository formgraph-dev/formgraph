import {
    compileSchema,
    runSchemaPipeline,
    type AllowList,
    type CompiledSchema,
    type CompileRegistry,
    type Diagnostic,
    type Evaluator,
    type FormSchemaInput,
    type InferenceLimits,
    type Json,
    type Limits,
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
import type { FormEngineWith, PluginOptionsOf } from "./plugins.js";
import { compileSafeRegex, createDefaultRegexEngine } from "./regex.js";
import { isRegistry, type Registry } from "./registry.js";
import type { TextFormat } from "./text.js";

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
    R extends Registry<RegistryEntries> | EngineRegistry =
        | Registry<RegistryEntries>
        | EngineRegistry,
> {
    readonly registry?: R;
    readonly strict?: boolean;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
    readonly textFormat?: TextFormat;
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

function buildCompileRegistry(
    reg?: Registry<RegistryEntries> | EngineRegistry,
    limits?: Limits,
): CompileRegistry {
    const baseRegex = isRegistry(reg)
        ? (reg.regexEngine ?? createDefaultRegexEngine())
        : (reg?.regex ?? createDefaultRegexEngine());

    const safeRegex: RegexEngine = {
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
        return {
            evaluators,
            regex: safeRegex,
            validators: new Set(reg.validators.keys()),
        };
    }

    return {
        ...(reg?.evaluators ? { evaluators: reg.evaluators } : {}),
        regex: safeRegex,
        ...(reg?.validators ? { validators: reg.validators.names() } : {}),
    };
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
              readonly fieldTypes: Map<
                  string,
                  {
                      readonly config?: StandardSchemaV1<unknown, unknown>;
                      readonly ui?: StandardSchemaV1<unknown, unknown>;
                  }
              >;
              readonly severities: Set<string>;
              readonly evaluators: Set<string>;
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
        const evaluators = new Set<string>(opts.registry.evaluators.keys());
        pipelineRegistry = { fieldTypes, severities, evaluators };
    }

    const pipelineTextFormat = opts.textFormat
        ? {
              id: opts.textFormat.id,
              validate: (template: string) => {
                  const err = opts.textFormat?.validate?.(template);
                  if (err) {
                      throw new Error(err);
                  }
              },
          }
        : undefined;

    const pipeRes = await runSchemaPipeline(input, {
        ...(opts.limits ? { limits: opts.limits } : {}),
        ...(opts.allow ? { allow: opts.allow } : {}),
        ...(opts.strict !== undefined ? { strict: opts.strict } : {}),
        ...(opts.inputValidator ? { inputValidator: opts.inputValidator } : {}),
        ...(pipelineRegistry ? { registry: pipelineRegistry } : {}),
        ...(pipelineTextFormat ? { textFormat: pipelineTextFormat } : {}),
    });

    if (!pipeRes.ok) {
        return { ok: false, diagnostics: pipeRes.diagnostics };
    }

    const compileRes = compileSchema(pipeRes.schema, {
        registry: buildCompileRegistry(opts.registry, opts.limits),
        ...(opts.limits ? { limits: opts.limits } : {}),
        ...(opts.allow ? { allow: opts.allow } : {}),
        ...(opts.strict !== undefined ? { strict: opts.strict } : {}),
        pointers: pipeRes.pointers,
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
    const R extends Registry<RegistryEntries> | EngineRegistry =
        | Registry<RegistryEntries>
        | EngineRegistry,
    const O extends PluginOptionsOf<R> | undefined = undefined,
>(
    input: string | Json,
    opts: Omit<CreateFormEngineOptions<R, unknown, O>, "schema"> & {
        readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
        readonly textFormat?: TextFormat;
        readonly allow?: AllowList;
    } = {},
): Promise<FormEngineWith<R, Json, O>> {
    const res = await loadSchema(input, {
        ...(opts.registry ? { registry: opts.registry } : {}),
        ...(opts.strict !== undefined ? { strict: opts.strict } : {}),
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
    } as unknown as CreateFormEngineOptions) as unknown as FormEngineWith<
        R,
        Json,
        O
    >;
}
