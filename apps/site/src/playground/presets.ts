import type { FormSchema } from "@formgraph/schema";

export interface PlaygroundPreset {
    readonly id: string;
    readonly title: string;
    readonly summary: string;
    readonly schema: FormSchema;
}

export const PLAYGROUND_PRESETS: readonly PlaygroundPreset[] = [
    {
        id: "empty",
        title: "Empty Form",
        summary: "Start from a blank canvas and drag components into place.",
        schema: {
            schemaVersion: "1.0",
            formId: "my-form",
            title: "Untitled Form",
            submission: {
                targetId: "playground-submit",
                mode: "full",
            },
            nodes: [],
        },
    },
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
            nodes: [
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
                    nodes: [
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
                        nodes: [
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
            nodes: [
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
                    selectedResolverId: "cities-selected",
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
            nodes: [
                {
                    kind: "group",
                    id: "account",
                    label: "1. Workspace Details",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [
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
                    pluginOptions: { "wizard@1": { step: true } },
                    dataScope: true,
                    nodes: [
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
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [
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
            nodes: [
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
                    nodes: [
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
    {
        id: "full-showcase",
        title: "Full Feature Showcase",
        summary:
            "Comprehensive 3-step wizard exercising every FormGraph feature: all field types, layouts, async & cascading providers, map options, effects, cross-field & warning validations, overridable computed totals, ICU locales, policies, and redaction.",
        schema: {
            schemaVersion: "1.0",
            formId: "playground-full-showcase",
            title: {
                key: "form.title",
                default: "Enterprise Grant & Event Application",
            },
            locales: {
                en: {
                    translations: {
                        "form.title": "Enterprise Grant & Event Application",
                        "budget.summary":
                            "Currently tracking {count, plural, one {# budget item} other {# budget items}} totaling ${total}.",
                    },
                },
            },
            validation: {
                mode: "touched",
                revalidate: "change",
                bail: false,
            },
            policies: {
                whenHidden: "exclude",
                whenDisabled: "keep",
            },
            submission: {
                targetId: "playground-submit",
                mode: "full",
                awaitAsync: true,
                gates: {
                    warning: "allow",
                },
            },
            nodes: [
                {
                    kind: "group",
                    id: "applicantStep",
                    label: "1. Applicant & Location",
                    pluginOptions: { "wizard@1": { step: true } },
                    layout: { columns: 2 },
                    nodes: [
                        {
                            kind: "content",
                            id: "showcaseIntro",
                            label: "All-in-One FormGraph Showcase",
                            description:
                                "Exercises wizard steps, 12-column responsive layout, async validation ('admin' is taken), cascading Country → City providers, map-driven tracks, reactive effects, overridable computed fields, ICU localization, and debugger redaction.",
                            ui: { variant: "callout", tone: "info" },
                            layout: { span: { sm: 12 } },
                        },
                        {
                            kind: "field",
                            id: "username",
                            fieldType: "text",
                            label: "Applicant handle",
                            placeholder: "Try 'admin' (taken) or 'ada'",
                            minLength: 3,
                            maxLength: 24,
                            conditions: { required: true },
                            asyncValidations: [
                                {
                                    sourceId: "check-username",
                                    debounceMs: 250,
                                    pendingMessage:
                                        "Checking handle availability...",
                                },
                            ],
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "contactEmail",
                            fieldType: "text",
                            label: "Contact email",
                            placeholder: "ada@acme.org",
                            serializeAs: "contact_email",
                            conditions: { required: true },
                            validations: [
                                {
                                    type: "email",
                                    message:
                                        "Enter a valid work email address.",
                                },
                            ],
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "portfolioUrl",
                            fieldType: "text",
                            label: "Project website",
                            placeholder: "https://formgraph.dev",
                            validations: [
                                {
                                    type: "url",
                                    message:
                                        "Must be a valid http(s) URL (e.g. https://example.com).",
                                },
                            ],
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "ssn",
                            fieldType: "text",
                            label: "Tax ID / SSN (redacted in debugger)",
                            placeholder: "123-45-6789",
                            defaultValue: "123-45-6789",
                            description:
                                "Open the Visual Debugger tab to verify [REDACTED] masking.",
                            validations: [
                                {
                                    type: "pattern",
                                    value: "^\\d\\d\\d-\\d\\d-\\d\\d\\d\\d$",
                                    message: "Expected format: 123-45-6789.",
                                },
                            ],
                            layout: { span: { sm: 6 } },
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
                            layout: { span: { sm: 6 } },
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
                            selectedResolverId: "cities-selected",
                            cascade: {
                                dependsOn: ["/country"],
                                whenEmpty: "disable",
                                onChange: "clear",
                            },
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "content",
                            id: "securityDivider",
                            ui: { variant: "divider" },
                            layout: { span: { sm: 12 } },
                        },
                        {
                            kind: "field",
                            id: "accessCode",
                            fieldType: "text",
                            label: "Portal passphrase",
                            placeholder: "At least 6 characters",
                            minLength: 6,
                            conditions: { required: true },
                            ui: { variant: "password" },
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "confirmAccessCode",
                            fieldType: "text",
                            label: "Confirm passphrase",
                            placeholder: "Re-enter passphrase",
                            conditions: { required: true },
                            ui: { variant: "password" },
                            validations: [
                                {
                                    type: "equals",
                                    value: "/accessCode",
                                    dependsOn: ["/accessCode"],
                                    message: "Passphrases must match.",
                                },
                            ],
                            layout: { span: { sm: 6 } },
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "programStep",
                    label: "2. Program & Schedule",
                    pluginOptions: { "wizard@1": { step: true } },
                    layout: { columns: 2 },
                    nodes: [
                        {
                            kind: "content",
                            id: "programHeading",
                            label: "Track Selection & Dynamic Options",
                            description:
                                "Department drives Grant Track via a map source, while Tier disables Enterprise-only perks and triggers reactive effects.",
                            ui: { variant: "heading", level: 3 },
                            layout: { span: { sm: 12 } },
                        },
                        {
                            kind: "field",
                            id: "department",
                            fieldType: "choice",
                            label: "Department",
                            defaultValue: "engineering",
                            conditions: { required: true },
                            options: {
                                source: "static",
                                items: [
                                    {
                                        value: "engineering",
                                        label: "Engineering",
                                    },
                                    { value: "research", label: "Research" },
                                    { value: "community", label: "Community" },
                                ],
                            },
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "grantTrack",
                            fieldType: "choice",
                            label: "Grant track (map source)",
                            defaultValue: "oss-infra",
                            autoSelectSingle: true,
                            conditions: { required: true },
                            options: {
                                source: "map",
                                key: "/department",
                                map: {
                                    engineering: [
                                        {
                                            value: "oss-infra",
                                            label: "Open-Source Infrastructure",
                                        },
                                        {
                                            value: "devtools",
                                            label: "Developer Tooling",
                                        },
                                    ],
                                    research: [
                                        {
                                            value: "applied-ai",
                                            label: "Applied Systems Research",
                                        },
                                    ],
                                    community: [
                                        {
                                            value: "events",
                                            label: "Regional Conferences",
                                        },
                                        {
                                            value: "education",
                                            label: "Workshops & Education",
                                        },
                                    ],
                                },
                                fallback: [
                                    {
                                        value: "general",
                                        label: "General Track",
                                    },
                                ],
                            },
                            cascade: {
                                dependsOn: ["/department"],
                                onChange: "clear",
                            },
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "tier",
                            fieldType: "choice",
                            label: "Sponsorship tier",
                            defaultValue: "standard",
                            options: {
                                source: "static",
                                items: [
                                    { value: "standard", label: "Standard" },
                                    { value: "priority", label: "Priority" },
                                    {
                                        value: "enterprise",
                                        label: "Enterprise",
                                    },
                                ],
                            },
                            effects: [
                                {
                                    on: "change",
                                    when: {
                                        lang: "json-logic",
                                        expr: {
                                            "==": [
                                                { var: "/tier" },
                                                "enterprise",
                                            ],
                                        },
                                    },
                                    target: "/expeditedReview",
                                    action: "set",
                                    value: true,
                                },
                            ],
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "expeditedReview",
                            fieldType: "boolean",
                            label: "Expedited committee review",
                            description:
                                "Automatically enabled when Enterprise tier is selected; turning it off clears the justification.",
                            defaultValue: false,
                            ui: { variant: "switch" },
                            effects: [
                                {
                                    on: "change",
                                    when: {
                                        lang: "json-logic",
                                        expr: {
                                            "==": [
                                                { var: "/expeditedReview" },
                                                false,
                                            ],
                                        },
                                    },
                                    target: "/expeditedReason",
                                    action: "clear",
                                },
                            ],
                            layout: { span: { sm: 6 } },
                        },
                        {
                            kind: "field",
                            id: "expeditedReason",
                            fieldType: "text",
                            label: "Expedited review justification",
                            placeholder:
                                "Why does this proposal require fast-track review?",
                            whenHidden: "clear",
                            conditions: {
                                visible: {
                                    lang: "json-logic",
                                    expr: {
                                        "==": [
                                            { var: "/expeditedReview" },
                                            true,
                                        ],
                                    },
                                },
                                required: {
                                    lang: "json-logic",
                                    expr: {
                                        "==": [
                                            { var: "/expeditedReview" },
                                            true,
                                        ],
                                    },
                                },
                            },
                            layout: { span: { sm: 12 } },
                        },
                        {
                            kind: "field",
                            id: "focusAreas",
                            fieldType: "multi-choice",
                            label: "Focus areas (pick 1–3)",
                            defaultValue: ["dag"],
                            minSelected: 1,
                            maxSelected: 3,
                            options: {
                                source: "static",
                                items: [
                                    { value: "dag", label: "Reactive DAG" },
                                    {
                                        value: "a11y",
                                        label: "Accessibility",
                                    },
                                    {
                                        value: "i18n",
                                        label: "Localization & ICU",
                                    },
                                    {
                                        value: "security",
                                        label: "Enterprise Security (Enterprise tier only)",
                                    },
                                ],
                                disableWhen: {
                                    lang: "json-logic",
                                    expr: {
                                        and: [
                                            {
                                                "==": [
                                                    { var: "$option.value" },
                                                    "security",
                                                ],
                                            },
                                            {
                                                "!=": [
                                                    { var: "/tier" },
                                                    "enterprise",
                                                ],
                                            },
                                        ],
                                    },
                                },
                            },
                            layout: { span: { sm: 12 } },
                        },
                        {
                            kind: "group",
                            id: "schedule",
                            label: "Event Schedule (dataScope)",
                            dataScope: true,
                            layout: { span: { sm: 12 }, columns: 3 },
                            nodes: [
                                {
                                    kind: "field",
                                    id: "startDate",
                                    fieldType: "date-time",
                                    label: "Start date",
                                    granularity: "date",
                                    defaultValue: "2026-06-15",
                                    conditions: { required: true },
                                    layout: { span: { sm: 4 } },
                                },
                                {
                                    kind: "field",
                                    id: "endDate",
                                    fieldType: "date-time",
                                    label: "End date",
                                    granularity: "date",
                                    defaultValue: "2026-06-18",
                                    min: {
                                        lang: "json-logic",
                                        expr: { var: "/schedule.startDate" },
                                    },
                                    conditions: { required: true },
                                    layout: { span: { sm: 4 } },
                                },
                                {
                                    kind: "field",
                                    id: "kickoffTime",
                                    fieldType: "date-time",
                                    label: "Kickoff time",
                                    granularity: "time",
                                    defaultValue: "09:30",
                                    layout: { span: { sm: 4 } },
                                },
                                {
                                    kind: "field",
                                    id: "proposalSummary",
                                    fieldType: "text",
                                    label: "Proposal abstract",
                                    placeholder:
                                        "Describe goals, deliverables, and timeline...",
                                    ui: { variant: "textarea" },
                                    validations: [
                                        {
                                            type: "min-length",
                                            value: 20,
                                            severity: "warning",
                                            message:
                                                "Tip: proposals over 20 characters receive faster review (non-blocking warning).",
                                        },
                                    ],
                                    layout: { span: { sm: 12 } },
                                },
                            ],
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "budgetStep",
                    label: "3. Budget & Payment",
                    pluginOptions: { "wizard@1": { step: true } },
                    layout: { columns: 2 },
                    nodes: [
                        {
                            kind: "content",
                            id: "budgetSummaryBanner",
                            label: "Live ICU & DAG Summary",
                            description: {
                                key: "budget.summary",
                                default:
                                    "Currently tracking {count, plural, one {# budget item} other {# budget items}} totaling ${total}.",
                                params: {
                                    count: {
                                        lang: "json-logic",
                                        expr: {
                                            count: {
                                                var: "/budgetItems[*].lineTotal",
                                            },
                                        },
                                    },
                                    total: {
                                        lang: "json-logic",
                                        expr: { var: "/grandTotal" },
                                    },
                                },
                            },
                            ui: { variant: "callout", tone: "success" },
                            layout: { span: { sm: 12 } },
                        },
                        {
                            kind: "array",
                            id: "budgetItems",
                            label: "Budget line items",
                            minItems: 1,
                            maxItems: 5,
                            ui: {
                                addLabel: "Add budget item",
                                removeConfirm: true,
                                emptyText: "No budget items added yet.",
                            },
                            defaultValue: [
                                {
                                    title: "Cloud & CI Infrastructure",
                                    qty: 3,
                                    unitCost: 250,
                                },
                                {
                                    title: "Community Workshop Venue",
                                    qty: 1,
                                    unitCost: 600,
                                },
                            ],
                            layout: { span: { sm: 12 } },
                            item: {
                                kind: "group",
                                id: "budgetRow",
                                nodes: [
                                    {
                                        kind: "field",
                                        id: "title",
                                        fieldType: "text",
                                        label: "Expense",
                                        conditions: { required: true },
                                        placeholder: "Expense description",
                                        layout: { span: { sm: 5 } },
                                    },
                                    {
                                        kind: "field",
                                        id: "qty",
                                        fieldType: "number",
                                        label: "Qty",
                                        defaultValue: 1,
                                        min: 1,
                                        max: 100,
                                        step: 1,
                                        precision: 0,
                                        layout: { span: { sm: 2 } },
                                    },
                                    {
                                        kind: "field",
                                        id: "unitCost",
                                        fieldType: "number",
                                        label: "Unit ($)",
                                        defaultValue: 100,
                                        min: 0,
                                        step: 10,
                                        layout: { span: { sm: 2 } },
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
                                                        {
                                                            var: "$row.unitCost",
                                                        },
                                                    ],
                                                },
                                            },
                                        },
                                        layout: { span: { sm: 3 } },
                                    },
                                ],
                            },
                        },
                        {
                            kind: "field",
                            id: "subtotal",
                            fieldType: "number",
                            label: "Subtotal ($)",
                            conditions: { readOnly: true },
                            computed: {
                                expr: {
                                    lang: "json-logic",
                                    expr: {
                                        sum: {
                                            var: "/budgetItems[*].lineTotal",
                                        },
                                    },
                                },
                            },
                            layout: { span: { sm: 4 } },
                        },
                        {
                            kind: "field",
                            id: "contingency",
                            fieldType: "number",
                            label: "Contingency reserve ($)",
                            description:
                                "Computed at 10% of subtotal, but overridable — type any custom amount.",
                            min: 0,
                            computed: {
                                overridable: true,
                                expr: {
                                    lang: "json-logic",
                                    expr: {
                                        "*": [{ var: "/subtotal" }, 0.1],
                                    },
                                },
                            },
                            layout: { span: { sm: 4 } },
                        },
                        {
                            kind: "field",
                            id: "grandTotal",
                            fieldType: "number",
                            label: "Grand total ($)",
                            conditions: { readOnly: true },
                            computed: {
                                expr: {
                                    lang: "json-logic",
                                    expr: {
                                        "+": [
                                            { var: "/subtotal" },
                                            { var: "/contingency" },
                                        ],
                                    },
                                },
                            },
                            validations: [
                                {
                                    type: "max",
                                    value: 25000,
                                    severity: "warning",
                                    message:
                                        "Grants over $25,000 require executive sign-off (non-blocking warning).",
                                },
                            ],
                            layout: { span: { sm: 4 } },
                        },
                        {
                            kind: "group",
                            id: "payment",
                            label: "Disbursement Account (dataScope)",
                            dataScope: true,
                            layout: { span: { sm: 12 }, columns: 2 },
                            nodes: [
                                {
                                    kind: "field",
                                    id: "card",
                                    fieldType: "text",
                                    label: "Corporate card / account (redacted in debugger)",
                                    placeholder: "4242-4242-4242-4242",
                                    defaultValue: "4242-4242-4242-4242",
                                    layout: { span: { sm: 6 } },
                                },
                                {
                                    kind: "field",
                                    id: "poNumber",
                                    fieldType: "text",
                                    label: "Purchase order # (Enterprise only)",
                                    placeholder: "PO-2026-001",
                                    whenDisabled: "exclude",
                                    conditions: {
                                        disabled: {
                                            lang: "json-logic",
                                            expr: {
                                                "!=": [
                                                    { var: "/tier" },
                                                    "enterprise",
                                                ],
                                            },
                                        },
                                    },
                                    layout: { span: { sm: 6 } },
                                },
                            ],
                        },
                        {
                            kind: "field",
                            id: "acceptPolicy",
                            fieldType: "boolean",
                            label: "I confirm the budget and grant terms are accurate",
                            conditions: { required: true },
                            layout: { span: { sm: 12 } },
                        },
                    ],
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
