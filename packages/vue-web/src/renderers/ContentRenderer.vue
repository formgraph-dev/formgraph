<script setup lang="ts">
import type { ContentController } from "@formgraph/engine/core";
import type { CompiledNode, Content } from "@formgraph/schema";
import { useFormContent } from "@formgraph/vue";
import { computed } from "vue";

defineOptions({ name: "ContentRenderer" });

const props = defineProps<{
    readonly controller: ContentController;
    readonly node: Readonly<Content>;
    readonly compiled: CompiledNode<Content>;
}>();

const { state } = useFormContent(() => props.controller);

const variant = computed(
    () => (props.node.ui as { readonly variant?: string } | undefined)?.variant,
);
</script>

<template>
    <hr v-if="variant === 'divider'" />
    <div v-else-if="variant === 'heading'">
        <h3 v-if="state.label">{{ state.label }}</h3>
        <p v-if="state.description">{{ state.description }}</p>
    </div>
    <aside v-else-if="variant === 'callout'" role="note">
        <strong v-if="state.label">{{ state.label }}</strong>
        <p v-if="state.description">{{ state.description }}</p>
    </aside>
    <div v-else :data-variant="variant">
        <p v-if="state.label">{{ state.label }}</p>
        <p v-if="state.description">{{ state.description }}</p>
    </div>
</template>
