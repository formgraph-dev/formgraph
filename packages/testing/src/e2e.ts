import { formatTestId, type TestIdsOptions } from "@formgraph/engine/core";

export interface FieldSelectorOptions extends TestIdsOptions {
    /**
     * HTML attribute used to match test ids. Defaults to `"data-testid"`.
     * Pass e.g. `"data-test"` or `"data-cy"` if your app uses a different attribute.
     */
    readonly attribute?: string;
}

/**
 * Format the raw test id string for a data path using the engine's `testIds` convention
 * (`docs/design/11-rendering-and-adapters.md` §8.1).
 *
 * Examples:
 * - `formatFieldTestId("addresses[0].city")` → `"addresses.0.city"`
 * - `formatFieldTestId("addresses[0].city", { prefix: "checkout" })` → `"checkout:addresses.0.city"`
 */
export function formatFieldTestId(
    path: string,
    options?: TestIdsOptions,
): string {
    return formatTestId(path, options);
}

/**
 * Build a CSS attribute selector for a field's test id (`docs/design/16-cookbook.md` §24).
 *
 * Example:
 * ```ts
 * await page.locator(fieldSelector("addresses[0].city", { prefix: "checkout" })).fill("Berlin");
 * // → '[data-testid="checkout:addresses.0.city"]'
 * ```
 */
export function fieldSelector(
    path: string,
    options?: FieldSelectorOptions,
): string {
    const attr = options?.attribute ?? "data-testid";
    const id = formatTestId(path, options);
    const escaped = id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `[${attr}="${escaped}"]`;
}

export type { TestIdsOptions };
