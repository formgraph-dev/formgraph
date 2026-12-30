<script setup lang="ts">
import type { ContentController } from "@formgraph/engine/core";
import { useFormContent } from "@formgraph/vue";

defineOptions({ name: "BuiltInContentFallback" });

const props = defineProps<{
    readonly controller: ContentController;
}>();

const { state } = useFormContent(() => props.controller);
</script>

<template>
    <div>
        <p v-if="state.label">{{ state.label }}</p>
        <p v-if="state.description">{{ state.description }}</p>
    </div>
</template>
