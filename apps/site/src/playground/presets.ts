import type { FormSchema } from "@formgraph/schema";

export interface PlaygroundPreset {
    readonly id: string;
    readonly title: string;
    readonly summary: string;
    readonly schema: FormSchema;
}

export const PLAYGROUND_PRESETS: readonly PlaygroundPreset[] = [
    {
        id: "order-form",
        title: "Order Form",
        summary:
            "Dynamic JSON Logic totals, conditional shipping address, and repeatable line items.",
        schema: {
            schemaVersion: "1.0",
            formId: "playground-order-form",
            title: "Order Checkout",
            submission: {
                targetId: "playground-submit",
                mode: "full",
            },
            structure: [
                {
                    kind: "content",
                    id: "intro",
                    label: "Live Reactive DAG",
                    description:
                        "Edit any field or add line items to watch the DAG recompute totals in real time.",
                    ui: { variant: "callout", tone: "info" },
                },
                {
                    kind: "field",
                    id: "customerName",
                    fieldType: "text",
                    label: "Customer name",
                    conditions: { required: true },
                    placeholder: "Ada Lovelace",
                },
                {
                    kind: "field",
                    id: "customerEmail",
                    fieldType: "text",
                    label: "Email address",
                    conditions: { required: true },
                    placeholder: "ada@example.com",
                },
                {
                    kind: "field",
                    id: "needsShipping",
                    fieldType: "boolean",
                    label: "Requires physical shipping",
                    defaultValue: true,
                    ui: { variant: "switch" },
                },
                {
                    kind: "group",
                    id: "shipping",
                    label: "Shipping Address",
                    dataScope: true,
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: { "==": [{ var: "/needsShipping" }, true] },
                        },
                    },
                    children: [
                        {
                            kind: "field",
                            id: "street",
                            fieldType: "text",
                            label: "Street address",
                            conditions: { required: true },
                            placeholder: "123 Analytical Engine Way",
                        },
                        {
                            kind: "field",
                            id: "speed",
                            fieldType: "choice",
                            label: "Shipping speed",
                            defaultValue: "standard",
                            options: {
                                source: "static",
                                items: [
                                    {
                                        value: "standard",
                                        label: "Standard ($0)",
                                    },
                                    {
                                        value: "express",
                                        label: "Express ($15)",
                                    },
                                ],
                            },
                        },
                    ],
                },
                {
                    kind: "array",
                    id: "items",
                    label: "Line items",
                    minItems: 1,
                    defaultValue: [
                        {
                            name: "FormGraph Pro License",
                            qty: 2,
                            unitPrice: 49,
                        },
                    ],
                    item: {
                        kind: "group",
                        id: "item",
                        children: [
                            {
                                kind: "field",
                                id: "name",
                                fieldType: "text",
                                label: "Item",
                                conditions: { required: true },
                                placeholder: "Product name",
                            },
                            {
                                kind: "field",
                                id: "qty",
                                fieldType: "number",
                                label: "Qty",
                                defaultValue: 1,
                                min: 1,
                                step: 1,
                                precision: 0,
                            },
                            {
                                kind: "field",
                                id: "unitPrice",
                                fieldType: "number",
                                label: "Unit price ($)",
                                defaultValue: 25,
                                min: 0,
                            },
                            {
                                kind: "field",
                                id: "lineTotal",
                                fieldType: "number",
                                label: "Line total ($)",
                                conditions: { readOnly: true },
                                computed: {
                                    expr: {
                                        lang: "json-logic",
                                        expr: {
                                            "*": [
                                                { var: "$row.qty" },
                                                { var: "$row.unitPrice" },
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                },
                {
                    kind: "field",
                    id: "orderTotal",
                    fieldType: "number",
                    label: "Order total ($)",
                    conditions: { readOnly: true },
                    computed: {
                        expr: {
                            lang: "json-logic",
                            expr: {
                                "+": [
                                    { sum: { var: "/items[*].lineTotal" } },
                                    {
                                        if: [
                                            {
                                                and: [
                                                    {
                                                        "==": [
                                                            {
                                                                var: "/needsShipping",
                                                            },
                                                            true,
                                                        ],
                                                    },
                                                    {
                                                        "==": [
                                                            {
                                                                var: "/shipping.speed",
                                                            },
                                                            "express",
                                                        ],
                                                    },
                                                ],
                                            },
                                            15,
                                            0,
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                },
            ],
        },
    },
    {
        id: "registration",
        title: "Async & Cascading",
        summary:
            "Custom async username validation and cascading country → city providers.",
        schema: {
            schemaVersion: "1.0",
            formId: "playground-registration",
            title: "Account Registration",
            submission: {
                targetId: "playground-submit",
                mode: "full",
                awaitAsync: true,
            },
            structure: [
                {
                    kind: "content",
                    id: "tip",
                    label: "Custom Data Sources",
                    description:
                        'Try entering "admin" or "root" as the username, or customize the Data Sources tab to change taken names and cities.',
                    ui: { variant: "callout", tone: "info" },
                },
                {
                    kind: "field",
                    id: "username",
                    fieldType: "text",
                    label: "Username",
                    conditions: { required: true },
                    minLength: 3,
                    placeholder: "Try 'admin' (taken) or 'ada'",
                    asyncValidations: [
                        {
                            sourceId: "check-username",
                            debounceMs: 250,
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "country",
                    fieldType: "choice",
                    label: "Country",
                    conditions: { required: true },
                    options: {
                        source: "provider",
                        providerId: "countries",
                        dependsOn: [],
                        trigger: "mount",
                    },
                },
                {
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    label: "City",
                    conditions: { required: true },
                    options: {
                        source: "provider",
                        providerId: "cities",
                        dependsOn: ["/country"],
                        trigger: "mount",
                    },
                    resolveSelectedSourceId: "cities-selected",
                    cascade: {
                        dependsOn: ["/country"],
                        whenEmpty: "disable",
                        onChange: "clear",
                    },
                },
                {
                    kind: "field",
                    id: "interests",
                    fieldType: "multi-choice",
                    label: "Topics",
                    options: {
                        source: "static",
                        items: [
                            { value: "dag", label: "Reactive DAG" },
                            { value: "plugins", label: "Plugins & Macros" },
                            { value: "devtools", label: "Visual Devtools" },
                            { value: "i18n", label: "Localization & ICU" },
                        ],
                    },
                },
            ],
        },
    },
    {
        id: "onboarding-wizard",
        title: "Multi-Step Wizard",
        summary:
            "3-step wizard with per-step validation, undo/redo history, and conditional fields.",
        schema: {
            schemaVersion: "1.0",
            formId: "playground-wizard",
            title: "Workspace Onboarding",
            submission: {
                targetId: "playground-submit",
                mode: "full",
            },
            structure: [
                {
                    kind: "group",
                    id: "account",
                    label: "1. Workspace Details",
                    step: true,
                    children: [
                        {
                            kind: "field",
                            id: "workspaceName",
                            fieldType: "text",
                            label: "Workspace name",
                            conditions: { required: true },
                            placeholder: "Acme Forms",
                        },
                        {
                            kind: "field",
                            id: "plan",
                            fieldType: "choice",
                            label: "Plan",
                            defaultValue: "team",
                            options: {
                                source: "static",
                                items: [
                                    { value: "starter", label: "Starter" },
                                    { value: "team", label: "Team" },
                                    {
                                        value: "enterprise",
                                        label: "Enterprise",
                                    },
                                ],
                            },
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "security",
                    label: "2. Security Policy",
                    step: true,
                    dataScope: true,
                    children: [
                        {
                            kind: "field",
                            id: "requireSso",
                            fieldType: "boolean",
                            label: "Require SSO login",
                            defaultValue: false,
                            ui: { variant: "switch" },
                        },
                        {
                            kind: "field",
                            id: "ssoDomain",
                            fieldType: "text",
                            label: "SSO domain",
                            placeholder: "acme.com",
                            conditions: {
                                required: true,
                                visible: {
                                    lang: "json-logic",
                                    expr: {
                                        "==": [
                                            { var: "/security.requireSso" },
                                            true,
                                        ],
                                    },
                                },
                            },
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "confirm",
                    label: "3. Review & Launch",
                    step: true,
                    children: [
                        {
                            kind: "field",
                            id: "launchDate",
                            fieldType: "date-time",
                            label: "Target launch date",
                            granularity: "date",
                        },
                        {
                            kind: "field",
                            id: "acceptTerms",
                            fieldType: "boolean",
                            label: "I accept the workspace terms",
                            conditions: { required: true },
                        },
                    ],
                },
            ],
        },
    },
    {
        id: "privacy-redaction",
        title: "Privacy & Devtools",
        summary:
            "Demonstrates debug plugin redaction (/ssn, /payment/card) in the Visual Debugger.",
        schema: {
            schemaVersion: "1.0",
            formId: "playground-privacy",
            title: "Sensitive Customer Intake",
            submission: {
                targetId: "playground-submit",
                mode: "full",
            },
            structure: [
                {
                    kind: "content",
                    id: "privacy-note",
                    label: "Privacy Redaction",
                    description:
                        "Fill in SSN or Card Number, then open the Visual Debugger tab to inspect [REDACTED] values.",
                    ui: { variant: "callout", tone: "warning" },
                },
                {
                    kind: "field",
                    id: "fullName",
                    fieldType: "text",
                    label: "Full name",
                    conditions: { required: true },
                    defaultValue: "Grace Hopper",
                },
                {
                    kind: "field",
                    id: "ssn",
                    fieldType: "text",
                    label: "Social Security Number (redacted in debugger)",
                    placeholder: "123-45-6789",
                    defaultValue: "123-45-6789",
                },
                {
                    kind: "group",
                    id: "payment",
                    label: "Payment Details",
                    dataScope: true,
                    children: [
                        {
                            kind: "field",
                            id: "card",
                            fieldType: "text",
                            label: "Card number (redacted in debugger)",
                            placeholder: "4242 4242 4242 4242",
                            defaultValue: "4242-4242-4242-4242",
                        },
                        {
                            kind: "field",
                            id: "billingZip",
                            fieldType: "text",
                            label: "Billing postal code",
                            defaultValue: "94107",
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "notes",
                    fieldType: "text",
                    label: "Additional notes",
                    ui: { variant: "textarea" },
                    placeholder: "Optional delivery instructions...",
                },
            ],
        },
    },
];

export function formatPresetSchema(schema: FormSchema): string {
    return `${JSON.stringify(schema, null, 2)}\n`;
}

export function getPresetById(id: string): PlaygroundPreset {
    return (
        PLAYGROUND_PRESETS.find((preset) => preset.id === id) ??
        PLAYGROUND_PRESETS[0]!
    );
}
