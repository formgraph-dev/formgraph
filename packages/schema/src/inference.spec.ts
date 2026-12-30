import { describe, expect, expectTypeOf, test } from "vitest";

import type { Json } from "./diagnostics.js";
import {
    defineSchema,
    type CoreRegistryEntries,
    type PatchPayloadOf,
    type PathsOf,
    type PayloadOf,
    type RegistryEntries,
    type RegistryLike,
    type ValueAt,
    type ValuesOf,
} from "./inference.js";

describe("static type inference (defineSchema, ValuesOf, PathsOf, PayloadOf)", () => {
    test("defineSchema is an identity at runtime and writes no brand property", () => {
        const reg = {} as RegistryLike<CoreRegistryEntries>;
        const raw = {
            schemaVersion: "1.0" as const,
            formId: "profile",
            nodes: [
                {
                    kind: "field" as const,
                    id: "name",
                    fieldType: "text" as const,
                },
            ],
        };
        const typed = defineSchema(reg, raw);
        expect(typed).toBe(raw);
        expect(Object.getOwnPropertySymbols(typed)).toEqual([]);
    });

    test("infers ValuesOf, PathsOf, ValueAt, PayloadOf, and PatchPayloadOf across core & custom field types", () => {
        interface CustomEntries extends CoreRegistryEntries {
            readonly fieldTypes: CoreRegistryEntries["fieldTypes"] & {
                readonly "x-signature": {
                    readonly value: string | null;
                    readonly config: { readonly minStrokes?: number };
                    readonly ui: { readonly penColor?: string };
                };
            };
        }

        const reg = {} as RegistryLike<CustomEntries>;
        const schema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "profile",
            nodes: [
                { kind: "field", id: "name", fieldType: "text" },
                { kind: "field", id: "age", fieldType: "number" },
                { kind: "field", id: "active", fieldType: "boolean" },
                {
                    kind: "field",
                    id: "sig",
                    fieldType: "x-signature",
                    minStrokes: 3,
                },
                {
                    kind: "field",
                    id: "nickname",
                    fieldType: "text",
                    serializeAs: "nick",
                    whenHidden: "exclude",
                },
                {
                    kind: "group",
                    id: "layoutOnly",
                    nodes: [{ kind: "field", id: "email", fieldType: "text" }],
                },
                {
                    kind: "group",
                    id: "billing",
                    dataScope: true,
                    nodes: [{ kind: "field", id: "city", fieldType: "text" }],
                },
                {
                    kind: "array",
                    id: "addresses",
                    item: {
                        kind: "group",
                        id: "address",
                        nodes: [
                            { kind: "field", id: "zip", fieldType: "text" },
                        ],
                    },
                },
                {
                    kind: "array",
                    id: "tags",
                    item: { kind: "field", id: "tag", fieldType: "text" },
                },
                {
                    kind: "content",
                    id: "banner",
                    contentType: "heading",
                    label: "Welcome",
                },
            ],
        });

        type V = ValuesOf<typeof schema>;
        expectTypeOf<V["name"]>().toEqualTypeOf<string>();
        expectTypeOf<V["age"]>().toEqualTypeOf<number | null>();
        expectTypeOf<V["active"]>().toEqualTypeOf<boolean>();
        expectTypeOf<V["sig"]>().toEqualTypeOf<string | null>();
        expectTypeOf<V["email"]>().toEqualTypeOf<string>();
        expectTypeOf<V["billing"]>().toEqualTypeOf<{ city: string }>();
        expectTypeOf<V["addresses"]>().toEqualTypeOf<Array<{ zip: string }>>();
        expectTypeOf<V["tags"]>().toEqualTypeOf<string[]>();

        type P = PathsOf<V>;
        expectTypeOf<"name">().toExtend<P>();
        expectTypeOf<"billing.city">().toExtend<P>();
        expectTypeOf<`addresses[${number}].zip`>().toExtend<P>();
        expectTypeOf<`tags[${number}]`>().toExtend<P>();

        expectTypeOf<ValueAt<V, "name">>().toEqualTypeOf<string>();
        expectTypeOf<ValueAt<V, "billing.city">>().toEqualTypeOf<string>();
        expectTypeOf<ValueAt<V, "addresses[0].zip">>().toEqualTypeOf<string>();
        expectTypeOf<ValueAt<V, "tags[0]">>().toEqualTypeOf<string>();

        type Payload = PayloadOf<typeof schema>;
        expectTypeOf<Payload["name"]>().toEqualTypeOf<string>();
        expectTypeOf<Payload["nick"]>().toEqualTypeOf<string | undefined>();

        type Patch = PatchPayloadOf<typeof schema>;
        expectTypeOf<Patch["name"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<Patch["addresses"]>().toEqualTypeOf<
            Array<{ zip: string }> | undefined
        >();

        type NestedArr = {
            readonly billing: {
                readonly items: Array<{ readonly qty: number | null }>;
                readonly tags: string[];
            };
        };
        expectTypeOf<
            ValueAt<NestedArr, "billing.items[0].qty">
        >().toEqualTypeOf<number | null>();
        expectTypeOf<
            ValueAt<NestedArr, "billing.tags[0]">
        >().toEqualTypeOf<string>();

        expect(schema.formId).toBe("profile");
    });

    test("uses outbound transformer return type for PayloadOf and PatchPayloadOf", () => {
        interface TxEntries extends CoreRegistryEntries {
            readonly outboundTransformers: {
                readonly "json-patch": {
                    readonly output: ReadonlyArray<{
                        readonly op: "replace";
                        readonly path: string;
                    }>;
                };
            };
        }

        const reg = {} as RegistryLike<TxEntries>;
        const schema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "patched",
            submission: {
                targetId: "save",
                transformerId: "json-patch",
            },
            nodes: [{ kind: "field", id: "name", fieldType: "text" }],
        });

        type ExpectedOut = ReadonlyArray<{
            readonly op: "replace";
            readonly path: string;
        }>;
        expectTypeOf<PayloadOf<typeof schema>>().toEqualTypeOf<ExpectedOut>();
        expectTypeOf<
            PatchPayloadOf<typeof schema>
        >().toEqualTypeOf<ExpectedOut>();
        expect(schema.formId).toBe("patched");
    });

    test("widens unbranded/runtime schemas to Json and respects depth caps", () => {
        expectTypeOf<ValuesOf<unknown>>().toEqualTypeOf<Json>();
        expectTypeOf<PayloadOf<unknown>>().toEqualTypeOf<Json>();
        expectTypeOf<PathsOf<Json>>().toEqualTypeOf<string>();

        const reg = {} as RegistryLike<RegistryEntries>;
        const capped = defineSchema(
            reg,
            {
                schemaVersion: "1.0",
                formId: "deep",
                nodes: [
                    {
                        kind: "group",
                        id: "a",
                        dataScope: true,
                        nodes: [
                            {
                                kind: "group",
                                id: "b",
                                dataScope: true,
                                nodes: [
                                    {
                                        kind: "field",
                                        id: "leaf",
                                        fieldType: "text",
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
            { inference: { maxDepth: 1 } },
        );

        type CappedValues = ValuesOf<typeof capped>;
        expectTypeOf<CappedValues["a"]>().toEqualTypeOf<Record<string, Json>>();
        expect(capped.formId).toBe("deep");
    });

    test("checks custom field config/UI, flat policies, transparent group exclusion, dotted serializeAs, and nested arrays", () => {
        type CustomEntries = Omit<CoreRegistryEntries, "fieldTypes"> & {
            readonly fieldTypes: CoreRegistryEntries["fieldTypes"] & {
                readonly "x-sig": {
                    readonly value: string | null;
                    readonly config: { readonly minStrokes?: number };
                    readonly ui: { readonly penColor?: string };
                };
            };
        };
        const reg = {} as RegistryLike<CustomEntries>;

        // Reject invalid custom config and ui types at compile time.
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-config",
            // @ts-expect-error invalid minStrokes and ui.penColor types
            nodes: [
                {
                    kind: "field",
                    id: "s",
                    fieldType: "x-sig",
                    minStrokes: "three",
                    ui: {
                        penColor: 123,
                    },
                },
            ],
        });

        const schema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "payload-edge-cases",
            nodes: [
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    serializeAs: "customer.email_address",
                },
                {
                    kind: "field",
                    id: "disabledField",
                    fieldType: "text",
                    conditions: { disabled: true },
                    whenDisabled: "exclude",
                },
                {
                    kind: "group",
                    id: "hiddenGroup",
                    conditions: { visible: false },
                    whenHidden: "exclude",
                    nodes: [{ kind: "field", id: "inside", fieldType: "text" }],
                },
            ],
        });

        type P = PayloadOf<typeof schema>;
        expectTypeOf<P["customer"]>().toEqualTypeOf<{
            email_address: string;
        }>();
        expectTypeOf<P["disabledField"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<P["inside"]>().toEqualTypeOf<string | undefined>();

        // Nested arrays & root arrays in PathsOf / ValueAt.
        type MatrixV = { matrix: string[][] };
        type MatrixPaths = PathsOf<MatrixV>;
        expectTypeOf<"matrix[0][0]">().toExtend<MatrixPaths>();
        expectTypeOf<
            ValueAt<MatrixV, "matrix[0][0]">
        >().toEqualTypeOf<string>();
        expectTypeOf<"[0]">().toExtend<PathsOf<string[]>>();
        expectTypeOf<ValueAt<string[], "[0]">>().toEqualTypeOf<string>();

        // Built-in default policies (whenHidden: "keep", whenDisabled: "exclude") when policies is omitted.
        const defaultPolicySchema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "built-in-defaults",
            nodes: [
                {
                    kind: "field",
                    id: "hiddenKeptByDefault",
                    fieldType: "text",
                    conditions: { visible: false },
                },
                {
                    kind: "field",
                    id: "disabledExcludedByDefault",
                    fieldType: "text",
                    conditions: { disabled: true },
                },
            ],
        });
        type DefaultPolicyPayload = PayloadOf<typeof defaultPolicySchema>;
        expectTypeOf<
            DefaultPolicyPayload["hiddenKeptByDefault"]
        >().toEqualTypeOf<string>();
        expectTypeOf<
            DefaultPolicyPayload["disabledExcludedByDefault"]
        >().toEqualTypeOf<string | undefined>();

        // Form-level policies override built-in defaults (whenHidden: "exclude", whenDisabled: "keep").
        const policySchema = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "policy-defaults",
            policies: {
                whenHidden: "exclude",
                whenDisabled: "keep",
            },
            nodes: [
                {
                    kind: "field",
                    id: "excludedWhenHidden",
                    fieldType: "text",
                    conditions: { visible: false },
                },
                {
                    kind: "field",
                    id: "keptWhenDisabled",
                    fieldType: "text",
                    conditions: { disabled: true },
                },
            ],
        });
        type PolicyPayload = PayloadOf<typeof policySchema>;
        expectTypeOf<PolicyPayload["excludedWhenHidden"]>().toEqualTypeOf<
            string | undefined
        >();
        expectTypeOf<
            PolicyPayload["keptWhenDisabled"]
        >().toEqualTypeOf<string>();
        expect(schema.formId).toBe("payload-edge-cases");
    });

    test("infers and constrains pluginOptions keys, payloads, and nodeKinds in defineSchema", () => {
        interface PluginTestEntries extends CoreRegistryEntries {
            readonly plugins: {
                readonly wizard: {
                    readonly opts: void;
                    readonly members: Record<never, never>;
                    readonly version: 1;
                    readonly formOptions: {
                        readonly allowLinearJump?: boolean;
                    };
                    readonly nodeOptions: { readonly step?: boolean };
                    readonly nodeKinds: "group";
                };
                readonly "x-analytics": {
                    readonly opts: void;
                    readonly members: Record<never, never>;
                    readonly version: 1;
                    readonly nodeOptions: { readonly track: boolean };
                };
            };
        }

        const reg = {} as RegistryLike<PluginTestEntries>;
        const valid = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "typed-plugin-options",
            pluginOptions: {
                "wizard@1": { allowLinearJump: false },
            },
            nodes: [
                {
                    kind: "group",
                    id: "step1",
                    pluginOptions: {
                        "wizard@1": { step: true },
                        "x-analytics@1": { track: true },
                    },
                    nodes: [
                        {
                            kind: "field",
                            id: "email",
                            fieldType: "text",
                            pluginOptions: {
                                "x-analytics@1": { track: false },
                            },
                        },
                    ],
                },
                {
                    kind: "content",
                    id: "note",
                    pluginOptions: {
                        "x-analytics@1": { track: true },
                    },
                },
            ],
        });
        expect(valid.formId).toBe("typed-plugin-options");

        // Disallowed nodeKind: wizard@1 only allows "group"
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-kind",
            nodes: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    pluginOptions: {
                        // @ts-expect-error wizard@1 is only allowed on group nodes
                        "wizard@1": { step: true },
                    },
                },
            ],
        });

        // Invalid payload type
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-payload",
            // @ts-expect-error step must be boolean
            nodes: [
                {
                    kind: "group",
                    id: "step1",
                    pluginOptions: {
                        "wizard@1": { step: "yes" },
                    },
                    nodes: [],
                },
            ],
        });

        // Unknown form-level plugin key and typo in form-level option payload
        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-form-key",
            pluginOptions: {
                // @ts-expect-error wizard@2 is not registered
                "wizard@2": { allowLinearJump: true },
            },
            nodes: [],
        });

        defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "bad-form-prop",
            pluginOptions: {
                "wizard@1": {
                    // @ts-expect-error typo in allowLinearJump
                    allowLinearJmp: true,
                },
            },
            nodes: [],
        });

        // Form-only plugin disallows node-level pluginOptions
        interface FormOnlyEntries extends CoreRegistryEntries {
            readonly plugins: {
                readonly "x-form": {
                    readonly opts: void;
                    readonly members: Record<never, never>;
                    readonly version: 1;
                    readonly formOptions: { readonly flag: boolean };
                };
            };
        }
        const formOnlyReg = {} as RegistryLike<FormOnlyEntries>;
        defineSchema(formOnlyReg, {
            schemaVersion: "1.0",
            formId: "form-only-on-node",
            // @ts-expect-error x-form does not accept node-level pluginOptions
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    pluginOptions: { "x-form@1": { flag: true } },
                },
            ],
        });

        // Node-only plugin disallows form-level pluginOptions
        interface NodeOnlyEntries extends CoreRegistryEntries {
            readonly plugins: {
                readonly "x-node": {
                    readonly opts: void;
                    readonly members: Record<never, never>;
                    readonly version: 1;
                    readonly nodeOptions: { readonly tag: string };
                };
            };
        }
        const nodeOnlyReg = {} as RegistryLike<NodeOnlyEntries>;
        defineSchema(nodeOnlyReg, {
            schemaVersion: "1.0",
            formId: "node-only-on-form",
            // @ts-expect-error x-node does not accept form-level pluginOptions
            pluginOptions: {
                "x-node@1": { tag: "x" },
            },
            nodes: [],
        });
    });
});
