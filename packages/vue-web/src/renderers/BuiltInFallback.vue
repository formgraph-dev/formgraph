<script setup lang="ts">
import { isDevRuntime } from "@formgraph/binding-web";
import type {
    ContentController,
    FieldController,
} from "@formgraph/engine/core";
import type { CompiledNode, Field, Node } from "@formgraph/schema";
import type { FieldRendererProps } from "@formgraph/vue";
import { computed } from "vue";

import BuiltInContentFallback from "./BuiltInContentFallback.vue";
import DiagnosticFallback from "./DiagnosticFallback.vue";
import ReadOnlyFallback from "./ReadOnlyFallback.vue";

defineOptions({ name: "BuiltInFallback" });

const props = withDefaults(
    defineProps<{
        readonly controller: unknown;
        readonly node: Readonly<Node>;
        readonly compiled: CompiledNode;
        readonly dev?: boolean | undefined;
    }>(),
    {
        dev: undefined,
    },
);

const fieldFallback = computed(() =>
    (props.dev ?? isDevRuntime()) ? DiagnosticFallback : ReadOnlyFallback,
);
</script>

<template>
    <component
        :is="fieldFallback"
        v-if="compiled.kind === 'field'"
        :controller="controller as FieldController"
        :node="node as Readonly<Field>"
        :compiled="compiled as FieldRendererProps['compiled']"
    />
    <BuiltInContentFallback
        v-else-if="compiled.kind === 'content'"
        :controller="controller as ContentController"
    />
    <slot v-else />
</template>
