import {
    FormRenderer as BaseFormRenderer,
    type FormRendererProps,
} from "@formgraph/solid";
import type { Element as SolidElement } from "solid-js";

import { BuiltInFallback } from "./renderers/fallbacks.js";
import { referenceRenderers } from "./renderers/reference.js";

/**
 * Web-wired `FormRenderer` that defaults to the unstyled HTML
 * `referenceRenderers`, `platform="web"`, and `BuiltInFallback`.
 */
export function FormRenderer(props: FormRendererProps): SolidElement {
    return (
        <BaseFormRenderer
            renderers={props.renderers ?? referenceRenderers}
            fallback={props.fallback ?? BuiltInFallback}
            platform={props.platform ?? "web"}
            dev={props.dev}
            onWarning={props.onWarning}
        />
    );
}
