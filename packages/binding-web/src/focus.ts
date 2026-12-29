import type { FocusDriver } from "@formgraph/engine";

function isRenderedElement(el: unknown): boolean {
    if (typeof Element === "undefined" || !(el instanceof Element)) {
        return true;
    }
    if (!el.isConnected) return false;
    if (
        typeof (el as { checkVisibility?: unknown }).checkVisibility ===
        "function"
    ) {
        return (el as { checkVisibility(): boolean }).checkVisibility();
    }
    if (typeof HTMLElement !== "undefined" && el instanceof HTMLElement) {
        if (el.offsetParent !== null) return true;
        if (typeof getComputedStyle === "function") {
            let cur: HTMLElement | null = el;
            while (cur) {
                if (getComputedStyle(cur).display === "none") return false;
                cur = cur.parentElement;
            }
            if (getComputedStyle(el).position === "fixed") return true;
        }
        return false;
    }
    return true;
}

/**
 * Default web/DOM `FocusDriver`: invokes `.focus()` on any rendered, focusable
 * element handle (DOM `HTMLElement` or test double exposing `.focus()`).
 * Returns `false` for detached or hidden (`display: none`) DOM elements so the
 * engine can run reveal hooks (e.g. switching wizard steps) before retrying.
 */
export function createWebFocusDriver(): FocusDriver {
    return {
        focus(el: unknown): boolean {
            if (
                el !== null &&
                typeof el === "object" &&
                typeof (el as { focus?: unknown }).focus === "function"
            ) {
                if (!isRenderedElement(el)) return false;
                (el as { focus(): void }).focus();
                return true;
            }
            return false;
        },
    };
}
