import { describe, expect, test } from "vitest";

import { normalizeContract } from "./normalize";
import type { FormContractInput } from "./types";
import {
    contractInputSchema,
    validateContractCore,
    validateContractInput,
} from "./validate";

describe("validate & normalize", () => {
    test("validates ids, reserved keys, and unknown properties", () => {
        const { diagnostics } = validateContractInput({
            schemaVersion: "0.1",
            formId: "demo",
            unknownRoot: 123,
            "x-custom": true,
            structure: [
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
        const { sanitized, diagnostics } = validateContractInput(
            {
                schemaVersion: "0.2",
                formId: "future",
                futureFeature: "enabled",
                structure: [],
            },
            { newerMinor: true },
        );

        expect(diagnostics.map((d) => d.code)).toEqual([
            "W_UNKNOWN_PROPERTY_NEWER_MINOR",
        ]);
        expect("futureFeature" in sanitized).toBe(false);
    });

    test("rejects content node as array item and non-visible conditions on content", () => {
        const { diagnostics } = validateContractInput({
            schemaVersion: "0.1",
            formId: "content-checks",
            structure: [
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
        const input: FormContractInput = {
            schemaVersion: "0.1",
            formId: "norm",
            title: "Order Form",
            locales: {
                "de-de": { translations: {} },
            },
            structure: [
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

        const { contract, pointers } = normalizeContract(input);
        expect(contract.title).toEqual({ default: "Order Form" });
        expect(contract.locales).toHaveProperty("de-DE");
        const field = contract.structure[0];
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
        expect(pointers.get("/structure/0/options/items/0")).toBe(
            "/structure/0/options/0",
        );
    });

    test("contractInputSchema conforms to Standard Schema v1", () => {
        const okRes = contractInputSchema["~standard"].validate({
            schemaVersion: "0.1",
            formId: "std",
            structure: [{ kind: "field", id: "name", fieldType: "text" }],
        });
        expect("value" in okRes).toBe(true);

        const failRes = contractInputSchema["~standard"].validate({
            schemaVersion: "0.1",
            formId: "",
            structure: "not-an-array",
        });
        expect("issues" in failRes).toBe(true);
    });

    test("validateContractCore checks allow lists, custom field types, fallbacks, and severities", async () => {
        const { contract, pointers } = normalizeContract({
            schemaVersion: "0.1",
            formId: "core-checks",
            structure: [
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
                } as unknown as FormContractInput["structure"][number],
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

        const diagnostics = await validateContractCore(contract, {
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
        const { diagnostics } = validateContractInput({
            schemaVersion: "0.1",
            formId: "bad-types",
            localeSourceId: 7,
            "x-date": new Date(),
            structure: [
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
                    step: 3,
                    children: [],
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
        const { sanitized, diagnostics } = validateContractInput(
            {
                schemaVersion: "0.2",
                formId: "nested-minor",
                structure: [
                    {
                        kind: "field",
                        id: "f",
                        fieldType: "text",
                        layout: { span: { md: 6, futureBp: 4 } },
                        conditions: { visible: true, futureCond: true },
                        validations: [{ type: "required", futureRule: 1 }],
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
        const f = sanitized.structure[0] as unknown as Record<string, unknown>;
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
    });

    test("prevents prototype pollution via __proto__ on root and options.map", () => {
        const parsedRoot = JSON.parse(
            '{"schemaVersion":"0.1","formId":"p","structure":[],"__proto__":{"polluted":true}}',
        ) as unknown;
        const rootRes = validateContractInput(parsedRoot);
        expect(
            rootRes.diagnostics.some((d) => d.code === "E_RESERVED_KEY"),
        ).toBe(true);
        expect(
            (rootRes.sanitized as unknown as Record<string, unknown>)[
                "polluted"
            ],
        ).toBeUndefined();

        const parsedMap = JSON.parse(
            '{"schemaVersion":"0.1","formId":"m","structure":[{"kind":"field","id":"c","fieldType":"choice","options":{"source":"map","key":"/x","map":{"__proto__":[{"label":"a","value":"a"}]}}}]}',
        ) as unknown;
        const mapRes = validateContractInput(parsedMap);
        expect(
            mapRes.diagnostics.some((d) => d.code === "E_RESERVED_KEY"),
        ).toBe(true);
    });

    test("validates asset maxBytes/concurrency, choice, provider, root, and ui key types", () => {
        const res = validateContractInput({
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
            structure: [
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
                    resolveSelectedSourceId: "",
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
                "/structure/0/maxBytes",
                "/structure/0/concurrency",
                "/structure/0/ui/showPreview",
                "/structure/1/autoSelectSingle",
                "/structure/1/validateInOptions",
                "/structure/1/resolveSelectedSourceId",
                "/structure/1/minSelected",
                "/structure/1/maxSelected",
                "/structure/1/options/initialState",
                "/structure/2/customDate",
                "/structure/2/ui",
            ]),
        );
    });

    test("strips newer-minor unknown keys inside expressions, locales, ui, and fallback", () => {
        const res = validateContractInput(
            {
                schemaVersion: "0.9",
                formId: "nm",
                locales: { en: { translations: {}, futureLocaleFlag: true } },
                structure: [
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
            structure: Array<Record<string, unknown>>;
        };
        expect("futureLocaleFlag" in out.locales.en).toBe(false);
        const firstNode = out.structure[0] ?? {};
        const secondNode = out.structure[1] ?? {};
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
        const res = validateContractInput({
            schemaVersion: "0.1",
            formId: "deep",
            structure: [
                { kind: "field", id: "a", fieldType: "x-z", cfg: deep },
            ],
        });
        expect(res.diagnostics).toEqual([]);

        const cyclic: Record<string, unknown> = {};
        cyclic["self"] = cyclic;
        const cycRes = validateContractInput({
            schemaVersion: "0.1",
            formId: "cyc",
            structure: [
                { kind: "field", id: "a", fieldType: "x-z", cfg: cyclic },
            ],
        });
        expect(cycRes.diagnostics.some((d) => d.code === "E_SCHEMA")).toBe(
            true,
        );
    });
});
