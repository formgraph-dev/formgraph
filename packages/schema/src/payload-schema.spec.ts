import { describe, expect, it } from "vitest";

import { toPayloadSchema } from "./payload-schema.js";
import type { FormSchema } from "./types.js";

const baseSchema = (structure: FormSchema["structure"]): FormSchema => ({
    schemaVersion: "1.0",
    formId: "payload-test",
    structure,
});

describe("toPayloadSchema", () => {
    it("emits the requested JSON Schema draft URI", () => {
        const s = baseSchema([]);
        expect(toPayloadSchema(s)["$schema"]).toBe(
            "https://json-schema.org/draft/2020-12/schema",
        );
        expect(toPayloadSchema(s, { draft: "2019-09" })["$schema"]).toBe(
            "https://json-schema.org/draft/2019-09/schema",
        );
        expect(toPayloadSchema(s, { draft: "07" })["$schema"]).toBe(
            "http://json-schema.org/draft-07/schema#",
        );
    });

    it("exports scalar types, empty-skipping anyOf for optional text, and patch mode", () => {
        const schema = baseSchema([
            {
                kind: "field",
                id: "email",
                fieldType: "text",
                validations: [{ type: "email" }],
                conditions: { required: true },
            },
            {
                kind: "field",
                id: "nickname",
                fieldType: "text",
                minLength: 3,
                maxLength: 20,
            },
            {
                kind: "field",
                id: "age",
                fieldType: "number",
                min: 0,
                max: 120,
                step: 5,
            },
            {
                kind: "field",
                id: "offsetNum",
                fieldType: "number",
                min: 1,
                step: 5,
            },
            {
                kind: "field",
                id: "agree",
                fieldType: "boolean",
            },
        ]);

        const full = toPayloadSchema(schema);
        const props = full["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(full["required"]).toEqual(["email"]);
        expect(props["email"]).toEqual({
            type: "string",
            minLength: 1,
            format: "email",
        });
        expect(props["nickname"]).toEqual({
            anyOf: [
                { const: "" },
                { type: "string", minLength: 3, maxLength: 20 },
            ],
        });
        expect(props["age"]).toEqual({
            type: ["number", "null"],
            minimum: 0,
            maximum: 120,
            multipleOf: 5,
        });
        expect(props["offsetNum"]).toEqual({
            type: ["number", "null"],
            minimum: 1,
        });
        expect(props["agree"]).toEqual({ type: "boolean" });

        const patch = toPayloadSchema(schema, { mode: "patch" });
        expect(patch["required"]).toBeUndefined();
    });

    it("handles date-time formats, choice/multi-choice, wire-path nesting, and static exclusion", () => {
        const schema = baseSchema([
            {
                kind: "field",
                id: "birthday",
                fieldType: "date-time",
                granularity: "date",
                conditions: { required: true },
            },
            {
                kind: "field",
                id: "meetingLocal",
                fieldType: "date-time",
                granularity: "date-time",
                timezone: "local",
            },
            {
                kind: "field",
                id: "role",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "admin", label: "Admin" },
                        { value: "user", label: "User" },
                    ],
                },
                conditions: { required: true },
            },
            {
                kind: "field",
                id: "tags",
                fieldType: "multi-choice",
                options: {
                    source: "static",
                    items: [
                        { value: "a", label: "A" },
                        { value: "b", label: "B" },
                    ],
                },
                minSelected: 1,
                maxSelected: 2,
            },
            {
                kind: "field",
                id: "contactEmail",
                fieldType: "text",
                serializeAs: "user.contact.email",
            },
            {
                kind: "field",
                id: "hiddenScratch",
                fieldType: "number",
                conditions: { visible: false },
                whenHidden: "exclude",
            },
        ]);

        const out = toPayloadSchema(schema);
        const props = out["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(props["birthday"]).toEqual({
            type: "string",
            format: "date",
            minLength: 1,
        });
        expect(props["meetingLocal"]).toEqual({
            type: "string",
            "x-formgraph": {
                fieldType: "date-time",
                granularity: "date-time",
                timezone: "local",
            },
        });
        expect(props["role"]).toEqual({ enum: ["admin", "user"] });
        expect(props["tags"]).toEqual({
            type: "array",
            items: { enum: ["a", "b"] },
            uniqueItems: true,
            minItems: 1,
            maxItems: 2,
        });
        expect(props["hiddenScratch"]).toBeUndefined();
        const userProp = props["user"] as Record<string, unknown>;
        const contactProp = (
            userProp["properties"] as Record<string, Record<string, unknown>>
        )["contact"];
        expect(
            (contactProp?.["properties"] as Record<string, unknown>)?.["email"],
        ).toEqual({ type: "string" });
    });

    it("supports custom field payloadSchema, dynamic-group oneOf, and outbound transformers", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "ext-test",
            submission: { targetId: "api", transformerId: "x-wrap" },
            structure: [
                {
                    kind: "field",
                    id: "color",
                    fieldType: "x-color",
                },
                {
                    kind: "dynamic-group",
                    id: "details",
                    schemaSourceId: "details-src",
                    discriminator: "./type",
                    dataScope: true,
                },
            ],
        };

        const withTransformer = toPayloadSchema(schema, {
            fieldTypes: new Map([
                [
                    "x-color",
                    {
                        payloadSchema: {
                            type: "string",
                            pattern: "^#[0-9a-fA-F]{6}$",
                        },
                    },
                ],
            ]),
            dynamicSubSchemas: new Map([
                [
                    "details",
                    [
                        {
                            discriminator: "a",
                            schema: baseSchema([
                                {
                                    kind: "field",
                                    id: "aVal",
                                    fieldType: "text",
                                },
                            ]),
                        },
                        {
                            discriminator: "b",
                            schema: baseSchema([
                                {
                                    kind: "field",
                                    id: "bVal",
                                    fieldType: "number",
                                },
                            ]),
                        },
                    ],
                ],
            ]),
            outboundTransformer: {
                payloadSchema: (inner) => ({
                    type: "object",
                    properties: { data: inner },
                    required: ["data"],
                }),
            },
        });

        expect(withTransformer["required"]).toEqual(["data"]);
        const dataSchema = (
            withTransformer["properties"] as Record<
                string,
                Record<string, unknown>
            >
        )["data"];
        const innerProps = dataSchema?.["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(innerProps["color"]).toEqual({
            type: "string",
            pattern: "^#[0-9a-fA-F]{6}$",
        });
        expect(innerProps["details"]).toEqual({ type: "object" });
        const allOfBranches = dataSchema?.["allOf"];
        expect(Array.isArray(allOfBranches)).toBe(true);
        expect((allOfBranches as unknown[]).length).toBe(2);

        const withoutTransformerSchema = toPayloadSchema(schema);
        const unexported = withoutTransformerSchema[
            "x-formgraph-unexported"
        ] as string[];
        expect(unexported.some((u) => u.includes("x-wrap"))).toBe(true);
    });

    it("places serializeAs inside dataScope groups at root and rejects prototype segments", () => {
        const schema = baseSchema([
            {
                kind: "group",
                id: "billing",
                dataScope: true,
                children: [
                    {
                        kind: "field",
                        id: "zip",
                        fieldType: "text",
                        serializeAs: "meta.postalCode",
                    },
                    {
                        kind: "field",
                        id: "evil",
                        fieldType: "text",
                        serializeAs: "__proto__.polluted",
                    },
                ],
            },
        ]);
        const out = toPayloadSchema(schema);
        const props = out["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(props["meta"]).toBeDefined();
        expect(
            (props["meta"]?.["properties"] as Record<string, unknown>)?.[
                "postalCode"
            ],
        ).toEqual({ type: "string" });
        expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    });

    it("respects severity, replacement semantics, required:false, validateHidden, container serializeAs, and transparent dynamic-group", () => {
        const schema = baseSchema([
            {
                kind: "field",
                id: "warnOnly",
                fieldType: "text",
                minLength: 5,
                validations: [
                    { type: "min-length", value: 2, severity: "warning" },
                    { type: "required", value: false },
                ],
            },
            {
                kind: "field",
                id: "hiddenKept",
                fieldType: "text",
                minLength: 4,
                whenHidden: "keep",
                validateHidden: false,
                conditions: { visible: false, required: true },
            },
            {
                kind: "group",
                id: "grp",
                dataScope: true,
                serializeAs: "custom.grp",
                children: [
                    {
                        kind: "field",
                        id: "x",
                        fieldType: "text",
                        conditions: { required: true },
                    },
                ],
            },
            {
                kind: "field",
                id: "kind",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [{ value: "a", label: { default: "A" } }],
                },
            },
            {
                kind: "dynamic-group",
                id: "flat",
                schemaSourceId: "flat-src",
                discriminator: "./kind",
            },
            {
                kind: "dynamic-group",
                id: "emptyScoped",
                schemaSourceId: "empty-src",
                dataScope: true,
                discriminator: "./kind",
            },
        ]);

        const out = toPayloadSchema(schema, {
            dynamicSubSchemas: new Map([
                [
                    "flat",
                    [
                        {
                            discriminator: "a",
                            schema: baseSchema([
                                {
                                    kind: "field",
                                    id: "extra",
                                    fieldType: "text",
                                },
                            ]),
                        },
                    ],
                ],
                [
                    "emptyScoped",
                    [
                        {
                            discriminator: "a",
                            schema: baseSchema([
                                {
                                    kind: "field",
                                    id: "gone",
                                    fieldType: "text",
                                    whenHidden: "exclude",
                                    conditions: { visible: false },
                                },
                            ]),
                        },
                    ],
                ],
            ]),
        });

        const props = out["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        // Explicit warning min-length suppresses implied minLength: 5; required: false is not required
        expect(props["warnOnly"]).toEqual({ type: "string" });
        expect((out["required"] as string[] | undefined) ?? []).not.toContain(
            "warnOnly",
        );
        // Retained hidden field with validateHidden: false skips validation constraints
        expect(props["hiddenKept"]).toEqual({ type: "string" });
        expect((out["required"] as string[] | undefined) ?? []).not.toContain(
            "hiddenKept",
        );
        // Container serializeAs routes to custom.grp
        expect(props["custom"]).toBeDefined();
        expect(props["grp"]).toBeUndefined();
        // Transparent dynamic-group flattens into parent without wrapping under `flat`
        expect(props["flat"]).toBeUndefined();
        expect(props["extra"]).toEqual({ type: "string" });
        // Data-scoped dynamic-group with empty variant is not required
        expect((out["required"] as string[] | undefined) ?? []).not.toContain(
            "emptyScoped",
        );
    });
});
