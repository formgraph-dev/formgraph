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

        const props = schema["properties"] as Record<string, unknown>;
        const policies = props["policies"] as Record<string, unknown>;
        const policyProps = policies["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(policyProps["whenHidden"]?.["enum"]).toEqual([
            ...HIDDEN_POLICIES,
        ]);

        const defs = schema["$defs"] as Record<string, Record<string, unknown>>;
        const inputNodeVariants = defs["InputNode"]?.["oneOf"] as Array<
            Record<string, unknown>
        >;
        const dynamicGroup = inputNodeVariants.find((v) => {
            const p = v["properties"] as Record<
                string,
                Record<string, unknown>
            >;
            return p?.["kind"]?.["const"] === "dynamic-group";
        });
        expect(dynamicGroup).toBeDefined();
        const dgProps = dynamicGroup?.["properties"] as Record<
            string,
            Record<string, unknown>
        >;
        expect(dgProps["orphanPolicy"]?.["enum"]).toEqual([...ORPHAN_POLICIES]);
        expect(dgProps["loadingBehavior"]?.["enum"]).toEqual([
            ...LOADING_BEHAVIORS,
        ]);
    });
});
