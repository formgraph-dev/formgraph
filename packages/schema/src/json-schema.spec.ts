import { describe, expect, test } from "vitest";

import { HIDDEN_POLICIES, LOADING_BEHAVIORS, ORPHAN_POLICIES } from "./enums";
import { generateFormJsonSchema } from "./json-schema";

describe("generateFormJsonSchema", () => {
    test("derives JSON Schema enums from the D21 const tuples", () => {
        const schema = generateFormJsonSchema();
        expect(schema["$schema"]).toBe(
            "https://json-schema.org/draft/2020-12/schema",
        );
        expect(schema["title"]).toBe("FormSchemaInput");

        const defs = schema["$defs"] as Record<string, Record<string, unknown>>;
        const fieldPolicies = defs["FieldPolicies"];
        expect(fieldPolicies).toBeDefined();
        const policyProps = fieldPolicies?.["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(policyProps["whenHidden"]?.["enum"]).toEqual([
            ...HIDDEN_POLICIES,
        ]);

        const inputNodeVariants = defs["InputNode"]?.["anyOf"] as Array<
            Record<string, unknown>
        >;
        const dynamicGroup = defs["DynamicGroup"];
        expect(inputNodeVariants).toBeDefined();
        expect(dynamicGroup).toBeDefined();
        const dgProps = dynamicGroup?.["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(dgProps["orphanPolicy"]?.["enum"]).toEqual([...ORPHAN_POLICIES]);
        expect(dgProps["loadingBehavior"]?.["enum"]).toEqual([
            ...LOADING_BEHAVIORS,
        ]);

        const contentUiBranches = defs["ContentUi"]?.["anyOf"] as Array<
            Record<string, unknown>
        >;
        expect(contentUiBranches?.length).toBeGreaterThanOrEqual(5);
        for (const branch of contentUiBranches) {
            expect(branch["additionalProperties"]).toBe(true);
        }
        expect(defs["TextUi"]?.["additionalProperties"]).toBe(true);
        expect(defs["GroupUi"]?.["additionalProperties"]).toBe(true);
        expect(defs["ArrayUi"]?.["additionalProperties"]).toBe(true);

        const nodeIdPattern = new RegExp(String(defs["NodeId"]?.["pattern"]));
        expect(nodeIdPattern.test("valid_id")).toBe(true);
        expect(nodeIdPattern.test("constructor")).toBe(false);
        expect(nodeIdPattern.test("__proto__")).toBe(false);
        expect(nodeIdPattern.test("prototype")).toBe(false);

        const pathRefPattern = new RegExp(String(defs["PathRef"]?.["pattern"]));
        expect(pathRefPattern.test(".")).toBe(true);
        expect(pathRefPattern.test("./a")).toBe(true);
        expect(pathRefPattern.test("../a")).toBe(true);
        expect(pathRefPattern.test("/a")).toBe(true);
        expect(pathRefPattern.test("$form.dirty")).toBe(true);
        expect(pathRefPattern.test(".bogus")).toBe(false);
        expect(pathRefPattern.test("..bad")).toBe(false);

        expect(defs["SelectOptionGroup"]?.["patternProperties"]).toEqual({
            "^x-": {},
        });
        const layoutProps = defs["LayoutHints"]?.["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        const spanBranches = layoutProps["span"]?.["anyOf"] as Array<
            Record<string, unknown>
        >;
        expect(Array.isArray(spanBranches)).toBe(true);
        expect(
            spanBranches.find((b) => b["type"] === "object")?.[
                "patternProperties"
            ],
        ).toEqual({
            "^x-": {},
        });
        const startBranches = layoutProps["start"]?.["anyOf"] as Array<
            Record<string, unknown>
        >;
        expect(Array.isArray(startBranches)).toBe(true);
        expect(
            startBranches.find((b) => b["type"] === "object")?.[
                "patternProperties"
            ],
        ).toEqual({
            "^x-": {},
        });
        expect(layoutProps["newRow"]?.["type"]).toBe("boolean");
        expect(layoutProps["justify"]?.["enum"]).toEqual([
            "start",
            "center",
            "end",
            "stretch",
        ]);
        expect(layoutProps["align"]?.["enum"]).toEqual([
            "start",
            "center",
            "end",
            "stretch",
        ]);
        const formLayoutProps = defs["FormLayoutHints"]?.[
            "properties"
        ] as Record<string, Record<string, unknown>>;
        expect(formLayoutProps["tracks"]?.["type"]).toBe("integer");
        expect(formLayoutProps["tracks"]?.["minimum"]).toBe(1);
        expect(Array.isArray(formLayoutProps["columns"]?.["anyOf"])).toBe(true);
        const groupLayoutProps = defs["GroupLayoutHints"]?.[
            "properties"
        ] as Record<string, Record<string, unknown>>;
        expect(groupLayoutProps["tracks"]?.["type"]).toBe("integer");
        expect(groupLayoutProps["tracks"]?.["minimum"]).toBe(1);
        expect(Array.isArray(groupLayoutProps["columns"]?.["anyOf"])).toBe(
            true,
        );
        const groupUiProps = defs["GroupUi"]?.["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(groupUiProps["columns"]).toBeUndefined();
        expect(defs["ProviderCache"]?.["patternProperties"]).toEqual({
            "^x-": {},
        });

        const inputNodeBranches = defs["InputNode"]?.["anyOf"] as Array<
            Record<string, unknown>
        >;
        const customFieldBranch = inputNodeBranches?.find((b) => {
            const props = b["properties"] as
                | Record<string, Record<string, unknown>>
                | undefined;
            return (
                typeof props?.["fieldType"]?.["pattern"] === "string" &&
                props["fieldType"]["pattern"].startsWith("^x-")
            );
        });
        expect(customFieldBranch).toBeDefined();
        expect(customFieldBranch?.["additionalProperties"]).not.toBe(false);
    });
});
