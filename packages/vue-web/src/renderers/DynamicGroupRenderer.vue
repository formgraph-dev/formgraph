<script setup lang="ts">
import type { DynamicGroupController } from "@formgraph/engine/core";
import type { CompiledNode, DynamicGroup } from "@formgraph/schema";
import {
    useFormDynamicGroup,
    useFormEngineRef,
    useRegisterElement,
    useFormScopeController,
} from "@formgraph/vue";
import { computed } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "DynamicGroupRenderer" });

const props = defineProps<{
    readonly controller: DynamicGroupController;
    readonly node: Readonly<DynamicGroup>;
    readonly compiled: CompiledNode<DynamicGroup>;
}>();

const engineRef = useFormEngineRef();
const { state: dynState } = useFormDynamicGroup(() => props.controller);
const { state: scopeState, controller: scopeController } =
    useFormScopeController();
const refEl = useRegisterElement(() => scopeController.value);

const label = computed(() =>
    props.node.label
        ? engineRef.value.resolveText(props.node.label, scopeState.value.path)
        : undefined,
);
const description = computed(() =>
    props.node.description
        ? engineRef.value.resolveText(
              props.node.description,
              scopeState.value.path,
          )
        : undefined,
);

function handleRetry() {
    void props.controller.retry();
}
</script>

<template>
    <fieldset
        :ref="refEl"
        tabindex="-1"
        :data-testid="scopeState.testId || undefined"
        :data-status="dynState.status"
        :disabled="scopeState.disabled"
    >
        <legend v-if="label">{{ label }}</legend>
        <p v-if="description">{{ description }}</p>
        <p v-if="dynState.status === 'loading'" role="status">Loading...</p>
        <div v-if="dynState.status === 'error'" role="alert">
            <p>{{ dynState.error?.message ?? "Failed to load group" }}</p>
            <button type="button" @click="handleRetry">Retry</button>
        </div>
        <slot />
        <FieldFeedback
            :id="`${scopeState.path}-feedback`"
            :feedback="scopeState.feedback"
        />
    </fieldset>
</template>
