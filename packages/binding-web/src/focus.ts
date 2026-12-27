import type { FocusDriver } from "@formgraph/engine";

/**
 * Default web/DOM `FocusDriver`: invokes `.focus()` on any focusable element
 * handle (DOM `HTMLElement` or test double exposing `.focus()`).
 */
export function createWebFocusDriver(): FocusDriver {
    return {
        focus(el: unknown): boolean {
            if (
                el !== null &&
                typeof el === "object" &&
                typeof (el as { focus?: unknown }).focus === "function"
            ) {
                (el as { focus(): void }).focus();
                return true;
            }
            return false;
        },
    };
}
