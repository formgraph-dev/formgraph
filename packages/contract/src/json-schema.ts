import {
    ARRAY_UI_VARIANTS,
    ASSET_UI_VARIANTS,
    BOOLEAN_UI_VARIANTS,
    CASCADE_ON_CHANGE,
    CASCADE_WHEN_EMPTY,
    CHOICE_UI_VARIANTS,
    CONFLICT_POLICIES,
    CONTENT_CALLOUT_TONES,
    CONTENT_UI_VARIANTS,
    CORE_EFFECT_ACTIONS,
    CORE_FIELD_TYPES,
    CORE_SEVERITIES,
    DATE_TIME_UI_VARIANTS,
    DISABLED_POLICIES,
    EFFECT_EVENTS,
    GATE_POLICIES,
    GRANULARITIES,
    GROUP_UI_VARIANTS,
    HIDDEN_POLICIES,
    LAYOUT_BREAKPOINTS,
    LOADING_BEHAVIORS,
    LOAD_MISSING_POLICIES,
    NUMBER_FORMATS,
    NUMBER_UI_VARIANTS,
    ORPHAN_POLICIES,
    PROVIDER_CACHE_KEYS,
    PROVIDER_TRIGGERS,
    RELOAD_POLICIES,
    REVALIDATION_MODES,
    SUBMISSION_MODES,
    TEXT_INPUT_MODES,
    TEXT_UI_VARIANTS,
    VALIDATION_MODES,
    VALIDATION_TRIGGERS,
} from "./enums";

export type JsonSchema = Record<string, unknown>;

const X_PREFIX_PATTERN = "^x-[a-z0-9]+(?:-[a-z0-9]+)*$";
const NODE_ID_PATTERN = "^[A-Za-z_][A-Za-z0-9_-]*$";
const SCHEMA_VERSION_PATTERN = "^\\d+\\.\\d+$";
const PATH_REF_PATTERN = "^(\\.|/|\\./|\\.\\./|\\$)";

function openEnum(values: readonly string[]): JsonSchema {
    return {
        oneOf: [
            { type: "string", enum: [...values] },
            { type: "string", pattern: X_PREFIX_PATTERN },
        ],
    };
}

function extensible(
    properties: Record<string, JsonSchema>,
    required?: readonly string[],
    additionalProperties: boolean | JsonSchema = false,
): JsonSchema {
    return {
        type: "object",
        properties,
        ...(required && required.length > 0 ? { required: [...required] } : {}),
        patternProperties: {
            "^x-": {},
        },
        additionalProperties,
    };
}

/**
 * Generates the draft 2020-12 JSON Schema for `FormContractInput` directly from the D21 enum tuples.
 */
export function generateContractJsonSchema(): JsonSchema {
    const fieldPolicyProps: Record<string, JsonSchema> = {
        whenHidden: { type: "string", enum: [...HIDDEN_POLICIES] },
        whenDisabled: { type: "string", enum: [...DISABLED_POLICIES] },
        validateHidden: { type: "boolean" },
        validateDisabled: { type: "boolean" },
    };

    const nodeBaseProps: Record<string, JsonSchema> = {
        ...fieldPolicyProps,
        id: { type: "string", pattern: NODE_ID_PATTERN },
        label: { $ref: "#/$defs/Text" },
        description: { $ref: "#/$defs/Text" },
        layout: { $ref: "#/$defs/LayoutHints" },
        conditions: { $ref: "#/$defs/Conditions" },
    };

    const fieldBaseProps: Record<string, JsonSchema> = {
        ...nodeBaseProps,
        kind: { const: "field" },
        placeholder: { $ref: "#/$defs/Text" },
        defaultValue: {},
        validations: {
            type: "array",
            items: { $ref: "#/$defs/ValidationRule" },
        },
        asyncValidations: {
            type: "array",
            items: { $ref: "#/$defs/AsyncValidationRule" },
        },
        effects: { type: "array", items: { $ref: "#/$defs/Effect" } },
        computed: { $ref: "#/$defs/ComputedConfig" },
        serializeAs: { type: "string", minLength: 1 },
    };

    const choiceProps: Record<string, JsonSchema> = {
        options: { $ref: "#/$defs/InputOptionsSource" },
        cascade: { $ref: "#/$defs/CascadeConfig" },
        autoSelectSingle: { type: "boolean" },
        onSelect: { type: "array", items: { $ref: "#/$defs/Effect" } },
        resolveSelectedSourceId: { type: "string", minLength: 1 },
        validateInOptions: { type: "boolean" },
    };

    const assetProps: Record<string, JsonSchema> = {
        accept: { type: "array", items: { type: "string" } },
        maxBytes: { type: "number", minimum: 0 },
        storeId: { type: "string", minLength: 1 },
        concurrency: { type: "integer", minimum: 1 },
    };

    return {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: "https://formgraph.dev/schemas/contract.input.schema.json",
        title: "FormContractInput",
        ...extensible(
            {
                $schema: { type: "string" },
                schemaVersion: {
                    type: "string",
                    pattern: SCHEMA_VERSION_PATTERN,
                },
                formId: { type: "string", minLength: 1 },
                title: { $ref: "#/$defs/Text" },
                meta: { type: "object" },
                policies: extensible(fieldPolicyProps),
                validation: extensible({
                    mode: { type: "string", enum: [...VALIDATION_MODES] },
                    revalidate: {
                        type: "string",
                        enum: [...REVALIDATION_MODES],
                    },
                    bail: { type: "boolean" },
                }),
                load: extensible(
                    {
                        entitySourceId: { type: "string", minLength: 1 },
                        paramKey: { type: "string", minLength: 1 },
                        transformerId: { type: "string", minLength: 1 },
                        reloadPolicy: {
                            type: "string",
                            enum: [...RELOAD_POLICIES],
                        },
                        missing: {
                            type: "string",
                            enum: [...LOAD_MISSING_POLICIES],
                        },
                    },
                    ["entitySourceId", "paramKey"],
                ),
                submission: extensible(
                    {
                        targetId: { type: "string", minLength: 1 },
                        transformerId: { type: "string", minLength: 1 },
                        mode: { type: "string", enum: [...SUBMISSION_MODES] },
                        awaitAsync: { type: "boolean" },
                        gates: {
                            type: "object",
                            additionalProperties: {
                                type: "string",
                                enum: [...GATE_POLICIES],
                            },
                        },
                        conflicts: {
                            type: "string",
                            enum: [...CONFLICT_POLICIES],
                        },
                        timeoutMs: { type: "number", exclusiveMinimum: 0 },
                    },
                    ["targetId"],
                ),
                locales: {
                    type: "object",
                    additionalProperties: extensible({
                        translations: {
                            type: "object",
                            additionalProperties: { type: "string" },
                        },
                    }),
                },
                localeSourceId: { type: "string", minLength: 1 },
                structure: {
                    type: "array",
                    items: { $ref: "#/$defs/InputNode" },
                },
            },
            ["schemaVersion", "formId", "structure"],
        ),
        $defs: {
            Expression: {
                type: "object",
                additionalProperties: false,
                required: ["lang", "expr"],
                properties: {
                    lang: { type: "string", minLength: 1 },
                    expr: {},
                },
            },
            Condition: {
                oneOf: [{ type: "boolean" }, { $ref: "#/$defs/Expression" }],
            },
            PathRef: {
                type: "string",
                pattern: PATH_REF_PATTERN,
            },
            Scalar: {
                type: ["string", "number", "boolean"],
            },
            Text: {
                oneOf: [
                    { type: "string" },
                    extensible(
                        {
                            key: { type: "string", minLength: 1 },
                            default: { type: "string" },
                            params: { type: "object" },
                        },
                        ["default"],
                    ),
                ],
            },
            SelectOption: extensible(
                {
                    label: { $ref: "#/$defs/Text" },
                    value: { $ref: "#/$defs/Scalar" },
                    disabled: { type: "boolean" },
                    meta: { type: "object" },
                    group: {
                        type: "object",
                        properties: {
                            value: { $ref: "#/$defs/Scalar" },
                            label: { $ref: "#/$defs/Text" },
                        },
                        required: ["value", "label"],
                        additionalProperties: false,
                    },
                },
                ["label", "value"],
            ),
            InputOptionsSource: {
                oneOf: [
                    {
                        type: "array",
                        items: { $ref: "#/$defs/SelectOption" },
                    },
                    extensible(
                        {
                            source: { const: "static" },
                            items: {
                                type: "array",
                                items: { $ref: "#/$defs/SelectOption" },
                            },
                            filter: { $ref: "#/$defs/Expression" },
                            disableWhen: { $ref: "#/$defs/Expression" },
                        },
                        ["source", "items"],
                    ),
                    extensible(
                        {
                            source: { const: "map" },
                            key: {
                                oneOf: [
                                    { $ref: "#/$defs/PathRef" },
                                    { $ref: "#/$defs/Expression" },
                                ],
                            },
                            map: {
                                type: "object",
                                additionalProperties: {
                                    type: "array",
                                    items: { $ref: "#/$defs/SelectOption" },
                                },
                            },
                            fallback: {
                                type: "array",
                                items: { $ref: "#/$defs/SelectOption" },
                            },
                            disableWhen: { $ref: "#/$defs/Expression" },
                            groupBy: { const: "parent" },
                        },
                        ["source", "key", "map"],
                    ),
                    extensible(
                        {
                            source: { const: "provider" },
                            providerId: { type: "string", minLength: 1 },
                            queryTransformerId: {
                                type: "string",
                                minLength: 1,
                            },
                            resultTransformerId: {
                                type: "string",
                                minLength: 1,
                            },
                            initialState: {},
                            dependsOn: {
                                type: "array",
                                items: { $ref: "#/$defs/PathRef" },
                            },
                            trigger: {
                                type: "string",
                                enum: [...PROVIDER_TRIGGERS],
                            },
                            queryDebounceMs: { type: "number", minimum: 0 },
                            cache: {
                                type: "object",
                                properties: {
                                    ttlMs: { type: "number", minimum: 0 },
                                    key: {
                                        type: "string",
                                        enum: [...PROVIDER_CACHE_KEYS],
                                    },
                                },
                                additionalProperties: false,
                            },
                            disableWhen: { $ref: "#/$defs/Expression" },
                        },
                        ["source", "providerId"],
                    ),
                ],
            },
            CascadeConfig: extensible({
                dependsOn: {
                    type: "array",
                    items: { $ref: "#/$defs/PathRef" },
                },
                whenEmpty: { type: "string", enum: [...CASCADE_WHEN_EMPTY] },
                onChange: { type: "string", enum: [...CASCADE_ON_CHANGE] },
            }),
            LayoutHints: extensible({
                span: {
                    type: "object",
                    properties: Object.fromEntries(
                        LAYOUT_BREAKPOINTS.map((bp) => [
                            bp,
                            { type: "integer", minimum: 1, maximum: 12 },
                        ]),
                    ),
                    additionalProperties: false,
                },
                order: { type: "number" },
            }),
            Conditions: extensible({
                visible: { $ref: "#/$defs/Condition" },
                disabled: { $ref: "#/$defs/Condition" },
                readOnly: { $ref: "#/$defs/Condition" },
                required: { $ref: "#/$defs/Condition" },
            }),
            ValidationRule: extensible(
                {
                    type: { type: "string", minLength: 1 },
                    value: {},
                    when: { $ref: "#/$defs/Condition" },
                    dependsOn: {
                        type: "array",
                        items: { $ref: "#/$defs/PathRef" },
                    },
                    message: { $ref: "#/$defs/Text" },
                    severity: openEnum(CORE_SEVERITIES),
                    trigger: {
                        type: "string",
                        enum: [...VALIDATION_TRIGGERS],
                    },
                },
                ["type"],
            ),
            AsyncValidationRule: extensible(
                {
                    sourceId: { type: "string", minLength: 1 },
                    include: {
                        type: "array",
                        items: { $ref: "#/$defs/PathRef" },
                    },
                    debounceMs: { type: "number", minimum: 0 },
                    trigger: {
                        type: "string",
                        enum: [...VALIDATION_TRIGGERS],
                    },
                    when: { $ref: "#/$defs/Condition" },
                    pendingMessage: { $ref: "#/$defs/Text" },
                    severity: openEnum(CORE_SEVERITIES),
                },
                ["sourceId"],
            ),
            Effect: extensible(
                {
                    on: { type: "string", enum: [...EFFECT_EVENTS] },
                    when: { $ref: "#/$defs/Condition" },
                    target: { $ref: "#/$defs/PathRef" },
                    action: openEnum(CORE_EFFECT_ACTIONS),
                    value: {},
                },
                ["target", "action"],
            ),
            ComputedConfig: extensible(
                {
                    expr: { $ref: "#/$defs/Expression" },
                    overridable: { type: "boolean" },
                },
                ["expr"],
            ),
            TextUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(TEXT_UI_VARIANTS),
                    rows: { type: "integer", minimum: 1 },
                    inputMode: { type: "string", enum: [...TEXT_INPUT_MODES] },
                    mask: { type: "string" },
                    autocomplete: { type: "string" },
                    prefix: { $ref: "#/$defs/Text" },
                    suffix: { $ref: "#/$defs/Text" },
                },
                additionalProperties: true,
            },
            NumberUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(NUMBER_UI_VARIANTS),
                    format: { type: "string", enum: [...NUMBER_FORMATS] },
                    currency: { type: "string" },
                    stepper: { type: "boolean" },
                    prefix: { $ref: "#/$defs/Text" },
                    suffix: { $ref: "#/$defs/Text" },
                },
                additionalProperties: true,
            },
            BooleanUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(BOOLEAN_UI_VARIANTS),
                },
                additionalProperties: true,
            },
            DateTimeUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(DATE_TIME_UI_VARIANTS),
                    displayFormat: { type: "string" },
                },
                additionalProperties: true,
            },
            ChoiceUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(CHOICE_UI_VARIANTS),
                    columns: { type: "integer", minimum: 1 },
                    clearable: { type: "boolean" },
                },
                additionalProperties: true,
            },
            AssetUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(ASSET_UI_VARIANTS),
                    showPreview: { type: "boolean" },
                },
                additionalProperties: true,
            },
            GroupUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(GROUP_UI_VARIANTS),
                    collapsible: { type: "boolean" },
                    defaultCollapsed: { type: "boolean" },
                    columns: { type: "integer", minimum: 1 },
                },
                additionalProperties: true,
            },
            ArrayUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(ARRAY_UI_VARIANTS),
                    addLabel: { $ref: "#/$defs/Text" },
                    removeConfirm: { type: "boolean" },
                    emptyText: { $ref: "#/$defs/Text" },
                },
                additionalProperties: true,
            },
            ContentUi: {
                type: "object",
                properties: {
                    textFormat: { type: "string", minLength: 1 },
                    variant: openEnum(CONTENT_UI_VARIANTS),
                    level: { type: "integer", minimum: 1, maximum: 6 },
                    tone: { type: "string", enum: [...CONTENT_CALLOUT_TONES] },
                },
                additionalProperties: true,
            },
            FieldFallback: {
                type: "object",
                properties: {
                    fieldType: { type: "string", enum: [...CORE_FIELD_TYPES] },
                    readOnly: { type: "boolean" },
                },
                required: ["fieldType"],
                additionalProperties: true,
            },
            InputNode: {
                oneOf: [
                    // Text field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "text" },
                            minLength: { type: "integer", minimum: 0 },
                            maxLength: { type: "integer", minimum: 0 },
                            ui: { $ref: "#/$defs/TextUi" },
                        },
                        ["kind", "id", "fieldType"],
                    ),
                    // Number field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "number" },
                            min: { type: "number" },
                            max: { type: "number" },
                            step: { type: "number", exclusiveMinimum: 0 },
                            precision: { type: "integer", minimum: 0 },
                            ui: { $ref: "#/$defs/NumberUi" },
                        },
                        ["kind", "id", "fieldType"],
                    ),
                    // Boolean field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "boolean" },
                            ui: { $ref: "#/$defs/BooleanUi" },
                        },
                        ["kind", "id", "fieldType"],
                    ),
                    // Date-time field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "date-time" },
                            granularity: {
                                type: "string",
                                enum: [...GRANULARITIES],
                            },
                            timezone: { type: "string", minLength: 1 },
                            min: {
                                oneOf: [
                                    { type: "string" },
                                    { $ref: "#/$defs/Expression" },
                                ],
                            },
                            max: {
                                oneOf: [
                                    { type: "string" },
                                    { $ref: "#/$defs/Expression" },
                                ],
                            },
                            ui: { $ref: "#/$defs/DateTimeUi" },
                        },
                        ["kind", "id", "fieldType"],
                    ),
                    // Choice field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "choice" },
                            ...choiceProps,
                            ui: { $ref: "#/$defs/ChoiceUi" },
                        },
                        ["kind", "id", "fieldType"],
                    ),
                    // Multi-choice field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "multi-choice" },
                            ...choiceProps,
                            minSelected: { type: "integer", minimum: 0 },
                            maxSelected: { type: "integer", minimum: 0 },
                            ui: { $ref: "#/$defs/ChoiceUi" },
                        },
                        ["kind", "id", "fieldType"],
                    ),
                    // Asset field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "asset" },
                            ...assetProps,
                            ui: { $ref: "#/$defs/AssetUi" },
                        },
                        ["kind", "id", "fieldType", "storeId"],
                    ),
                    // Multi-asset field
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: { const: "multi-asset" },
                            ...assetProps,
                            maxFiles: { type: "integer", minimum: 1 },
                            ui: { $ref: "#/$defs/AssetUi" },
                        },
                        ["kind", "id", "fieldType", "storeId"],
                    ),
                    // Custom x- field envelope (01 §5.1)
                    extensible(
                        {
                            ...fieldBaseProps,
                            fieldType: {
                                type: "string",
                                pattern: X_PREFIX_PATTERN,
                            },
                            fallback: { $ref: "#/$defs/FieldFallback" },
                            ui: { type: "object" },
                        },
                        ["kind", "id", "fieldType"],
                        true,
                    ),
                    // Group
                    extensible(
                        {
                            ...nodeBaseProps,
                            kind: { const: "group" },
                            step: { type: "boolean" },
                            dataScope: { type: "boolean" },
                            children: {
                                type: "array",
                                items: { $ref: "#/$defs/InputNode" },
                            },
                            validations: {
                                type: "array",
                                items: { $ref: "#/$defs/ValidationRule" },
                            },
                            serializeAs: { type: "string", minLength: 1 },
                            ui: { $ref: "#/$defs/GroupUi" },
                        },
                        ["kind", "id", "children"],
                    ),
                    // Array
                    extensible(
                        {
                            ...nodeBaseProps,
                            kind: { const: "array" },
                            item: {
                                allOf: [
                                    { $ref: "#/$defs/InputNode" },
                                    {
                                        not: {
                                            type: "object",
                                            properties: {
                                                kind: { const: "content" },
                                            },
                                            required: ["kind"],
                                        },
                                    },
                                ],
                            },
                            defaultValue: { type: "array" },
                            newItem: {},
                            minItems: { type: "integer", minimum: 0 },
                            maxItems: { type: "integer", minimum: 0 },
                            reorderable: { type: "boolean" },
                            identityKey: { type: "string", minLength: 1 },
                            validations: {
                                type: "array",
                                items: { $ref: "#/$defs/ValidationRule" },
                            },
                            serializeAs: { type: "string", minLength: 1 },
                            ui: { $ref: "#/$defs/ArrayUi" },
                        },
                        ["kind", "id", "item"],
                    ),
                    // Dynamic group
                    extensible(
                        {
                            ...nodeBaseProps,
                            kind: { const: "dynamic-group" },
                            discriminator: { $ref: "#/$defs/PathRef" },
                            schemaSourceId: { type: "string", minLength: 1 },
                            dataScope: { type: "boolean" },
                            orphanPolicy: {
                                type: "string",
                                enum: [...ORPHAN_POLICIES],
                            },
                            loadingBehavior: {
                                type: "string",
                                enum: [...LOADING_BEHAVIORS],
                            },
                            schemaCache: { type: "integer", minimum: 0 },
                            validations: {
                                type: "array",
                                items: { $ref: "#/$defs/ValidationRule" },
                            },
                            serializeAs: { type: "string", minLength: 1 },
                            ui: { $ref: "#/$defs/GroupUi" },
                        },
                        ["kind", "id", "discriminator", "schemaSourceId"],
                    ),
                    // Content
                    extensible(
                        {
                            kind: { const: "content" },
                            id: { type: "string", pattern: NODE_ID_PATTERN },
                            label: { $ref: "#/$defs/Text" },
                            description: { $ref: "#/$defs/Text" },
                            layout: { $ref: "#/$defs/LayoutHints" },
                            conditions: extensible({
                                visible: { $ref: "#/$defs/Condition" },
                            }),
                            ui: { $ref: "#/$defs/ContentUi" },
                        },
                        ["kind", "id"],
                    ),
                    // Macro node (input only)
                    {
                        type: "object",
                        properties: {
                            macro: { type: "string", minLength: 1 },
                            id: { type: "string", pattern: NODE_ID_PATTERN },
                        },
                        required: ["macro", "id"],
                        additionalProperties: true,
                    },
                ],
            },
        },
    };
}
