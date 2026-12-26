import {
    defineBuiltinMacro,
    type Conditions,
    type Macro,
    type MacroOutputNode,
    type Scalar,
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

const MultiChoiceWithNoneArgsSchema = z
    .object({
        macro: z.literal("multi-choice-with-none"),
        id: z.string().min(1),
        label: TextArgSchema.optional(),
        description: TextArgSchema.optional(),
        options: z.array(SelectOptionArgSchema).min(1),
        noneValue: ScalarArgSchema.optional(),
        noneLabel: TextArgSchema.optional(),
        required: z.boolean().optional(),
        minSelected: z.number().int().min(0).optional(),
        maxSelected: z.number().int().min(1).optional(),
        defaultValue: z.array(ScalarArgSchema).optional(),
        conditions: z.record(z.string(), z.unknown()).optional(),
        ui: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough();

export type MultiChoiceWithNoneArgs = z.infer<
    typeof MultiChoiceWithNoneArgsSchema
>;

/**
 * Standard macro `multi-choice-with-none` (docs/design/15-macros.md §7, 16-cookbook.md §4).
 *
 * Expands to a `multi-choice` field with an exclusive "None" option enforced
 * via a self-targeting `set` effect.
 */
export const multiChoiceWithNone: Macro = defineBuiltinMacro({
    id: "multi-choice-with-none",
    version: "1.0.0",
    args: MultiChoiceWithNoneArgsSchema,
    expand(node): MacroOutputNode {
        const args = node as unknown as MultiChoiceWithNoneArgs;
        const noneValue: Scalar = args.noneValue ?? "none";
        const noneLabel: Text = args.noneLabel ?? "None of the above";

        const hasNoneOption = args.options.some(
            (opt) => opt.value === noneValue,
        );
        const items: SelectOption[] = hasNoneOption
            ? [...args.options]
            : [...args.options, { value: noneValue, label: noneLabel }];

        const conditions: Conditions = {
            ...(args.conditions as Conditions | undefined),
            ...(args.required !== undefined ? { required: args.required } : {}),
        };

        const selfRef = `./${args.id}` as `./${string}`;

        return {
            kind: "field",
            id: args.id,
            fieldType: "multi-choice",
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.description !== undefined
                ? { description: args.description }
                : {}),
            options: items,
            ...(args.defaultValue !== undefined
                ? { defaultValue: args.defaultValue }
                : {}),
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
            effects: [
                {
                    target: selfRef,
                    action: "set",
                    value: [noneValue],
                    when: {
                        lang: "json-logic",
                        expr: {
                            and: [
                                { in: [noneValue, { var: selfRef }] },
                                { ">": [{ count: { var: selfRef } }, 1] },
                            ],
                        },
                    },
                },
            ],
        };
    },
});
