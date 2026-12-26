import {
    defineBuiltinMacro,
    type Condition,
    type Effect,
    type Macro,
    type MacroOutputNode,
} from "@formgraph/schema";
import { z } from "zod";

const FieldNodeInputSchema = z
    .object({
        kind: z.literal("field"),
        id: z.string().min(1),
        fieldType: z.string().min(1),
        effects: z.array(z.record(z.string(), z.unknown())).optional(),
        validations: z.array(z.record(z.string(), z.unknown())).optional(),
        conditions: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough();

const ResetWhenArgsSchema = z.object({
    macro: z.literal("reset-when"),
    id: z.string().min(1),
    sources: z.array(FieldNodeInputSchema).min(1).max(32),
    target: FieldNodeInputSchema,
    when: z.union([z.boolean(), z.record(z.string(), z.unknown())]).optional(),
    action: z.enum(["reset", "clear", "revert"]).optional(),
});

export type ResetWhenArgs = z.infer<typeof ResetWhenArgsSchema>;

/**
 * Standard macro `reset-when` (docs/design/15-macros.md §7, 16-cookbook.md §6).
 *
 * Pure local expansion: attaches a plain `reset` / `clear` / `revert` effect
 * targeting `./<target.id>` onto each watched field in `sources`, and emits
 * the source fields followed by `target`.
 */
export const resetWhen: Macro = defineBuiltinMacro({
    id: "reset-when",
    version: "1.0.0",
    args: ResetWhenArgsSchema,
    expand(node): MacroOutputNode[] {
        const args = node as unknown as ResetWhenArgs;
        const action = args.action ?? "reset";
        const effect: Effect = {
            target: `./${args.target.id}`,
            action,
            ...(args.when !== undefined
                ? { when: args.when as Condition }
                : {}),
        };

        const sourceNodes: MacroOutputNode[] = args.sources.map((src) => {
            const existing = (src.effects ?? []) as unknown as Effect[];
            return {
                ...(src as unknown as Record<string, unknown>),
                effects: [...existing, effect],
            } as unknown as MacroOutputNode;
        });

        const targetNode: MacroOutputNode = {
            ...(args.target as unknown as Record<string, unknown>),
        } as unknown as MacroOutputNode;

        return [...sourceNodes, targetNode];
    },
});
