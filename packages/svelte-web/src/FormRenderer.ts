import type { FormRendererProps } from "@formgraph/svelte";
import type { Component } from "svelte";

import FormRendererSvelte from "./FormRenderer.svelte";

export type { FormRendererProps };

/**
 * Web `<FormRenderer>` pre-wired with `platform="web"` and `BuiltInFallback`.
 */
export const FormRenderer: Component<FormRendererProps> = FormRendererSvelte;
