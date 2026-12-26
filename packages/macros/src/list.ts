import {
    defineBuiltinMacro,
    type Conditions,
    type InputField,
    type Json,
    type Macro,
    type MacroOutputNode,
    type Text,
    type ValidationRule,
} from "@formgraph/schema";
import { z } from "zod";

const TextArgSchema: z.ZodType<Text> = z.union([
    z.string(),
    z.record(z.string(), z.unknown()),
]) as z.ZodType<Text>;

const ListArgsSchema = z
    .object({
        macro: z.literal("list"),
        id: z.string().min(1),
        label: TextArgSchema.optional(),
        description: TextArgSchema.optional(),
        itemId: z.string().min(1).optional(),
        itemLabel: TextArgSchema.optional(),
        itemFieldType: z
            .enum(["text", "number", "boolean", "date-time", "choice"])
            .optional(),
        itemConfig: z
            .object({
                validations: z
                    .array(z.record(z.string(), z.unknown()))
                    .optional(),
                conditions: z.record(z.string(), z.unknown()).optional(),
                effects: z.array(z.record(z.string(), z.unknown())).optional(),
            })
            .passthrough()
            .optional(),
        itemValidations: z.array(z.record(z.string(), z.unknown())).optional(),
        minItems: z.number().int().min(0).optional(),
        maxItems: z.number().int().min(0).optional(),
        reorderable: z.boolean().optional(),
        defaultValue: z.array(z.unknown()).optional(),
        conditions: z.record(z.string(), z.unknown()).optional(),
        ui: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough();

export type ListArgs = z.infer<typeof ListArgsSchema>;

/**
 * Standard macro `list` (docs/design/15-macros.md §7, 16-cookbook.md §11).
 *
 * Expands to an `array` node whose `item` is a single scalar field.
 */
export const list: Macro = defineBuiltinMacro({
    id: "list",
    version: "1.0.0",
    args: ListArgsSchema,
    expand(node): MacroOutputNode {
        const args = node as unknown as ListArgs;
        const itemId = args.itemId ?? "value";
        const itemFieldType = args.itemFieldType ?? "text";

        const itemField = {
            ...args.itemConfig,
            kind: "field" as const,
            id: itemId,
            fieldType: itemFieldType,
            ...(args.itemLabel !== undefined ? { label: args.itemLabel } : {}),
            ...(args.itemValidations !== undefined
                ? {
                      validations:
                          args.itemValidations as unknown as ValidationRule[],
                  }
                : {}),
        } as unknown as InputField;

        return {
            kind: "array",
            id: args.id,
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.description !== undefined
                ? { description: args.description }
                : {}),
            item: itemField,
            ...(args.minItems !== undefined ? { minItems: args.minItems } : {}),
            ...(args.maxItems !== undefined ? { maxItems: args.maxItems } : {}),
            ...(args.reorderable !== undefined
                ? { reorderable: args.reorderable }
                : {}),
            ...(args.defaultValue !== undefined
                ? { defaultValue: args.defaultValue as Json[] }
                : {}),
            ...(args.conditions !== undefined
                ? { conditions: args.conditions as Conditions }
                : {}),
            ...(args.ui !== undefined
                ? { ui: args.ui as Record<string, never> }
                : {}),
        };
    },
});
