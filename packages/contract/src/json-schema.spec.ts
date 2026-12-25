import { describe, expect, test } from "vitest";

import { HIDDEN_POLICIES, LOADING_BEHAVIORS, ORPHAN_POLICIES } from "./enums";
import { generateContractJsonSchema } from "./json-schema";

describe("generateContractJsonSchema", () => {
    test("derives JSON Schema enums from the D21 const tuples", () => {
        const schema = generateContractJsonSchema();
        expect(schema["$schema"]).toBe(
            "https://json-schema.org/draft/2020-12/schema",
        );
        expect(schema["title"]).toBe("FormContractInput");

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
            expect(branch["patternProperties"]).toEqual({ "^x-": {} });
        }
    });
});
