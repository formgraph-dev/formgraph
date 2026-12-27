<script setup lang="ts">
import {
    FormRenderer as CoreFormRenderer,
    type AnyRendererComponent,
    type RendererRegistry,
} from "@formgraph/vue";

import BuiltInFallback from "./renderers/BuiltInFallback.vue";
import { referenceRenderers } from "./renderers/reference.js";

defineOptions({ name: "FormRenderer" });

const props = withDefaults(
    defineProps<{
        readonly renderers?: RendererRegistry | undefined;
        readonly platform?: string | undefined;
        readonly fallback?: AnyRendererComponent | undefined;
        readonly dev?: boolean | undefined;
        readonly onWarning?: ((code: string, path: string) => void) | undefined;
    }>(),
    {
        renderers: () => referenceRenderers,
        platform: "web",
        fallback: () => BuiltInFallback,
        dev: undefined,
    },
);
</script>

<template>
    <CoreFormRenderer
        :renderers="props.renderers ?? referenceRenderers"
        :platform="props.platform ?? 'web'"
        :fallback="props.fallback ?? BuiltInFallback"
        :dev="props.dev"
        :on-warning="props.onWarning"
    />
</template>
