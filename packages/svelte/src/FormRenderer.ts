import type { FormEngine } from "@formgraph/engine/core";
import type { Component } from "svelte";

import FormRendererSvelte from "./FormRenderer.svelte";
import type {
    AnyRendererComponent,
    RendererRegistry,
} from "./registry.svelte.js";

export interface FormRendererProps {
    readonly engine?: FormEngine | undefined;
    readonly renderers?: RendererRegistry | undefined;
    readonly fallback?: AnyRendererComponent | undefined;
    readonly platform?: string | undefined;
    readonly dev?: boolean | undefined;
    readonly onWarning?: ((code: string, path: string) => void) | undefined;
}

export const FormRenderer: Component<FormRendererProps> = FormRendererSvelte;
