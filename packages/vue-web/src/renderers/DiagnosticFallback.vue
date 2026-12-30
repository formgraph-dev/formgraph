<script setup lang="ts">
import { describeBy, truncateJson } from "@formgraph/binding-web";
import type { FieldController } from "@formgraph/engine/core";
import type { Field } from "@formgraph/schema";
import {
    useFormField,
    useRegisterElement,
    type FieldRendererProps,
} from "@formgraph/vue";
import { computed } from "vue";

defineOptions({ name: "DiagnosticFallback" });

const props = defineProps<{
    readonly controller: FieldController;
    readonly node: Readonly<Field>;
    readonly compiled: FieldRendererProps["compiled"];
}>();

const { state, ids, onFocus, onBlur } = useFormField(() => props.controller);
const registerRef = useRegisterElement(() => props.controller);

const hasFeedback = computed(() => state.value.feedback.length > 0);
const describedBy = computed(() =>
    describeBy(Boolean(state.value.description), hasFeedback.value, ids.value),
);
</script>

<template>
    <div
        data-formgraph-fallback="diagnostic"
        :data-testid="state.testId || undefined"
        :style="{
            border: '1px dashed #d97706',
            padding: '0.5rem',
            backgroundColor: '#fffbeb',
        }"
    >
        <label :id="ids.label" :for="ids.input">
            {{ `${state.label || node.id} (${node.fieldType})` }}
        </label>
        <p v-if="state.description" :id="ids.description">
            {{ state.description }}
        </p>
        <div
            :id="ids.input"
            :ref="registerRef"
            tabindex="-1"
            role="textbox"
            aria-readonly="true"
            :aria-labelledby="ids.label"
            :aria-describedby="describedBy"
            :aria-invalid="state.severity === 'error' ? 'true' : undefined"
            :aria-required="state.required ? 'true' : undefined"
            @focus="onFocus"
            @blur="onBlur"
        >
            <code>{{ `${state.path}: ${truncateJson(state.value)}` }}</code>
            <p>
                {{
                    `No renderer registered for fieldType "${node.fieldType}". Add a renderer or a contract fallback.`
                }}
            </p>
        </div>
        <div v-if="hasFeedback" :id="ids.feedback" role="alert">
            <p v-for="(n, i) in state.feedback" :key="`${n.code}-${i}`">
                {{ n.message }}
            </p>
        </div>
    </div>
</template>
