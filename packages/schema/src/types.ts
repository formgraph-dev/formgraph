import type { z } from "zod";

import type { Diagnostic, Json, MacroSource } from "./diagnostics.js";
import type { AllowableRegistry, CoreFieldType } from "./enums.js";
import type {
    CachedMacroExpansion,
    Macro,
    MacroExpansionProbeEvent,
    MacroRegistry,
} from "./macros.js";
import type {
    ArrayUiSchema,
    AssetConfigSchema,
    AssetRefSchema,
    AssetUiSchema,
    AsyncValidationRuleSchema,
    BooleanUiSchema,
    CascadeConfigSchema,
    ChoiceConfigSchema,
    ChoiceUiSchema,
    ComputedConfigSchema,
    ConditionSchema,
    ConditionsSchema,
    ContainerColumnsSchema,
    ContentNodeSchema,
    ContentUiSchema,
    DateTimeConfigSchema,
    DateTimeUiSchema,
    DynamicGroupNodeSchema,
    EffectSchema,
    ExpressionSchema,
    Extensible,
    FieldPoliciesSchema,
    FormLayoutHintsSchema,
    GroupLayoutHintsSchema,
    GroupUiSchema,
    LayoutHintsSchema,
    LimitsSchema,
    LoadConfigSchema,
    LocaleBundleSchema,
    LocalizableStringSchema,
    MacroNodeSchema,
    MapSourceSchema,
    MultiAssetConfigSchema,
    MultiChoiceConfigSchema,
    NodeBaseSchema,
    NumberConfigSchema,
    NumberUiSchema,
    OptionsSourceSchema,
    PathRef,
    ProviderOptionsSchema,
    ProviderSourceSchema,
    ResponsiveColumnsSchema,
    ResponsiveSpanSchema,
    ScalarSchema,
    SchemaVersion,
    SelectOptionGroupSchema,
    SelectOptionSchema,
    SpanValueSchema,
    StaticSourceSchema,
    SubmissionConfigSchema,
    TextConfigSchema,
    TextSchema,
    TextUiSchema,
    UiBaseSchema,
    ValidationConfigSchema,
    ValidationRuleSchema,
} from "./schemas.js";
import type { StandardSchemaV1 } from "./standard-schema.js";

export type { Extensible, PathRef, SchemaVersion };

export type Scalar = z.infer<typeof ScalarSchema>;

/** Evaluated by a registered evaluator (05 §1). Always strictly `{ lang, expr }`. */
export interface Expression extends z.infer<typeof ExpressionSchema> {}

export type Condition = z.infer<typeof ConditionSchema>;

export type { DataPath, RowKey, RowKeyPath, SchemaPath } from "./paths.js";
export type LocaleTag = string;

export interface LocalizableString
    extends z.infer<typeof LocalizableStringSchema>, Extensible {}

export type Text = z.infer<typeof TextSchema>;

export interface SelectOptionGroup extends z.infer<
    typeof SelectOptionGroupSchema
> {}

export interface SelectOption
    extends z.infer<typeof SelectOptionSchema>, Extensible {}

export interface AssetRef extends z.infer<typeof AssetRefSchema> {}

export interface FieldPolicies extends z.infer<typeof FieldPoliciesSchema> {}

export type SpanValue = z.infer<typeof SpanValueSchema>;

export type ResponsiveSpan = z.infer<typeof ResponsiveSpanSchema>;

export type ResponsiveColumns = z.infer<typeof ResponsiveColumnsSchema>;

export type ContainerColumns = z.infer<typeof ContainerColumnsSchema>;

export interface FormLayoutHints
    extends z.infer<typeof FormLayoutHintsSchema>, Extensible {}

export interface LayoutHints
    extends z.infer<typeof LayoutHintsSchema>, Extensible {}

export interface GroupLayoutHints
    extends z.infer<typeof GroupLayoutHintsSchema>, Extensible {}

export interface Conditions
    extends z.infer<typeof ConditionsSchema>, Extensible {}

export interface ValidationRule
    extends z.infer<typeof ValidationRuleSchema>, Extensible {}

export interface AsyncValidationRule
    extends z.infer<typeof AsyncValidationRuleSchema>, Extensible {}

export interface ValidationConfig
    extends z.infer<typeof ValidationConfigSchema>, Extensible {}

export interface Effect extends z.infer<typeof EffectSchema>, Extensible {}

export interface ComputedConfig
    extends z.infer<typeof ComputedConfigSchema>, Extensible {}

export interface StaticSource
    extends z.infer<typeof StaticSourceSchema>, Extensible {}

export interface MapSource
    extends z.infer<typeof MapSourceSchema>, Extensible {}

export interface ProviderOptions
    extends z.infer<typeof ProviderOptionsSchema>, Extensible {}

export interface ProviderSource
    extends z.infer<typeof ProviderSourceSchema>, Extensible {}

export type OptionsSource = z.infer<typeof OptionsSourceSchema>;

export interface CascadeConfig
    extends z.infer<typeof CascadeConfigSchema>, Extensible {}

export interface LoadConfig
    extends z.infer<typeof LoadConfigSchema>, Extensible {}

export interface SubmissionConfig
    extends z.infer<typeof SubmissionConfigSchema>, Extensible {}

export interface LocaleBundle
    extends z.infer<typeof LocaleBundleSchema>, Extensible {}

export interface Limits extends z.infer<typeof LimitsSchema> {}

export type AllowList = Partial<Record<AllowableRegistry, readonly string[]>>;

export interface UiBase extends z.infer<typeof UiBaseSchema>, Extensible {}

type WithUiBase<U, Base> = U extends unknown
    ? Omit<U, keyof Base> & Base
    : never;

export interface TextConfig extends z.infer<typeof TextConfigSchema> {}

export interface NumberConfig extends z.infer<typeof NumberConfigSchema> {}

export interface DateTimeConfig extends z.infer<typeof DateTimeConfigSchema> {}

export interface ChoiceConfig extends z.infer<typeof ChoiceConfigSchema> {}

export interface MultiChoiceConfig extends z.infer<
    typeof MultiChoiceConfigSchema
> {}

export interface AssetConfig extends z.infer<typeof AssetConfigSchema> {}

export interface MultiAssetConfig extends z.infer<
    typeof MultiAssetConfigSchema
> {}

export interface TextUi
    extends UiBase, Omit<z.infer<typeof TextUiSchema>, keyof UiBase> {}

export interface NumberUi
    extends UiBase, Omit<z.infer<typeof NumberUiSchema>, keyof UiBase> {}

export interface BooleanUi
    extends UiBase, Omit<z.infer<typeof BooleanUiSchema>, keyof UiBase> {}

export interface DateTimeUi
    extends UiBase, Omit<z.infer<typeof DateTimeUiSchema>, keyof UiBase> {}

export interface ChoiceUi
    extends UiBase, Omit<z.infer<typeof ChoiceUiSchema>, keyof UiBase> {}

export interface AssetUi
    extends UiBase, Omit<z.infer<typeof AssetUiSchema>, keyof UiBase> {}

export interface FieldTypeRegistry {
    text: { value: string; config: TextConfig; ui: TextUi };
    number: { value: number | null; config: NumberConfig; ui: NumberUi };
    boolean: { value: boolean; config: Record<never, never>; ui: BooleanUi };
    "date-time": {
        value: string;
        config: DateTimeConfig;
        ui: DateTimeUi;
    };
    choice: { value: Scalar | null; config: ChoiceConfig; ui: ChoiceUi };
    "multi-choice": {
        value: Scalar[];
        config: MultiChoiceConfig;
        ui: ChoiceUi;
    };
    asset: { value: AssetRef | null; config: AssetConfig; ui: AssetUi };
    "multi-asset": {
        value: AssetRef[];
        config: MultiAssetConfig;
        ui: AssetUi;
    };
}

export type FieldType = keyof FieldTypeRegistry;
type FieldTypeDef<FT extends FieldType> = FieldTypeRegistry[FT];

export type ValueOf<FT extends FieldType> = FieldTypeDef<FT>["value"];

export type FieldFallback = {
    [FT in CoreFieldType]: {
        fieldType: FT;
        readOnly?: boolean;
        ui?: FieldTypeDef<FT>["ui"];
    } & FieldTypeDef<FT>["config"];
}[CoreFieldType];

export interface NodeBase extends z.infer<typeof NodeBaseSchema>, Extensible {}

export interface FieldBase<FT extends string, V, UI> extends NodeBase {
    kind: "field";
    fieldType: FT;
    placeholder?: Text;
    defaultValue?: V | Expression;
    validations?: ValidationRule[];
    asyncValidations?: AsyncValidationRule[];
    effects?: Effect[];
    computed?: ComputedConfig;
    serializeAs?: string;
    ui?: UI;
    fallback?: FieldFallback;
}

export type FieldOf<FT extends FieldType> = FieldBase<
    FT,
    FieldTypeDef<FT>["value"],
    FieldTypeDef<FT>["ui"]
> &
    FieldTypeDef<FT>["config"];

export type KnownField = { [FT in FieldType]: FieldOf<FT> }[FieldType];

export interface CustomField extends FieldBase<
    `x-${string}`,
    Json,
    Record<string, Json>
> {
    [configKey: string]: unknown;
}

export type Field = KnownField | CustomField;

export interface ContentUiBase extends UiBase {}

export type ContentUi = WithUiBase<
    z.infer<typeof ContentUiSchema>,
    ContentUiBase
>;

export interface Content
    extends Omit<z.infer<typeof ContentNodeSchema>, "ui">, Extensible {
    ui?: ContentUi;
}

export interface GroupUi
    extends UiBase, Omit<z.infer<typeof GroupUiSchema>, keyof UiBase> {}

export interface ArrayUi
    extends UiBase, Omit<z.infer<typeof ArrayUiSchema>, keyof UiBase> {}

export interface Group<N = Node> extends Omit<NodeBase, "layout"> {
    kind: "group";
    dataScope?: boolean;
    nodes: N[];
    validations?: ValidationRule[];
    serializeAs?: string;
    layout?: GroupLayoutHints;
    ui?: GroupUi;
}

export type ArrayItemNode<N = Node> =
    N extends Group<infer _Child>
        ? Omit<N, "dataScope"> & { dataScope?: true }
        : N;

export interface ArrayNode<N = Node> extends NodeBase {
    kind: "array";
    item: ArrayItemNode<N>;
    defaultValue?: Json[];
    newItem?: Json | Expression;
    minItems?: number;
    maxItems?: number;
    reorderable?: boolean;
    identityKey?: string;
    validations?: ValidationRule[];
    serializeAs?: string;
    ui?: ArrayUi;
}

export interface DynamicGroup
    extends
        Omit<z.infer<typeof DynamicGroupNodeSchema>, "layout" | "ui">,
        Extensible {
    layout?: GroupLayoutHints;
    ui?: GroupUi;
}

export type Node =
    | Field
    | Group<Node>
    | ArrayNode<Node>
    | DynamicGroup
    | Content;

export interface MacroNode extends z.infer<typeof MacroNodeSchema> {}

export type InputFieldOf<F> = F extends {
    fieldType: "choice" | "multi-choice";
}
    ? Omit<F, "options"> & {
          options?: OptionsSource | SelectOption[] | undefined;
      }
    : F;

export type InputField = InputFieldOf<Field>;

export type InputNode =
    | InputField
    | Group<InputNode>
    | ArrayNode<InputNode>
    | DynamicGroup
    | Content
    | MacroNode;

export interface FormSchema extends Extensible {
    $schema?: string;
    schemaVersion: SchemaVersion;
    formId: string;
    title?: Text;
    meta?: Record<string, Json>;
    pluginOptions?: Readonly<Record<string, Json>>;
    layout?: FormLayoutHints;
    policies?: FieldPolicies;
    validation?: ValidationConfig;
    load?: LoadConfig;
    submission?: SubmissionConfig;
    locales?: Record<LocaleTag, LocaleBundle>;
    localeSourceId?: string;
    nodes: Node[];
}

export interface FormSchemaInput extends Omit<FormSchema, "nodes"> {
    nodes: InputNode[];
}

export interface MigrationContext {
    readonly options: Record<string, Json>;
    report(diagnostic: Diagnostic): void;
}

export interface Migration {
    readonly from: number;
    readonly to: number;
    migrate(json: unknown, ctx: MigrationContext): unknown;
}

export interface FieldTypeSchemaEntry {
    readonly config?: StandardSchemaV1;
    readonly ui?: StandardSchemaV1;
}

export interface SchemaPipelineRegistry {
    readonly evaluators?: ReadonlySet<string>;
    readonly fieldTypes?: ReadonlyMap<string, FieldTypeSchemaEntry>;
    readonly severities?: ReadonlySet<string>;
    readonly migrations?: ReadonlyArray<Migration>;
    readonly macros?:
        | MacroRegistry
        | ReadonlyMap<string, Macro>
        | Readonly<Record<string, Macro>>;
}

export interface TextFormatChecker {
    validate(message: string): void;
}

export interface NormalizeResult {
    readonly schema: FormSchema;
    readonly pointers: ReadonlyMap<string, string>;
}

export interface SchemaLoadPipelineOptions {
    readonly registry?: SchemaPipelineRegistry;
    readonly strict?: boolean;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly inputValidator?: StandardSchemaV1<unknown, FormSchemaInput>;
    readonly textFormat?: TextFormatChecker;
    readonly migrationOptions?: Record<string, Json>;
    readonly currentVersion?: `${number}.${number}`;
    readonly macroCache?: Map<string, CachedMacroExpansion>;
    readonly onMacroProbe?: (event: MacroExpansionProbeEvent) => void;
}

export type SchemaLoadPipelineResult =
    | {
          readonly ok: true;
          readonly schema: FormSchema;
          readonly pointers: ReadonlyMap<string, string>;
          readonly sources: ReadonlyMap<string, MacroSource>;
          readonly diagnostics: Diagnostic[];
      }
    | {
          readonly ok: false;
          readonly diagnostics: Diagnostic[];
      };
