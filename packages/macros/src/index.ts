import type { Macro, MacroRegistry } from "@formgraph/schema";

import { carryForward } from "./carry-forward.js";
import { choiceWithOther } from "./choice-with-other.js";
import { hierarchy } from "./hierarchy.js";
import { list } from "./list.js";
import { multiChoiceWithNone } from "./multi-choice-with-none.js";
import { resetWhen } from "./reset-when.js";
import { variable } from "./variable.js";
import { yesNo } from "./yes-no.js";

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
 * Registers all 8 standard macros onto a `MacroRegistry` or engine `Registry`.
 */
export function registerStandardMacros<R extends MacroRegistrar>(
    registry: R,
): R {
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
    return registry;
}
