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

const ChoiceWithOtherArgsSchema = z
    .object({
        macro: z.literal("choice-with-other"),
        id: z.string().min(1),
        label: TextArgSchema.optional(),
        description: TextArgSchema.optional(),
        options: z.array(SelectOptionArgSchema).min(1),
        otherValue: ScalarArgSchema.optional(),
        otherLabel: TextArgSchema.optional(),
        otherId: z.string().min(1).optional(),
        otherFieldLabel: TextArgSchema.optional(),
        otherRequired: z.boolean().optional(),
        otherMaxLength: z.number().int().min(1).optional(),
        required: z.boolean().optional(),
        defaultValue: ScalarArgSchema.optional(),
        conditions: z.record(z.string(), z.unknown()).optional(),
        whenHidden: z.enum(["keep", "clear", "exclude"]).optional(),
        ui: z.record(z.string(), z.unknown()).optional(),
        otherUi: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough();

export type ChoiceWithOtherArgs = z.infer<typeof ChoiceWithOtherArgsSchema>;

/**
 * Standard macro `choice-with-other` (docs/design/15-macros.md §7, 16-cookbook.md §3).
 *
 * Expands to a `choice` field plus a sibling `text` field visible (and optionally
 * required) when the `otherValue` option is selected, with `whenHidden: "clear"`.
 */
export const choiceWithOther: Macro = defineBuiltinMacro({
    id: "choice-with-other",
    version: "1.0.0",
    args: ChoiceWithOtherArgsSchema,
    expand(node, ctx): MacroOutputNode[] {
        const args = node as unknown as ChoiceWithOtherArgs;
        const otherValue: Scalar = args.otherValue ?? "other";
        const otherLabel: Text = args.otherLabel ?? "Other";
        const otherId = args.otherId ?? ctx.uniqueId("other");
        const otherFieldLabel: Text = args.otherFieldLabel ?? "Please specify";
        const otherRequired = args.otherRequired ?? true;

        const hasOtherOption = args.options.some(
            (opt) => opt.value === otherValue,
        );
        const items: SelectOption[] = hasOtherOption
            ? [...args.options]
            : [...args.options, { value: otherValue, label: otherLabel }];

        const choiceConditions: Conditions = {
            ...(args.conditions as Conditions | undefined),
            ...(args.required !== undefined ? { required: args.required } : {}),
        };

        const isOtherSelected = {
            lang: "json-logic" as const,
            expr: { "===": [{ var: `./${args.id}` }, otherValue] },
        };

        const choiceNode: MacroOutputNode = {
            kind: "field",
            id: args.id,
            fieldType: "choice",
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.description !== undefined
                ? { description: args.description }
                : {}),
            options: items,
            ...(args.defaultValue !== undefined
                ? { defaultValue: args.defaultValue }
                : {}),
            ...(Object.keys(choiceConditions).length > 0
                ? { conditions: choiceConditions }
                : {}),
            ...(args.whenHidden !== undefined
                ? { whenHidden: args.whenHidden }
                : {}),
            ...(args.ui !== undefined
                ? { ui: args.ui as Record<string, never> }
                : {}),
        };

        const otherConditions: Conditions = {
            visible: isOtherSelected,
            ...(otherRequired ? { required: isOtherSelected } : {}),
        };

        const otherNode: MacroOutputNode = {
            kind: "field",
            id: otherId,
            fieldType: "text",
            label: otherFieldLabel,
            whenHidden: "clear",
            ...(args.otherMaxLength !== undefined
                ? { maxLength: args.otherMaxLength }
                : {}),
            conditions: otherConditions,
            ...(args.otherUi !== undefined
                ? { ui: args.otherUi as Record<string, never> }
                : {}),
        };

        return [choiceNode, otherNode];
    },
});
