import type { BaseFormRendererProps } from "@formgraph/binding-core";

import type { AnyRendererComponent, RendererRegistry } from "./registry.js";

export interface FormRendererProps extends BaseFormRendererProps<RendererRegistry> {
    /**
     * Optional platform fallback component rendered when no renderer in
     * `renderers` matches a node. When omitted, container nodes render their
     * children inside a `Fragment` and leaf nodes render `null`.
     */
    readonly fallback?: AnyRendererComponent;
}

export { default as FormRenderer } from "./FormRenderer.vue";
