import {
    FormRenderer as CoreFormRenderer,
    type FormRendererProps,
} from "@formgraph/react";

import { BuiltInFallback } from "./renderers/fallbacks.js";
import { referenceRenderers } from "./renderers/reference.js";

/**
 * Web/DOM `FormRenderer` that wraps `@formgraph/react`'s platform-agnostic
 * `FormRenderer` with `platform="web"`, `referenceRenderers`, and the HTML
 * `BuiltInFallback` as defaults.
 */
export function FormRenderer({
    renderers = referenceRenderers,
    platform = "web",
    fallback = BuiltInFallback,
    dev,
    onWarning,
}: FormRendererProps) {
    return (
        <CoreFormRenderer
            renderers={renderers}
            platform={platform}
            fallback={fallback}
            dev={dev}
            onWarning={onWarning}
        />
    );
}
