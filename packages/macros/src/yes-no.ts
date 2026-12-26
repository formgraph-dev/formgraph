import {
    defineBuiltinMacro,
    type Conditions,
    type Macro,
    type MacroOutputNode,
    type Scalar,
    type Text,
} from "@formgraph/schema";
import { z } from "zod";

const ScalarArgSchema = z.union([z.string(), z.number(), z.boolean()]);
const TextArgSchema: z.ZodType<Text> = z.union([
    z.string(),
    z.record(z.string(), z.unknown()),
]) as z.ZodType<Text>;

const YesNoArgsSchema = z
    .object({
        macro: z.literal("yes-no"),
        id: z.string().min(1),
        label: TextArgSchema.optional(),
        description: TextArgSchema.optional(),
        yesLabel: TextArgSchema.optional(),
        noLabel: TextArgSchema.optional(),
        yesValue: ScalarArgSchema.optional(),
        noValue: ScalarArgSchema.optional(),
        asBoolean: z.boolean().optional(),
        required: z.boolean().optional(),
        defaultValue: ScalarArgSchema.optional(),
        conditions: z.record(z.string(), z.unknown()).optional(),
        whenHidden: z.enum(["keep", "clear", "exclude"]).optional(),
        ui: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough();

export type YesNoArgs = z.infer<typeof YesNoArgsSchema>;

/**
 * Standard macro `yes-no` (docs/design/15-macros.md §7).
 *
 * Expands to a `choice` field with Yes / No options rendered as a radio group
 * by default (`ui.variant: "radio"`).
 */
export const yesNo: Macro = defineBuiltinMacro({
    id: "yes-no",
    version: "1.0.0",
    args: YesNoArgsSchema,
    expand(node): MacroOutputNode {
        const args = node as unknown as YesNoArgs;
        const yesLabel: Text = args.yesLabel ?? "Yes";
        const noLabel: Text = args.noLabel ?? "No";
        const yesValue: Scalar = args.yesValue ?? true;
        const noValue: Scalar = args.noValue ?? false;

        const conditions: Conditions = {
            ...(args.conditions as Conditions | undefined),
            ...(args.required !== undefined ? { required: args.required } : {}),
        };

        const ui = {
            variant: "radio",
            ...args.ui,
        };

        return {
            kind: "field",
            id: args.id,
            fieldType: "choice",
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.description !== undefined
                ? { description: args.description }
                : {}),
            options: [
                { value: yesValue, label: yesLabel },
                { value: noValue, label: noLabel },
            ],
            ...(args.defaultValue !== undefined
                ? { defaultValue: args.defaultValue }
                : {}),
            ...(Object.keys(conditions).length > 0 ? { conditions } : {}),
            ...(args.whenHidden !== undefined
                ? { whenHidden: args.whenHidden }
                : {}),
            ui: ui as unknown as Record<string, never>,
        };
    },
});
