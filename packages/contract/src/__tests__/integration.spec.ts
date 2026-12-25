import { describe, expect, test } from "vitest";

import {
    runContractPipeline,
    utf8ByteLength,
    type FormContractInput,
    type StandardSchemaV1,
} from "../index";

describe("contract load pipeline (steps 1-4 & 6)", () => {
    test("loads and normalizes a realistic multi-section order contract", async () => {
        const orderContract = {
            schemaVersion: "0.1",
            formId: "order-form",
            title: { key: "order.title", default: "Order {id}" },
            locales: {
                en: { translations: { "order.title": "Order {id}" } },
                "de-de": { translations: { "order.title": "Bestellung {id}" } },
            },
            policies: { whenHidden: "keep", whenDisabled: "exclude" },
            structure: [
                {
                    kind: "content",
                    id: "intro",
                    label: "Customer Details",
                    ui: { variant: "heading", level: 2 },
                },
                {
                    kind: "group",
                    id: "customer",
                    dataScope: true,
                    children: [
                        {
                            kind: "field",
                            id: "email",
                            fieldType: "text",
                            label: "Email",
                            validations: [
                                { type: "required" },
                                { type: "email" },
                            ],
                        },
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
                },
                {
                    kind: "array",
                    id: "items",
                    minItems: 1,
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "sku", fieldType: "text" },
                            {
                                kind: "field",
                                id: "qty",
                                fieldType: "number",
                                min: 1,
                            },
                        ],
                    },
                },
            ],
        };

        const res = await runContractPipeline(JSON.stringify(orderContract));
        expect(res.ok).toBe(true);
        if (res.ok) {
            expect(res.diagnostics).toEqual([]);
            expect(res.contract.formId).toBe("order-form");
            expect(res.contract.locales).toHaveProperty("de-DE");
            const group = res.contract.structure[1];
            expect(group?.kind).toBe("group");
        }
    });

    test("enforces contractBytes, jsonDepth, and nodes limits in detect", async () => {
        const bigStr = JSON.stringify({
            schemaVersion: "0.1",
            formId: "big",
            structure: [],
        });
        const byteRes = await runContractPipeline(bigStr, {
            limits: { contractBytes: 10 },
        });
        expect(byteRes.ok).toBe(false);
        expect(byteRes.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");
        expect(byteRes.diagnostics[0]?.phase).toBe("detect");

        const nodeRes = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "many",
                structure: [
                    { kind: "field", id: "a", fieldType: "text" },
                    { kind: "field", id: "b", fieldType: "text" },
                ],
            },
            { limits: { nodes: 1 } },
        );
        expect(nodeRes.ok).toBe(false);
        expect(nodeRes.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");
    });

    test("rejects unsupported major schemaVersion", async () => {
        const res = await runContractPipeline({
            schemaVersion: "2.0",
            formId: "future",
            structure: [],
        });
        expect(res.ok).toBe(false);
        expect(res.diagnostics[0]?.code).toBe("E_UNSUPPORTED_VERSION");
    });

    test("validates custom x- field type config via Standard Schema in validate-core", async () => {
        const sigConfigSchema: StandardSchemaV1 = {
            "~standard": {
                version: 1,
                vendor: "test",
                validate(value) {
                    const obj = value as Record<string, unknown>;
                    if (
                        typeof obj["minStrokes"] === "number" &&
                        obj["minStrokes"] >= 1
                    ) {
                        return { value };
                    }
                    return {
                        issues: [
                            {
                                message: "minStrokes must be >= 1",
                                path: ["minStrokes"],
                            },
                        ],
                    };
                },
            },
        };

        const bad = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "sig-test",
                structure: [
                    {
                        kind: "field",
                        id: "sig",
                        fieldType: "x-signature",
                        minStrokes: 0,
                    },
                ],
            },
            {
                registry: {
                    fieldTypes: new Map([
                        ["x-signature", { config: sigConfigSchema }],
                    ]),
                },
            },
        );
        expect(bad.ok).toBe(false);
        expect(bad.diagnostics[0]?.code).toBe("E_FIELD_CONFIG");
        expect(bad.diagnostics[0]?.location?.pointer).toBe(
            "/structure/0/minStrokes",
        );
    });

    test("escalates strict warnings when strict: true", async () => {
        const contract = {
            schemaVersion: "0.1",
            formId: "strict-test",
            structure: [
                {
                    kind: "field",
                    id: "f",
                    fieldType: "text",
                    ui: { unknownUiKey: 1 },
                },
            ],
        };

        const loose = await runContractPipeline(contract, { strict: false });
        expect(loose.ok).toBe(true);
        expect(loose.diagnostics[0]?.code).toBe("W_UNKNOWN_UI_PROPERTY");

        const strict = await runContractPipeline(contract, { strict: true });
        expect(strict.ok).toBe(false);
        expect(strict.diagnostics[0]?.code).toBe("W_UNKNOWN_UI_PROPERTY");
    });

    test("flags ICU syntax with E_PLUGIN_MISSING when no custom textFormat is provided", async () => {
        const res = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "icu-check",
            title: "{count, plural, one {# item} other {# items}}",
            structure: [],
        });
        expect(res.ok).toBe(false);
        expect(res.diagnostics[0]?.code).toBe("E_PLUGIN_MISSING");
    });

    test("enforces allow.evaluators on root title.params without false-matching plain meta", async () => {
        const blockedTitle = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "title-allow",
                title: {
                    default: "Hi {x}",
                    params: { x: { lang: "evil", expr: 1 } },
                },
                structure: [],
            },
            { allow: { evaluators: ["json-logic"] } },
        );
        expect(blockedTitle.ok).toBe(false);
        expect(blockedTitle.diagnostics[0]?.code).toBe("E_NOT_ALLOWED");

        const plainMeta = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "plain-meta",
            structure: [
                {
                    kind: "field",
                    id: "c",
                    fieldType: "choice",
                    options: [
                        {
                            label: "A",
                            value: "a",
                            meta: { lang: "en", expr: "not-an-expression" },
                        },
                    ],
                },
            ],
        });
        expect(plainMeta.ok).toBe(true);
    });

    test("validates fallback target config and resolves nested pointers on bare options", async () => {
        const badFb = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "bad-fb",
            structure: [
                {
                    kind: "field",
                    id: "sig",
                    fieldType: "x-signature",
                    fallback: {
                        fieldType: "text",
                        minLength: "bad",
                        readOnly: "no",
                        ui: { variant: "nope", bogus: 1 },
                    },
                },
            ],
        });
        expect(badFb.ok).toBe(false);
        expect(
            badFb.diagnostics.filter((d) => d.code === "E_FALLBACK_TARGET")
                .length,
        ).toBeGreaterThanOrEqual(3);
        expect(
            badFb.diagnostics.some((d) => d.code === "W_UNKNOWN_UI_PROPERTY"),
        ).toBe(true);

        const badOptExpr = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "opt-ptr",
            structure: [
                {
                    kind: "field",
                    id: "c",
                    fieldType: "choice",
                    options: [
                        {
                            value: "a",
                            label: {
                                default: "Hi {x}",
                                params: { x: { lang: "zz", expr: 1 } },
                            },
                        },
                    ],
                },
            ],
        });
        expect(badOptExpr.ok).toBe(false);
        expect(badOptExpr.diagnostics[0]?.location?.pointer).toBe(
            "/structure/0/options/0/label/params/x/lang",
        );
    });

    test("custom contractSchema cannot bypass reserved-key or structure checks", async () => {
        const passThrough: StandardSchemaV1<unknown> = {
            "~standard": {
                version: 1,
                vendor: "test",
                validate(value) {
                    return { value };
                },
            },
        };

        const noStruct = await runContractPipeline(
            { schemaVersion: "0.1", formId: "x" },
            { contractSchema: passThrough as StandardSchemaV1<never> },
        );
        expect(noStruct.ok).toBe(false);
        expect(noStruct.diagnostics[0]?.code).toBe("E_SCHEMA");

        const protoId = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "x",
                structure: [
                    { kind: "field", id: "__proto__", fieldType: "text" },
                ],
            },
            { contractSchema: passThrough as StandardSchemaV1<never> },
        );
        expect(protoId.ok).toBe(false);
        expect(protoId.diagnostics[0]?.code).toBe("E_RESERVED_KEY");
    });

    test("reports throwing migration as E_MIGRATION instead of rejecting", async () => {
        const res = await runContractPipeline(
            { schemaVersion: "0.1", formId: "x", structure: [] },
            {
                currentVersion: "1.0",
                registry: {
                    migrations: [
                        {
                            from: 0,
                            to: 1,
                            migrate() {
                                throw new Error("boom");
                            },
                        },
                    ],
                },
            },
        );
        expect(res.ok).toBe(false);
        expect(res.diagnostics[0]?.code).toBe("E_MIGRATION");
    });

    test("enforces contractBytes limit on pre-parsed object inputs", async () => {
        const res = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "big",
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        defaultValue: "x".repeat(500),
                    },
                ],
            },
            { limits: { contractBytes: 120 } },
        );
        expect(res.ok).toBe(false);
        expect(res.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");
    });

    test("enforces evaluator allow list in Json|Expression slots and fallback, while ignoring 3-key literals", async () => {
        const res = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "evals",
                title: {
                    default: "Hello {meta}",
                    params: {
                        // 3 keys: literal JSON object, not an Expression (05 §1)
                        meta: { lang: "banned", expr: "1", note: "literal" },
                    },
                },
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        defaultValue: { lang: "banned", expr: "1" },
                        validations: [
                            {
                                type: "minLength",
                                value: { lang: "banned", expr: "2" },
                            },
                        ],
                        effects: [
                            {
                                on: "change",
                                target: "/a",
                                action: "set",
                                value: { lang: "banned", expr: "3" },
                            },
                        ],
                    },
                    {
                        kind: "array",
                        id: "arr",
                        newItem: { lang: "banned", expr: "4" },
                        item: { kind: "field", id: "x", fieldType: "text" },
                    },
                    {
                        kind: "field",
                        id: "custom",
                        fieldType: "x-picker",
                        fallback: {
                            fieldType: "choice",
                            options: [{ label: "One", value: "1" }],
                            onSelect: [
                                {
                                    on: "change",
                                    target: "/a",
                                    action: "set",
                                    value: { lang: "banned", expr: "5" },
                                },
                            ],
                        },
                    },
                ],
            },
            { allow: { evaluators: ["jsonlogic"] } },
        );
        expect(res.ok).toBe(false);
        const notAllowedPointers = res.diagnostics
            .filter((d) => d.code === "E_NOT_ALLOWED")
            .map((d) => d.location?.pointer);
        expect(notAllowedPointers).toEqual([
            "/structure/0/defaultValue/lang",
            "/structure/0/validations/0/value/lang",
            "/structure/0/effects/0/value/lang",
            "/structure/1/newItem/lang",
            "/structure/2/fallback/onSelect/0/value/lang",
        ]);
    });

    test("normalizes fallback options/ui and forwards textFormat to fallback validation", async () => {
        const res = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "fb",
                structure: [
                    {
                        kind: "field",
                        id: "c",
                        fieldType: "x-rating",
                        fallback: {
                            fieldType: "choice",
                            options: [{ label: "A", value: "a" }],
                        },
                    },
                    {
                        kind: "field",
                        id: "t",
                        fieldType: "x-money",
                        fallback: {
                            fieldType: "text",
                            ui: {
                                prefix: "{n, plural, one {#} other {#}}",
                            },
                        },
                    },
                ],
            },
            { textFormat: { validate() {} } },
        );
        expect(res.ok).toBe(true);
        if (!res.ok) {
            throw new Error("Expected ok result");
        }
        const fbChoice = res.contract.structure[0] as unknown as {
            fallback: { options: { source: string; items: unknown[] } };
        };
        expect(fbChoice.fallback.options.source).toBe("static");
        const fbText = res.contract.structure[1] as unknown as {
            fallback: { ui: { prefix: { default: string } } };
        };
        expect(fbText.fallback.ui.prefix).toEqual({
            default: "{n, plural, one {#} other {#}}",
        });
    });

    test("rejects non-plain objects, counts JSON escapes in contractBytes, and catches second-read getters in detectContract", async () => {
        const nonPlain = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "non-plain",
            submission: { gates: new Date() },
            structure: [],
        });
        expect(nonPlain.ok).toBe(false);
        expect(nonPlain.diagnostics[0]?.code).toBe("E_SCHEMA");

        const escaped = {
            schemaVersion: "0.1",
            formId: "esc",
            title: "\u0000".repeat(20),
            structure: [],
        };
        const jsonLen = JSON.stringify(escaped).length;
        const escRes = await runContractPipeline(escaped, {
            limits: { contractBytes: jsonLen - 1 },
        });
        expect(escRes.ok).toBe(false);
        expect(escRes.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");

        // Unpaired UTF-16 surrogates (high and low) serialize as 6-byte \uXXXX in values and keys
        const surrogateVal = {
            schemaVersion: "0.1",
            formId: "surr-val",
            meta: {
                s:
                    "\ud800\udc00".repeat(5) +
                    "\ud800".repeat(20) +
                    "\udc00".repeat(20),
            },
            structure: [],
        };
        const surrValBytes = utf8ByteLength(JSON.stringify(surrogateVal));
        const surrValUnder = await runContractPipeline(surrogateVal, {
            limits: { contractBytes: surrValBytes - 1 },
        });
        expect(surrValUnder.ok).toBe(false);
        expect(surrValUnder.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");
        const surrValExact = await runContractPipeline(surrogateVal, {
            limits: { contractBytes: surrValBytes },
        });
        expect(surrValExact.ok).toBe(true);

        const surrogateKey = {
            schemaVersion: "0.1",
            formId: "surr-key",
            meta: { ["\ud800".repeat(20) + "\udc00".repeat(20)]: 1 },
            structure: [],
        };
        const surrKeyBytes = utf8ByteLength(JSON.stringify(surrogateKey));
        const surrKeyUnder = await runContractPipeline(surrogateKey, {
            limits: { contractBytes: surrKeyBytes - 1 },
        });
        expect(surrKeyUnder.ok).toBe(false);
        expect(surrKeyUnder.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");
        const surrKeyExact = await runContractPipeline(surrogateKey, {
            limits: { contractBytes: surrKeyBytes },
        });
        expect(surrKeyExact.ok).toBe(true);

        let reads = 0;
        const tricky: Record<string, unknown> = { formId: "x", structure: [] };
        Object.defineProperty(tricky, "schemaVersion", {
            enumerable: true,
            get() {
                reads++;
                if (reads > 1) {
                    throw new Error("second read exploded");
                }
                return "0.1";
            },
        });
        const getterRes = await runContractPipeline(tricky);
        expect(getterRes.ok).toBe(false);
        expect(getterRes.diagnostics[0]?.code).toBe("E_SCHEMA");
    });

    test("re-checks schemaVersion and newerMinor after custom contractSchema transform", async () => {
        const bumpMajor: StandardSchemaV1<unknown> = {
            "~standard": {
                version: 1,
                vendor: "test",
                validate(value) {
                    return {
                        value: {
                            ...(value as Record<string, unknown>),
                            schemaVersion: "99.0",
                        },
                    };
                },
            },
        };
        const badMajor = await runContractPipeline(
            { schemaVersion: "0.1", formId: "x", structure: [] },
            { contractSchema: bumpMajor as StandardSchemaV1<never> },
        );
        expect(badMajor.ok).toBe(false);
        expect(badMajor.diagnostics[0]?.code).toBe("E_UNSUPPORTED_VERSION");

        const bumpMinor: StandardSchemaV1<unknown> = {
            "~standard": {
                version: 1,
                vendor: "test",
                validate(value) {
                    return {
                        value: {
                            ...(value as Record<string, unknown>),
                            schemaVersion: "0.9",
                            futureField: true,
                        },
                    };
                },
            },
        };
        const newerRes = await runContractPipeline(
            { schemaVersion: "0.1", formId: "x", structure: [] },
            { contractSchema: bumpMinor as StandardSchemaV1<never> },
        );
        expect(newerRes.ok).toBe(true);
        expect(
            newerRes.diagnostics.some(
                (d) => d.code === "W_UNKNOWN_PROPERTY_NEWER_MINOR",
            ),
        ).toBe(true);
    });

    test("blocks x-* keys on Expression-only slots and allow.fieldTypes on fallback.fieldType", async () => {
        const xExpr = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "x-expr",
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        conditions: {
                            visible: { lang: "evil", expr: 1, "x-n": 1 },
                        },
                    },
                ],
            },
            { allow: { evaluators: ["json-logic"] } },
        );
        expect(xExpr.ok).toBe(false);
        expect(
            xExpr.diagnostics.some((d) => d.code === "E_UNKNOWN_PROPERTY"),
        ).toBe(true);

        const fbAllow = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "fb-allow",
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "x-custom",
                        fallback: {
                            fieldType: "choice",
                            options: [{ label: "A", value: "a" }],
                        },
                    },
                ],
            },
            { allow: { fieldTypes: ["x-custom"] } },
        );
        expect(fbAllow.ok).toBe(false);
        expect(
            fbAllow.diagnostics.some((d) => d.code === "E_NOT_ALLOWED"),
        ).toBe(true);
    });

    test("handles malformed fallback.options, {toString:1}, BigInt, and throwing getters without crashing", async () => {
        const badFbOpt = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "f",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "x-foo",
                    fallback: {
                        fieldType: "choice",
                        options: { source: "static" },
                    },
                },
            ],
        });
        expect(badFbOpt.ok).toBe(false);
        expect(
            badFbOpt.diagnostics.some((d) => d.code === "E_FALLBACK_TARGET"),
        ).toBe(true);

        const badToString = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "f",
            structure: [
                { id: "a", kind: { toString: 1 } },
                {
                    id: "b",
                    kind: "field",
                    fieldType: "text",
                    ui: { variant: { toString: 1 } },
                },
            ],
        });
        expect(badToString.ok).toBe(false);
        expect(
            badToString.diagnostics.every((d) => d.code === "E_SCHEMA"),
        ).toBe(true);

        const bigIntLimit = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "x",
                structure: [],
                meta: { big: 1n },
            },
            { limits: { contractBytes: 1 } },
        );
        expect(bigIntLimit.ok).toBe(false);
        expect(bigIntLimit.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");

        const bigIntSchema = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "x",
            structure: [],
            meta: { big: 1n },
        });
        expect(bigIntSchema.ok).toBe(false);
        expect(bigIntSchema.diagnostics[0]?.code).toBe("E_SCHEMA");

        const nanDetect = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "x",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    defaultValue: Number.NaN,
                },
            ],
        });
        expect(nanDetect.ok).toBe(false);
        expect(nanDetect.diagnostics[0]?.phase).toBe("detect");
        expect(nanDetect.diagnostics[0]?.code).toBe("E_SCHEMA");

        const undefArr = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "x",
            structure: [undefined],
        });
        expect(undefArr.ok).toBe(false);
        expect(undefArr.diagnostics[0]?.phase).toBe("detect");
        expect(undefArr.diagnostics[0]?.code).toBe("E_SCHEMA");

        const getterBoom: Record<string, unknown> = {
            schemaVersion: "0.1",
            formId: "x",
            structure: [],
        };
        Object.defineProperty(getterBoom, "boom", {
            enumerable: true,
            get() {
                throw new Error("getter boom");
            },
        });
        const boomRes = await runContractPipeline(getterBoom);
        expect(boomRes.ok).toBe(false);
        expect(boomRes.diagnostics[0]?.code).toBe("E_SCHEMA");

        const throwingContractSchemaRes = await runContractPipeline(
            { schemaVersion: "0.1", formId: "x", structure: [] },
            {
                contractSchema: {
                    "~standard": {
                        version: 1,
                        vendor: "test",
                        validate() {
                            throw new Error("contract schema boom");
                        },
                    },
                },
            },
        );
        expect(throwingContractSchemaRes.ok).toBe(false);
        expect(throwingContractSchemaRes.diagnostics[0]?.phase).toBe(
            "validate-input",
        );
        expect(throwingContractSchemaRes.diagnostics[0]?.code).toBe("E_SCHEMA");

        const getterSchemaRes = await runContractPipeline(
            { schemaVersion: "0.1", formId: "x", structure: [] },
            {
                contractSchema: {
                    "~standard": {
                        version: 1,
                        vendor: "test",
                        validate() {
                            return {
                                value: getterBoom as unknown as FormContractInput,
                            };
                        },
                    },
                },
            },
        );
        expect(getterSchemaRes.ok).toBe(false);
        expect(getterSchemaRes.diagnostics[0]?.phase).toBe("validate-input");
        expect(getterSchemaRes.diagnostics[0]?.code).toBe("E_SCHEMA");

        const throwingFieldSchemaRes = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "x",
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "x-boom",
                        config: { x: 1 },
                    },
                ],
            },
            {
                registry: {
                    fieldTypes: new Map([
                        [
                            "x-boom",
                            {
                                config: {
                                    "~standard": {
                                        version: 1,
                                        vendor: "test",
                                        validate() {
                                            throw new Error(
                                                "field schema boom",
                                            );
                                        },
                                    },
                                },
                            },
                        ],
                    ]),
                },
            },
        );
        expect(throwingFieldSchemaRes.ok).toBe(false);
        expect(throwingFieldSchemaRes.diagnostics[0]?.phase).toBe(
            "validate-core",
        );
        expect(throwingFieldSchemaRes.diagnostics[0]?.code).toBe(
            "E_FIELD_CONFIG",
        );
    });

    test("drops nested newer-minor keys in fallback and tracks fallback text keys for locales", async () => {
        const res = await runContractPipeline({
            schemaVersion: "0.2",
            formId: "fb-nm",
            locales: { en: { translations: { k: "Prefix" } } },
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "x-foo",
                    fallback: {
                        fieldType: "text",
                        ui: {
                            prefix: {
                                default: "x",
                                key: "k",
                                future: 1,
                            },
                        },
                    },
                },
            ],
        });
        expect(res.ok).toBe(true);
        if (!res.ok) {
            throw new Error("Expected ok");
        }
        expect(
            res.diagnostics.some((d) => d.code === "W_UNUSED_TRANSLATION"),
        ).toBe(false);
        const fbNode = res.contract.structure[0] as unknown as {
            fallback: { ui: { prefix: Record<string, unknown> } };
        };
        expect("future" in fbNode.fallback.ui.prefix).toBe(false);
    });

    test("forwards E_RESERVED_KEY in fallback, rejects reserved keys in JSON literals, handles revoked proxy", async () => {
        const fbReserved = await runContractPipeline(
            '{"schemaVersion":"0.1","formId":"f","structure":[{"kind":"field","id":"a","fieldType":"x-foo","fallback":{"fieldType":"choice","options":{"source":"map","key":"/b","map":{"constructor":[{"label":"L","value":1}],"ok":[]}}}}]}',
        );
        expect(fbReserved.ok).toBe(false);
        expect(
            fbReserved.diagnostics.some((d) => d.code === "E_RESERVED_KEY"),
        ).toBe(true);

        const jsonReserved = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "f",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    defaultValue: JSON.parse(
                        '{"__proto__":{"polluted":true}}',
                    ) as unknown,
                },
            ],
        });
        expect(jsonReserved.ok).toBe(false);
        expect(
            jsonReserved.diagnostics.some((d) => d.code === "E_SCHEMA"),
        ).toBe(true);

        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        const revokedRes = await runContractPipeline(proxy);
        expect(revokedRes.ok).toBe(false);
        expect(revokedRes.diagnostics[0]?.code).toBe("E_SCHEMA");
    });

    test("respects BCP-47 locale fallback for W_MISSING_TRANSLATION and ignores opaque x-* / custom-field data", async () => {
        const fallbackOk = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "loc",
                locales: {
                    de: { translations: { k: "Hallo" } },
                    "de-AT": { translations: {} },
                },
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        label: { key: "k", default: "Hello" },
                    },
                ],
            },
            { strict: true },
        );
        expect(fallbackOk.ok).toBe(true);

        const emptyLocale = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "loc2",
                locales: { de: {} },
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        label: { key: "k", default: "Hello" },
                    },
                ],
            },
            { strict: true },
        );
        expect(emptyLocale.ok).toBe(false);
        expect(
            emptyLocale.diagnostics.some(
                (d) => d.code === "W_MISSING_TRANSLATION",
            ),
        ).toBe(true);

        const opaque = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "opaque",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    conditions: { "x-meta": { lang: "fr" } },
                },
                {
                    kind: "field",
                    id: "b",
                    fieldType: "x-foo",
                    options: { key: { lang: "python" } },
                    newItem: { lang: "python", expr: "x" },
                    fallback: {
                        fieldType: "choice",
                        ui: {
                            prefix: {
                                default: "x",
                                params: { p: { lang: "nope", expr: 1 } },
                            },
                        },
                    },
                },
            ],
        });
        expect(opaque.ok).toBe(true);

        const condAllow = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "conds",
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        conditions: {
                            visible: { lang: "evil", expr: true },
                            disabled: { lang: "evil", expr: true },
                            required: { lang: "evil", expr: true },
                            readOnly: { lang: "evil", expr: true },
                        },
                    },
                ],
            },
            { allow: { evaluators: ["json-logic"] } },
        );
        expect(condAllow.ok).toBe(false);
        expect(
            condAllow.diagnostics
                .filter((d) => d.code === "E_NOT_ALLOWED")
                .map((d) => d.location?.pointer),
        ).toEqual([
            "/structure/0/conditions/visible/lang",
            "/structure/0/conditions/disabled/lang",
            "/structure/0/conditions/required/lang",
            "/structure/0/conditions/readOnly/lang",
        ]);
    });

    test("handles frozen locales without mutating caller input and counts only real contract nodes", async () => {
        const frozenLocales = Object.freeze({
            en: Object.freeze({ translations: Object.freeze({ k: "A" }) }),
        });
        const res = await runContractPipeline(
            {
                schemaVersion: "0.1",
                formId: "frozen",
                locales: frozenLocales,
                structure: [
                    {
                        kind: "array",
                        id: "r",
                        item: { kind: "field", id: "a", fieldType: "text" },
                        defaultValue: [
                            { kind: "home" },
                            { kind: "work" },
                            { kind: "other" },
                            { kind: "extra" },
                        ],
                    },
                ],
            },
            { limits: { nodes: 3 } },
        );
        expect(res.ok).toBe(true);
    });

    test("stops immediately on shared-reference DAG bombs and deeply nested object inputs", async () => {
        let dag: unknown = 1;
        for (let i = 0; i < 40; i++) {
            dag = [dag, dag];
        }
        const dagRes = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "dag",
            structure: [],
            meta: { a: dag },
        });
        expect(dagRes.ok).toBe(false);
        expect(dagRes.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");

        let deep: unknown = 1;
        for (let i = 0; i < 5000; i++) {
            deep = [deep];
        }
        const deepRes = await runContractPipeline({
            schemaVersion: "0.1",
            formId: "deep",
            structure: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    defaultValue: deep,
                },
            ],
        });
        expect(deepRes.ok).toBe(false);
        expect(deepRes.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");
    });
});
