import {
    extractSubmitTargetId,
    type SchemaValidationResult,
    validateBuilderSchemaText,
} from "@formgraph/builder-core";

import type { PlaygroundRegistry } from "./dataSources";

export { extractSubmitTargetId, type SchemaValidationResult };

export function validatePlaygroundSchema(
    schemaText: string,
    registry: PlaygroundRegistry,
): SchemaValidationResult {
    return validateBuilderSchemaText(schemaText, { registry });
}
