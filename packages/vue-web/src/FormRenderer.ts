import {
    FormRenderer as CoreFormRenderer,
    type AnyRendererComponent,
    type FormRendererProps,
    type RendererRegistry,
} from "@formgraph/vue";
import { defineComponent, h, type PropType } from "vue";

import { BuiltInFallback } from "./renderers/fallbacks.js";
import { referenceRenderers } from "./renderers/reference.js";

export type { FormRendererProps };

/**
 * Web/DOM `FormRenderer` that wraps `@formgraph/vue`'s platform-agnostic
 * `FormRenderer` with `platform="web"`, `referenceRenderers`, and the HTML
 * `BuiltInFallback` as defaults.
 */
export const FormRenderer = defineComponent({
    name: "FormRenderer",
    props: {
        renderers: {
            type: Object as PropType<RendererRegistry>,
            default: () => referenceRenderers,
        },
        platform: {
            type: String,
            default: "web",
        },
        fallback: {
            type: [Object, Function] as PropType<
                AnyRendererComponent | undefined
            >,
            default: () => BuiltInFallback,
        },
        dev: {
            type: Boolean as PropType<boolean | undefined>,
            default: undefined,
        },
        onWarning: {
            type: Function as PropType<
                ((code: string, path: string) => void) | undefined
            >,
            default: undefined,
        },
    },
    setup(props) {
        return () =>
            h(CoreFormRenderer, {
                renderers: props.renderers ?? referenceRenderers,
                platform: props.platform ?? "web",
                fallback: props.fallback ?? BuiltInFallback,
                dev: props.dev,
                onWarning: props.onWarning,
            });
    },
});
