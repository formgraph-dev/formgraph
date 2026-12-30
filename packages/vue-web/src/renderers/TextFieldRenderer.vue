<script setup lang="ts">
import { describeBy } from "@formgraph/binding-web";
import type { FieldController } from "@formgraph/engine/core";
import type { CompiledNode, Field } from "@formgraph/schema";
import { useFormField, useRegisterElement } from "@formgraph/vue";
import { computed } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "TextFieldRenderer" });

const props = defineProps<{
    readonly controller: FieldController<string>;
    readonly node: Readonly<Field>;
    readonly compiled: CompiledNode<Field>;
}>();

const { state, setValue, onFocus, onBlur, ids } = useFormField<string>(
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

const variant = computed(
    () => (props.node.ui as { readonly variant?: string } | undefined)?.variant,
);
const isTextarea = computed(() => variant.value === "textarea");
const inputType = computed(() =>
    variant.value === "password" || variant.value === "x-password"
        ? "password"
        : variant.value === "email" || variant.value === "x-email"
          ? "email"
          : variant.value === "url" || variant.value === "x-url"
            ? "url"
            : "text",
);

function handleTextareaInput(e: Event) {
    setValue((e.target as HTMLTextAreaElement).value);
}

function handleInput(e: Event) {
    setValue((e.target as HTMLInputElement).value);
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
        <textarea
            v-if="isTextarea"
            :id="ids.input"
            :ref="inputRef"
            :data-testid="state.testId || undefined"
            :value="state.value ?? ''"
            :placeholder="state.placeholder || undefined"
            :disabled="state.disabled"
            :readonly="state.readOnly"
            :required="state.required"
            :aria-invalid="state.severity === 'error' ? 'true' : undefined"
            :aria-required="state.required ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="handleTextareaInput"
            @focus="onFocus"
            @blur="onBlur"
        />
        <input
            v-else
            :id="ids.input"
            :ref="inputRef"
            :type="inputType"
            :data-testid="state.testId || undefined"
            :value="state.value ?? ''"
            :placeholder="state.placeholder || undefined"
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
