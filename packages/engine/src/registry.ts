import {
    assertValidMacroId,
    type CoreRegistryEntries,
    type Evaluator,
    type FieldTypeEntry,
    type Json,
    type Macro,
    type MacroEntry,
    type NodeKind,
    type OutboundTransformerEntry,
    type PluginEntry,
    type RegexEngine,
    type RegistryEntries,
    type RegistryLike,
    type schemaTypes,
    type StandardSchemaV1,
    type Text,
    type ValidatorEntry,
} from "@formgraph/schema";

import {
    DEFAULT_VALIDATION_CACHE_SIZE,
    type ValidationSource,
    type ValidationSourceOptions,
    type ValidationSourceRegistration,
} from "./async-validation.js";
import type { SchemaSource } from "./dynamic-groups.js";
import type { EffectHandler } from "./effects.js";
import type { SeverityConfig } from "./notices.js";
import {
    DEFAULT_PROVIDER_VARIES,
    type OptionsProvider,
    type ProviderRegistration,
    type ProviderVaries,
    type QueryTransformer,
    type ResultTransformer,
    type SelectedResolver,
    type SelectedResolverRegistration,
} from "./options.js";
import { EngineDiagnosticError } from "./origins.js";
import type {
    FieldTypePluginRegistration,
    PluginFactory,
    PluginRegisters,
} from "./plugins.js";
import type {
    EntitySource,
    InboundTransformer,
    SubmitTarget,
} from "./serialization.js";
import type { LocaleSource } from "./text.js";
import type {
    ValidatorContext,
    ValidatorRegistration,
    ValidatorReturn,
} from "./validation.js";

// ---------------------------------------------------------------------------
// Standard Schema inference helpers (21 §1)
// ---------------------------------------------------------------------------

export type InferSchemaOutput<S> =
    S extends StandardSchemaV1<any, infer Out> ? Out : unknown;

export type InferSchemaInput<S> =
    S extends StandardSchemaV1<infer In, any> ? In : unknown;

export interface FieldTypeDef<
    V extends StandardSchemaV1<any, any> = StandardSchemaV1<any, any>,
    C extends StandardSchemaV1<any, any> | undefined =
        | StandardSchemaV1<any, any>
        | undefined,
    U extends StandardSchemaV1<any, any> | undefined =
        | StandardSchemaV1<any, any>
        | undefined,
> {
    readonly value: V;
    readonly config?: C;
    readonly ui?: U;
    readonly empty: InferSchemaOutput<V>;
    readonly equals?: (
        a: InferSchemaOutput<V>,
        b: InferSchemaOutput<V>,
    ) => boolean;
    readonly isEmpty?: (value: InferSchemaOutput<V>) => boolean;
    readonly pending?: (
        value: InferSchemaOutput<V>,
    ) => "idle" | "busy" | "failed";
    readonly toSnapshot?: (value: InferSchemaOutput<V>) => Json | undefined;
}

export type FieldTypeEntryFromDef<Def> = Def extends {
    readonly value: infer V;
    readonly config?: infer C;
    readonly ui?: infer U;
}
    ? {
          readonly value: InferSchemaOutput<V>;
          readonly config: C extends StandardSchemaV1<any, infer COut>
              ? COut
              : Record<string, unknown>;
          readonly ui: U extends StandardSchemaV1<any, infer UOut>
              ? UOut
              : Record<string, unknown>;
          readonly valueInput: InferSchemaInput<V>;
          readonly configInput: C extends StandardSchemaV1<infer CIn, any>
              ? CIn
              : Record<string, unknown>;
          readonly uiInput: U extends StandardSchemaV1<infer UIn, any>
              ? UIn
              : Record<string, unknown>;
      }
    : FieldTypeEntry;

export type ValidatorEntryFromReg<Reg> = Reg extends {
    readonly paramSchema?: infer P;
}
    ? {
          readonly param: P extends StandardSchemaV1<unknown, infer POut>
              ? POut
              : unknown;
      }
    : ValidatorEntry;

export type MacroEntryFromDef<M, Out = unknown> = M extends {
    readonly args: infer S extends StandardSchemaV1<any, any>;
}
    ? {
          readonly params: InferSchemaInput<S>;
          readonly output: Out;
      }
    : {
          readonly params: unknown;
          readonly output: Out;
      };

export type OutboundTransformerFn<P = Json, O = Json> = (input: {
    readonly payload: P;
    readonly mode: "full" | "patch";
    readonly confirmed: readonly string[];
}) => O | Promise<O>;

export interface TypedValidatorRegistration<
    P extends StandardSchemaV1<any, any> | undefined = undefined,
> {
    readonly paramSchema?: P;
    readonly validate: (
        value: Json,
        param: P extends StandardSchemaV1<any, infer POut>
            ? POut
            : Json | undefined,
        ctx: ValidatorContext,
    ) => ValidatorReturn;
    readonly message?: Text;
}

/**
 * Defines a typed custom field type, inferring `empty`, `equals`, `isEmpty`,
 * `pending`, and `toSnapshot` directly from `value` while preserving `config`
 * and `ui` schemas for `Registry` type inference.
 */
export function defineFieldType<
    V extends StandardSchemaV1<any, any>,
    C extends StandardSchemaV1<any, any> | undefined = undefined,
    U extends StandardSchemaV1<any, any> | undefined = undefined,
>(def: FieldTypeDef<V, C, U>): FieldTypeDef<V, C, U> {
    return def;
}

/**
 * Defines a typed sync validator, inferring the `param` argument of `validate`
 * from `paramSchema` when provided and preserving `paramSchema` for `Registry`
 * type inference.
 */
export function defineValidator<
    P extends StandardSchemaV1<any, any> | undefined = undefined,
>(
    def: TypedValidatorRegistration<P>,
): ValidatorRegistration &
    (P extends StandardSchemaV1<any, any>
        ? { readonly paramSchema: P }
        : Record<never, never>) {
    return def as unknown as ValidatorRegistration &
        (P extends StandardSchemaV1<any, any>
            ? { readonly paramSchema: P }
            : Record<never, never>);
}

/**
 * Defines a typed expression `Evaluator`.
 */
export function defineEvaluator<E extends Evaluator>(evaluator: E): E {
    return evaluator;
}

/**
 * Defines an options provider registration with default `varies` fallback.
 */
export function defineOptionsProvider(def: {
    readonly fn: OptionsProvider;
    readonly varies?: ProviderVaries;
}): ProviderRegistration {
    return {
        fn: def.fn,
        varies: def.varies ?? DEFAULT_PROVIDER_VARIES,
    };
}

/**
 * Defines a selected-option resolver registration with default `varies` fallback.
 */
export function defineSelectedResolver(def: {
    readonly fn: SelectedResolver;
    readonly varies?: ProviderVaries;
}): SelectedResolverRegistration {
    return {
        fn: def.fn,
        varies: def.varies ?? DEFAULT_PROVIDER_VARIES,
    };
}

/**
 * Defines an async validation source registration with default `cacheSize` fallback.
 */
export function defineValidationSource(def: {
    readonly fn: ValidationSource;
    readonly cacheSize?: number;
    readonly cacheTtlMs?: number;
}): ValidationSourceRegistration {
    return {
        fn: def.fn,
        cacheSize: def.cacheSize ?? DEFAULT_VALIDATION_CACHE_SIZE,
        ...(def.cacheTtlMs !== undefined ? { cacheTtlMs: def.cacheTtlMs } : {}),
    };
}

// ---------------------------------------------------------------------------
// Keyed sub-registry with parent-chain lookup & append-only duplicate guard
// ---------------------------------------------------------------------------

export class KeyedRegistry<T> {
    private readonly _own = new Map<string, T>();
    private readonly _parent: KeyedRegistry<T> | undefined;
    private readonly _kind: string;

    constructor(kind: string, parent?: KeyedRegistry<T>) {
        this._kind = kind;
        this._parent = parent;
    }

    register(id: string, value: T): this {
        if (this._own.has(id)) {
            throw new EngineDiagnosticError(
                "E_REGISTRY_DUPLICATE",
                `Duplicate ${this._kind} id "${id}" in registry.`,
            );
        }
        this._own.set(id, value);
        return this;
    }

    get(id: string): T | undefined {
        if (this._own.has(id)) {
            return this._own.get(id);
        }
        return this._parent?.get(id);
    }

    has(id: string): boolean {
        return this._own.has(id) || (this._parent?.has(id) ?? false);
    }

    hasOwn(id: string): boolean {
        return this._own.has(id);
    }

    keys(): string[] {
        const set = new Set<string>(this._parent?.keys() ?? []);
        for (const k of this._own.keys()) {
            set.add(k);
        }
        return [...set];
    }

    entries(): Array<[string, T]> {
        const map = new Map<string, T>(this._parent?.entries() ?? []);
        for (const [k, v] of this._own.entries()) {
            map.set(k, v);
        }
        return [...map.entries()];
    }

    toRecord(): Record<string, T> {
        const out: Record<string, T> = Object.create(null) as Record<string, T>;
        for (const [k, v] of this.entries()) {
            out[k] = v;
        }
        return out;
    }
}

// ---------------------------------------------------------------------------
// Type helpers for widening Registry<E>
// ---------------------------------------------------------------------------

type MergeEntryField<
    E extends RegistryEntries,
    K extends keyof RegistryEntries,
    V,
> = Omit<E, K> & Record<K, V>;

type PluginFieldTypes<R extends PluginRegisters> =
    R["fieldTypes"] extends Readonly<
        Record<string, FieldTypePluginRegistration>
    >
        ? {
              [K in keyof R["fieldTypes"]]: FieldTypeEntryFromDef<
                  R["fieldTypes"][K]
              >;
          }
        : Record<never, FieldTypeEntry>;

type PluginValidators<R extends PluginRegisters> =
    R["validators"] extends Readonly<Record<string, ValidatorRegistration>>
        ? {
              [K in keyof R["validators"]]: ValidatorEntryFromReg<
                  R["validators"][K]
              >;
          }
        : Record<never, ValidatorEntry>;

type PluginSeverities<R extends PluginRegisters> =
    R["severities"] extends Readonly<Record<string, SeverityConfig>>
        ? keyof R["severities"] & string
        : never;

type PluginGates<R extends PluginRegisters> =
    R["severities"] extends Readonly<Record<string, SeverityConfig>>
        ? {
              [K in keyof R["severities"]]: R["severities"][K] extends {
                  readonly gate: infer G extends string;
              }
                  ? G
                  : never;
          }[keyof R["severities"]]
        : never;

type ResolvedPluginVersion<
    V extends number,
    FormOpts,
    NodeOpts,
> = number extends V
    ? FormOpts extends StandardSchemaV1<any, any>
        ? 1
        : NodeOpts extends StandardSchemaV1<any, any>
          ? 1
          : undefined
    : V;

type PluginEntryFromFactory<
    Opts,
    Members,
    TopLevel,
    Version extends number,
    FormOpts,
    NodeOpts,
    Kinds,
> = {
    readonly opts: Opts;
    readonly members: Members;
    readonly topLevel: TopLevel;
    readonly version: ResolvedPluginVersion<Version, FormOpts, NodeOpts>;
    readonly formOptions: FormOpts extends StandardSchemaV1<infer FIn, any>
        ? FIn
        : undefined;
    readonly nodeOptions: NodeOpts extends StandardSchemaV1<infer NIn, any>
        ? NIn
        : undefined;
    readonly nodeKinds: Kinds extends readonly (infer K extends NodeKind)[]
        ? K
        : NodeKind;
};

type AddPluginToEntries<
    E extends RegistryEntries,
    F extends PluginFactory<string, any, any, any, any, any, any, any, any>,
> =
    F extends PluginFactory<
        infer Name,
        infer Opts,
        infer Members,
        infer R,
        infer TopLevel,
        infer Version,
        infer FormOpts,
        infer NodeOpts,
        infer Kinds
    >
        ? Omit<
              E,
              "fieldTypes" | "validators" | "severities" | "gates" | "plugins"
          > & {
              readonly fieldTypes: Overwrite<
                  E["fieldTypes"],
                  PluginFieldTypes<R>
              >;
              readonly validators: E["validators"] & PluginValidators<R>;
              readonly severities: E["severities"] | PluginSeverities<R>;
              readonly gates: E["gates"] | PluginGates<R>;
              readonly plugins: E["plugins"] &
                  Record<
                      Name,
                      PluginEntryFromFactory<
                          Opts,
                          Members,
                          TopLevel,
                          Version,
                          FormOpts,
                          NodeOpts,
                          Kinds
                      >
                  >;
          }
        : E;

type ExtractFactoryUnion<P> = P extends readonly (infer Item)[]
    ? Item
    : P extends Readonly<Record<string, infer Val>>
      ? Val
      : never;

type UnionToIntersection<U> = (
    U extends unknown ? (k: U) => void : never
) extends (k: infer I) => void
    ? I
    : never;

type MergePluginsFromInit<P> = [ExtractFactoryUnion<P>] extends [never]
    ? Record<never, PluginEntry>
    : UnionToIntersection<
          ExtractFactoryUnion<P> extends infer F
              ? F extends PluginFactory<
                    infer Name,
                    infer Opts,
                    infer Members,
                    infer _R,
                    infer TopLevel,
                    infer Version,
                    infer FormOpts,
                    infer NodeOpts,
                    infer Kinds
                >
                  ? Record<
                        Name,
                        PluginEntryFromFactory<
                            Opts,
                            Members,
                            TopLevel,
                            Version,
                            FormOpts,
                            NodeOpts,
                            Kinds
                        >
                    >
                  : Record<never, PluginEntry>
              : Record<never, PluginEntry>
      >;

type MergePluginFieldTypesFromInit<P> = [ExtractFactoryUnion<P>] extends [never]
    ? Record<never, FieldTypeEntry>
    : UnionToIntersection<
          ExtractFactoryUnion<P> extends infer F
              ? F extends PluginFactory<
                    string,
                    any,
                    any,
                    infer R,
                    any,
                    any,
                    any,
                    any,
                    any
                >
                  ? PluginFieldTypes<R>
                  : Record<never, FieldTypeEntry>
              : Record<never, FieldTypeEntry>
      >;

type MergePluginValidatorsFromInit<P> = [ExtractFactoryUnion<P>] extends [never]
    ? Record<never, ValidatorEntry>
    : UnionToIntersection<
          ExtractFactoryUnion<P> extends infer F
              ? F extends PluginFactory<
                    string,
                    any,
                    any,
                    infer R,
                    any,
                    any,
                    any,
                    any,
                    any
                >
                  ? PluginValidators<R>
                  : Record<never, ValidatorEntry>
              : Record<never, ValidatorEntry>
      >;

type MergePluginSeveritiesFromInit<P> = [ExtractFactoryUnion<P>] extends [never]
    ? never
    : ExtractFactoryUnion<P> extends infer F
      ? F extends PluginFactory<
            string,
            any,
            any,
            infer R,
            any,
            any,
            any,
            any,
            any
        >
          ? PluginSeverities<R>
          : never
      : never;

type MergePluginGatesFromInit<P> = [ExtractFactoryUnion<P>] extends [never]
    ? never
    : ExtractFactoryUnion<P> extends infer F
      ? F extends PluginFactory<
            string,
            any,
            any,
            infer R,
            any,
            any,
            any,
            any,
            any
        >
          ? PluginGates<R>
          : never
      : never;

type AnyPluginFactory = PluginFactory<
    string,
    any,
    any,
    any,
    any,
    any,
    any,
    any,
    any
>;

export interface RegistryInit {
    readonly fieldTypes?: Readonly<Record<string, FieldTypePluginRegistration>>;
    readonly validators?: Readonly<Record<string, ValidatorRegistration>>;
    readonly severities?: Readonly<Record<string, SeverityConfig>>;
    readonly evaluators?: Readonly<Record<string, Evaluator>>;
    readonly macros?: Readonly<Record<string, Macro>>;
    readonly outboundTransformers?: Readonly<
        Record<string, OutboundTransformerFn<any, any>>
    >;
    readonly inboundTransformers?: Readonly<Record<string, InboundTransformer>>;
    readonly optionsProviders?: Readonly<
        Record<string, OptionsProvider | ProviderRegistration>
    >;
    readonly queryTransformers?: Readonly<Record<string, QueryTransformer>>;
    readonly resultTransformers?: Readonly<Record<string, ResultTransformer>>;
    readonly selectedResolvers?: Readonly<
        Record<string, SelectedResolver | SelectedResolverRegistration>
    >;
    readonly validationSources?: Readonly<
        Record<string, ValidationSource | ValidationSourceRegistration>
    >;
    readonly schemaSources?: Readonly<Record<string, SchemaSource>>;
    readonly entitySources?: Readonly<Record<string, EntitySource>>;
    readonly submitTargets?: Readonly<Record<string, SubmitTarget>>;
    readonly localeSources?: Readonly<Record<string, LocaleSource>>;
    readonly assetStores?: Readonly<Record<string, unknown>>;
    readonly effectHandlers?: Readonly<Record<string, EffectHandler>>;
    readonly functions?: Readonly<Record<string, (...args: Json[]) => Json>>;
    readonly regex?: RegexEngine;
    readonly plugins?:
        | readonly AnyPluginFactory[]
        | Readonly<Record<string, AnyPluginFactory>>;
}

type Overwrite<Base, Extra> = Omit<Base, keyof Extra> & Extra;

type EntryValueInput<Entry> = Entry extends { readonly valueInput: infer VI }
    ? VI
    : Entry extends { readonly value: infer V }
      ? V
      : unknown;

type EntryConfigInput<Entry> = Entry extends { readonly configInput: infer CI }
    ? CI
    : Entry extends { readonly config: infer C }
      ? C
      : unknown;

type EntryUiInput<Entry> = Entry extends { readonly uiInput: infer UI }
    ? UI
    : Entry extends { readonly ui: infer U }
      ? U
      : unknown;

type IsCompatibleFieldTypeEntry<Parent, Child> = Parent extends {
    readonly value: infer PV;
    readonly config: infer PC;
    readonly ui: infer PU;
}
    ? Child extends {
          readonly value: infer CV;
          readonly config: infer CC;
          readonly ui: infer CU;
      }
        ? [CV] extends [PV]
            ? [CC] extends [PC]
                ? [CU] extends [PU]
                    ? [EntryValueInput<Parent>] extends [EntryValueInput<Child>]
                        ? [EntryConfigInput<Parent>] extends [
                              EntryConfigInput<Child>,
                          ]
                            ? [EntryUiInput<Parent>] extends [
                                  EntryUiInput<Child>,
                              ]
                                ? true
                                : false
                            : false
                        : false
                    : false
                : false
            : false
        : false
    : true;

type IsCompatibleOutboundEntry<Parent, Child> = Parent extends {
    readonly output: infer PO;
}
    ? Child extends { readonly output: infer CO }
        ? [CO] extends [PO]
            ? true
            : false
        : false
    : true;

type CompatibleFieldTypeOverride<
    E extends RegistryEntries,
    Id extends string,
    Def,
> = Id extends keyof E["fieldTypes"]
    ? IsCompatibleFieldTypeEntry<
          E["fieldTypes"][Id],
          FieldTypeEntryFromDef<Def>
      > extends true
        ? Def
        : never
    : Def;

type CompatibleOutboundOverride<
    E extends RegistryEntries,
    Id extends string,
    P,
    O,
> = Id extends keyof E["outboundTransformers"]
    ? IsCompatibleOutboundEntry<
          E["outboundTransformers"][Id],
          { readonly output: O }
      > extends true
        ? OutboundTransformerFn<P, O>
        : never
    : OutboundTransformerFn<P, O>;

type CompatibleFieldTypesMap<Base extends RegistryEntries, Map> =
    Map extends Readonly<Record<string, FieldTypePluginRegistration>>
        ? {
              [K in keyof Map]: K extends keyof Base["fieldTypes"]
                  ? IsCompatibleFieldTypeEntry<
                        Base["fieldTypes"][K],
                        FieldTypeEntryFromDef<Map[K]>
                    > extends true
                      ? Map[K]
                      : never
                  : Map[K];
          }
        : Map;

type CompatibleOutboundMap<Base extends RegistryEntries, Map> =
    Map extends Readonly<Record<string, OutboundTransformerFn<any, any>>>
        ? {
              [K in keyof Map]: K extends keyof Base["outboundTransformers"]
                  ? IsCompatibleOutboundEntry<
                        Base["outboundTransformers"][K],
                        { readonly output: Awaited<ReturnType<Map[K]>> }
                    > extends true
                      ? Map[K]
                      : never
                  : Map[K];
          }
        : Map;

type CompatiblePluginOverride<
    Base extends RegistryEntries,
    F extends AnyPluginFactory,
> =
    F extends PluginFactory<string, any, any, infer R, any, any, any, any, any>
        ? R extends {
              readonly fieldTypes: infer FT extends Readonly<
                  Record<string, FieldTypePluginRegistration>
              >;
          }
            ? {
                  [K in keyof FT]: K extends keyof Base["fieldTypes"]
                      ? IsCompatibleFieldTypeEntry<
                            Base["fieldTypes"][K],
                            FieldTypeEntryFromDef<FT[K]>
                        > extends true
                          ? true
                          : false
                      : true;
              }[keyof FT] extends true
                ? F
                : never
            : F
        : F;

type CompatiblePluginsInit<
    Base extends RegistryEntries,
    Plugins,
> = Plugins extends readonly AnyPluginFactory[]
    ? {
          readonly [I in keyof Plugins]: Plugins[I] extends AnyPluginFactory
              ? CompatiblePluginOverride<Base, Plugins[I]>
              : Plugins[I];
      }
    : Plugins extends Readonly<Record<string, AnyPluginFactory>>
      ? {
            readonly [K in keyof Plugins]: CompatiblePluginOverride<
                Base,
                Plugins[K]
            >;
        }
      : Plugins;

type CompatibleRegistryInit<
    Base extends RegistryEntries,
    Init extends RegistryInit,
> = {
    readonly [K in keyof Init]: K extends "fieldTypes"
        ? CompatibleFieldTypesMap<Base, Init[K]>
        : K extends "outboundTransformers"
          ? CompatibleOutboundMap<Base, Init[K]>
          : K extends "plugins"
            ? CompatiblePluginsInit<Base, Init[K]>
            : Init[K];
};

export type EntriesFromInit<
    Base extends RegistryEntries,
    Init extends RegistryInit,
> = {
    readonly fieldTypes: Overwrite<
        Overwrite<
            Base["fieldTypes"],
            Init["fieldTypes"] extends Readonly<
                Record<string, FieldTypePluginRegistration>
            >
                ? {
                      [K in keyof Init["fieldTypes"]]: FieldTypeEntryFromDef<
                          Init["fieldTypes"][K]
                      >;
                  }
                : Record<never, FieldTypeEntry>
        >,
        MergePluginFieldTypesFromInit<Init["plugins"]>
    >;
    readonly validators: Base["validators"] &
        (Init["validators"] extends Readonly<
            Record<string, ValidatorRegistration>
        >
            ? {
                  [K in keyof Init["validators"]]: ValidatorEntryFromReg<
                      Init["validators"][K]
                  >;
              }
            : Record<never, ValidatorEntry>) &
        MergePluginValidatorsFromInit<Init["plugins"]>;
    readonly severities:
        | Base["severities"]
        | (Init["severities"] extends Readonly<Record<string, SeverityConfig>>
              ? keyof Init["severities"] & string
              : never)
        | MergePluginSeveritiesFromInit<Init["plugins"]>;
    readonly gates:
        | Base["gates"]
        | (Init["severities"] extends Readonly<Record<string, SeverityConfig>>
              ? {
                    [
                        K in keyof Init["severities"]
                    ]: Init["severities"][K] extends {
                        readonly gate: infer G extends string;
                    }
                        ? G
                        : never;
                }[keyof Init["severities"]]
              : never)
        | MergePluginGatesFromInit<Init["plugins"]>;
    readonly macros: Base["macros"] &
        (Init["macros"] extends Readonly<Record<string, Macro>>
            ? {
                  [K in keyof Init["macros"] & string]: MacroEntryFromDef<
                      Init["macros"][K]
                  >;
              }
            : Record<never, MacroEntry>);
    readonly outboundTransformers: Overwrite<
        Base["outboundTransformers"],
        Init["outboundTransformers"] extends Readonly<
            Record<string, OutboundTransformerFn<any, any>>
        >
            ? {
                  [K in keyof Init["outboundTransformers"]]: {
                      readonly output: Awaited<
                          ReturnType<Init["outboundTransformers"][K]>
                      >;
                  };
              }
            : Record<never, OutboundTransformerEntry>
    >;
    readonly evaluators:
        | Base["evaluators"]
        | (Init["evaluators"] extends Readonly<Record<string, Evaluator>>
              ? keyof Init["evaluators"] & string
              : never);
    readonly optionsProviders:
        | Base["optionsProviders"]
        | (Init["optionsProviders"] extends Readonly<Record<string, unknown>>
              ? keyof Init["optionsProviders"] & string
              : never);
    readonly queryTransformers:
        | Base["queryTransformers"]
        | (Init["queryTransformers"] extends Readonly<Record<string, unknown>>
              ? keyof Init["queryTransformers"] & string
              : never);
    readonly resultTransformers:
        | Base["resultTransformers"]
        | (Init["resultTransformers"] extends Readonly<Record<string, unknown>>
              ? keyof Init["resultTransformers"] & string
              : never);
    readonly selectedResolvers:
        | Base["selectedResolvers"]
        | (Init["selectedResolvers"] extends Readonly<Record<string, unknown>>
              ? keyof Init["selectedResolvers"] & string
              : never);
    readonly validationSources:
        | Base["validationSources"]
        | (Init["validationSources"] extends Readonly<Record<string, unknown>>
              ? keyof Init["validationSources"] & string
              : never);
    readonly schemaSources:
        | Base["schemaSources"]
        | (Init["schemaSources"] extends Readonly<Record<string, unknown>>
              ? keyof Init["schemaSources"] & string
              : never);
    readonly entitySources:
        | Base["entitySources"]
        | (Init["entitySources"] extends Readonly<Record<string, unknown>>
              ? keyof Init["entitySources"] & string
              : never);
    readonly submitTargets:
        | Base["submitTargets"]
        | (Init["submitTargets"] extends Readonly<Record<string, unknown>>
              ? keyof Init["submitTargets"] & string
              : never);
    readonly inboundTransformers:
        | Base["inboundTransformers"]
        | (Init["inboundTransformers"] extends Readonly<Record<string, unknown>>
              ? keyof Init["inboundTransformers"] & string
              : never);
    readonly localeSources:
        | Base["localeSources"]
        | (Init["localeSources"] extends Readonly<Record<string, unknown>>
              ? keyof Init["localeSources"] & string
              : never);
    readonly assetStores:
        | Base["assetStores"]
        | (Init["assetStores"] extends Readonly<Record<string, unknown>>
              ? keyof Init["assetStores"] & string
              : never);
    readonly functions:
        | Base["functions"]
        | (Init["functions"] extends Readonly<Record<string, unknown>>
              ? keyof Init["functions"] & string
              : never);
    readonly effectHandlers:
        | Base["effectHandlers"]
        | (Init["effectHandlers"] extends Readonly<Record<string, unknown>>
              ? keyof Init["effectHandlers"] & string
              : never);
    readonly plugins: Base["plugins"] & MergePluginsFromInit<Init["plugins"]>;
};

// ---------------------------------------------------------------------------
// Registry<E> implementation (docs/design/08 §1, 18 §5, 21 §1)
// ---------------------------------------------------------------------------

const REGISTRY_BRAND = Symbol.for("formgraph.registry");

export type AnyRegistry = Registry<any>;

export class Registry<
    E extends RegistryEntries = CoreRegistryEntries,
> implements RegistryLike<E> {
    readonly [REGISTRY_BRAND] = true;
    declare readonly [schemaTypes]?: E;

    readonly fieldTypes: KeyedRegistry<FieldTypePluginRegistration>;
    readonly validators: KeyedRegistry<ValidatorRegistration>;
    readonly severities: KeyedRegistry<SeverityConfig>;
    readonly evaluators: KeyedRegistry<Evaluator>;
    readonly macros: KeyedRegistry<Macro>;
    readonly outboundTransformers: KeyedRegistry<
        OutboundTransformerFn<any, any>
    >;
    readonly inboundTransformers: KeyedRegistry<InboundTransformer>;
    readonly optionsProviders: KeyedRegistry<ProviderRegistration>;
    readonly queryTransformers: KeyedRegistry<QueryTransformer>;
    readonly resultTransformers: KeyedRegistry<ResultTransformer>;
    readonly selectedResolvers: KeyedRegistry<SelectedResolverRegistration>;
    readonly validationSources: KeyedRegistry<ValidationSourceRegistration>;
    readonly schemaSources: KeyedRegistry<SchemaSource>;
    readonly entitySources: KeyedRegistry<EntitySource>;
    readonly submitTargets: KeyedRegistry<SubmitTarget>;
    readonly localeSources: KeyedRegistry<LocaleSource>;
    readonly assetStores: KeyedRegistry<unknown>;
    readonly effectHandlers: KeyedRegistry<EffectHandler>;
    readonly functions: KeyedRegistry<(...args: Json[]) => Json>;
    readonly plugins: KeyedRegistry<AnyPluginFactory>;

    private readonly _parent: Registry<RegistryEntries> | undefined;
    private readonly _validatorOwners = new Map<string, string>();
    private _regex: RegexEngine | undefined;

    constructor(parent?: Registry<RegistryEntries>) {
        this._parent = parent;
        this.fieldTypes = new KeyedRegistry("fieldType", parent?.fieldTypes);
        this.validators = new KeyedRegistry("validator", parent?.validators);
        this.severities = new KeyedRegistry("severity", parent?.severities);
        this.evaluators = new KeyedRegistry("evaluator", parent?.evaluators);
        this.macros = new KeyedRegistry("macro", parent?.macros);
        const origMacroRegister = this.macros.register.bind(this.macros);
        this.macros.register = (
            id: string,
            value: Macro,
        ): KeyedRegistry<Macro> => {
            if (
                typeof value === "object" &&
                value !== null &&
                "expand" in value &&
                typeof (value as Macro).expand === "function"
            ) {
                assertValidMacroId(value as Macro, id);
            }
            return origMacroRegister(id, value);
        };
        this.outboundTransformers = new KeyedRegistry(
            "outboundTransformer",
            parent?.outboundTransformers,
        );
        this.inboundTransformers = new KeyedRegistry(
            "inboundTransformer",
            parent?.inboundTransformers,
        );
        this.optionsProviders = new KeyedRegistry(
            "optionsProvider",
            parent?.optionsProviders,
        );
        this.queryTransformers = new KeyedRegistry(
            "queryTransformer",
            parent?.queryTransformers,
        );
        this.resultTransformers = new KeyedRegistry(
            "resultTransformer",
            parent?.resultTransformers,
        );
        this.selectedResolvers = new KeyedRegistry(
            "selectedResolver",
            parent?.selectedResolvers,
        );
        this.validationSources = new KeyedRegistry(
            "validationSource",
            parent?.validationSources,
        );
        this.schemaSources = new KeyedRegistry(
            "schemaSource",
            parent?.schemaSources,
        );
        this.entitySources = new KeyedRegistry(
            "entitySource",
            parent?.entitySources,
        );
        this.submitTargets = new KeyedRegistry(
            "submitTarget",
            parent?.submitTargets,
        );
        this.localeSources = new KeyedRegistry(
            "localeSource",
            parent?.localeSources,
        );
        this.assetStores = new KeyedRegistry("assetStore", parent?.assetStores);
        this.effectHandlers = new KeyedRegistry(
            "effectHandler",
            parent?.effectHandlers,
        );
        this.functions = new KeyedRegistry("function", parent?.functions);
        this.plugins = new KeyedRegistry("plugin", parent?.plugins);
    }

    get regexEngine(): RegexEngine | undefined {
        return this._regex ?? this._parent?.regexEngine;
    }

    getValidatorOwner(id: string): string | undefined {
        if (this._validatorOwners.has(id)) {
            return this._validatorOwners.get(id);
        }
        return this._parent?.getValidatorOwner(id);
    }

    regex(engine: RegexEngine): this {
        this._regex = engine;
        return this;
    }

    fieldType<
        const Id extends string,
        V extends StandardSchemaV1<unknown, unknown>,
        C extends StandardSchemaV1<unknown, unknown> | undefined = undefined,
        U extends StandardSchemaV1<unknown, unknown> | undefined = undefined,
        Cur extends RegistryEntries = E,
    >(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        def: CompatibleFieldTypeOverride<Cur, Id, FieldTypeDef<V, C, U>>,
    ): Registry<
        MergeEntryField<
            Cur,
            "fieldTypes",
            Overwrite<
                Cur["fieldTypes"],
                Record<Id, FieldTypeEntryFromDef<FieldTypeDef<V, C, U>>>
            >
        >
    > {
        this.fieldTypes.register(
            id,
            def as unknown as FieldTypePluginRegistration,
        );
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "fieldTypes",
                Overwrite<
                    Cur["fieldTypes"],
                    Record<Id, FieldTypeEntryFromDef<FieldTypeDef<V, C, U>>>
                >
            >
        >;
    }

    validator<
        const Id extends string,
        const Reg extends ValidatorRegistration,
        Cur extends RegistryEntries = E,
    >(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        reg: Reg,
    ): Registry<
        MergeEntryField<
            Cur,
            "validators",
            Cur["validators"] & Record<Id, ValidatorEntryFromReg<Reg>>
        >
    > {
        this.validators.register(id, reg);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "validators",
                Cur["validators"] & Record<Id, ValidatorEntryFromReg<Reg>>
            >
        >;
    }

    severity<
        const Name extends string,
        const Cfg extends SeverityConfig,
        Cur extends RegistryEntries = E,
    >(
        this: Registry<E> & RegistryLike<Cur>,
        name: Name,
        config: Cfg,
    ): Registry<
        Omit<Cur, "severities" | "gates"> & {
            readonly severities: Cur["severities"] | Name;
            readonly gates:
                | Cur["gates"]
                | (Cfg extends { readonly gate: infer G extends string }
                      ? G
                      : never);
        }
    > {
        this.severities.register(name, config);
        return this as unknown as Registry<
            Omit<Cur, "severities" | "gates"> & {
                readonly severities: Cur["severities"] | Name;
                readonly gates:
                    | Cur["gates"]
                    | (Cfg extends { readonly gate: infer G extends string }
                          ? G
                          : never);
            }
        >;
    }

    evaluator<const Lang extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        lang: Lang,
        evaluator: Evaluator,
    ): Registry<MergeEntryField<Cur, "evaluators", Cur["evaluators"] | Lang>> {
        this.evaluators.register(lang, evaluator);
        return this as unknown as Registry<
            MergeEntryField<Cur, "evaluators", Cur["evaluators"] | Lang>
        >;
    }

    macro<
        const Id extends string,
        const M extends Macro = Macro,
        Out = Json,
        Cur extends RegistryEntries = E,
    >(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        macro: M,
    ): Registry<
        MergeEntryField<
            Cur,
            "macros",
            Cur["macros"] & Record<Id, MacroEntryFromDef<M, Out>>
        >
    > {
        if (
            typeof macro === "object" &&
            macro !== null &&
            "expand" in macro &&
            typeof (macro as Macro).expand === "function"
        ) {
            assertValidMacroId(macro, id);
        }
        this.macros.register(id, macro);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "macros",
                Cur["macros"] & Record<Id, MacroEntryFromDef<M, Out>>
            >
        >;
    }

    outboundTransformer<
        const Id extends string,
        P = Json,
        O = Json,
        Cur extends RegistryEntries = E,
    >(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: CompatibleOutboundOverride<Cur, Id, P, O>,
    ): Registry<
        MergeEntryField<
            Cur,
            "outboundTransformers",
            Overwrite<
                Cur["outboundTransformers"],
                Record<Id, { readonly output: O }>
            >
        >
    > {
        this.outboundTransformers.register(
            id,
            fn as OutboundTransformerFn<any, any>,
        );
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "outboundTransformers",
                Overwrite<
                    Cur["outboundTransformers"],
                    Record<Id, { readonly output: O }>
                >
            >
        >;
    }

    inboundTransformer<
        const Id extends string,
        Cur extends RegistryEntries = E,
    >(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: InboundTransformer,
    ): Registry<
        MergeEntryField<
            Cur,
            "inboundTransformers",
            Cur["inboundTransformers"] | Id
        >
    > {
        this.inboundTransformers.register(id, fn);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "inboundTransformers",
                Cur["inboundTransformers"] | Id
            >
        >;
    }

    optionsProvider<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: OptionsProvider,
        opts?: { readonly varies?: ProviderVaries },
    ): Registry<
        MergeEntryField<Cur, "optionsProviders", Cur["optionsProviders"] | Id>
    >;
    optionsProvider<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fnOrReg: OptionsProvider | ProviderRegistration,
    ): Registry<
        MergeEntryField<Cur, "optionsProviders", Cur["optionsProviders"] | Id>
    >;
    optionsProvider<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fnOrReg: OptionsProvider | ProviderRegistration,
        opts?: { readonly varies?: ProviderVaries },
    ): Registry<
        MergeEntryField<Cur, "optionsProviders", Cur["optionsProviders"] | Id>
    > {
        const reg: ProviderRegistration =
            typeof fnOrReg === "function"
                ? {
                      fn: fnOrReg,
                      varies: opts?.varies ?? DEFAULT_PROVIDER_VARIES,
                  }
                : fnOrReg;
        this.optionsProviders.register(id, reg);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "optionsProviders",
                Cur["optionsProviders"] | Id
            >
        >;
    }

    queryTransformer<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: QueryTransformer,
    ): Registry<
        MergeEntryField<Cur, "queryTransformers", Cur["queryTransformers"] | Id>
    > {
        this.queryTransformers.register(id, fn);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "queryTransformers",
                Cur["queryTransformers"] | Id
            >
        >;
    }

    resultTransformer<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: ResultTransformer,
    ): Registry<
        MergeEntryField<
            Cur,
            "resultTransformers",
            Cur["resultTransformers"] | Id
        >
    > {
        this.resultTransformers.register(id, fn);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "resultTransformers",
                Cur["resultTransformers"] | Id
            >
        >;
    }

    selectedResolver<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: SelectedResolver,
        opts?: { readonly varies?: ProviderVaries },
    ): Registry<
        MergeEntryField<Cur, "selectedResolvers", Cur["selectedResolvers"] | Id>
    >;
    selectedResolver<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fnOrReg: SelectedResolver | SelectedResolverRegistration,
    ): Registry<
        MergeEntryField<Cur, "selectedResolvers", Cur["selectedResolvers"] | Id>
    >;
    selectedResolver<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fnOrReg: SelectedResolver | SelectedResolverRegistration,
        opts?: { readonly varies?: ProviderVaries },
    ): Registry<
        MergeEntryField<Cur, "selectedResolvers", Cur["selectedResolvers"] | Id>
    > {
        const reg: SelectedResolverRegistration =
            typeof fnOrReg === "function"
                ? {
                      fn: fnOrReg,
                      varies: opts?.varies ?? DEFAULT_PROVIDER_VARIES,
                  }
                : fnOrReg;
        this.selectedResolvers.register(id, reg);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "selectedResolvers",
                Cur["selectedResolvers"] | Id
            >
        >;
    }

    validationSource<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: ValidationSource,
        opts?: ValidationSourceOptions,
    ): Registry<
        MergeEntryField<Cur, "validationSources", Cur["validationSources"] | Id>
    >;
    validationSource<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fnOrReg: ValidationSource | ValidationSourceRegistration,
    ): Registry<
        MergeEntryField<Cur, "validationSources", Cur["validationSources"] | Id>
    >;
    validationSource<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fnOrReg: ValidationSource | ValidationSourceRegistration,
        opts?: ValidationSourceOptions,
    ): Registry<
        MergeEntryField<Cur, "validationSources", Cur["validationSources"] | Id>
    > {
        const reg: ValidationSourceRegistration =
            typeof fnOrReg === "function"
                ? {
                      fn: fnOrReg,
                      cacheSize:
                          opts?.cacheSize ?? DEFAULT_VALIDATION_CACHE_SIZE,
                      ...(opts?.cacheTtlMs !== undefined
                          ? { cacheTtlMs: opts.cacheTtlMs }
                          : {}),
                  }
                : fnOrReg;
        this.validationSources.register(id, reg);
        return this as unknown as Registry<
            MergeEntryField<
                Cur,
                "validationSources",
                Cur["validationSources"] | Id
            >
        >;
    }

    schemaSource<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: SchemaSource,
    ): Registry<
        MergeEntryField<Cur, "schemaSources", Cur["schemaSources"] | Id>
    > {
        this.schemaSources.register(id, fn);
        return this as unknown as Registry<
            MergeEntryField<Cur, "schemaSources", Cur["schemaSources"] | Id>
        >;
    }

    entitySource<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: EntitySource,
    ): Registry<
        MergeEntryField<Cur, "entitySources", Cur["entitySources"] | Id>
    > {
        this.entitySources.register(id, fn);
        return this as unknown as Registry<
            MergeEntryField<Cur, "entitySources", Cur["entitySources"] | Id>
        >;
    }

    submitTarget<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: SubmitTarget,
    ): Registry<
        MergeEntryField<Cur, "submitTargets", Cur["submitTargets"] | Id>
    > {
        this.submitTargets.register(id, fn);
        return this as unknown as Registry<
            MergeEntryField<Cur, "submitTargets", Cur["submitTargets"] | Id>
        >;
    }

    localeSource<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        fn: LocaleSource,
    ): Registry<
        MergeEntryField<Cur, "localeSources", Cur["localeSources"] | Id>
    > {
        this.localeSources.register(id, fn);
        return this as unknown as Registry<
            MergeEntryField<Cur, "localeSources", Cur["localeSources"] | Id>
        >;
    }

    assetStore<const Id extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        store: unknown,
    ): Registry<MergeEntryField<Cur, "assetStores", Cur["assetStores"] | Id>> {
        this.assetStores.register(id, store);
        return this as unknown as Registry<
            MergeEntryField<Cur, "assetStores", Cur["assetStores"] | Id>
        >;
    }

    effectHandler<
        const Id extends `x-${string}`,
        Cur extends RegistryEntries = E,
    >(
        this: Registry<E> & RegistryLike<Cur>,
        id: Id,
        handler: EffectHandler,
    ): Registry<
        MergeEntryField<Cur, "effectHandlers", Cur["effectHandlers"] | Id>
    > {
        this.effectHandlers.register(id, handler);
        return this as unknown as Registry<
            MergeEntryField<Cur, "effectHandlers", Cur["effectHandlers"] | Id>
        >;
    }

    function<const Name extends string, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        name: Name,
        fn: (...args: Json[]) => Json,
    ): Registry<MergeEntryField<Cur, "functions", Cur["functions"] | Name>> {
        this.functions.register(name, fn);
        return this as unknown as Registry<
            MergeEntryField<Cur, "functions", Cur["functions"] | Name>
        >;
    }

    plugin<const F extends AnyPluginFactory, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        factory: CompatiblePluginOverride<Cur, F>,
    ): Registry<AddPluginToEntries<Cur, F>> {
        if (this.plugins.hasOwn(factory.name)) {
            throw new EngineDiagnosticError(
                "E_PLUGIN_DUPLICATE",
                `Duplicate plugin "${factory.name}" in registry.`,
            );
        }
        // Pre-validate all plugin-declared registrations so a duplicate error
        // never leaves the registry partially mutated.
        if (factory.registers?.fieldTypes) {
            for (const id of Object.keys(factory.registers.fieldTypes)) {
                if (this.fieldTypes.hasOwn(id)) {
                    throw new EngineDiagnosticError(
                        "E_REGISTRY_DUPLICATE",
                        `Duplicate fieldType "${id}" in registry.`,
                    );
                }
            }
        }
        if (factory.registers?.validators) {
            for (const id of Object.keys(factory.registers.validators)) {
                if (this.validators.hasOwn(id)) {
                    throw new EngineDiagnosticError(
                        "E_REGISTRY_DUPLICATE",
                        `Duplicate validator "${id}" in registry.`,
                    );
                }
            }
        }
        if (factory.registers?.severities) {
            for (const name of Object.keys(factory.registers.severities)) {
                if (this.severities.hasOwn(name)) {
                    throw new EngineDiagnosticError(
                        "E_REGISTRY_DUPLICATE",
                        `Duplicate severity "${name}" in registry.`,
                    );
                }
            }
        }
        // Register plugin-declared types, validators, and severities on the same registry.
        if (factory.registers?.fieldTypes) {
            for (const [id, def] of Object.entries(
                factory.registers.fieldTypes,
            )) {
                this.fieldTypes.register(
                    id,
                    def as FieldTypePluginRegistration,
                );
            }
        }
        if (factory.registers?.validators) {
            for (const [id, reg] of Object.entries(
                factory.registers.validators,
            )) {
                this.validators.register(id, reg as ValidatorRegistration);
                this._validatorOwners.set(id, factory.name);
            }
        }
        if (factory.registers?.severities) {
            for (const [name, cfg] of Object.entries(
                factory.registers.severities,
            )) {
                this.severities.register(name, cfg as SeverityConfig);
            }
        }
        this.plugins.register(factory.name, factory);
        return this as unknown as Registry<AddPluginToEntries<Cur, F>>;
    }

    extend<Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
    ): Registry<Cur>;
    extend<const Init extends RegistryInit, Cur extends RegistryEntries = E>(
        this: Registry<E> & RegistryLike<Cur>,
        init: Init & CompatibleRegistryInit<Cur, Init>,
    ): Registry<EntriesFromInit<Cur, Init>>;
    extend(init?: RegistryInit): AnyRegistry {
        const child = new Registry<RegistryEntries>(
            this as unknown as Registry<RegistryEntries>,
        );
        if (init) {
            applyRegistryInit(child, init);
        }
        return child;
    }
}

function applyRegistryInit(
    reg: Registry<RegistryEntries>,
    init: RegistryInit,
): void {
    if (init.regex) {
        reg.regex(init.regex);
    }
    if (init.fieldTypes) {
        for (const [id, def] of Object.entries(init.fieldTypes)) {
            reg.fieldTypes.register(id, def);
        }
    }
    if (init.validators) {
        for (const [id, v] of Object.entries(init.validators)) {
            reg.validators.register(id, v);
        }
    }
    if (init.severities) {
        for (const [name, cfg] of Object.entries(init.severities)) {
            reg.severities.register(name, cfg);
        }
    }
    if (init.evaluators) {
        for (const [lang, ev] of Object.entries(init.evaluators)) {
            reg.evaluators.register(lang, ev);
        }
    }
    if (init.macros) {
        for (const [id, m] of Object.entries(init.macros)) {
            reg.macro(id, m);
        }
    }
    if (init.outboundTransformers) {
        for (const [id, fn] of Object.entries(init.outboundTransformers)) {
            reg.outboundTransformers.register(id, fn);
        }
    }
    if (init.inboundTransformers) {
        for (const [id, fn] of Object.entries(init.inboundTransformers)) {
            reg.inboundTransformers.register(id, fn);
        }
    }
    if (init.optionsProviders) {
        for (const [id, entry] of Object.entries(init.optionsProviders)) {
            const normalized: ProviderRegistration =
                typeof entry === "function"
                    ? { fn: entry, varies: DEFAULT_PROVIDER_VARIES }
                    : entry;
            reg.optionsProviders.register(id, normalized);
        }
    }
    if (init.queryTransformers) {
        for (const [id, fn] of Object.entries(init.queryTransformers)) {
            reg.queryTransformers.register(id, fn);
        }
    }
    if (init.resultTransformers) {
        for (const [id, fn] of Object.entries(init.resultTransformers)) {
            reg.resultTransformers.register(id, fn);
        }
    }
    if (init.selectedResolvers) {
        for (const [id, entry] of Object.entries(init.selectedResolvers)) {
            const normalized: SelectedResolverRegistration =
                typeof entry === "function"
                    ? { fn: entry, varies: DEFAULT_PROVIDER_VARIES }
                    : entry;
            reg.selectedResolvers.register(id, normalized);
        }
    }
    if (init.validationSources) {
        for (const [id, entry] of Object.entries(init.validationSources)) {
            const normalized: ValidationSourceRegistration =
                typeof entry === "function"
                    ? { fn: entry, cacheSize: DEFAULT_VALIDATION_CACHE_SIZE }
                    : entry;
            reg.validationSources.register(id, normalized);
        }
    }
    if (init.schemaSources) {
        for (const [id, fn] of Object.entries(init.schemaSources)) {
            reg.schemaSources.register(id, fn);
        }
    }
    if (init.entitySources) {
        for (const [id, fn] of Object.entries(init.entitySources)) {
            reg.entitySources.register(id, fn);
        }
    }
    if (init.submitTargets) {
        for (const [id, fn] of Object.entries(init.submitTargets)) {
            reg.submitTargets.register(id, fn);
        }
    }
    if (init.localeSources) {
        for (const [id, fn] of Object.entries(init.localeSources)) {
            reg.localeSources.register(id, fn);
        }
    }
    if (init.assetStores) {
        for (const [id, s] of Object.entries(init.assetStores)) {
            reg.assetStores.register(id, s);
        }
    }
    if (init.effectHandlers) {
        for (const [id, h] of Object.entries(init.effectHandlers)) {
            reg.effectHandlers.register(id, h);
        }
    }
    if (init.functions) {
        for (const [name, fn] of Object.entries(init.functions)) {
            reg.functions.register(name, fn);
        }
    }
    if (init.plugins) {
        if (Array.isArray(init.plugins)) {
            for (const factory of init.plugins) {
                reg.plugin(factory);
            }
        } else {
            for (const [key, factory] of Object.entries(init.plugins)) {
                if (key !== factory.name) {
                    throw new EngineDiagnosticError(
                        "E_PLUGIN_CONFLICT",
                        `Plugin map key "${key}" must match factory name "${factory.name}".`,
                    );
                }
                reg.plugin(factory);
            }
        }
    }
}

export function createRegistry(): Registry<CoreRegistryEntries>;
export function createRegistry<const Init extends RegistryInit>(
    init: Init,
): Registry<EntriesFromInit<CoreRegistryEntries, Init>>;
export function createRegistry(init?: RegistryInit): AnyRegistry {
    const reg = new Registry<RegistryEntries>();
    if (init) {
        applyRegistryInit(reg, init);
    }
    return reg;
}

export function isRegistry(value: unknown): value is AnyRegistry {
    return (
        typeof value === "object" && value !== null && REGISTRY_BRAND in value
    );
}
