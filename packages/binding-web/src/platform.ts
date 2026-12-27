import { createAdapterFormEngine } from "@formgraph/binding-core";
import type { CreateFormEngineOptions, FormEngine } from "@formgraph/engine";

import { createWebFocusDriver } from "./focus.js";

/**
 * Convenience wrapper around `createAdapterFormEngine` that installs
 * `createWebFocusDriver()` as the default `focusDriver` for web/DOM adapters.
 */
export function createWebFormEngine(
    options: CreateFormEngineOptions,
): FormEngine {
    return createAdapterFormEngine({
        ...options,
        focusDriver: options.focusDriver ?? createWebFocusDriver(),
    });
}
