import { describe, expect, test } from "vitest";

import { normalizeSchema } from "./normalize";
import { runSchemaPipeline } from "./pipeline";
import {
    FieldFallbackSchema,
    FormSchemaInputValidator,
    InputFieldFallbackSchema,
} from "./schemas";
import type { FormSchemaInput } from "./types";
import {
    schemaInputValidator,
    validateSchemaCore,
    validateSchemaInput,
} from "./validate";

describe("validate & normalize", () => {
    test("validates ids, reserved keys, and unknown properties", () => {
        const { diagnostics } = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "demo",
            unknownRoot: 123,
            "x-custom": true,
            nodes: [
                {
                    kind: "field",
                    id: "123invalid",
                    fieldType: "text",
                },
                {
                    kind: "field",
                    id: "__proto__",
                    fieldType: "text",
                },
                {
                    kind: "field",
                    id: "okField",
                    fieldType: "text",
                    serializeAs: "a.constructor.b",
                    ui: { variant: "input", bogusUi: true },
                },
            ],
        });

        const codes = diagnostics.map((d) => d.code);
        expect(codes).toContain("E_UNKNOWN_PROPERTY");
        expect(codes).toContain("E_INVALID_ID");
        expect(codes).toContain("E_RESERVED_KEY");
        expect(codes).toContain("W_UNKNOWN_UI_PROPERTY");
        expect(
            diagnostics.filter((d) => d.code === "E_RESERVED_KEY").length,
        ).toBe(2);
    });

    test("downgrades unknown keys on newer minor version and strips them", () => {
        const { sanitized, diagnostics } = validateSchemaInput(
            {
                schemaVersion: "0.2",
                formId: "future",
                futureFeature: "enabled",
                nodes: [],
            },
            { newerMinor: true },
        );

        expect(diagnostics.map((d) => d.code)).toEqual([
            "W_UNKNOWN_PROPERTY_NEWER_MINOR",
        ]);
        expect("futureFeature" in sanitized).toBe(false);
    });

    test("rejects content node as array item and non-visible conditions on content", () => {
        const { diagnostics } = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "content-checks",
            nodes: [
                {
                    kind: "array",
                    id: "items",
                    item: { kind: "content", id: "heading", label: "Nope" },
                },
                {
                    kind: "content",
                    id: "intro",
                    conditions: { visible: true, disabled: false },
                },
            ],
        });

        const codes = diagnostics.map((d) => d.code);
        expect(codes).toContain("E_SCHEMA");
        expect(codes).toContain("E_UNKNOWN_PROPERTY");
    });

    test("normalizes bare Text and bare options arrays while preserving pointer maps", () => {
        const input: FormSchemaInput = {
            schemaVersion: "0.1",
            formId: "norm",
            title: "Order Form",
            locales: {
                "de-de": { translations: {} },
            },
            nodes: [
                {
                    kind: "field",
                    id: "country",
                    fieldType: "choice",
                    label: "Country",
                    options: [
                        { value: "US", label: "United States" },
                        { value: "DE", label: "Germany" },
                    ],
                },
            ],
        };

        const { schema, pointers } = normalizeSchema(input);
        expect(schema.title).toEqual({ default: "Order Form" });
        expect(schema.locales).toHaveProperty("de-DE");
        const field = schema.nodes[0];
        expect(field?.kind).toBe("field");
        if (field?.kind === "field" && field.fieldType === "choice") {
            expect(field.options).toEqual({
                source: "static",
                items: [
                    { value: "US", label: { default: "United States" } },
                    { value: "DE", label: { default: "Germany" } },
                ],
            });
        }
        expect(pointers.get("/nodes/0/options/items/0")).toBe(
            "/nodes/0/options/0",
        );
    });

    test("schemaInputValidator conforms to Standard Schema v1", () => {
        const okRes = schemaInputValidator["~standard"].validate({
            schemaVersion: "0.1",
            formId: "std",
            nodes: [{ kind: "field", id: "name", fieldType: "text" }],
        });
        expect("value" in okRes).toBe(true);

        const failRes = schemaInputValidator["~standard"].validate({
            schemaVersion: "0.1",
            formId: "",
            nodes: "not-an-array",
        });
        expect("issues" in failRes).toBe(true);
    });

    test("validateSchemaCore checks allow lists, custom field types, fallbacks, and severities", async () => {
        const { schema, pointers } = normalizeSchema({
            schemaVersion: "0.1",
            formId: "core-checks",
            nodes: [
                {
                    kind: "field",
                    id: "sig",
                    fieldType: "x-signature",
                    fallback: { fieldType: "text", readOnly: true },
                },
                {
                    kind: "field",
                    id: "badPrefix",
                    fieldType: "signature",
                } as unknown as FormSchemaInput["nodes"][number],
                {
                    kind: "field",
                    id: "exprField",
                    fieldType: "text",
                    conditions: {
                        visible: { lang: "custom-lang", expr: true },
                    },
                    validations: [
                        { type: "required", severity: "x-custom-sev" },
                    ],
                },
            ],
        });

        const diagnostics = await validateSchemaCore(schema, {
            pointers,
            allow: { evaluators: ["json-logic"] },
        });

        const codes = diagnostics.map((d) => d.code);
        expect(codes).toContain("W_FIELD_TYPE_FALLBACK");
        expect(codes).toContain("E_FIELD_TYPE_PREFIX");
        expect(codes).toContain("E_NOT_ALLOWED");
        expect(codes).toContain("E_UNKNOWN_SEVERITY");
    });

    test("rejects wrong-typed config values and non-JSON values", () => {
        const { diagnostics } = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "bad-types",
            localeSourceId: 7,
            "x-date": new Date(),
            nodes: [
                {
                    kind: "field",
                    id: "t",
                    fieldType: "text",
                    minLength: "abc",
                    defaultValue: () => "nope",
                },
                {
                    kind: "field",
                    id: "n",
                    fieldType: "number",
                    min: "x",
                    step: -1,
                },
                {
                    kind: "group",
                    id: "g",
                    dataScope: "yes",
                    pluginOptions: 3,
                    nodes: [],
                },
                {
                    kind: "array",
                    id: "a",
                    minItems: "two",
                    defaultValue: "nope",
                    item: { kind: "field", id: "x", fieldType: "text" },
                },
                {
                    kind: "field",
                    id: "f",
                    fieldType: "asset",
                    storeId: "s3",
                    accept: 5,
                },
                {
                    kind: "field",
                    id: "c",
                    fieldType: "choice",
                    options: {
                        source: "provider",
                        providerId: "p",
                        cache: 5,
                        queryDebounceMs: "x",
                    },
                },
            ],
        });

        expect(diagnostics.length).toBeGreaterThanOrEqual(10);
        expect(diagnostics.every((d) => d.code === "E_SCHEMA")).toBe(true);
    });

    test("strips nested unknown keys on newer minor versions", () => {
        const { sanitized, diagnostics } = validateSchemaInput(
            {
                schemaVersion: "0.2",
                formId: "nested-minor",
                layout: {
                    columns: { xs: 1, sm: 2, lg: 4, futureBp: 6 },
                    futureFormLayout: true,
                },
                nodes: [
                    {
                        kind: "field",
                        id: "f",
                        fieldType: "text",
                        layout: {
                            span: { md: 6, futureBp: 4 },
                            start: { md: 7, futureStartBp: 1 },
                            newRow: true,
                            justify: "end",
                            align: "center",
                        },
                        conditions: { visible: true, futureCond: true },
                        validations: [{ type: "required", futureRule: 1 }],
                    },
                    {
                        kind: "group",
                        id: "g",
                        layout: {
                            columns: { sm: 2, xl: 3, futureBp: 6 },
                            span: 12,
                            start: 1,
                        },
                        nodes: [],
                    },
                ],
            },
            { newerMinor: true },
        );

        expect(
            diagnostics.every(
                (d) => d.code === "W_UNKNOWN_PROPERTY_NEWER_MINOR",
            ),
        ).toBe(true);
        expect(sanitized.layout).toEqual({
            columns: { xs: 1, sm: 2, lg: 4 },
        });
        const g = sanitized.nodes[1] as unknown as Record<string, unknown>;
        expect((g["layout"] as Record<string, unknown>)["columns"]).toEqual({
            sm: 2,
            xl: 3,
        });
        const f = sanitized.nodes[0] as unknown as Record<string, unknown>;
        expect(
            "futureCond" in (f["conditions"] as Record<string, unknown>),
        ).toBe(false);
        expect(
            "futureRule" in
                ((f["validations"] as Array<Record<string, unknown>>)[0] ?? {}),
        ).toBe(false);
        expect(
            "futureBp" in
                ((f["layout"] as Record<string, Record<string, unknown>>)[
                    "span"
                ] ?? {}),
        ).toBe(false);
        expect(
            "futureStartBp" in
                ((f["layout"] as Record<string, Record<string, unknown>>)[
                    "start"
                ] ?? {}),
        ).toBe(false);
        expect((f["layout"] as Record<string, unknown>)["newRow"]).toBe(true);
        expect((f["layout"] as Record<string, unknown>)["justify"]).toBe("end");
        expect((f["layout"] as Record<string, unknown>)["align"]).toBe(
            "center",
        );
    });

    test("rejects dataScope: false on an array item group while allowing omitted or true", () => {
        const makeArr = (dataScope?: boolean) => ({
            schemaVersion: "1.0",
            formId: "arr-scope",
            nodes: [
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "item",
                        ...(dataScope !== undefined ? { dataScope } : {}),
                        nodes: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                },
            ],
        });

        const invalidInput = validateSchemaInput(makeArr(false));
        expect(
            invalidInput.diagnostics.some(
                (d) =>
                    d.code === "E_SCHEMA" &&
                    d.location?.pointer === "/nodes/0/item/dataScope",
            ),
        ).toBe(true);

        expect(validateSchemaInput(makeArr(undefined)).diagnostics).toEqual([]);
        expect(validateSchemaInput(makeArr(true)).diagnostics).toEqual([]);
    });

    test("prevents prototype pollution via __proto__ on root and options.map", () => {
        const parsedRoot = JSON.parse(
            '{"schemaVersion":"0.1","formId":"p","nodes":[],"__proto__":{"polluted":true}}',
        ) as unknown;
        const rootRes = validateSchemaInput(parsedRoot);
        expect(
            rootRes.diagnostics.some((d) => d.code === "E_RESERVED_KEY"),
        ).toBe(true);
        expect(
            (rootRes.sanitized as unknown as Record<string, unknown>)[
                "polluted"
            ],
        ).toBeUndefined();

        const parsedMap = JSON.parse(
            '{"schemaVersion":"0.1","formId":"m","nodes":[{"kind":"field","id":"c","fieldType":"choice","options":{"source":"map","key":"/x","map":{"__proto__":[{"label":"a","value":"a"}]}}}]}',
        ) as unknown;
        const mapRes = validateSchemaInput(parsedMap);
        expect(
            mapRes.diagnostics.some((d) => d.code === "E_RESERVED_KEY"),
        ).toBe(true);
    });

    test("validates asset maxBytes/concurrency, choice, provider, root, and ui key types", () => {
        const res = validateSchemaInput({
            $schema: 123,
            schemaVersion: "0.1",
            formId: "types",
            load: {
                entitySourceId: "e",
                paramKey: "id",
                transformerId: "",
            },
            submission: {
                targetId: "t",
                transformerId: "",
                awaitAsync: "yes",
            },
            nodes: [
                {
                    kind: "field",
                    id: "f",
                    fieldType: "asset",
                    storeId: "s",
                    maxBytes: -1,
                    concurrency: 0,
                    ui: { showPreview: "yes" },
                },
                {
                    kind: "field",
                    id: "c",
                    fieldType: "multi-choice",
                    autoSelectSingle: "yes",
                    validateInOptions: 1,
                    selectedResolverId: "",
                    minSelected: -1,
                    maxSelected: 1.5,
                    options: {
                        source: "provider",
                        providerId: "p",
                        initialState: new Date(),
                    },
                },
                {
                    kind: "field",
                    id: "x",
                    fieldType: "x-custom",
                    customDate: new Date(),
                    ui: { bad: new Map() },
                },
            ],
        });
        const pointers = res.diagnostics.map((d) => d.location?.pointer);
        expect(pointers).toEqual(
            expect.arrayContaining([
                "/$schema",
                "/load/transformerId",
                "/submission/transformerId",
                "/submission/awaitAsync",
                "/nodes/0/maxBytes",
                "/nodes/0/concurrency",
                "/nodes/0/ui/showPreview",
                "/nodes/1/autoSelectSingle",
                "/nodes/1/validateInOptions",
                "/nodes/1/selectedResolverId",
                "/nodes/1/minSelected",
                "/nodes/1/maxSelected",
                "/nodes/1/options/initialState",
                "/nodes/2/customDate",
                "/nodes/2/ui",
            ]),
        );
    });

    test("strips newer-minor unknown keys inside expressions, locales, ui, and fallback", () => {
        const res = validateSchemaInput(
            {
                schemaVersion: "0.9",
                formId: "nm",
                locales: { en: { translations: {}, futureLocaleFlag: true } },
                nodes: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        conditions: {
                            visible: {
                                lang: "jsonlogic",
                                expr: true,
                                futureExprOpt: 1,
                            },
                        },
                        ui: {
                            variant: "input",
                            prefix: { default: "$", futureTextOpt: 2 },
                        },
                    },
                    {
                        kind: "field",
                        id: "b",
                        fieldType: "x-widget",
                        fallback: {
                            fieldType: "text",
                            futureFallbackOpt: 3,
                        },
                    },
                ],
            },
            { newerMinor: true },
        );
        expect(res.diagnostics.every((d) => d.code.startsWith("W_"))).toBe(
            true,
        );
        const out = res.sanitized as unknown as {
            locales: { en: Record<string, unknown> };
            nodes: Array<Record<string, unknown>>;
        };
        expect("futureLocaleFlag" in out.locales.en).toBe(false);
        const firstNode = out.nodes[0] ?? {};
        const secondNode = out.nodes[1] ?? {};
        const firstConditions = (firstNode["conditions"] ?? {}) as Record<
            string,
            Record<string, unknown>
        >;
        expect("futureExprOpt" in (firstConditions["visible"] ?? {})).toBe(
            false,
        );
        const firstUi = (firstNode["ui"] ?? {}) as Record<
            string,
            Record<string, unknown>
        >;
        expect("futureTextOpt" in (firstUi["prefix"] ?? {})).toBe(false);
        expect(
            "futureFallbackOpt" in
                ((secondNode["fallback"] ?? {}) as Record<string, unknown>),
        ).toBe(false);
    });

    test("handles deeply nested JSON values without stack overflow", () => {
        let deep: Record<string, unknown> = { leaf: 1 };
        for (let i = 0; i < 20_000; i++) {
            deep = { next: deep };
        }
        const res = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "deep",
            nodes: [{ kind: "field", id: "a", fieldType: "x-z", cfg: deep }],
        });
        expect(res.diagnostics).toEqual([]);

        const cyclic: Record<string, unknown> = {};
        cyclic["self"] = cyclic;
        const cycRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "cyc",
            nodes: [{ kind: "field", id: "a", fieldType: "x-z", cfg: cyclic }],
        });
        expect(cycRes.diagnostics.some((d) => d.code === "E_SCHEMA")).toBe(
            true,
        );
    });

    test("Zod regression: stateless repeated calls, locales with structure errors, x-camelCase, macros, fallback, and nested pointers", async () => {
        // 1. Stateless repeated calls on FormSchemaInputValidator & schemaInputValidator
        const r1 = FormSchemaInputValidator.safeParse({
            schemaVersion: "0.1",
            formId: "s1",
            title: { key: "k1", default: "Title 1" },
            nodes: [],
        });
        const r2 = FormSchemaInputValidator.safeParse({
            schemaVersion: "0.1",
            formId: "s2",
            locales: { en: { translations: { k1: "Unused in s2" } } },
            nodes: [],
        });
        expect(r1.success).toBe(true);
        expect(r2.success).toBe(true);
        const sRes = await schemaInputValidator["~standard"].validate({
            schemaVersion: "0.1",
            formId: "s3",
            nodes: [],
        });
        expect("value" in sRes).toBe(true);

        // 2. Locales validated even when structure has errors (17 §1)
        const bothRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "both",
            locales: { "bad_locale!": { translations: {} } },
            nodes: [{ kind: "field", id: "123bad", fieldType: "text" }],
        });
        expect(bothRes.diagnostics.some((d) => d.code === "E_INVALID_ID")).toBe(
            true,
        );
        expect(
            bothRes.diagnostics.some((d) => d.code === "E_INVALID_LOCALE"),
        ).toBe(true);

        // 3. Any x-* extension key (including camelCase) is allowed
        const xRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "x-camel",
            "x-fooBar": 1,
            nodes: [
                {
                    kind: "field",
                    id: "f",
                    fieldType: "text",
                    "x-myExt": true,
                },
            ],
        });
        expect(xRes.diagnostics).toEqual([]);

        // 4. Macro nodes (15 §2): require macro + id, pass arbitrary args untouched (even under newerMinor or arg named `kind`)
        const macroNode = {
            macro: "choice-with-other",
            id: "source",
            label: "How did you hear about us?",
            options: [{ label: "Search", value: "search" }],
            otherLabel: "Other",
            kind: "custom-arg",
        };
        const macroRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "macro-test",
            nodes: [macroNode],
        });
        expect(macroRes.diagnostics).toEqual([]);
        expect(macroRes.sanitized.nodes[0]).toEqual(macroNode);

        const macroNewerRes = validateSchemaInput(
            {
                schemaVersion: "0.2",
                formId: "macro-newer",
                nodes: [macroNode],
            },
            { newerMinor: true },
        );
        expect(macroNewerRes.diagnostics).toEqual([]);
        expect(macroNewerRes.sanitized.nodes[0]).toEqual(macroNode);

        const macroMissingId = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "macro-no-id",
            nodes: [{ macro: "address", country: "US" }],
        });
        expect(
            macroMissingId.diagnostics.some(
                (d) => d.location?.pointer === "/nodes/0/id",
            ),
        ).toBe(true);

        // 4b. Best-effort sanitized output is preserved recursively even when errors exist
        expect(bothRes.sanitized.formId).toBe("both");
        expect(bothRes.sanitized.schemaVersion).toBe("0.1");
        const protoNode = JSON.parse(
            '{"kind":"field","id":"ok","fieldType":"text","futureOpt":1,"__proto__":{"polluted":true}}',
        ) as Record<string, unknown>;
        const partialInput = {
            schemaVersion: "0.2",
            formId: "partial",
            nodes: [
                protoNode,
                { kind: "field", id: "1bad", fieldType: "text" },
            ],
        };
        const partialRes = validateSchemaInput(partialInput, {
            newerMinor: true,
        });
        expect(
            partialRes.diagnostics.some((d) => d.code === "E_INVALID_ID"),
        ).toBe(true);
        expect(partialRes.sanitized.nodes).not.toBe(partialInput.nodes);
        const firstSanitized = partialRes.sanitized
            .nodes[0] as unknown as Record<string, unknown>;
        expect("futureOpt" in firstSanitized).toBe(false);
        expect(
            Object.prototype.hasOwnProperty.call(firstSanitized, "__proto__"),
        ).toBe(false);

        // Nested __proto__ in ui and options.map are also stripped in best-effort sanitized output,
        // and invalid custom fields retain valid known properties.
        const uiProtoNode = JSON.parse(
            '{"kind":"field","id":"a","fieldType":"text","ui":{"variant":"input","__proto__":{"p":1}}}',
        ) as Record<string, unknown>;
        const mapProtoNode = JSON.parse(
            '{"kind":"field","id":"c","fieldType":"choice","options":{"source":"map","key":"/x","map":{"__proto__":[{"label":"a","value":"a"}],"ok":[{"label":"b","value":"b"}]}}}',
        ) as Record<string, unknown>;
        const nestedProtoRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "nested-proto",
            nodes: [
                uiProtoNode,
                mapProtoNode,
                {
                    kind: "field",
                    id: "1bad",
                    fieldType: "x-c",
                    label: "L",
                    cfg: 1,
                },
            ],
        });
        const sanUi = (
            nestedProtoRes.sanitized.nodes[0] as unknown as Record<
                string,
                unknown
            >
        )["ui"] as Record<string, unknown>;
        expect(Object.prototype.hasOwnProperty.call(sanUi, "__proto__")).toBe(
            false,
        );
        expect(sanUi["variant"]).toBe("input");
        const sanMap = (
            (
                nestedProtoRes.sanitized.nodes[1] as unknown as Record<
                    string,
                    unknown
                >
            )["options"] as Record<string, unknown>
        )["map"] as Record<string, unknown>;
        expect(Object.prototype.hasOwnProperty.call(sanMap, "__proto__")).toBe(
            false,
        );
        expect("ok" in sanMap).toBe(true);
        const sanCustom = nestedProtoRes.sanitized
            .nodes[2] as unknown as Record<string, unknown>;
        expect(sanCustom["label"]).toBe("L");
        expect(sanCustom["cfg"]).toBe(1);

        // Invalid fallback still strips nested __proto__ and newer-minor unknown keys
        const fbProtoRaw = JSON.parse(
            '{"fieldType":"text","minLength":-1,"futureFb":1,"ui":{"rows":2,"__proto__":{"p":1}}}',
        ) as Record<string, unknown>;
        const fbProtoRes = validateSchemaInput(
            {
                schemaVersion: "0.2",
                formId: "fb-proto",
                nodes: [
                    {
                        kind: "field",
                        id: "w",
                        fieldType: "x-w",
                        fallback: fbProtoRaw,
                    },
                ],
            },
            { newerMinor: true },
        );
        const sanFb = (
            fbProtoRes.sanitized.nodes[0] as unknown as Record<string, unknown>
        )["fallback"] as Record<string, unknown>;
        expect("futureFb" in sanFb).toBe(false);
        const sanFbUi = sanFb["ui"] as Record<string, unknown>;
        expect(Object.prototype.hasOwnProperty.call(sanFbUi, "__proto__")).toBe(
            false,
        );
        expect(sanFbUi).not.toBe(fbProtoRaw["ui"]);

        // Invalid custom-field fallbacks must still fail with E_FALLBACK_TARGET in runSchemaPipeline
        for (const badFallback of [
            { fieldType: "text", bogus: 1 },
            { fieldType: "text", maxLenght: 5 },
            {
                fieldType: "choice",
                options: { source: "map", key: "/x", map: { a: "notarray" } },
            },
            {
                fieldType: "choice",
                options: [{ label: "A", value: "a", zz: 1 }],
            },
            {
                fieldType: "date-time",
                min: { lang: "json-logic", expr: new Date(0) },
            },
            {
                fieldType: "choice",
                options: [
                    { label: "A", value: "a", meta: new Map([["k", 1]]) },
                ],
            },
            {
                fieldType: "text",
                ui: { zz: new Date(0) },
            },
            {
                fieldType: "choice",
                onSelect: [{ target: "/x", action: "set", value: new Date(0) }],
            },
        ]) {
            const pipeRes = await runSchemaPipeline({
                schemaVersion: "1.0",
                formId: "bad-fb-pipe",
                nodes: [
                    {
                        kind: "field",
                        id: "w",
                        fieldType: "x-w",
                        fallback: badFallback,
                    },
                ],
            });
            expect(pipeRes.ok).toBe(false);
            expect(
                pipeRes.diagnostics.some(
                    (d) =>
                        d.code === "E_FALLBACK_TARGET" || d.code === "E_SCHEMA",
                ),
            ).toBe(true);
        }

        // Reserved keys nested inside JSON-valued fallback slots (meta, expr, x-*) must fail with E_RESERVED_KEY
        for (const reservedFallback of [
            {
                fieldType: "date-time",
                min: { lang: "json-logic", expr: { constructor: [1] } },
            },
            {
                fieldType: "choice",
                options: [
                    {
                        label: "A",
                        value: "a",
                        meta: JSON.parse('{"__proto__":{"p":1},"k":2}'),
                    },
                ],
            },
            {
                fieldType: "text",
                "x-a": JSON.parse('{"__proto__":1}'),
            },
        ]) {
            const resPipe = await runSchemaPipeline({
                schemaVersion: "1.0",
                formId: "reserved-fb-pipe",
                nodes: [
                    {
                        kind: "field",
                        id: "w",
                        fieldType: "x-w",
                        fallback: reservedFallback,
                    },
                ],
            });
            expect(resPipe.ok).toBe(false);
            expect(
                resPipe.diagnostics.some((d) => d.code === "E_RESERVED_KEY"),
            ).toBe(true);
        }

        // Locale bundle with unknown property still validates its translations and avoids false W_MISSING_TRANSLATION
        const badBundleRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "bad-bundle",
            title: { key: "k", default: "Hello" },
            locales: {
                en: { zz: 1, translations: { k: "{bad", q: 3 } },
                "en-US": { translations: {} },
            },
            nodes: [],
        });
        expect(
            badBundleRes.diagnostics.some(
                (d) => d.code === "E_UNKNOWN_PROPERTY",
            ),
        ).toBe(true);
        expect(
            badBundleRes.diagnostics.some(
                (d) => d.code === "E_INVALID_MESSAGE",
            ),
        ).toBe(true);
        expect(
            badBundleRes.diagnostics.some(
                (d) => d.code === "W_MISSING_TRANSLATION",
            ),
        ).toBe(false);

        // 5. Built-in field with fallback passes input validation so validate-core emits E_FALLBACK_TARGET
        const fbInput = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "builtin-fb",
            nodes: [
                {
                    kind: "field",
                    id: "f",
                    fieldType: "text",
                    fallback: { fieldType: "text" },
                },
            ],
        });
        expect(fbInput.diagnostics).toEqual([]);
        const fbCore = await validateSchemaCore(
            fbInput.sanitized as unknown as Parameters<
                typeof validateSchemaCore
            >[0],
        );
        expect(fbCore.some((d) => d.code === "E_FALLBACK_TARGET")).toBe(true);

        // 6. map.key & date-time.min preserve nested diagnostic codes & pointers
        const nestedRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "nested-ptrs",
            nodes: [
                {
                    kind: "field",
                    id: "c",
                    fieldType: "choice",
                    options: {
                        source: "map",
                        key: { lang: "json-logic", expr: true, badKey: 1 },
                        map: {},
                    },
                },
                {
                    kind: "field",
                    id: "d",
                    fieldType: "date-time",
                    min: { lang: "json-logic", expr: true, extraMin: 2 },
                },
            ],
        });
        expect(nestedRes.diagnostics).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    code: "E_UNKNOWN_PROPERTY",
                    location: { pointer: "/nodes/0/options/key/badKey" },
                }),
                expect.objectContaining({
                    code: "E_UNKNOWN_PROPERTY",
                    location: { pointer: "/nodes/1/min/extraMin" },
                }),
            ]),
        );

        // 7. Text param with non-string lang is treated as literal JSON, not Expression
        const paramRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "param-lit",
            title: {
                default: "Hi {x}",
                params: { x: { lang: 5, expr: 1 } },
            },
            nodes: [],
        });
        expect(paramRes.diagnostics).toEqual([]);

        // 8. Shared object reports newer-minor warnings at every occurrence
        const sharedUi = { variant: "input", futureOpt: 1 };
        const sharedRes = validateSchemaInput(
            {
                schemaVersion: "0.2",
                formId: "shared-ui",
                nodes: [
                    { kind: "field", id: "a", fieldType: "text", ui: sharedUi },
                    { kind: "field", id: "b", fieldType: "text", ui: sharedUi },
                ],
            },
            { newerMinor: true },
        );
        expect(sharedRes.diagnostics.map((d) => d.location?.pointer)).toEqual(
            expect.arrayContaining([
                "/nodes/0/ui/futureOpt",
                "/nodes/1/ui/futureOpt",
            ]),
        );

        // 9. E_PLUGIN_MISSING carries detail { plugin: "icu", import: "@formgraph/engine/plugins/icu" }
        const icuRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "icu-detail",
            title: "{count, plural, one {# item} other {# items}}",
            nodes: [],
        });
        expect(icuRes.diagnostics).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    code: "E_PLUGIN_MISSING",
                    detail: {
                        plugin: "icu",
                        import: "@formgraph/engine/plugins/icu",
                    },
                }),
            ]),
        );

        // 10. Cyclic node graph & throwing getter are handled without crashing
        const cyclicGroup: Record<string, unknown> = {
            kind: "group",
            id: "g",
            nodes: [],
        };
        (cyclicGroup["nodes"] as unknown[]).push(cyclicGroup);
        const cycNodeRes = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "cyc-node",
            nodes: [cyclicGroup],
        });
        expect(cycNodeRes.diagnostics.some((d) => d.code === "E_SCHEMA")).toBe(
            true,
        );
        const cycCore = await validateSchemaCore({
            schemaVersion: "0.1",
            formId: "cyc-core",
            nodes: [cyclicGroup],
        } as unknown as Parameters<typeof validateSchemaCore>[0]);
        expect(Array.isArray(cycCore)).toBe(true);

        const throwingInput = {
            schemaVersion: "0.1",
            formId: "throw",
            get nodes() {
                throw new Error("boom");
            },
        };
        const throwRes = validateSchemaInput(throwingInput);
        expect(throwRes.diagnostics.some((d) => d.code === "E_SCHEMA")).toBe(
            true,
        );

        // 11. Direct validateSchemaInput / Standard Schema handle revoked Proxy without throwing
        const { proxy: revokedRoot, revoke: revokeRoot } = Proxy.revocable(
            {},
            {},
        );
        revokeRoot();
        const revokedDirect = validateSchemaInput(revokedRoot);
        expect(
            revokedDirect.diagnostics.some((d) => d.code === "E_SCHEMA"),
        ).toBe(true);
        const revokedNested = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "revoked-meta",
            nodes: revokedRoot,
            meta: revokedRoot,
            policies: revokedRoot,
            title: revokedRoot,
        });
        expect(
            revokedNested.diagnostics.some((d) => d.code === "E_SCHEMA"),
        ).toBe(true);

        // 12. Custom-field fallback tracks fallback.options translation keys, strips newer-minor keys (incl. onSelect[].when), and emits W_UNKNOWN_UI_PROPERTY on unknown fallback.ui keys
        const fbOptPipe = await runSchemaPipeline({
            schemaVersion: "1.1",
            formId: "fb-opt-minor",
            locales: { en: { translations: { "opt.a": "Option A" } } },
            nodes: [
                {
                    kind: "field",
                    id: "f",
                    fieldType: "x-custom",
                    fallback: {
                        fieldType: "choice",
                        options: [
                            {
                                label: { key: "opt.a", default: "A" },
                                value: "a",
                                futureOptKey: 1,
                            },
                        ],
                        onSelect: [
                            {
                                target: "/f",
                                action: "clear",
                                when: {
                                    lang: "json-logic",
                                    expr: true,
                                    futureWhenKey: 1,
                                },
                            },
                        ],
                        ui: { variant: "select", unknownUiProp: 1 },
                    },
                },
            ],
        });
        expect(fbOptPipe.ok).toBe(true);
        expect(
            fbOptPipe.diagnostics.some(
                (d) => d.code === "W_UNUSED_TRANSLATION",
            ),
        ).toBe(false);
        expect(
            fbOptPipe.diagnostics.some(
                (d) => d.code === "W_UNKNOWN_UI_PROPERTY",
            ),
        ).toBe(true);
        if (fbOptPipe.ok) {
            const fbField = fbOptPipe.schema.nodes[0] as unknown as {
                fallback: {
                    options: { items: Array<Record<string, unknown>> };
                    onSelect: Array<{ when: Record<string, unknown> }>;
                };
            };
            expect(
                "futureOptKey" in (fbField.fallback.options.items[0] ?? {}),
            ).toBe(false);
            expect(
                "futureWhenKey" in (fbField.fallback.onSelect[0]?.when ?? {}),
            ).toBe(false);
        }

        // 13. Nested x-* extensions compile cleanly on FormSchema types
        const extensibleSchema: import("./types").FormSchema = {
            schemaVersion: "0.1",
            formId: "ext-types",
            "x-root": true,
            nodes: [
                {
                    kind: "field",
                    id: "f",
                    fieldType: "text",
                    label: { default: "A", "x-note": "hi" },
                    conditions: { visible: true, "x-flag": 1 },
                    layout: { order: 1, "x-grid": "wide" },
                },
                {
                    kind: "content",
                    id: "c",
                    ui: { variant: "text", "x-banner": true },
                },
                {
                    kind: "dynamic-group",
                    id: "dg",
                    discriminator: "/f",
                    schemaSourceId: "src",
                    ui: { variant: "card", "x-style": "flat" },
                },
            ],
        };
        expect(extensibleSchema.formId).toBe("ext-types");

        // 14. Strict CSP/no-eval fallback: validation succeeds even when `new Function` throws EvalError
        const OrigFunction = globalThis.Function;
        const BlockedFunction = new Proxy(OrigFunction, {
            construct() {
                throw new EvalError("CSP blocks new Function");
            },
            apply() {
                throw new EvalError("CSP blocks Function()");
            },
        });
        globalThis.Function = BlockedFunction;
        try {
            const cspInput = validateSchemaInput({
                schemaVersion: "0.1",
                formId: "csp-test",
                nodes: [
                    {
                        kind: "field",
                        id: "w",
                        fieldType: "x-widget",
                        fallback: {
                            fieldType: "text",
                            minLength: 1,
                            ui: { variant: "input" },
                        },
                    },
                ],
            });
            expect(cspInput.diagnostics).toEqual([]);
            const cspCore = await validateSchemaCore(
                cspInput.sanitized as unknown as Parameters<
                    typeof validateSchemaCore
                >[0],
            );
            expect(cspCore.every((d) => d.code.startsWith("W_"))).toBe(true);
        } finally {
            globalThis.Function = OrigFunction;
        }
    });

    test("preserves x-* in direct Zod schemas, validates retained x-*/unknown UI as JSON, checks text syntax independently, and preserves custom field config/UI", async () => {
        const { LocalizableStringSchema } = await import("./schemas.js");

        // 1. Direct Zod parse preserves x-* and rejects ordinary unknown keys
        const parsedText = LocalizableStringSchema.parse({
            default: "A",
            "x-color": "red",
        });
        expect(parsedText["x-color"]).toBe("red");
        expect(
            LocalizableStringSchema.safeParse({ default: "A", bogus: 1 })
                .success,
        ).toBe(false);

        // 2. Retained x-* and unknown UI values reject non-JSON values in validateSchemaInput
        const badExt = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "bad-ext",
            "x-extra": new Date(0),
            nodes: [
                {
                    kind: "field",
                    id: "t",
                    fieldType: "text",
                    ui: { unknownUi: new Date(0) },
                },
            ],
        });
        const schemaPointers = badExt.diagnostics
            .filter((d) => d.code === "E_SCHEMA")
            .map((d) => d.location?.pointer);
        expect(schemaPointers).toEqual(["/x-extra", "/nodes/0/ui/unknownUi"]);

        // No duplicate E_UNKNOWN_PROPERTY diagnostics
        const dupUnknown = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "dup-unknown",
            bogusRoot: 1,
            nodes: [],
        });
        expect(
            dupUnknown.diagnostics.filter(
                (d) => d.code === "E_UNKNOWN_PROPERTY",
            ),
        ).toHaveLength(1);

        // Fallback text syntax (ui.prefix) still validated end-to-end
        const badFbPrefix = await runSchemaPipeline({
            schemaVersion: "1.0",
            formId: "fb-prefix",
            nodes: [
                {
                    kind: "field",
                    id: "m",
                    fieldType: "x-money",
                    fallback: {
                        fieldType: "text",
                        ui: { prefix: "{unclosed" },
                    },
                },
            ],
        });
        expect(badFbPrefix.ok).toBe(false);
        expect(
            badFbPrefix.diagnostics.some(
                (d) =>
                    d.code === "E_FALLBACK_TARGET" &&
                    d.location?.pointer === "/nodes/0/fallback/ui/prefix",
            ),
        ).toBe(true);

        // 3. Malformed params does not suppress E_INVALID_MESSAGE or cause false W_UNUSED_TRANSLATION
        const badParamsText = validateSchemaInput({
            schemaVersion: "0.1",
            formId: "text-indep",
            title: { key: "greeting", default: "{bad", params: 5 },
            locales: { en: { translations: { greeting: "Hello" } } },
            nodes: [],
        });
        expect(
            badParamsText.diagnostics.some(
                (d) => d.code === "E_INVALID_MESSAGE",
            ),
        ).toBe(true);
        expect(
            badParamsText.diagnostics.some(
                (d) => d.code === "W_UNUSED_TRANSLATION",
            ),
        ).toBe(false);

        // 4. Custom fields preserve min, max, cascade, onSelect, and ui keys without built-in semantics
        for (const newerMinor of [false, true]) {
            const customRes = validateSchemaInput(
                {
                    schemaVersion: newerMinor ? "0.2" : "0.1",
                    formId: "custom-cfg",
                    nodes: [
                        {
                            kind: "field",
                            id: "price",
                            fieldType: "x-money",
                            min: { amount: 1 },
                            max: { amount: 100 },
                            cascade: { customCascade: true },
                            onSelect: [{ customAction: "track" }],
                            ui: {
                                prefix: 123,
                                suffix: { symbol: "USD" },
                                addLabel: false,
                                emptyText: [1, 2],
                            },
                        },
                    ],
                },
                { newerMinor },
            );
            expect(customRes.diagnostics).toEqual([]);
            const node = customRes.sanitized.nodes[0] as unknown as Record<
                string,
                unknown
            >;
            expect(node["min"]).toEqual({ amount: 1 });
            expect(node["max"]).toEqual({ amount: 100 });
            expect(node["cascade"]).toEqual({ customCascade: true });
            expect(node["onSelect"]).toEqual([{ customAction: "track" }]);
            expect(node["ui"]).toEqual({
                prefix: 123,
                suffix: { symbol: "USD" },
                addLabel: false,
                emptyText: [1, 2],
            });
        }

        // 5. FieldFallbackSchema / InputFieldFallbackSchema preserve x-* keys and reject unknown keys
        for (const schema of [FieldFallbackSchema, InputFieldFallbackSchema]) {
            const parsedFb = schema.safeParse({
                fieldType: "text",
                "x-fb": { ok: true },
            });
            expect(parsedFb.success).toBe(true);
            if (parsedFb.success) {
                expect(parsedFb.data["x-fb"]).toEqual({ ok: true });
            }
            const badFb = schema.safeParse({
                fieldType: "text",
                unknownKey: 1,
            });
            expect(badFb.success).toBe(false);
        }

        // 6. Boolean fallback with newerMinor: true preserves non-text ui.prefix without stripping
        const boolFbRes = validateSchemaInput(
            {
                schemaVersion: "0.2",
                formId: "bool-fb",
                nodes: [
                    {
                        kind: "field",
                        id: "flag",
                        fieldType: "x-toggle",
                        fallback: {
                            fieldType: "boolean",
                            ui: { prefix: { symbol: "USD" } },
                        },
                    },
                ],
            },
            { newerMinor: true },
        );
        const boolFbNode = boolFbRes.sanitized.nodes[0] as unknown as Record<
            string,
            unknown
        >;
        expect(
            (
                (boolFbNode["fallback"] as Record<string, unknown>)[
                    "ui"
                ] as Record<string, unknown>
            )["prefix"],
        ).toEqual({ symbol: "USD" });
    });

    test("accepts layout.tracks (int >= 1), arbitrary span/start >= 1, and span 'full'", () => {
        const valid = validateSchemaInput({
            schemaVersion: "1.0",
            formId: "custom-tracks",
            layout: { tracks: 24, columns: { xs: 1, md: 4 } },
            nodes: [
                {
                    kind: "field",
                    id: "wide",
                    fieldType: "text",
                    layout: { span: "full" },
                },
                {
                    kind: "field",
                    id: "dense",
                    fieldType: "text",
                    layout: {
                        span: { xs: "full", md: 18 },
                        start: { md: 7 },
                    },
                },
                {
                    kind: "group",
                    id: "schedule",
                    layout: { tracks: 5, columns: 5, span: "full" },
                    nodes: [],
                },
            ],
        });
        expect(valid.diagnostics).toEqual([]);

        const invalid = validateSchemaInput({
            schemaVersion: "1.0",
            formId: "bad-tracks",
            layout: { tracks: 0 },
            nodes: [
                {
                    kind: "field",
                    id: "badSpan",
                    fieldType: "text",
                    layout: { span: 0, start: 0 },
                },
                {
                    kind: "group",
                    id: "floatTracks",
                    layout: { tracks: 2.5 },
                    nodes: [],
                },
            ],
        });
        expect(
            invalid.diagnostics.some(
                (d) => d.location?.pointer === "/layout/tracks",
            ),
        ).toBe(true);
        expect(
            invalid.diagnostics.some(
                (d) => d.location?.pointer === "/nodes/0/layout/span",
            ),
        ).toBe(true);
        expect(
            invalid.diagnostics.some(
                (d) => d.location?.pointer === "/nodes/0/layout/start",
            ),
        ).toBe(true);
        expect(
            invalid.diagnostics.some(
                (d) => d.location?.pointer === "/nodes/1/layout/tracks",
            ),
        ).toBe(true);
    });
});
