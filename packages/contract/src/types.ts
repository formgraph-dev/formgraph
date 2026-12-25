import type { Diagnostic, Json } from "./diagnostics.ts";
import type {
    AllowableRegistry,
    ArrayUiVariant,
    AssetStatus,
    AssetUiVariant,
    BooleanUiVariant,
    CascadeOnChange,
    CascadeWhenEmpty,
    ChoiceUiVariant,
    ConflictPolicy,
    ContentCalloutTone,
    CoreFieldType,
    DateTimeUiVariant,
    DisabledPolicy,
    EffectAction,
    EffectEvent,
    GatePolicy,
    Granularity,
    GroupUiVariant,
    HiddenPolicy,
    LayoutBreakpoint,
    LoadingBehavior,
    LoadMissingPolicy,
    NumberFormat,
    NumberUiVariant,
    OrphanPolicy,
    ProviderCacheKey,
    ProviderTrigger,
    ReloadPolicy,
    RevalidationMode,
    Severity,
    SubmissionMode,
    TextInputMode,
    TextUiVariant,
    ValidationMode,
    ValidationTrigger,
} from "./enums.ts";
import type { StandardSchemaV1 } from "./standard-schema.ts";

export type Scalar = string | number | boolean;

/** Mixed into every contract object type (01 §1). */
export interface Extensible {
    [ext: `x-${string}`]: Json | undefined;
}

/** Evaluated by a registered evaluator (05 §1). Always strictly `{ lang, expr }`. */
export interface Expression {
    lang: string;
    expr: Json;
}

export type Condition = boolean | Expression;

/** Explicit reference to another node. Bare names are rejected at compile (04 §2). */
export type PathRef =
    | "."
    | `/${string}`
    | `./${string}`
    | `../${string}`
    | `$${string}`;

export type SchemaPath = string;
export type DataPath = string;
export type LocaleTag = string;

export interface LocalizableString extends Extensible {
    key?: string;
    default: string;
    params?: Record<string, Json | Expression>;
}

export type Text = string | LocalizableString;

export interface SelectOptionGroup {
    value: Scalar;
    label: Text;
}

export interface SelectOption extends Extensible {
    label: Text;
    value: Scalar;
    disabled?: boolean;
    meta?: Record<string, Json>;
    group?: SelectOptionGroup;
}

export interface AssetRef {
    status: AssetStatus;
    ref?: string;
    name: string;
    size: number;
    mime: string;
    meta?: Json;
    error?: Text;
    progress?: number;
}

export interface FieldPolicies {
    whenHidden?: HiddenPolicy;
    whenDisabled?: DisabledPolicy;
    validateHidden?: boolean;
    validateDisabled?: boolean;
}

export interface LayoutHints extends Extensible {
    span?: Partial<Record<LayoutBreakpoint, number>>;
    order?: number;
}

export interface Conditions extends Extensible {
    visible?: Condition;
    disabled?: Condition;
    readOnly?: Condition;
    required?: Condition;
}

export interface ValidationRule extends Extensible {
    type: string;
    value?: Json | Expression;
    when?: Condition;
    dependsOn?: PathRef[];
    message?: Text;
    severity?: Severity;
    trigger?: ValidationTrigger;
}

export interface AsyncValidationRule extends Extensible {
    sourceId: string;
    include?: PathRef[];
    debounceMs?: number;
    trigger?: ValidationTrigger;
    when?: Condition;
    pendingMessage?: Text;
    severity?: Severity;
}

export interface ValidationConfig extends Extensible {
    mode?: ValidationMode;
    revalidate?: RevalidationMode;
    bail?: boolean;
}

export interface Effect extends Extensible {
    on?: EffectEvent;
    when?: Condition;
    target: PathRef;
    action: EffectAction;
    value?: Json | Expression;
}

export interface ComputedConfig extends Extensible {
    expr: Expression;
    overridable?: boolean;
}

export interface StaticSource extends Extensible {
    source: "static";
    items: SelectOption[];
    filter?: Expression;
    disableWhen?: Expression;
}

export interface MapSource extends Extensible {
    source: "map";
    key: Expression | PathRef;
    map: Record<string, SelectOption[]>;
    fallback?: SelectOption[];
    disableWhen?: Expression;
    groupBy?: "parent";
}

export interface ProviderOptions extends Extensible {
    providerId: string;
    queryTransformerId?: string;
    resultTransformerId?: string;
    initialState?: Json;
    dependsOn?: PathRef[];
    trigger?: ProviderTrigger;
    queryDebounceMs?: number;
    cache?: {
        ttlMs?: number;
        key?: ProviderCacheKey;
    };
}

export interface ProviderSource extends ProviderOptions {
    source: "provider";
    disableWhen?: Expression;
}

export type OptionsSource = StaticSource | MapSource | ProviderSource;

export interface CascadeConfig extends Extensible {
    dependsOn?: PathRef[];
    whenEmpty?: CascadeWhenEmpty;
    onChange?: CascadeOnChange;
}

export interface LoadConfig extends Extensible {
    entitySourceId: string;
    paramKey: string;
    transformerId?: string;
    reloadPolicy?: ReloadPolicy;
    missing?: LoadMissingPolicy;
}

export interface SubmissionConfig extends Extensible {
    targetId: string;
    transformerId?: string;
    mode?: SubmissionMode;
    awaitAsync?: boolean;
    gates?: Record<string, GatePolicy>;
    conflicts?: ConflictPolicy;
    timeoutMs?: number;
}

export interface LocaleBundle extends Extensible {
    translations?: Record<string, string>;
}

export interface Limits {
    contractBytes?: number;
    nodes?: number;
    exprDepth?: number;
    exprSize?: number;
    macroOutputNodes?: number;
    regexLength?: number;
    regexInputLength?: number;
    evalSteps?: number;
    effectDepth?: number;
    macroCallDepth?: number;
    tickSteps?: number;
    jsonDepth?: number;
}

export type AllowList = Partial<Record<AllowableRegistry, readonly string[]>>;

export interface UiBase extends Extensible {
    textFormat?: string;
}

export interface TextConfig {
    minLength?: number;
    maxLength?: number;
}

export interface NumberConfig {
    min?: number;
    max?: number;
    step?: number;
    precision?: number;
}

export interface DateTimeConfig {
    granularity?: Granularity;
    timezone?: string;
    min?: string | Expression;
    max?: string | Expression;
}

export interface ChoiceConfig {
    options?: OptionsSource;
    cascade?: CascadeConfig;
    autoSelectSingle?: boolean;
    onSelect?: Effect[];
    resolveSelectedSourceId?: string;
    validateInOptions?: boolean;
}

export interface MultiChoiceConfig extends ChoiceConfig {
    minSelected?: number;
    maxSelected?: number;
}

export interface AssetConfig {
    accept?: string[];
    maxBytes?: number;
    storeId: string;
    concurrency?: number;
}

export interface MultiAssetConfig extends AssetConfig {
    maxFiles?: number;
}

export interface TextUi extends UiBase {
    variant?: TextUiVariant;
    rows?: number;
    inputMode?: TextInputMode;
    mask?: string;
    autocomplete?: string;
    prefix?: Text;
    suffix?: Text;
}

export interface NumberUi extends UiBase {
    variant?: NumberUiVariant;
    format?: NumberFormat;
    currency?: string;
    stepper?: boolean;
    prefix?: Text;
    suffix?: Text;
}

export interface BooleanUi extends UiBase {
    variant?: BooleanUiVariant;
}

export interface DateTimeUi extends UiBase {
    variant?: DateTimeUiVariant;
    displayFormat?: string;
}

export interface ChoiceUi extends UiBase {
    variant?: ChoiceUiVariant;
    columns?: number;
    clearable?: boolean;
}

export interface AssetUi extends UiBase {
    variant?: AssetUiVariant;
    showPreview?: boolean;
}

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

export interface NodeBase extends FieldPolicies, Extensible {
    id: string;
    label?: Text;
    description?: Text;
    layout?: LayoutHints;
    conditions?: Conditions;
}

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

export type ContentUi =
    | (ContentUiBase & { variant?: "text" })
    | (ContentUiBase & { variant: "heading"; level?: 1 | 2 | 3 | 4 | 5 | 6 })
    | (ContentUiBase & { variant: "callout"; tone?: ContentCalloutTone })
    | (ContentUiBase & { variant: "divider" })
    | (ContentUiBase & { variant: `x-${string}` });

export interface Content extends Extensible {
    kind: "content";
    id: string;
    label?: Text;
    description?: Text;
    layout?: LayoutHints;
    conditions?: { visible?: Condition };
    ui?: ContentUi;
}

export interface GroupUi extends UiBase {
    variant?: GroupUiVariant;
    collapsible?: boolean;
    defaultCollapsed?: boolean;
    columns?: number;
}

export interface ArrayUi extends UiBase {
    variant?: ArrayUiVariant;
    addLabel?: Text;
    removeConfirm?: boolean;
    emptyText?: Text;
}

export interface Group<N = Node> extends NodeBase {
    kind: "group";
    step?: boolean;
    dataScope?: boolean;
    children: N[];
    validations?: ValidationRule[];
    serializeAs?: string;
    ui?: GroupUi;
}

export interface ArrayNode<N = Node> extends NodeBase {
    kind: "array";
    item: N;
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

export interface DynamicGroup extends NodeBase {
    kind: "dynamic-group";
    discriminator: PathRef;
    schemaSourceId: string;
    dataScope?: boolean;
    orphanPolicy?: OrphanPolicy;
    loadingBehavior?: LoadingBehavior;
    schemaCache?: number;
    validations?: ValidationRule[];
    serializeAs?: string;
    ui?: GroupUi;
}

export type Node =
    | Field
    | Group<Node>
    | ArrayNode<Node>
    | DynamicGroup
    | Content;

export interface MacroNode {
    macro: string;
    id: string;
    [arg: string]: Json;
}

export type InputFieldOf<F> = F extends {
    fieldType: "choice" | "multi-choice";
}
    ? Omit<F, "options"> & { options?: OptionsSource | SelectOption[] }
    : F;

export type InputField = InputFieldOf<Field>;

export type InputNode =
    | InputField
    | Group<InputNode>
    | ArrayNode<InputNode>
    | DynamicGroup
    | Content
    | MacroNode;

export interface FormContract extends Extensible {
    $schema?: string;
    schemaVersion: `${number}.${number}`;
    formId: string;
    title?: Text;
    meta?: Record<string, Json>;
    policies?: FieldPolicies;
    validation?: ValidationConfig;
    load?: LoadConfig;
    submission?: SubmissionConfig;
    locales?: Record<LocaleTag, LocaleBundle>;
    localeSourceId?: string;
    structure: Node[];
}

export interface FormContractInput extends Omit<FormContract, "structure"> {
    structure: InputNode[];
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

export interface ContractPipelineRegistry {
    readonly evaluators?: ReadonlySet<string>;
    readonly fieldTypes?: ReadonlyMap<string, FieldTypeSchemaEntry>;
    readonly severities?: ReadonlySet<string>;
    readonly migrations?: ReadonlyArray<Migration>;
}

export interface TextFormatChecker {
    validate(message: string): void;
}

export interface NormalizeResult {
    readonly contract: FormContract;
    readonly pointers: ReadonlyMap<string, string>;
}

export interface ContractLoadPipelineOptions {
    readonly registry?: ContractPipelineRegistry;
    readonly strict?: boolean;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly contractSchema?: StandardSchemaV1<unknown, FormContractInput>;
    readonly textFormat?: TextFormatChecker;
    readonly migrationOptions?: Record<string, Json>;
    readonly currentVersion?: `${number}.${number}`;
}

export type ContractLoadPipelineResult =
    | {
          readonly ok: true;
          readonly contract: FormContract;
          readonly pointers: ReadonlyMap<string, string>;
          readonly diagnostics: Diagnostic[];
      }
    | {
          readonly ok: false;
          readonly diagnostics: Diagnostic[];
      };
