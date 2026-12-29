import { describe, expect, it } from "vitest";

import { fromJsonSchema } from "./from-json-schema.js";
import { toPayloadSchema } from "./payload-schema.js";
import { runSchemaPipeline } from "./pipeline.js";

describe("fromJsonSchema", () => {
    it("imports scalar types, formats, enums, arrays, and nested objects", async () => {
        const res = fromJsonSchema(
            {
                type: "object",
                required: ["email", "role"],
                properties: {
                    email: {
                        type: "string",
                        title: "Email",
                        format: "email",
                        maxLength: 100,
                    },
                    age: {
                        type: "integer",
                        minimum: 18,
                        maximum: 99,
                    },
                    role: {
                        type: "string",
                        oneOf: [
                            { const: "admin", title: "Administrator" },
                            { const: "member", title: "Member" },
                        ],
                    },
                    tags: {
                        type: "array",
                        items: { type: "string", enum: ["a", "b", "c"] },
                        minItems: 1,
                    },
                    address: {
                        type: "object",
                        title: "Address",
                        properties: {
                            city: { type: "string" },
                        },
                    },
                },
            },
            { formId: "imported" },
        );

        expect(res.unsupported).toEqual([]);
        expect(res.schema.formId).toBe("imported");
        expect(res.schema.nodes).toHaveLength(5);

        const pipeRes = await runSchemaPipeline(res.schema);
        expect(pipeRes.ok).toBe(true);
        if (!pipeRes.ok) return;

        const payload = toPayloadSchema(pipeRes.schema);
        const props = payload["properties"] as Record<string, unknown>;
        expect(props["email"]).toBeDefined();
        expect(props["address"]).toBeDefined();
    });

    it("resolves local $ref and fails with a clear error on recursive $ref", () => {
        const okRes = fromJsonSchema({
            type: "object",
            $defs: {
                Phone: { type: "string", pattern: "^[0-9]{10}$" },
            },
            properties: {
                phone: { $ref: "#/$defs/Phone" },
            },
        });
        const phoneNode = okRes.schema.nodes.find(
            (n) => "id" in n && n.id === "phone",
        );
        expect(phoneNode).toBeDefined();

        expect(() =>
            fromJsonSchema({
                type: "object",
                $defs: {
                    Tree: {
                        type: "object",
                        properties: {
                            name: { type: "string" },
                            child: { $ref: "#/$defs/Tree" },
                        },
                    },
                },
                properties: {
                    tree: { $ref: "#/$defs/Tree" },
                },
            }),
        ).toThrow(/Recursive \$ref/);
    });

    it("omits unsafe regex patterns and reports unknown keywords in unsupported[]", () => {
        const res = fromJsonSchema({
            type: "object",
            properties: {
                bad: {
                    type: "string",
                    pattern: "(a+)+$",
                    contentEncoding: "base64",
                },
            },
        });

        expect(res.unsupported.some((u) => u.keyword === "pattern")).toBe(true);
        expect(
            res.unsupported.some((u) => u.keyword === "contentEncoding"),
        ).toBe(true);
    });

    it("maps dependentRequired and if/then/else to conditions and applies ui hints", async () => {
        const res = fromJsonSchema(
            {
                type: "object",
                properties: {
                    cardNumber: { type: "string" },
                    cvv: { type: "string" },
                    country: { type: "string", enum: ["US", "CA"] },
                    zip: { type: "string" },
                },
                dependentRequired: {
                    cardNumber: ["cvv"],
                },
                if: {
                    properties: { country: { const: "US" } },
                    required: ["country"],
                },
                // oxlint-disable-next-line unicorn/no-thenable
                then: {
                    required: ["zip"],
                },
            },
            {
                formId: "cond-import",
                ui: {
                    "": { order: ["country", "zip"] },
                    "/properties/country": { variant: "radio" },
                },
            },
        );

        expect(res.schema.nodes.map((n) => ("id" in n ? n.id : ""))).toEqual([
            "country",
            "zip",
            "cardNumber",
            "cvv",
        ]);
        const pipeRes = await runSchemaPipeline(res.schema);
        expect(pipeRes.ok).toBe(true);
    });

    it("resolves chained and root $ref, rejects direct self-recursion, and flags root unsupported keywords", () => {
        const chained = fromJsonSchema({
            $ref: "#/$defs/Root",
            not: { required: ["forbidden"] },
            $defs: {
                Num: { type: "number", minimum: 1 },
                Alias: { $ref: "#/$defs/Num" },
                Root: {
                    type: "object",
                    properties: {
                        qty: { $ref: "#/$defs/Alias" },
                    },
                },
            },
        });
        expect(chained.schema.nodes).toHaveLength(1);
        const qty = chained.schema.nodes[0];
        expect(qty && "fieldType" in qty ? qty.fieldType : "").toBe("number");
        expect(chained.unsupported.some((u) => u.keyword === "not")).toBe(true);

        expect(() =>
            fromJsonSchema({
                type: "object",
                $defs: {
                    Loop: { $ref: "#/$defs/Loop" },
                },
                properties: {
                    x: { $ref: "#/$defs/Loop" },
                },
            }),
        ).toThrow(/Recursive \$ref/);
    });

    it("handles const, $ref sibling merge, array default, invalid IDs, and conditional refinements", () => {
        const res = fromJsonSchema({
            type: "object",
            $defs: {
                Score: { type: "number", minimum: 0 },
            },
            properties: {
                country: { type: "string", const: "US" },
                score: { $ref: "#/$defs/Score", maximum: 100 },
                tags: {
                    type: "array",
                    items: { type: "string" },
                    default: ["a"],
                },
                "bad.id": { type: "string" },
                flag: { type: "boolean" },
                note: { type: "string" },
            },
            dependentRequired: {
                flag: ["note"],
            },
            if: { properties: { country: { const: "US" } } },
            // oxlint-disable-next-line unicorn/no-thenable
            then: {
                properties: {
                    note: { minLength: 3 },
                },
            },
        });

        const byId = new Map(
            res.schema.nodes.map((n) => ["id" in n ? n.id : "", n]),
        );
        // Scalar const -> single-option choice
        const country = byId.get("country");
        expect(country && "fieldType" in country ? country.fieldType : "").toBe(
            "choice",
        );
        // $ref + sibling keywords merged
        const score = byId.get("score");
        expect(score && "min" in score ? score.min : undefined).toBe(0);
        expect(score && "max" in score ? score.max : undefined).toBe(100);
        // Array default preserved
        const tags = byId.get("tags");
        expect(
            tags && "defaultValue" in tags ? tags.defaultValue : undefined,
        ).toEqual(["a"]);
        // Invalid ID skipped and reported
        expect(byId.has("bad.id")).toBe(false);
        expect(res.unsupported.some((u) => u.pointer.includes("bad.id"))).toBe(
            true,
        );
        // dependentRequired uses !== null and existing base prop note is not hidden by `then`
        const note = byId.get("note") as
            | {
                  kind?: string;
                  conditions?: { visible?: unknown; required?: unknown };
                  validations?: unknown[];
              }
            | undefined;
        expect(note?.kind).toBe("field");
        expect(note?.conditions?.visible).toBeUndefined();
        expect(note?.conditions?.required).toEqual({
            lang: "json-logic",
            expr: { "!==": [{ var: "./flag" }, null] },
        });
        expect(note?.validations?.length ?? 0).toBeGreaterThan(0);
    });
});
