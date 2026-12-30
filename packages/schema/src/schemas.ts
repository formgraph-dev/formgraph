// Static, module-level Zod v4 schemas for the Formgraph schema.
// Single source of truth for:
//   1. TypeScript types (`z.infer<typeof ...>` in `./types.ts`)
//   2. Draft 2020-12 JSON Schema (`z.toJSONSchema(...)` in `./json-schema.ts`)
//   3. Runtime & Standard Schema validation (`./validate.ts`)
//
// Zod v4 automatically falls back to uncompiled parsing in strict CSP/no-eval
// environments and respects caller-configured `z.config({ jitless: true })`.

import { z } from "zod";

import type { Json } from "./diagnostics.js";
import {
    ArrayUiVariantSchema,
    AssetStatusSchema,
    AssetUiVariantSchema,
    BooleanUiVariantSchema,
    CascadeOnChangeSchema,
    CascadeWhenEmptySchema,
    ChoiceUiVariantSchema,
    ConflictPolicySchema,
    ContentCalloutToneSchema,
    type CoreFieldType,
    DateTimeUiVariantSchema,
    DisabledPolicySchema,
    EffectActionSchema,
    EffectEventSchema,
    type ExpressionLang,
    GatePolicySchema,
    GranularitySchema,
    GroupUiVariantSchema,
    HiddenPolicySchema,
    LayoutAlignmentSchema,
    LoadMissingPolicySchema,
    LoadingBehaviorSchema,
    NumberFormatSchema,
    NumberUiVariantSchema,
    OrphanPolicySchema,
    ProviderCacheKeySchema,
    ProviderTriggerSchema,
    ReloadPolicySchema,
    RevalidationModeSchema,
    SeveritySchema,
    SubmissionModeSchema,
    TextInputModeSchema,
    TextUiVariantSchema,
    ValidationModeSchema,
    ValidationTriggerSchema,
    XExtensionStringSchema,
} from "./enums.js";

export type PathRef =
    | "."
    | `/${string}`
    | `./${string}`
    | `../${string}`
    | `$${string}`;

export type SchemaVersion = `${number}.${number}`;

const NODE_ID_REGEX =
    /^(?!(__proto__|constructor|prototype)$)[A-Za-z_][A-Za-z0-9_-]*$/;
const SCHEMA_VERSION_REGEX = /^\d+\.\d+$/;
const PATH_REF_REGEX = /^(\.$|\/|\.\/|\.\.\/|\$)/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    try {
        if (
            typeof value !== "object" ||
            value === null ||
            Array.isArray(value)
        ) {
            return false;
        }
        const proto = Object.getPrototypeOf(value) as unknown;
        return proto === Object.prototype || proto === null;
    } catch {
        return false;
    }
}

function isValidJsonIterative(root: unknown): boolean {
    const stack: unknown[] = [root];
    const active = new Set<object>();
    const exitMarker = Symbol("exit");

    try {
        while (stack.length > 0) {
            const cur = stack.pop();
            if (cur === exitMarker) {
                const done = stack.pop() as object;
                active.delete(done);
                continue;
            }
            if (
                cur === null ||
                typeof cur === "string" ||
                typeof cur === "boolean"
            ) {
                continue;
            }
            if (typeof cur === "number") {
                if (!Number.isFinite(cur)) {
                    return false;
                }
                continue;
            }
            if (typeof cur !== "object") {
                return false;
            }
            if (active.has(cur)) {
                return false;
            }
            if (Array.isArray(cur)) {
                active.add(cur);
                stack.push(cur, exitMarker);
                for (let i = cur.length - 1; i >= 0; i--) {
                    stack.push(cur[i]);
                }
                continue;
            }
            if (!isPlainObject(cur)) {
                return false;
            }
            active.add(cur);
            stack.push(cur, exitMarker);
            for (const key of Object.keys(cur)) {
                stack.push(cur[key]);
            }
        }
        return true;
    } catch {
        return false;
    }
}

export interface Extensible {
    [ext: `x-${string}`]: Json | undefined;
}

type ExtensibleObjectSchema<T extends z.ZodObject<z.ZodRawShape>> = z.ZodType<
    z.output<T> & Extensible,
    z.input<T> & Extensible
> & {
    readonly shape: T["shape"];
};

function extensible<T extends z.ZodObject<z.ZodRawShape>>(
    schema: T,
    id?: string,
    opts?: { openUi?: boolean; title?: string },
): ExtensibleObjectSchema<T> {
    const knownKeys = new Set(Object.keys(schema.shape));
    const openUi = opts?.openUi === true;
    const meta: Record<string, unknown> = {
        ...(id ? { id } : {}),
        ...(opts?.title ? { title: opts.title } : {}),
        extensible: true,
        ...(openUi ? { openUi: true } : {}),
    };
    const loose = z
        .looseObject(schema.shape)
        .superRefine((obj, ctx) => {
            const unknownKeys: string[] = [];
            for (const [k, v] of Object.entries(obj)) {
                if (knownKeys.has(k)) {
                    continue;
                }
                if (k.startsWith("x-") || openUi) {
                    if (!isValidJsonIterative(v)) {
                        ctx.addIssue({
                            code: "custom",
                            path: [k],
                            message: `Property '${k}' must be a valid JSON value.`,
                        });
                    }
                    continue;
                }
                unknownKeys.push(k);
            }
            if (unknownKeys.length > 0) {
                ctx.addIssue({
                    code: "unrecognized_keys",
                    keys: unknownKeys,
                    message: `Unrecognized key(s) in object: ${unknownKeys.join(", ")}`,
                });
            }
        })
        .meta(meta);
    return loose as unknown as ExtensibleObjectSchema<T>;
}

const built = (() => {
    const JsonValueSchema: z.ZodType<Json> = z
        .custom<Json>(isValidJsonIterative, "Expected a valid JSON value.")
        .meta({ id: "Json" });

    const ScalarSchema = z
        .union([z.string(), z.number().finite(), z.boolean()])
        .meta({ id: "Scalar" });

    const PathRefSchema = z
        .string()
        .regex(PATH_REF_REGEX)
        .meta({ id: "PathRef" }) as z.ZodType<PathRef>;

    const SchemaVersionSchema = z
        .string()
        .regex(SCHEMA_VERSION_REGEX) as z.ZodType<SchemaVersion>;

    const NodeIdSchema = z
        .string()
        .min(1)
        .regex(NODE_ID_REGEX)
        .meta({ id: "NodeId" });

    const ExpressionSchema = z
        .strictObject({
            lang: z.string().min(1) as z.ZodType<ExpressionLang>,
            expr: JsonValueSchema,
        })
        .meta({ id: "Expression" });

    const ConditionSchema = z
        .union([z.boolean(), ExpressionSchema])
        .meta({ id: "Condition" });

    const LocalizableStringSchema = extensible(
        z.object({
            key: z.string().min(1).optional(),
            default: z.string(),
            params: z
                .record(
                    z.string(),
                    z.union([ExpressionSchema, JsonValueSchema]),
                )
                .optional(),
        }),
        "LocalizableString",
    );

    const TextSchema = z
        .union([z.string(), LocalizableStringSchema])
        .meta({ id: "Text" });

    const SelectOptionGroupSchema = extensible(
        z.object({
            value: ScalarSchema,
            label: TextSchema,
        }),
        "SelectOptionGroup",
    );

    const SelectOptionSchema = extensible(
        z.object({
            label: TextSchema,
            value: ScalarSchema,
            disabled: z.boolean().optional(),
            meta: z.record(z.string(), JsonValueSchema).optional(),
            group: SelectOptionGroupSchema.optional(),
        }),
        "SelectOption",
    );

    const AssetRefSchema = z
        .object({
            status: AssetStatusSchema,
            ref: z.string().optional(),
            name: z.string(),
            size: z.number().finite().min(0),
            mime: z.string(),
            meta: JsonValueSchema.optional(),
            error: TextSchema.optional(),
            progress: z.number().finite().optional(),
        })
        .meta({ id: "AssetRef" });

    const FieldPoliciesRawSchema = z.object({
        whenHidden: HiddenPolicySchema.optional(),
        whenDisabled: DisabledPolicySchema.optional(),
        validateHidden: z.boolean().optional(),
        validateDisabled: z.boolean().optional(),
    });
    const FieldPoliciesSchema = extensible(
        FieldPoliciesRawSchema,
        "FieldPolicies",
    );

    const TrackNumberSchema = z.number().finite().min(1);

    const ResponsiveColumnsMapSchema = extensible(
        z.object({
            xs: TrackNumberSchema.optional(),
            sm: TrackNumberSchema.optional(),
            md: TrackNumberSchema.optional(),
            lg: TrackNumberSchema.optional(),
            xl: TrackNumberSchema.optional(),
        }),
    );

    const ResponsiveColumnsSchema = z.union([
        TrackNumberSchema,
        ResponsiveColumnsMapSchema,
    ]);

    const SpanValueSchema = z.union([TrackNumberSchema, z.literal("full")]);

    const ResponsiveSpanMapSchema = extensible(
        z.object({
            xs: SpanValueSchema.optional(),
            sm: SpanValueSchema.optional(),
            md: SpanValueSchema.optional(),
            lg: SpanValueSchema.optional(),
            xl: SpanValueSchema.optional(),
        }),
    );

    const ResponsiveSpanSchema = z.union([
        SpanValueSchema,
        ResponsiveSpanMapSchema,
    ]);

    const ResponsiveColumnCountSchema = extensible(
        z.object({
            xs: TrackNumberSchema.optional(),
            sm: TrackNumberSchema.optional(),
            md: TrackNumberSchema.optional(),
            lg: TrackNumberSchema.optional(),
            xl: TrackNumberSchema.optional(),
        }),
    );

    const ContainerColumnsSchema = z.union([
        TrackNumberSchema,
        ResponsiveColumnCountSchema,
    ]);

    const TrackCountSchema = z.number().int().min(1);

    const FormLayoutHintsSchema = extensible(
        z.object({
            tracks: TrackCountSchema.optional(),
            columns: ContainerColumnsSchema.optional(),
        }),
        "FormLayoutHints",
    );

    const LayoutHintsRawSchema = z.object({
        span: ResponsiveSpanSchema.optional(),
        start: ResponsiveColumnsSchema.optional(),
        newRow: z.boolean().optional(),
        justify: LayoutAlignmentSchema.optional(),
        align: LayoutAlignmentSchema.optional(),
        order: z.number().finite().optional(),
    });

    const LayoutHintsSchema = extensible(LayoutHintsRawSchema, "LayoutHints");

    const GroupLayoutHintsSchema = extensible(
        LayoutHintsRawSchema.extend({
            tracks: TrackCountSchema.optional(),
            columns: ContainerColumnsSchema.optional(),
        }),
        "GroupLayoutHints",
    );

    const ConditionsSchema = extensible(
        z.object({
            visible: ConditionSchema.optional(),
            disabled: ConditionSchema.optional(),
            readOnly: ConditionSchema.optional(),
            required: ConditionSchema.optional(),
        }),
        "Conditions",
    );

    const ValidationRuleSchema = extensible(
        z.object({
            type: z.string().min(1),
            value: z.union([ExpressionSchema, JsonValueSchema]).optional(),
            when: ConditionSchema.optional(),
            dependsOn: z.array(PathRefSchema).optional(),
            message: TextSchema.optional(),
            severity: SeveritySchema.optional(),
            trigger: ValidationTriggerSchema.optional(),
        }),
        "ValidationRule",
    );

    const AsyncValidationRuleSchema = extensible(
        z.object({
            sourceId: z.string().min(1),
            include: z.array(PathRefSchema).optional(),
            debounceMs: z.number().finite().min(0).optional(),
            trigger: ValidationTriggerSchema.optional(),
            when: ConditionSchema.optional(),
            pendingMessage: TextSchema.optional(),
            severity: SeveritySchema.optional(),
        }),
        "AsyncValidationRule",
    );

    const ValidationConfigSchema = extensible(
        z.object({
            mode: ValidationModeSchema.optional(),
            revalidate: RevalidationModeSchema.optional(),
            bail: z.boolean().optional(),
        }),
        "ValidationConfig",
    );

    const EffectSchema = extensible(
        z.object({
            on: EffectEventSchema.optional(),
            when: ConditionSchema.optional(),
            target: PathRefSchema,
            action: EffectActionSchema,
            value: z.union([ExpressionSchema, JsonValueSchema]).optional(),
        }),
        "Effect",
    );

    const ComputedConfigSchema = extensible(
        z.object({
            expr: ExpressionSchema,
            overridable: z.boolean().optional(),
        }),
        "ComputedConfig",
    );

    const StaticSourceRawSchema = extensible(
        z.object({
            source: z.literal("static"),
            items: z.array(SelectOptionSchema),
            filter: ExpressionSchema.optional(),
            disableWhen: ExpressionSchema.optional(),
        }),
        "StaticSource",
    );
    const StaticSourceSchema = StaticSourceRawSchema;

    const MapSourceRawSchema = extensible(
        z.object({
            source: z.literal("map"),
            key: z.union([PathRefSchema, ExpressionSchema]),
            map: z.record(z.string(), z.array(SelectOptionSchema)),
            fallback: z.array(SelectOptionSchema).optional(),
            disableWhen: ExpressionSchema.optional(),
            groupBy: z.literal("parent").optional(),
        }),
        "MapSource",
    );
    const MapSourceSchema = MapSourceRawSchema;

    const ProviderCacheSchema = extensible(
        z.object({
            ttlMs: z.number().finite().min(0).optional(),
            key: ProviderCacheKeySchema.optional(),
        }),
        "ProviderCache",
    );

    const ProviderOptionsRawSchema = z.object({
        providerId: z.string().min(1),
        queryTransformerId: z.string().min(1).optional(),
        resultTransformerId: z.string().min(1).optional(),
        initialState: JsonValueSchema.optional(),
        dependsOn: z.array(PathRefSchema).optional(),
        trigger: ProviderTriggerSchema.optional(),
        queryDebounceMs: z.number().finite().min(0).optional(),
        cache: ProviderCacheSchema.optional(),
    });
    const ProviderOptionsSchema = extensible(
        ProviderOptionsRawSchema,
        "ProviderOptions",
    );

    const ProviderSourceRawSchema = extensible(
        ProviderOptionsRawSchema.extend({
            source: z.literal("provider"),
            disableWhen: ExpressionSchema.optional(),
        }),
        "ProviderSource",
    );
    const ProviderSourceSchema = ProviderSourceRawSchema;

    const OptionsSourceSchema = z
        .discriminatedUnion("source", [
            StaticSourceRawSchema as unknown as z.ZodObject<z.ZodRawShape>,
            MapSourceRawSchema as unknown as z.ZodObject<z.ZodRawShape>,
            ProviderSourceRawSchema as unknown as z.ZodObject<z.ZodRawShape>,
        ])
        .meta({ id: "OptionsSource" }) as unknown as z.ZodType<
        | z.output<typeof StaticSourceSchema>
        | z.output<typeof MapSourceSchema>
        | z.output<typeof ProviderSourceSchema>
    >;

    const InputOptionsSourceSchema = z
        .union([z.array(SelectOptionSchema), OptionsSourceSchema])
        .meta({ id: "InputOptionsSource" });

    const CascadeConfigSchema = extensible(
        z.object({
            dependsOn: z.array(PathRefSchema).optional(),
            whenEmpty: CascadeWhenEmptySchema.optional(),
            onChange: CascadeOnChangeSchema.optional(),
        }),
        "CascadeConfig",
    );

    const LoadConfigSchema = extensible(
        z.object({
            entitySourceId: z.string().min(1),
            paramKey: z.string().min(1),
            transformerId: z.string().min(1).optional(),
            reloadPolicy: ReloadPolicySchema.optional(),
            missing: LoadMissingPolicySchema.optional(),
        }),
        "LoadConfig",
    );

    const SubmissionConfigSchema = extensible(
        z.object({
            targetId: z.string().min(1),
            transformerId: z.string().min(1).optional(),
            mode: SubmissionModeSchema.optional(),
            awaitAsync: z.boolean().optional(),
            gates: z.record(z.string(), GatePolicySchema).optional(),
            conflicts: ConflictPolicySchema.optional(),
            timeoutMs: z.number().finite().min(0).optional(),
        }),
        "SubmissionConfig",
    );

    const LocaleBundleSchema = extensible(
        z.object({
            translations: z.record(z.string(), z.string()).optional(),
        }),
        "LocaleBundle",
    );

    const LimitsSchema = z
        .object({
            schemaBytes: z.number().finite().min(0).optional(),
            nodes: z.number().finite().min(0).optional(),
            exprDepth: z.number().finite().min(0).optional(),
            exprSize: z.number().finite().min(0).optional(),
            macroOutputNodes: z.number().finite().min(0).optional(),
            regexLength: z.number().finite().min(0).optional(),
            regexInputLength: z.number().finite().min(0).optional(),
            evalSteps: z.number().finite().min(0).optional(),
            effectDepth: z.number().finite().min(0).optional(),
            macroCallDepth: z.number().finite().min(0).optional(),
            tickSteps: z.number().finite().min(0).optional(),
            jsonDepth: z.number().finite().min(0).optional(),
        })
        .meta({ id: "Limits" });

    // UI schemas
    const UiBaseRawSchema = z.object({
        textFormat: z.string().min(1).optional(),
    });
    const UiBaseSchema = extensible(UiBaseRawSchema, "UiBase", {
        openUi: true,
    });

    const TextUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: TextUiVariantSchema.optional(),
            rows: z.number().finite().min(1).optional(),
            inputMode: TextInputModeSchema.optional(),
            mask: z.string().optional(),
            autocomplete: z.string().optional(),
            prefix: TextSchema.optional(),
            suffix: TextSchema.optional(),
        }),
        "TextUi",
        { openUi: true },
    );

    const NumberUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: NumberUiVariantSchema.optional(),
            format: NumberFormatSchema.optional(),
            currency: z.string().min(1).optional(),
            stepper: z.boolean().optional(),
            prefix: TextSchema.optional(),
            suffix: TextSchema.optional(),
        }),
        "NumberUi",
        { openUi: true },
    );

    const BooleanUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: BooleanUiVariantSchema.optional(),
        }),
        "BooleanUi",
        { openUi: true },
    );

    const DateTimeUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: DateTimeUiVariantSchema.optional(),
            displayFormat: z.string().optional(),
        }),
        "DateTimeUi",
        { openUi: true },
    );

    const ChoiceUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: ChoiceUiVariantSchema.optional(),
            columns: z.number().finite().min(1).optional(),
            clearable: z.boolean().optional(),
        }),
        "ChoiceUi",
        { openUi: true },
    );

    const AssetUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: AssetUiVariantSchema.optional(),
            showPreview: z.boolean().optional(),
        }),
        "AssetUi",
        { openUi: true },
    );

    const GroupUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: GroupUiVariantSchema.optional(),
            collapsible: z.boolean().optional(),
            defaultCollapsed: z.boolean().optional(),
        }),
        "GroupUi",
        { openUi: true },
    );

    const ArrayUiSchema = extensible(
        UiBaseRawSchema.extend({
            variant: ArrayUiVariantSchema.optional(),
            addLabel: TextSchema.optional(),
            removeConfirm: z.boolean().optional(),
            emptyText: TextSchema.optional(),
        }),
        "ArrayUi",
        { openUi: true },
    );

    const ContentUiSchema = z
        .union([
            extensible(
                UiBaseRawSchema.extend({
                    variant: z.literal("text").optional(),
                }),
                undefined,
                { openUi: true },
            ),
            extensible(
                UiBaseRawSchema.extend({
                    variant: z.literal("heading"),
                    level: z
                        .union([
                            z.literal(1),
                            z.literal(2),
                            z.literal(3),
                            z.literal(4),
                            z.literal(5),
                            z.literal(6),
                        ])
                        .optional(),
                }),
                undefined,
                { openUi: true },
            ),
            extensible(
                UiBaseRawSchema.extend({
                    variant: z.literal("callout"),
                    tone: ContentCalloutToneSchema.optional(),
                }),
                undefined,
                { openUi: true },
            ),
            extensible(
                UiBaseRawSchema.extend({ variant: z.literal("divider") }),
                undefined,
                { openUi: true },
            ),
            extensible(
                UiBaseRawSchema.extend({ variant: XExtensionStringSchema }),
                undefined,
                { openUi: true },
            ),
        ])
        .meta({ id: "ContentUi" });

    // Field config schemas
    const TextConfigSchema = z.object({
        minLength: z.number().int().min(0).optional(),
        maxLength: z.number().int().min(0).optional(),
    });

    const NumberConfigSchema = z.object({
        min: z.number().finite().optional(),
        max: z.number().finite().optional(),
        step: z.number().finite().optional(),
        precision: z.number().int().min(0).optional(),
    });

    const DateTimeConfigSchema = z.object({
        granularity: GranularitySchema.optional(),
        timezone: z.string().min(1).optional(),
        min: z.union([z.string(), ExpressionSchema]).optional(),
        max: z.union([z.string(), ExpressionSchema]).optional(),
    });

    const ChoiceConfigSchema = z.object({
        options: OptionsSourceSchema.optional(),
        cascade: CascadeConfigSchema.optional(),
        autoSelectSingle: z.boolean().optional(),
        onSelect: z.array(EffectSchema).optional(),
        selectedResolverId: z.string().min(1).optional(),
        validateInOptions: z.boolean().optional(),
    });

    const InputChoiceConfigSchema = ChoiceConfigSchema.extend({
        options: InputOptionsSourceSchema.optional(),
    });

    const MultiChoiceConfigSchema = ChoiceConfigSchema.extend({
        minSelected: z.number().int().min(0).optional(),
        maxSelected: z.number().int().min(0).optional(),
    });

    const InputMultiChoiceConfigSchema = InputChoiceConfigSchema.extend({
        minSelected: z.number().int().min(0).optional(),
        maxSelected: z.number().int().min(0).optional(),
    });

    const AssetConfigSchema = z.object({
        accept: z.array(z.string()).optional(),
        maxBytes: z.number().finite().min(0).optional(),
        storeId: z.string().min(1),
        concurrency: z.number().int().min(1).optional(),
    });

    const MultiAssetConfigSchema = AssetConfigSchema.extend({
        maxFiles: z.number().int().min(1).optional(),
    });

    // Core field fallback schemas (01 §3.5)
    const TextFallbackSchema = extensible(
        TextConfigSchema.extend({
            fieldType: z.literal("text"),
            readOnly: z.boolean().optional(),
            ui: TextUiSchema.optional(),
        }),
    );

    const NumberFallbackSchema = extensible(
        NumberConfigSchema.extend({
            fieldType: z.literal("number"),
            readOnly: z.boolean().optional(),
            ui: NumberUiSchema.optional(),
        }),
    );

    const BooleanFallbackSchema = extensible(
        z.object({
            fieldType: z.literal("boolean"),
            readOnly: z.boolean().optional(),
            ui: BooleanUiSchema.optional(),
        }),
    );

    const DateTimeFallbackSchema = extensible(
        DateTimeConfigSchema.extend({
            fieldType: z.literal("date-time"),
            readOnly: z.boolean().optional(),
            ui: DateTimeUiSchema.optional(),
        }),
    );

    const ChoiceFallbackSchema = extensible(
        ChoiceConfigSchema.extend({
            fieldType: z.literal("choice"),
            readOnly: z.boolean().optional(),
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const InputChoiceFallbackSchema = extensible(
        InputChoiceConfigSchema.extend({
            fieldType: z.literal("choice"),
            readOnly: z.boolean().optional(),
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const MultiChoiceFallbackSchema = extensible(
        MultiChoiceConfigSchema.extend({
            fieldType: z.literal("multi-choice"),
            readOnly: z.boolean().optional(),
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const InputMultiChoiceFallbackSchema = extensible(
        InputMultiChoiceConfigSchema.extend({
            fieldType: z.literal("multi-choice"),
            readOnly: z.boolean().optional(),
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const FieldFallbackSchema = z
        .union([
            TextFallbackSchema,
            NumberFallbackSchema,
            BooleanFallbackSchema,
            DateTimeFallbackSchema,
            ChoiceFallbackSchema,
            MultiChoiceFallbackSchema,
        ])
        .meta({ id: "FieldFallback" });

    const InputFieldFallbackSchema = z
        .union([
            TextFallbackSchema,
            NumberFallbackSchema,
            BooleanFallbackSchema,
            DateTimeFallbackSchema,
            InputChoiceFallbackSchema,
            InputMultiChoiceFallbackSchema,
        ])
        .meta({ id: "InputFieldFallback" });

    const FieldFallbackSchemasByType: Record<
        CoreFieldType,
        z.ZodType & { readonly shape: Record<string, z.ZodType> }
    > = {
        text: TextFallbackSchema,
        number: NumberFallbackSchema,
        boolean: BooleanFallbackSchema,
        "date-time": DateTimeFallbackSchema,
        choice: ChoiceFallbackSchema,
        "multi-choice": MultiChoiceFallbackSchema,
    };

    // Node base & field schemas
    const NodeBaseSchema = FieldPoliciesRawSchema.extend({
        id: NodeIdSchema,
        label: TextSchema.optional(),
        description: TextSchema.optional(),
        layout: LayoutHintsSchema.optional(),
        conditions: ConditionsSchema.optional(),
        pluginOptions: z.record(z.string(), JsonValueSchema).optional(),
    });

    const FieldCommonShape = {
        ...NodeBaseSchema.shape,
        kind: z.literal("field"),
        placeholder: TextSchema.optional(),
        defaultValue: z.union([ExpressionSchema, JsonValueSchema]).optional(),
        validations: z.array(ValidationRuleSchema).optional(),
        asyncValidations: z.array(AsyncValidationRuleSchema).optional(),
        effects: z.array(EffectSchema).optional(),
        computed: ComputedConfigSchema.optional(),
        serializeAs: z.string().min(1).optional(),
        fallback: FieldFallbackSchema.optional(),
    };

    const InputFieldCommonShape = {
        ...FieldCommonShape,
        fallback: InputFieldFallbackSchema.optional(),
    };

    const TextFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("text"),
            defaultValue: z.union([z.string(), ExpressionSchema]).optional(),
            ...TextConfigSchema.shape,
            ui: TextUiSchema.optional(),
        }),
    );

    const NumberFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("number"),
            ...NumberConfigSchema.shape,
            ui: NumberUiSchema.optional(),
        }),
    );

    const BooleanFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("boolean"),
            ui: BooleanUiSchema.optional(),
        }),
    );

    const DateTimeFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("date-time"),
            ...DateTimeConfigSchema.shape,
            ui: DateTimeUiSchema.optional(),
        }),
    );

    const ChoiceFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("choice"),
            ...ChoiceConfigSchema.shape,
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const InputChoiceFieldSchema = extensible(
        z.object({
            ...InputFieldCommonShape,
            fieldType: z.literal("choice"),
            ...InputChoiceConfigSchema.shape,
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const MultiChoiceFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("multi-choice"),
            ...MultiChoiceConfigSchema.shape,
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const InputMultiChoiceFieldSchema = extensible(
        z.object({
            ...InputFieldCommonShape,
            fieldType: z.literal("multi-choice"),
            ...InputMultiChoiceConfigSchema.shape,
            ui: ChoiceUiSchema.optional(),
        }),
    );

    const AssetFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("asset"),
            ...AssetConfigSchema.shape,
            ui: AssetUiSchema.optional(),
        }),
    );

    const MultiAssetFieldSchema = extensible(
        z.object({
            ...FieldCommonShape,
            fieldType: z.literal("multi-asset"),
            ...MultiAssetConfigSchema.shape,
            ui: AssetUiSchema.optional(),
        }),
    );

    const CustomFieldSchema = z.looseObject({
        ...InputFieldCommonShape,
        fieldType: XExtensionStringSchema,
        ui: z.record(z.string(), JsonValueSchema).optional(),
    });

    const ContentNodeSchema = extensible(
        z.object({
            kind: z.literal("content"),
            id: NodeIdSchema,
            label: TextSchema.optional(),
            description: TextSchema.optional(),
            layout: LayoutHintsSchema.optional(),
            conditions: extensible(
                z.object({ visible: ConditionSchema.optional() }),
            ).optional(),
            pluginOptions: z.record(z.string(), JsonValueSchema).optional(),
            ui: ContentUiSchema.optional(),
        }),
        "Content",
    );

    const DynamicGroupNodeSchema = extensible(
        NodeBaseSchema.extend({
            kind: z.literal("dynamic-group"),
            discriminator: PathRefSchema,
            schemaSourceId: z.string().min(1),
            dataScope: z.boolean().optional(),
            orphanPolicy: OrphanPolicySchema.optional(),
            loadingBehavior: LoadingBehaviorSchema.optional(),
            schemaCache: z.number().finite().min(0).optional(),
            validations: z.array(ValidationRuleSchema).optional(),
            serializeAs: z.string().min(1).optional(),
            layout: GroupLayoutHintsSchema.optional(),
            ui: GroupUiSchema.optional(),
        }),
        "DynamicGroup",
    );

    const MacroNodeSchema = z
        .looseObject({
            macro: z.string().min(1),
            id: NodeIdSchema,
        })
        .meta({ id: "MacroNode" });

    // Recursive node schemas (normalized and input)
    const NodeSchema: z.ZodType<unknown> = z
        .lazy(() =>
            z.union([
                TextFieldSchema,
                NumberFieldSchema,
                BooleanFieldSchema,
                DateTimeFieldSchema,
                ChoiceFieldSchema,
                MultiChoiceFieldSchema,
                AssetFieldSchema,
                MultiAssetFieldSchema,
                CustomFieldSchema,
                GroupNodeSchema,
                ArrayNodeSchema,
                DynamicGroupNodeSchema,
                ContentNodeSchema,
            ]),
        )
        .meta({ id: "Node" });

    const GroupNodeSchema = extensible(
        NodeBaseSchema.extend({
            kind: z.literal("group"),
            dataScope: z.boolean().optional(),
            nodes: z.array(NodeSchema),
            validations: z.array(ValidationRuleSchema).optional(),
            serializeAs: z.string().min(1).optional(),
            layout: GroupLayoutHintsSchema.optional(),
            ui: GroupUiSchema.optional(),
        }),
        "Group",
    );

    const checkArrayItemGroupDataScope = (
        arr: { readonly item?: unknown },
        ctx: z.RefinementCtx,
    ) => {
        if (
            arr.item &&
            typeof arr.item === "object" &&
            !Array.isArray(arr.item) &&
            (arr.item as Record<string, unknown>)["kind"] === "group" &&
            (arr.item as Record<string, unknown>)["dataScope"] === false
        ) {
            ctx.addIssue({
                code: "custom",
                path: ["item", "dataScope"],
                message:
                    "Array item groups always create a row data scope; 'dataScope: false' is not allowed.",
            });
        }
    };

    const ArrayNodeSchema = extensible(
        NodeBaseSchema.extend({
            kind: z.literal("array"),
            item: NodeSchema,
            defaultValue: z.array(JsonValueSchema).optional(),
            newItem: z.union([ExpressionSchema, JsonValueSchema]).optional(),
            minItems: z.number().finite().min(0).optional(),
            maxItems: z.number().finite().min(0).optional(),
            reorderable: z.boolean().optional(),
            identityKey: z.string().min(1).optional(),
            validations: z.array(ValidationRuleSchema).optional(),
            serializeAs: z.string().min(1).optional(),
            ui: ArrayUiSchema.optional(),
        }),
        "ArrayNode",
    ).superRefine(checkArrayItemGroupDataScope);

    const InputNodeSchema: z.ZodType<unknown> = z
        .lazy(() =>
            z.union([
                TextFieldSchema,
                NumberFieldSchema,
                BooleanFieldSchema,
                DateTimeFieldSchema,
                InputChoiceFieldSchema,
                InputMultiChoiceFieldSchema,
                AssetFieldSchema,
                MultiAssetFieldSchema,
                CustomFieldSchema,
                InputGroupNodeSchema,
                InputArrayNodeSchema,
                DynamicGroupNodeSchema,
                ContentNodeSchema,
                MacroNodeSchema,
            ]),
        )
        .meta({ id: "InputNode" });

    const InputGroupNodeSchema = extensible(
        NodeBaseSchema.extend({
            kind: z.literal("group"),
            dataScope: z.boolean().optional(),
            nodes: z.array(InputNodeSchema),
            validations: z.array(ValidationRuleSchema).optional(),
            serializeAs: z.string().min(1).optional(),
            layout: GroupLayoutHintsSchema.optional(),
            ui: GroupUiSchema.optional(),
        }),
    );

    const InputArrayNodeSchema = extensible(
        NodeBaseSchema.extend({
            kind: z.literal("array"),
            item: InputNodeSchema,
            defaultValue: z.array(JsonValueSchema).optional(),
            newItem: z.union([ExpressionSchema, JsonValueSchema]).optional(),
            minItems: z.number().finite().min(0).optional(),
            maxItems: z.number().finite().min(0).optional(),
            reorderable: z.boolean().optional(),
            identityKey: z.string().min(1).optional(),
            validations: z.array(ValidationRuleSchema).optional(),
            serializeAs: z.string().min(1).optional(),
            ui: ArrayUiSchema.optional(),
        }),
    ).superRefine(checkArrayItemGroupDataScope);

    const FormSchemaBaseShape = {
        $schema: z.string().optional(),
        schemaVersion: SchemaVersionSchema,
        formId: z.string().min(1),
        title: TextSchema.optional(),
        meta: z.record(z.string(), JsonValueSchema).optional(),
        pluginOptions: z.record(z.string(), JsonValueSchema).optional(),
        layout: FormLayoutHintsSchema.optional(),
        policies: FieldPoliciesSchema.optional(),
        validation: ValidationConfigSchema.optional(),
        load: LoadConfigSchema.optional(),
        submission: SubmissionConfigSchema.optional(),
        locales: z.record(z.string(), LocaleBundleSchema).optional(),
        localeSourceId: z.string().min(1).optional(),
    };

    const FormSchemaValidator = extensible(
        z.object({
            ...FormSchemaBaseShape,
            nodes: z.array(NodeSchema),
        }),
        "FormSchema",
        { title: "FormSchema" },
    );

    const FormSchemaInputValidator = extensible(
        z.object({
            ...FormSchemaBaseShape,
            nodes: z.array(InputNodeSchema),
        }),
        undefined,
        { title: "FormSchemaInput" },
    );

    return {
        JsonValueSchema,
        ScalarSchema,
        PathRefSchema,
        SchemaVersionSchema,
        NodeIdSchema,
        ExpressionSchema,
        ConditionSchema,
        LocalizableStringSchema,
        TextSchema,
        SelectOptionGroupSchema,
        SelectOptionSchema,
        AssetRefSchema,
        FieldPoliciesSchema,
        SpanValueSchema,
        ResponsiveSpanSchema,
        ResponsiveColumnsSchema,
        ContainerColumnsSchema,
        FormLayoutHintsSchema,
        LayoutHintsSchema,
        GroupLayoutHintsSchema,
        ConditionsSchema,
        ValidationRuleSchema,
        AsyncValidationRuleSchema,
        ValidationConfigSchema,
        EffectSchema,
        ComputedConfigSchema,
        StaticSourceSchema,
        MapSourceSchema,
        ProviderOptionsSchema,
        ProviderSourceSchema,
        OptionsSourceSchema,
        InputOptionsSourceSchema,
        CascadeConfigSchema,
        LoadConfigSchema,
        SubmissionConfigSchema,
        LocaleBundleSchema,
        LimitsSchema,
        UiBaseSchema,
        TextUiSchema,
        NumberUiSchema,
        BooleanUiSchema,
        DateTimeUiSchema,
        ChoiceUiSchema,
        AssetUiSchema,
        GroupUiSchema,
        ArrayUiSchema,
        ContentUiSchema,
        TextConfigSchema,
        NumberConfigSchema,
        DateTimeConfigSchema,
        ChoiceConfigSchema,
        InputChoiceConfigSchema,
        MultiChoiceConfigSchema,
        InputMultiChoiceConfigSchema,
        AssetConfigSchema,
        MultiAssetConfigSchema,
        FieldFallbackSchema,
        InputFieldFallbackSchema,
        FieldFallbackSchemasByType,
        NodeBaseSchema,
        TextFieldSchema,
        NumberFieldSchema,
        BooleanFieldSchema,
        DateTimeFieldSchema,
        ChoiceFieldSchema,
        InputChoiceFieldSchema,
        MultiChoiceFieldSchema,
        InputMultiChoiceFieldSchema,
        AssetFieldSchema,
        MultiAssetFieldSchema,
        CustomFieldSchema,
        ContentNodeSchema,
        DynamicGroupNodeSchema,
        MacroNodeSchema,
        GroupNodeSchema,
        ArrayNodeSchema,
        InputGroupNodeSchema,
        InputArrayNodeSchema,
        NodeSchema,
        InputNodeSchema,
        FormSchemaValidator,
        FormSchemaInputValidator,
    };
})();

export const {
    JsonValueSchema,
    ScalarSchema,
    PathRefSchema,
    SchemaVersionSchema,
    NodeIdSchema,
    ExpressionSchema,
    ConditionSchema,
    LocalizableStringSchema,
    TextSchema,
    SelectOptionGroupSchema,
    SelectOptionSchema,
    AssetRefSchema,
    FieldPoliciesSchema,
    SpanValueSchema,
    ResponsiveSpanSchema,
    ResponsiveColumnsSchema,
    ContainerColumnsSchema,
    FormLayoutHintsSchema,
    LayoutHintsSchema,
    GroupLayoutHintsSchema,
    ConditionsSchema,
    ValidationRuleSchema,
    AsyncValidationRuleSchema,
    ValidationConfigSchema,
    EffectSchema,
    ComputedConfigSchema,
    StaticSourceSchema,
    MapSourceSchema,
    ProviderOptionsSchema,
    ProviderSourceSchema,
    OptionsSourceSchema,
    InputOptionsSourceSchema,
    CascadeConfigSchema,
    LoadConfigSchema,
    SubmissionConfigSchema,
    LocaleBundleSchema,
    LimitsSchema,
    UiBaseSchema,
    TextUiSchema,
    NumberUiSchema,
    BooleanUiSchema,
    DateTimeUiSchema,
    ChoiceUiSchema,
    AssetUiSchema,
    GroupUiSchema,
    ArrayUiSchema,
    ContentUiSchema,
    TextConfigSchema,
    NumberConfigSchema,
    DateTimeConfigSchema,
    ChoiceConfigSchema,
    InputChoiceConfigSchema,
    MultiChoiceConfigSchema,
    InputMultiChoiceConfigSchema,
    AssetConfigSchema,
    MultiAssetConfigSchema,
    FieldFallbackSchema,
    InputFieldFallbackSchema,
    FieldFallbackSchemasByType,
    NodeBaseSchema,
    TextFieldSchema,
    NumberFieldSchema,
    BooleanFieldSchema,
    DateTimeFieldSchema,
    ChoiceFieldSchema,
    InputChoiceFieldSchema,
    MultiChoiceFieldSchema,
    InputMultiChoiceFieldSchema,
    AssetFieldSchema,
    MultiAssetFieldSchema,
    CustomFieldSchema,
    ContentNodeSchema,
    DynamicGroupNodeSchema,
    MacroNodeSchema,
    GroupNodeSchema,
    ArrayNodeSchema,
    InputGroupNodeSchema,
    InputArrayNodeSchema,
    NodeSchema,
    InputNodeSchema,
    FormSchemaValidator,
    FormSchemaInputValidator,
} = built;
