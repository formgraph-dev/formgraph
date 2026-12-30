<script setup lang="ts">
import { describeBy } from "@formgraph/binding-web";
import type { FieldController } from "@formgraph/engine/core";
import type { CompiledNode, Field } from "@formgraph/schema";
import { useFormField, useRegisterElement } from "@formgraph/vue";
import { computed } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "BooleanFieldRenderer" });

const props = defineProps<{
    readonly controller: FieldController<boolean>;
    readonly node: Readonly<Field>;
    readonly compiled: CompiledNode<Field>;
}>();

const { state, setValue, onFocus, onBlur, ids } = useFormField<boolean>(
    () => props.controller,
);
const inputRef = useRegisterElement(() => props.controller);

const describedBy = computed(() =>
    describeBy(
        Boolean(state.value.description),
        state.value.feedback.length > 0,
        ids.value,
    ),
);

function handleClick(e: Event) {
    if (state.value.readOnly) {
        e.preventDefault();
    }
}

function handleChange(e: Event) {
    const target = e.target as HTMLInputElement;
    if (state.value.readOnly) {
        target.checked = Boolean(state.value.value);
        return;
    }
    setValue(target.checked);
}
</script>

<template>
    <div>
        <input
            :id="ids.input"
            :ref="inputRef"
            type="checkbox"
            :data-testid="state.testId || undefined"
            :checked="Boolean(state.value)"
            :disabled="state.disabled"
            :aria-readonly="state.readOnly ? 'true' : undefined"
            :required="state.required"
            :aria-invalid="state.severity === 'error' ? 'true' : undefined"
            :aria-required="state.required ? 'true' : undefined"
            :aria-describedby="describedBy"
            @click="handleClick"
            @change="handleChange"
            @focus="onFocus"
            @blur="onBlur"
        />
        <label v-if="state.label" :id="ids.label" :for="ids.input">
            {{ state.label }}
        </label>
        <p v-if="state.description" :id="ids.description">
            {{ state.description }}
        </p>
        <FieldFeedback :id="ids.feedback" :feedback="state.feedback" />
    </div>
</template>
