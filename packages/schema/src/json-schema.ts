import { z } from "zod";

import { FormSchemaInputValidator } from "./schemas.js";

export type JsonSchema = Record<string, unknown>;

/**
 * Generates the draft 2020-12 JSON Schema for `FormSchemaInput` directly from
 * the Zod schema schemas via `z.toJSONSchema` (D21).
 */
export function generateFormJsonSchema(): JsonSchema {
    return z.toJSONSchema(FormSchemaInputValidator, {
        target: "draft-2020-12",
        unrepresentable: "any",
        override(ctx) {
            const jsonSchema = ctx.jsonSchema as Record<string, unknown>;
            if (jsonSchema["openUi"] === true) {
                delete jsonSchema["openUi"];
                delete jsonSchema["extensible"];
                jsonSchema["additionalProperties"] = true;
            } else if (jsonSchema["extensible"] === true) {
                delete jsonSchema["extensible"];
                jsonSchema["additionalProperties"] = false;
                jsonSchema["patternProperties"] = { "^x-": {} };
            }
        },
    }) as JsonSchema;
}
