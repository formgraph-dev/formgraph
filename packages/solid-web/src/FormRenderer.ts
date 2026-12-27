import {
    FormRenderer as BaseFormRenderer,
    type FormRendererProps,
} from "@formgraph/solid";
import { createComponent, type Element as SolidElement } from "solid-js";

import { BuiltInFallback } from "./renderers/fallbacks.js";
import { referenceRenderers } from "./renderers/reference.js";

/**
 * Web-wired `FormRenderer` that defaults to the unstyled HTML
 * `referenceRenderers`, `platform="web"`, and `BuiltInFallback`.
 */
export function FormRenderer(props: FormRendererProps): SolidElement {
    return createComponent(BaseFormRenderer, {
        get renderers() {
            return props.renderers ?? referenceRenderers;
        },
        get fallback() {
            return props.fallback ?? BuiltInFallback;
        },
        get platform() {
            return props.platform ?? "web";
        },
        get dev() {
            return props.dev;
        },
        get onWarning() {
            return props.onWarning;
        },
    });
}
