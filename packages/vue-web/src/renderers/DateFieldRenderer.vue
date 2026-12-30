<script setup lang="ts">
import {
    describeBy,
    formatDateInputValue,
    parseDateInputValue,
    resolveDateInputType,
} from "@formgraph/binding-web";
import type { FieldController } from "@formgraph/engine/core";
import type { CompiledNode, Field } from "@formgraph/schema";
import { useFormField, useRegisterElement } from "@formgraph/vue";
import { computed } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "DateFieldRenderer" });

const props = defineProps<{
    readonly controller: FieldController<string | null>;
    readonly node: Readonly<Field>;
    readonly compiled: CompiledNode<Field>;
}>();

const { state, setValue, onFocus, onBlur, ids } = useFormField<string | null>(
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

const inputType = computed(() => resolveDateInputType(props.node));
const formattedValue = computed(() =>
    formatDateInputValue(state.value.value, props.node),
);

function handleInput(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.validity?.badInput) {
        props.controller.setInputError("Invalid date or time value");
        return;
    }
    const raw = input.value;
    if (raw === "") {
        props.controller.setInputError(null);
        setValue(null);
        return;
    }
    const parsed = parseDateInputValue(raw, props.node);
    if (parsed === null) {
        props.controller.setInputError("Invalid date or time value");
        return;
    }
    props.controller.setInputError(null);
    setValue(parsed);
}
</script>

<template>
    <div>
        <label v-if="state.label" :id="ids.label" :for="ids.input">
            {{ state.label }}
        </label>
        <p v-if="state.description" :id="ids.description">
            {{ state.description }}
        </p>
        <input
            :id="ids.input"
            :ref="inputRef"
            :type="inputType"
            :data-testid="state.testId || undefined"
            :value="formattedValue"
            :disabled="state.disabled"
            :readonly="state.readOnly"
            :required="state.required"
            :aria-invalid="state.severity === 'error' ? 'true' : undefined"
            :aria-required="state.required ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="handleInput"
            @focus="onFocus"
            @blur="onBlur"
        />
        <FieldFeedback :id="ids.feedback" :feedback="state.feedback" />
    </div>
</template>
