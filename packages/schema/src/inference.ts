import type { Json } from "./diagnostics.js";
import type { BuiltinFieldType, CoreEffectAction, NodeKind } from "./enums.js";
import type {
    AssetRef,
    AssetUi,
    BooleanUi,
    ChoiceUi,
    DateTimeUi,
    FieldType,
    FieldTypeRegistry,
    FormSchemaInput,
    NumberUi,
    Scalar,
    TextUi,
} from "./types.js";

// ---------------------------------------------------------------------------
// Module-augmentable inference configuration (docs/design/21-type-inference.md §5.1)
// ---------------------------------------------------------------------------

/**
 * Global static type-inference configuration (override via `declare module '@formgraph/schema'`).
 */
export interface TypeConfig {}

export interface MultiChoiceUi extends ChoiceUi {}
export interface MultiAssetUi extends AssetUi {}

// ---------------------------------------------------------------------------
// Inference limits (21 §5.1)
// ---------------------------------------------------------------------------

export type AllowedMaxDepth =
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16;

export interface InferenceLimits {
    readonly maxDepth?: AllowedMaxDepth;
    readonly maxNodes?: number;
}

type ConfiguredMaxDepth = TypeConfig extends {
    maxDepth: infer D extends number;
}
    ? D extends AllowedMaxDepth
        ? D
        : 8
    : 8;

type EffectiveMaxDepth<L extends InferenceLimits> = L extends {
    readonly maxDepth: infer D extends AllowedMaxDepth;
}
    ? D
    : ConfiguredMaxDepth;

// ---------------------------------------------------------------------------
// Registry entry shapes (21 §1)
// ---------------------------------------------------------------------------

export interface FieldTypeEntry {
    readonly value: unknown;
    readonly config: unknown;
    readonly ui: unknown;
    readonly valueInput?: unknown;
    readonly configInput?: unknown;
    readonly uiInput?: unknown;
}

export interface ValidatorEntry {
    readonly param: unknown;
}

export interface MacroEntry {
    readonly params: unknown;
    readonly output: unknown;
}

export interface OutboundTransformerEntry {
    readonly output: unknown;
}

export interface PluginEntry {
    readonly opts: unknown;
    readonly members: Record<string, unknown>;
    readonly topLevel?: Record<string, unknown>;
    readonly version?: number;
    readonly formOptions?: unknown;
    readonly nodeOptions?: unknown;
    readonly nodeKinds?: NodeKind;
}

export type CoreFieldTypeEntries = {
    readonly text: {
        readonly value: string;
        readonly config: Record<string, unknown>;
        readonly ui: TextUi;
    };
    readonly number: {
        readonly value: number | null;
        readonly config: Record<string, unknown>;
        readonly ui: NumberUi;
    };
    readonly boolean: {
        readonly value: boolean;
        readonly config: Record<string, unknown>;
        readonly ui: BooleanUi;
    };
    readonly choice: {
        readonly value: Scalar | null;
        readonly config: Record<string, unknown>;
        readonly ui: ChoiceUi;
    };
    readonly "multi-choice": {
        readonly value: Scalar[];
        readonly config: Record<string, unknown>;
        readonly ui: MultiChoiceUi;
    };
    readonly "date-time": {
        readonly value: string | null;
        readonly config: Record<string, unknown>;
        readonly ui: DateTimeUi;
    };
    readonly asset: {
        readonly value: AssetRef | null;
        readonly config: Record<string, unknown>;
        readonly ui: AssetUi;
    };
    readonly "multi-asset": {
        readonly value: AssetRef[];
        readonly config: Record<string, unknown>;
        readonly ui: MultiAssetUi;
    };
};

export interface RegistryEntries {
    readonly fieldTypes: object;
    readonly validators: object;
    readonly severities: string;
    readonly gates: string;
    readonly macros: object;
    readonly outboundTransformers: object;
    readonly evaluators: string;
    readonly optionsProviders: string;
    readonly queryTransformers: string;
    readonly resultTransformers: string;
    readonly selectedResolvers: string;
    readonly validationSources: string;
    readonly schemaSources: string;
    readonly entitySources: string;
    readonly submitTargets: string;
    readonly inboundTransformers: string;
    readonly localeSources: string;
    readonly assetStores: string;
    readonly functions: string;
    readonly effectHandlers: string;
    readonly plugins: object;
}

export type CoreRegistryEntries = {
    readonly fieldTypes: CoreFieldTypeEntries & FieldTypeRegistry;
    readonly validators: Record<never, ValidatorEntry>;
    readonly severities: "error" | "warning" | "info";
    readonly gates: "warnings";
    readonly macros: Record<never, MacroEntry>;
    readonly outboundTransformers: Record<never, OutboundTransformerEntry>;
    readonly evaluators: string;
    readonly optionsProviders: never;
    readonly queryTransformers: never;
    readonly resultTransformers: never;
    readonly selectedResolvers: never;
    readonly validationSources: never;
    readonly schemaSources: never;
    readonly entitySources: never;
    readonly submitTargets: never;
    readonly inboundTransformers: never;
    readonly localeSources: never;
    readonly assetStores: never;
    readonly functions: never;
    readonly effectHandlers: never;
    readonly plugins: Record<never, PluginEntry>;
};

// ---------------------------------------------------------------------------
// Strong known-field views for merged & locally registered types (21 §6)
// ---------------------------------------------------------------------------

type FieldConfigProps<Entry> = Entry extends { readonly config: infer C }
    ? C extends Record<string, unknown>
        ? Partial<C>
        : Record<string, never>
    : Record<string, never>;

type FieldUiProp<Entry> = Entry extends { readonly ui: infer U }
    ? { readonly ui?: Partial<U> }
    : Record<string, never>;

export type FieldFor<E extends RegistryEntries> = {
    [K in keyof (CoreFieldTypeEntries & E["fieldTypes"] & FieldTypeRegistry)]: {
        readonly kind: "field";
        readonly id: string;
        readonly fieldType: K;
    } & FieldConfigProps<
        (CoreFieldTypeEntries & E["fieldTypes"] & FieldTypeRegistry)[K]
    > &
        FieldUiProp<
            (CoreFieldTypeEntries & E["fieldTypes"] & FieldTypeRegistry)[K]
        >;
}[keyof (CoreFieldTypeEntries & E["fieldTypes"] & FieldTypeRegistry)];

// ---------------------------------------------------------------------------
// Phantom brand for typed schemas (18 §1, 21 §2)
// ---------------------------------------------------------------------------

/**
 * Type-only phantom symbol carrying registry entries, literal input, and inference limits.
 * Never written as a runtime property.
 */
export declare const schemaTypes: unique symbol;

export type TypedSchema<
    E extends RegistryEntries,
    C,
    L extends InferenceLimits = Record<never, never>,
> = C & {
    readonly [schemaTypes]: {
        readonly entries: E;
        readonly input: C;
        readonly inference: L;
    };
};

/**
 * Structural minimal registry interface accepted by `defineSchema`.
 */
export interface RegistryLike<E extends RegistryEntries = CoreRegistryEntries> {
    readonly [schemaTypes]?: E;
}

type RegistryIdOrString<T extends string> = [T] extends [never] ? string : T;

type ValidationRuleFor<E extends RegistryEntries> = {
    readonly type: [keyof E["validators"] & string] extends [never]
        ? string
        : (keyof E["validators"] & string) | (string & {});
    readonly severity?: E["severities"];
} & Record<string, unknown>;

type AsyncValidationRuleFor<E extends RegistryEntries> = {
    readonly sourceId: RegistryIdOrString<E["validationSources"]>;
    readonly severity?: E["severities"];
} & Record<string, unknown>;

type EffectFor<E extends RegistryEntries> = {
    readonly action: [E["effectHandlers"]] extends [never]
        ? CoreEffectAction | `x-${string}`
        : CoreEffectAction | E["effectHandlers"];
} & Record<string, unknown>;

type NodeCommonFor<E extends RegistryEntries> = {
    readonly validations?: readonly ValidationRuleFor<E>[];
    readonly asyncValidations?: readonly AsyncValidationRuleFor<E>[];
    readonly effects?: readonly EffectFor<E>[];
};

type ProviderOptionsFor<E extends RegistryEntries> = {
    readonly source: "provider";
    readonly providerId: RegistryIdOrString<E["optionsProviders"]>;
    readonly queryTransformerId?: RegistryIdOrString<E["queryTransformers"]>;
    readonly resultTransformerId?: RegistryIdOrString<E["resultTransformers"]>;
} & Record<string, unknown>;

type OptionsFor<E extends RegistryEntries> =
    | ProviderOptionsFor<E>
    | ({ readonly source: "static" | "map" } & Record<string, unknown>)
    | readonly unknown[];

type MacroNodeFor<E extends RegistryEntries> = [
    keyof E["macros"] & string,
] extends [never]
    ? {
          readonly macro: string;
          readonly id: string;
          readonly kind?: never;
      } & Record<string, unknown>
    : {
          [M in keyof E["macros"] & string]: E["macros"][M] extends {
              readonly params: infer P;
          }
              ? unknown extends P
                  ? {
                        readonly macro: M;
                        readonly id: string;
                        readonly kind?: never;
                    } & Record<string, unknown>
                  : P & {
                        readonly macro: M;
                        readonly id: string;
                        readonly kind?: never;
                    }
              : {
                    readonly macro: M;
                    readonly id: string;
                    readonly kind?: never;
                } & Record<string, unknown>;
      }[keyof E["macros"] & string];

type HasDefinedOptionType<T> = [T] extends [never]
    ? false
    : [T] extends [undefined]
      ? false
      : true;

type PluginsWithFormOptions<E extends RegistryEntries> = {
    [P in keyof E["plugins"] & string]: E["plugins"][P] extends {
        readonly version: infer V extends number;
        readonly formOptions: infer F;
    }
        ? HasDefinedOptionType<F> extends true
            ? number extends V
                ? never
                : P
            : never
        : never;
}[keyof E["plugins"] & string];

type PluginsWithNodeOptions<E extends RegistryEntries> = {
    [P in keyof E["plugins"] & string]: E["plugins"][P] extends {
        readonly version: infer V extends number;
        readonly nodeOptions: infer N;
    }
        ? HasDefinedOptionType<N> extends true
            ? number extends V
                ? never
                : P
            : never
        : never;
}[keyof E["plugins"] & string];

type PluginAllowsNodeKind<Entry, K extends NodeKind> = Entry extends {
    readonly nodeKinds: infer Kinds extends NodeKind;
}
    ? [Kinds] extends [never]
        ? true
        : K extends Kinds
          ? true
          : false
    : true;

type NonEmptyOrForbidden<T> = [keyof T] extends [never]
    ? Readonly<Record<string, never>>
    : T;

type AnyOptionDeclaringPlugins<E extends RegistryEntries> =
    | PluginsWithFormOptions<E>
    | PluginsWithNodeOptions<E>;

export type FormPluginOptionsFor<E extends RegistryEntries> = [
    AnyOptionDeclaringPlugins<E>,
] extends [never]
    ? Readonly<Record<string, Json>>
    : NonEmptyOrForbidden<{
          readonly [
              P in PluginsWithFormOptions<E> as E["plugins"][P] extends {
                  readonly version: infer V extends number;
              }
                  ? `${P}@${V}`
                  : never
          ]?: E["plugins"][P] extends {
              readonly formOptions: infer F;
          }
              ? F
              : never;
      }>;

export type NodePluginOptionsFor<
    E extends RegistryEntries,
    K extends NodeKind,
> = [AnyOptionDeclaringPlugins<E>] extends [never]
    ? Readonly<Record<string, Json>>
    : NonEmptyOrForbidden<{
          readonly [
              P in PluginsWithNodeOptions<E> as PluginAllowsNodeKind<
                  E["plugins"][P],
                  K
              > extends true
                  ? E["plugins"][P] extends {
                        readonly version: infer V extends number;
                    }
                      ? `${P}@${V}`
                      : never
                  : never
          ]?: E["plugins"][P] extends {
              readonly nodeOptions: infer N;
          }
              ? N
              : never;
      }>;

type IsPlainObjectType<T> = T extends readonly unknown[]
    ? false
    : T extends (...args: never[]) => unknown
      ? false
      : T extends object
        ? true
        : false;

type ExactObjectShape<Actual, Allowed> =
    Allowed extends Readonly<Record<string, never>>
        ? Readonly<Record<string, never>>
        : string extends keyof Allowed
          ? Allowed
          : {
                readonly [K in keyof Actual]: K extends keyof Allowed
                    ? IsPlainObjectType<Actual[K]> extends true
                        ? IsPlainObjectType<
                              NonNullable<Allowed[K]>
                          > extends true
                            ? ExactObjectShape<
                                  Actual[K],
                                  NonNullable<Allowed[K]>
                              >
                            : Allowed[K]
                        : Allowed[K]
                    : never;
            };

type ExactFormPluginOptionsCheck<C, E extends RegistryEntries> = [
    AnyOptionDeclaringPlugins<E>,
] extends [never]
    ? unknown
    : C extends { readonly pluginOptions: infer PO }
      ? {
            readonly pluginOptions: ExactObjectShape<
                PO,
                FormPluginOptionsFor<E>
            >;
        }
      : unknown;

/**
 * Type-level constraint checking schema nodes against registry entries `E`.
 */
export type SchemaFor<E extends RegistryEntries> = Omit<
    FormSchemaInput,
    "nodes" | "pluginOptions"
> & {
    readonly schemaVersion: `${number}.${number}`;
    readonly formId: string;
    readonly pluginOptions?: FormPluginOptionsFor<E>;
    readonly localeSourceId?: RegistryIdOrString<E["localeSources"]>;
    readonly load?: {
        readonly entitySourceId: RegistryIdOrString<E["entitySources"]>;
        readonly transformerId?: RegistryIdOrString<E["inboundTransformers"]>;
    };
    readonly nodes: readonly NodeFor<E>[];
    readonly submission?: {
        readonly transformerId?: [E["outboundTransformers"]] extends [
            Record<never, OutboundTransformerEntry>,
        ]
            ? string
            : keyof E["outboundTransformers"] extends never
              ? string
              : (keyof E["outboundTransformers"] & string) | (string & {});
        readonly targetId?: RegistryIdOrString<E["submitTargets"]>;
        readonly gates?: Partial<
            Record<E["gates"] | (string & {}), "allow" | "confirm" | "block">
        >;
    } & Record<string, unknown>;
};

type RegisteredCustomFieldEntries<E extends RegistryEntries> =
    FieldTypeRegistry & E["fieldTypes"];

type CustomFieldKeys<E extends RegistryEntries> = Exclude<
    keyof RegisteredCustomFieldEntries<E> & string,
    BuiltinFieldType
>;

type CustomFieldNodeFor<E extends RegistryEntries> = {
    [K in CustomFieldKeys<E>]: {
        readonly kind: "field";
        readonly id: string;
        readonly fieldType: K;
        readonly pluginOptions?: NodePluginOptionsFor<E, "field">;
        readonly ui?: RegisteredCustomFieldEntries<E>[K] extends {
            readonly ui: infer U;
        }
            ? U & Record<string, unknown>
            : Record<string, unknown>;
    } & NodeCommonFor<E> &
        (RegisteredCustomFieldEntries<E>[K] extends {
            readonly config: infer C;
        }
            ? C
            : Record<string, unknown>) &
        Record<string, unknown>;
}[CustomFieldKeys<E>];

type ArrayItemNodeFor<E extends RegistryEntries> =
    | Exclude<NodeFor<E>, { readonly kind: "group" }>
    | ({
          readonly kind: "group";
          readonly id: string;
          readonly dataScope?: true;
          readonly pluginOptions?: NodePluginOptionsFor<E, "group">;
          readonly nodes: readonly NodeFor<E>[];
      } & NodeCommonFor<E> &
          Record<string, unknown>);

type NodeFor<E extends RegistryEntries> =
    | ({
          readonly kind: "field";
          readonly id: string;
          readonly fieldType: FieldType;
          readonly pluginOptions?: NodePluginOptionsFor<E, "field">;
          readonly options?: OptionsFor<E>;
          readonly selectedResolverId?: RegistryIdOrString<
              E["selectedResolvers"]
          >;
          readonly storeId?: RegistryIdOrString<E["assetStores"]>;
      } & NodeCommonFor<E> &
          Record<string, unknown>)
    | CustomFieldNodeFor<E>
    | ({
          readonly kind: "group";
          readonly id: string;
          readonly pluginOptions?: NodePluginOptionsFor<E, "group">;
          readonly nodes: readonly NodeFor<E>[];
      } & NodeCommonFor<E> &
          Record<string, unknown>)
    | ({
          readonly kind: "array";
          readonly id: string;
          readonly pluginOptions?: NodePluginOptionsFor<E, "array">;
          readonly item: ArrayItemNodeFor<E>;
      } & NodeCommonFor<E> &
          Record<string, unknown>)
    | ({
          readonly kind: "dynamic-group";
          readonly id: string;
          readonly pluginOptions?: NodePluginOptionsFor<E, "dynamic-group">;
          readonly schemaSourceId: RegistryIdOrString<E["schemaSources"]>;
      } & NodeCommonFor<E> &
          Record<string, unknown>)
    | ({
          readonly kind: "content";
          readonly id: string;
          readonly pluginOptions?: NodePluginOptionsFor<E, "content">;
      } & Record<string, unknown>)
    | MacroNodeFor<E>;

/**
 * Identity at runtime; statically brands `schema` with registry entries `E` and
 * optional inference limits `L` so `loadSchema` and `createFormEngine` infer
 * `ValuesOf`, `PathsOf`, `PayloadOf`, and `PatchPayloadOf`.
 */
export function defineSchema<
    const E extends RegistryEntries,
    const C,
    const L extends InferenceLimits = Record<never, never>,
>(
    _registry: RegistryLike<E>,
    schema: C &
        SchemaFor<NoInfer<E>> &
        ExactFormPluginOptionsCheck<C, NoInfer<E>>,
    _opts?: { readonly inference?: L },
): TypedSchema<E, C, L> {
    return schema as unknown as TypedSchema<E, C, L>;
}

// ---------------------------------------------------------------------------
// Value, Path, and Payload Inference (21 §3)
// ---------------------------------------------------------------------------

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type UnionToIntersection<U> = (
    U extends unknown ? (k: U) => void : never
) extends (k: infer I) => void
    ? I
    : never;

type AllFieldEntries<E extends RegistryEntries> = CoreFieldTypeEntries &
    FieldTypeRegistry &
    E["fieldTypes"];

type FieldValueOf<
    E extends RegistryEntries,
    FT,
> = FT extends keyof AllFieldEntries<E>
    ? AllFieldEntries<E>[FT] extends { readonly value: infer V }
        ? V
        : Json
    : Json;

type DataKeyOf<Node> = Node extends { readonly id: infer Id extends string }
    ? Id
    : never;

type WireKeyOf<Node> = Node extends {
    readonly serializeAs: infer S extends string;
}
    ? S
    : DataKeyOf<Node>;

type EffectiveWhenHidden<Node, FormPolicies> = Node extends {
    readonly whenHidden: infer W;
}
    ? W
    : FormPolicies extends { readonly whenHidden: infer W }
      ? W
      : "keep";

type EffectiveWhenDisabled<Node, FormPolicies> = Node extends {
    readonly whenDisabled: infer W;
}
    ? W
    : FormPolicies extends { readonly whenDisabled: infer W }
      ? W
      : "exclude";

type IsOptionalInPayload<Node, FormPolicies = unknown> = Node extends {
    readonly whenHidden: "exclude";
}
    ? true
    : Node extends { readonly whenDisabled: "exclude" }
      ? true
      : Node extends {
              readonly conditions: { readonly visible: unknown };
          }
        ? EffectiveWhenHidden<Node, FormPolicies> extends "exclude"
            ? true
            : Node extends {
                    readonly conditions: { readonly disabled: unknown };
                }
              ? EffectiveWhenDisabled<Node, FormPolicies> extends "exclude"
                  ? true
                  : false
              : false
        : Node extends { readonly conditions: { readonly hidden: unknown } }
          ? EffectiveWhenHidden<Node, FormPolicies> extends "exclude"
              ? true
              : Node extends {
                      readonly conditions: { readonly disabled: unknown };
                  }
                ? EffectiveWhenDisabled<Node, FormPolicies> extends "exclude"
                    ? true
                    : false
                : false
          : Node extends {
                  readonly conditions: { readonly disabled: unknown };
              }
            ? EffectiveWhenDisabled<Node, FormPolicies> extends "exclude"
                ? true
                : false
            : false;

type IsTransparentGroup<Node> = Node extends { readonly dataScope: true }
    ? false
    : true;

type WireEntry<
    Path extends string,
    V,
    Optional extends boolean,
> = Path extends `${infer Head}.${infer Rest}`
    ? Optional extends true
        ? Partial<Record<Head, WireEntry<Rest, V, true>>>
        : Record<Head, WireEntry<Rest, V, false>>
    : Optional extends true
      ? Partial<Record<Path, V>>
      : Record<Path, V>;

type InferNodeValue<
    E extends RegistryEntries,
    Node,
    Depth extends readonly unknown[],
    MaxDepth extends number,
> = Depth["length"] extends MaxDepth
    ? Json
    : Node extends { readonly kind: "field"; readonly fieldType: infer FT }
      ? FieldValueOf<E, FT>
      : Node extends {
              readonly kind: "group";
              readonly nodes: readonly (infer Child)[];
          }
        ? InferStructureValues<
              E,
              readonly Child[],
              readonly [...Depth, unknown],
              MaxDepth
          >
        : Node extends { readonly kind: "array"; readonly item: infer Item }
          ? Array<
                InferNodeValue<E, Item, readonly [...Depth, unknown], MaxDepth>
            >
          : Node extends { readonly kind: "dynamic-group" }
            ? Json
            : Node extends {
                    readonly macro: infer M extends keyof E["macros"];
                }
              ? E["macros"][M] extends { readonly output: infer Out }
                  ? unknown extends Out
                      ? Json
                      : Out
                  : Json
              : Node extends { readonly macro: string }
                ? Json
                : never;

type NodeEntryValue<
    E extends RegistryEntries,
    Node,
    Depth extends readonly unknown[],
    MaxDepth extends number,
> = Node extends { readonly kind: "content" }
    ? Record<never, never>
    : Node extends {
            readonly kind: "group";
            readonly nodes: readonly (infer Child)[];
        }
      ? IsTransparentGroup<Node> extends true
          ? InferStructureValues<
                E,
                readonly Child[],
                readonly [...Depth, unknown],
                MaxDepth
            >
          : Record<
                DataKeyOf<Node>,
                InferStructureValues<
                    E,
                    readonly Child[],
                    readonly [...Depth, unknown],
                    MaxDepth
                >
            >
      : Node extends { readonly kind: "dynamic-group" }
        ? IsTransparentGroup<Node> extends true
            ? Record<string, Json>
            : Record<DataKeyOf<Node>, Json>
        : Node extends
                | { readonly kind: "field" | "array" }
                | { readonly macro: string }
          ? Record<DataKeyOf<Node>, InferNodeValue<E, Node, Depth, MaxDepth>>
          : Record<never, never>;

type InferStructureValues<
    E extends RegistryEntries,
    Nodes extends readonly unknown[],
    Depth extends readonly unknown[],
    MaxDepth extends number,
> = Depth["length"] extends MaxDepth
    ? Record<string, Json>
    : Simplify<
          UnionToIntersection<
              Nodes[number] extends infer N
                  ? N extends unknown
                      ? NodeEntryValue<E, N, Depth, MaxDepth>
                      : never
                  : never
          >
      >;

type EffectiveOptional<
    Node,
    InheritedOptional extends boolean,
    FormPolicies = unknown,
> = InheritedOptional extends true
    ? true
    : IsOptionalInPayload<Node, FormPolicies>;

type NodeEntryPayload<
    E extends RegistryEntries,
    Node,
    Depth extends readonly unknown[],
    MaxDepth extends number,
    InheritedOptional extends boolean = false,
    FormPolicies = unknown,
> = Node extends { readonly kind: "content" }
    ? Record<never, never>
    : Node extends {
            readonly kind: "group";
            readonly nodes: readonly (infer Child)[];
        }
      ? IsTransparentGroup<Node> extends true
          ? InferStructurePayload<
                E,
                readonly Child[],
                readonly [...Depth, unknown],
                MaxDepth,
                EffectiveOptional<Node, InheritedOptional, FormPolicies>,
                FormPolicies
            >
          : WireEntry<
                WireKeyOf<Node>,
                InferStructurePayload<
                    E,
                    readonly Child[],
                    readonly [...Depth, unknown],
                    MaxDepth,
                    false,
                    FormPolicies
                >,
                EffectiveOptional<Node, InheritedOptional, FormPolicies>
            >
      : Node extends { readonly kind: "dynamic-group" }
        ? IsTransparentGroup<Node> extends true
            ? Record<string, Json>
            : WireEntry<WireKeyOf<Node>, Json, true>
        : Node extends { readonly kind: "array"; readonly item: infer Item }
          ? WireEntry<
                WireKeyOf<Node>,
                Array<
                    Item extends {
                        readonly kind: "group";
                        readonly nodes: readonly (infer Child)[];
                    }
                        ? InferStructurePayload<
                              E,
                              readonly Child[],
                              readonly [...Depth, unknown],
                              MaxDepth,
                              false,
                              FormPolicies
                          >
                        : InferNodeValue<
                              E,
                              Item,
                              readonly [...Depth, unknown],
                              MaxDepth
                          >
                >,
                EffectiveOptional<Node, InheritedOptional, FormPolicies>
            >
          : Node extends { readonly kind: "field" } | { readonly macro: string }
            ? WireEntry<
                  WireKeyOf<Node>,
                  InferNodeValue<E, Node, Depth, MaxDepth>,
                  EffectiveOptional<Node, InheritedOptional, FormPolicies>
              >
            : Record<never, never>;

type InferStructurePayload<
    E extends RegistryEntries,
    Nodes extends readonly unknown[],
    Depth extends readonly unknown[],
    MaxDepth extends number,
    InheritedOptional extends boolean = false,
    FormPolicies = unknown,
> = Depth["length"] extends MaxDepth
    ? Record<string, Json>
    : Simplify<
          UnionToIntersection<
              Nodes[number] extends infer N
                  ? N extends unknown
                      ? NodeEntryPayload<
                            E,
                            N,
                            Depth,
                            MaxDepth,
                            InheritedOptional,
                            FormPolicies
                        >
                      : never
                  : never
          >
      >;

/**
 * Infers the resolved runtime values shape from a `TypedSchema`.
 * Unbranded / runtime schemas widen to `Json`.
 */
export type ValuesOf<C> = C extends {
    readonly [schemaTypes]: {
        readonly entries: infer E extends RegistryEntries;
        readonly input: {
            readonly nodes: infer S extends readonly unknown[];
        };
        readonly inference: infer L extends InferenceLimits;
    };
}
    ? InferStructureValues<E, S, readonly [], EffectiveMaxDepth<L>>
    : Json;

/**
 * Infers the serialized full payload shape from a `TypedSchema`.
 * When `submission.transformerId` names a typed outbound transformer, resolves to its output type `O`.
 */
export type PayloadOf<C> = C extends {
    readonly [schemaTypes]: {
        readonly entries: infer E extends RegistryEntries;
        readonly input: infer Input;
        readonly inference: infer L extends InferenceLimits;
    };
}
    ? Input extends {
          readonly submission: {
              readonly transformerId: infer TId extends string;
          };
      }
        ? TId extends keyof E["outboundTransformers"]
            ? E["outboundTransformers"][TId] extends {
                  readonly output: infer Out;
              }
                ? Out
                : Json
            : Json
        : Input extends {
                readonly nodes: infer S extends readonly unknown[];
            }
          ? InferStructurePayload<
                E,
                S,
                readonly [],
                EffectiveMaxDepth<L>,
                false,
                Input extends { readonly policies: infer FP } ? FP : unknown
            >
          : Json
    : Json;

/**
 * Patch payload shape (arrays remain atomic; objects become recursively partial).
 */
export type PatchOf<T> = T extends readonly unknown[]
    ? T
    : T extends object
      ? { [K in keyof T]?: PatchOf<T[K]> }
      : T;

/**
 * Infers the serialized patch payload shape from a `TypedSchema`.
 * When `submission.transformerId` names a typed outbound transformer, resolves directly to its output type `O`.
 */
export type PatchPayloadOf<C> = C extends {
    readonly [schemaTypes]: {
        readonly entries: infer E extends RegistryEntries;
        readonly input: infer Input;
    };
}
    ? Input extends {
          readonly submission: {
              readonly transformerId: infer TId extends string;
          };
      }
        ? TId extends keyof E["outboundTransformers"]
            ? E["outboundTransformers"][TId] extends {
                  readonly output: infer Out;
              }
                ? Out
                : Json
            : Json
        : PatchOf<PayloadOf<C>>
    : PatchOf<Json>;

// ---------------------------------------------------------------------------
// DataPath literal & ValueAt inference (21 §3)
// ---------------------------------------------------------------------------

type IsPlainRecord<T> = T extends readonly unknown[]
    ? false
    : T extends object
      ? string extends keyof T
          ? false
          : true
      : false;

type ArrayItemPaths<
    Item,
    Prefix extends string,
    Depth extends readonly unknown[],
    MaxDepth extends number,
> = Depth["length"] extends MaxDepth
    ? never
    : Item extends readonly (infer Inner)[]
      ? | `${Prefix}[${number}]`
        | ArrayItemPaths<
              Inner,
              `${Prefix}[${number}]`,
              readonly [...Depth, unknown],
              MaxDepth
          >
      : IsPlainRecord<Item> extends true
        ? `${Prefix}.${PathsOfDepth<Item, readonly [...Depth, unknown], MaxDepth>}`
        : never;

type PathsOfDepth<
    V,
    Depth extends readonly unknown[],
    MaxDepth extends number,
> = Depth["length"] extends MaxDepth
    ? never
    : V extends readonly (infer Item)[]
      ? | `[${number}]`
        | ArrayItemPaths<
              Item,
              `[${number}]`,
              readonly [...Depth, unknown],
              MaxDepth
          >
      : IsPlainRecord<V> extends true
        ? {
              [K in keyof V & string]: V[K] extends readonly (infer Item)[]
                  ? | K
                    | `${K}[${number}]`
                    | ArrayItemPaths<
                          Item,
                          `${K}[${number}]`,
                          readonly [...Depth, unknown],
                          MaxDepth
                      >
                  : IsPlainRecord<V[K]> extends true
                    ? | K
                      | `${K}.${PathsOfDepth<V[K], readonly [...Depth, unknown], MaxDepth>}`
                    : K;
          }[keyof V & string]
        : never;

/**
 * Union of valid `DataPath` string literals for a typed value tree `V`.
 * Falls back to `string` when `V` is widened (`Json` / `unknown`).
 */
export type PathsOf<V> = Json extends V
    ? string
    : unknown extends V
      ? string
      : PathsOfDepth<V, readonly [], ConfiguredMaxDepth> extends never
        ? string
        : PathsOfDepth<V, readonly [], ConfiguredMaxDepth>;

type ConsumeBrackets<
    V,
    Rest extends string,
> = Rest extends `[${number}]${infer Tail}`
    ? V extends readonly (infer Item)[]
        ? ConsumeBrackets<Item, Tail>
        : Json
    : Rest extends ""
      ? V
      : Json;

type ResolveSegment<V, Seg extends string> = Seg extends `[${number}]${string}`
    ? ConsumeBrackets<V, Seg>
    : Seg extends `${infer Name}[${infer After}`
      ? Name extends keyof V
          ? ConsumeBrackets<V[Name], `[${After}`>
          : Json
      : Seg extends keyof V
        ? V[Seg]
        : Json;

/**
 * Looks up the value type at `DataPath` literal `P` inside value tree `V`.
 */
export type ValueAt<V, P extends string> = Json extends V
    ? Json
    : P extends `${infer Head}.${infer Rest}`
      ? ValueAt<ResolveSegment<V, Head>, Rest>
      : ResolveSegment<V, P>;
