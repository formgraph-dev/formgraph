import {
    defineBuiltinMacro,
    type Conditions,
    type Macro,
    type MacroOutputNode,
    type SelectOption,
    type Text,
} from "@formgraph/schema";
import { z } from "zod";

const ScalarArgSchema = z.union([z.string(), z.number(), z.boolean()]);
const TextArgSchema: z.ZodType<Text> = z.union([
    z.string(),
    z.record(z.string(), z.unknown()),
]) as z.ZodType<Text>;
const SelectOptionArgSchema: z.ZodType<SelectOption> = z.object({
    value: ScalarArgSchema,
    label: TextArgSchema,
    disabled: z.boolean().optional(),
    group: TextArgSchema.optional(),
    meta: z.record(z.string(), z.unknown()).optional(),
}) as z.ZodType<SelectOption>;

const CarryForwardArgsSchema = z
    .object({
        macro: z.literal("carry-forward"),
        id: z.string().min(1),
        from: z.string().min(1),
        options: z.array(SelectOptionArgSchema).min(1),
        fieldType: z.enum(["choice", "multi-choice"]).optional(),
        label: TextArgSchema.optional(),
        description: TextArgSchema.optional(),
        required: z.boolean().optional(),
        minSelected: z.number().int().min(0).optional(),
        maxSelected: z.number().int().min(1).optional(),
        conditions: z.record(z.string(), z.unknown()).optional(),
        ui: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough();

export type CarryForwardArgs = z.infer<typeof CarryForwardArgsSchema>;

/**
 * Standard macro `carry-forward` (docs/design/15-macros.md §7, 16-cookbook.md §5).
 *
 * Expands to a `choice` or `multi-choice` field whose static options are
 * filtered to values currently selected in `from`.
 */
export const carryForward: Macro = defineBuiltinMacro({
    id: "carry-forward",
    version: "1.0.0",
    args: CarryForwardArgsSchema,
    expand(node): MacroOutputNode {
        const args = node as unknown as CarryForwardArgs;
        const fieldType = args.fieldType ?? "choice";

        const conditions: Conditions = {
            ...(args.conditions as Conditions | undefined),
            ...(args.required !== undefined ? { required: args.required } : {}),
        };

        const optionsSource = {
            source: "static" as const,
            items: [...args.options],
            filter: {
                lang: "json-logic" as const,
                expr: {
                    in: [{ var: "$option.value" }, { var: args.from }],
                },
            },
        };

        if (fieldType === "multi-choice") {
            return {
                kind: "field",
                id: args.id,
                fieldType: "multi-choice",
                ...(args.label !== undefined ? { label: args.label } : {}),
                ...(args.description !== undefined
                    ? { description: args.description }
                    : {}),
                options: optionsSource,
                ...(args.minSelected !== undefined
                    ? { minSelected: args.minSelected }
                    : {}),
                ...(args.maxSelected !== undefined
                    ? { maxSelected: args.maxSelected }
                    : {}),
                ...(Object.keys(conditions).length > 0 ? { conditions } : {}),
                ...(args.ui !== undefined
                    ? { ui: args.ui as Record<string, never> }
                    : {}),
            };
        }

        return {
            kind: "field",
            id: args.id,
            fieldType: "choice",
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.description !== undefined
                ? { description: args.description }
                : {}),
            options: optionsSource,
            ...(Object.keys(conditions).length > 0 ? { conditions } : {}),
            ...(args.ui !== undefined
                ? { ui: args.ui as Record<string, never> }
                : {}),
        };
    },
});
