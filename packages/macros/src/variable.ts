import {
    defineBuiltinMacro,
    type Expression,
    type Macro,
    type MacroOutputNode,
    type Text,
} from "@formgraph/schema";
import { z } from "zod";

const TextArgSchema: z.ZodType<Text> = z.union([
    z.string(),
    z.record(z.string(), z.unknown()),
]) as z.ZodType<Text>;

const ExpressionArgSchema: z.ZodType<Expression> = z.object({
    lang: z.string().min(1),
    expr: z.unknown(),
}) as z.ZodType<Expression>;

const VariableArgsSchema = z
    .object({
        macro: z.literal("variable"),
        id: z.string().min(1),
        fieldType: z.enum(["number", "text", "boolean"]).optional(),
        expr: ExpressionArgSchema,
        label: TextArgSchema.optional(),
        serialize: z.boolean().optional(),
    })
    .passthrough();

export type VariableArgs = z.infer<typeof VariableArgsSchema>;

/**
 * Standard macro `variable` (docs/design/15-macros.md §7, 16-cookbook.md §2).
 *
 * Expands to a hidden computed field with `whenHidden: "exclude"` (or `"keep"`
 * when `serialize: true`), readable by other expressions like any other path.
 */
export const variable: Macro = defineBuiltinMacro({
    id: "variable",
    version: "1.0.0",
    args: VariableArgsSchema,
    expand(node): MacroOutputNode {
        const args = node as unknown as VariableArgs;
        const fieldType = args.fieldType ?? "number";
        const whenHidden = args.serialize === true ? "keep" : "exclude";

        return {
            kind: "field",
            id: args.id,
            fieldType,
            ...(args.label !== undefined ? { label: args.label } : {}),
            conditions: { visible: false },
            whenHidden,
            computed: { expr: args.expr },
        };
    },
});
