<script setup lang="ts">
import type { ScopeController } from "@formgraph/engine/core";
import type { CompiledNode, Group } from "@formgraph/schema";
import {
    useFormEngineRef,
    useRegisterElement,
    useFormScopeController,
} from "@formgraph/vue";
import { computed } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "GroupRenderer" });

const props = defineProps<{
    readonly controller: ScopeController;
    readonly node: Readonly<Group>;
    readonly compiled: CompiledNode<Group>;
}>();

const engineRef = useFormEngineRef();
const { state } = useFormScopeController(() => props.controller);
const refEl = useRegisterElement(() => props.controller);

const label = computed(() =>
    props.node.label
        ? engineRef.value.resolveText(props.node.label, state.value.path)
        : undefined,
);
const description = computed(() =>
    props.node.description
        ? engineRef.value.resolveText(props.node.description, state.value.path)
        : undefined,
);
</script>

<template>
    <fieldset
        :ref="refEl"
        tabindex="-1"
        :data-testid="state.testId || undefined"
        :disabled="state.disabled"
    >
        <legend v-if="label">{{ label }}</legend>
        <p v-if="description">{{ description }}</p>
        <slot />
        <FieldFeedback
            :id="`${controller.path}-feedback`"
            :feedback="state.feedback"
        />
    </fieldset>
</template>
