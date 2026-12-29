import type {
    Macro,
    MacroRegistry,
    RegistryEntries,
    schemaTypes,
} from "@formgraph/schema";

import { carryForward, type CarryForwardArgs } from "./carry-forward.js";
import {
    choiceWithOther,
    type ChoiceWithOtherArgs,
} from "./choice-with-other.js";
import { hierarchy, type HierarchyArgs } from "./hierarchy.js";
import { list, type ListArgs } from "./list.js";
import {
    multiChoiceWithNone,
    type MultiChoiceWithNoneArgs,
} from "./multi-choice-with-none.js";
import { resetWhen, type ResetWhenArgs } from "./reset-when.js";
import { variable, type VariableArgs } from "./variable.js";
import { yesNo, type YesNoArgs } from "./yes-no.js";

export { carryForward, type CarryForwardArgs } from "./carry-forward.js";
export {
    choiceWithOther,
    type ChoiceWithOtherArgs,
} from "./choice-with-other.js";
export { hierarchy, type HierarchyArgs } from "./hierarchy.js";
export { list, type ListArgs } from "./list.js";
export {
    multiChoiceWithNone,
    type MultiChoiceWithNoneArgs,
} from "./multi-choice-with-none.js";
export { resetWhen, type ResetWhenArgs } from "./reset-when.js";
export { variable, type VariableArgs } from "./variable.js";
export { yesNo, type YesNoArgs } from "./yes-no.js";

export interface StandardMacroEntries {
    readonly "choice-with-other": {
        readonly params: ChoiceWithOtherArgs;
        readonly output: unknown;
    };
    readonly "multi-choice-with-none": {
        readonly params: MultiChoiceWithNoneArgs;
        readonly output: unknown;
    };
    readonly "carry-forward": {
        readonly params: CarryForwardArgs;
        readonly output: unknown;
    };
    readonly variable: {
        readonly params: VariableArgs;
        readonly output: unknown;
    };
    readonly "yes-no": {
        readonly params: YesNoArgs;
        readonly output: unknown;
    };
    readonly list: {
        readonly params: ListArgs;
        readonly output: unknown;
    };
    readonly "reset-when": {
        readonly params: ResetWhenArgs;
        readonly output: unknown;
    };
    readonly hierarchy: {
        readonly params: HierarchyArgs;
        readonly output: unknown;
    };
}

export type WithStandardMacros<R> = R extends {
    readonly [schemaTypes]?: RegistryEntries;
}
    ? R & {
          readonly [schemaTypes]?: {
              readonly macros: StandardMacroEntries;
          };
      }
    : R;

/**
 * All 8 standard Formgraph macros from `docs/design/15-macros.md` §7.
 */
export const standardMacros: readonly Macro[] = [
    choiceWithOther,
    multiChoiceWithNone,
    carryForward,
    variable,
    yesNo,
    list,
    resetWhen,
    hierarchy,
];

/**
 * Accepts either a `@formgraph/schema` `MacroRegistry` (`register(macro)`)
 * or a `@formgraph/engine` `Registry` (`macro(id, macro)`).
 */
export type MacroRegistrar =
    | Pick<MacroRegistry, "register">
    | { macro(id: string, macro: Macro): unknown };

/**
 * Registers all 8 standard macros onto a `MacroRegistry` or engine `Registry`,
 * preserving typed macro entries for `defineSchema` when passed a typed `Registry`.
 */
export function registerStandardMacros<R extends MacroRegistrar>(
    registry: R,
): WithStandardMacros<R> {
    for (const m of standardMacros) {
        if ("register" in registry && typeof registry.register === "function") {
            registry.register(m);
        } else if (
            "macro" in registry &&
            typeof registry.macro === "function"
        ) {
            registry.macro(m.id, m);
        }
    }
    return registry as unknown as WithStandardMacros<R>;
}
