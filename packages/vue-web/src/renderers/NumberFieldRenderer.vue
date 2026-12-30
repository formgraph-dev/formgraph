<script setup lang="ts">
import { describeBy, parseNumberInput } from "@formgraph/binding-web";
import type { FieldController, Notice } from "@formgraph/engine/core";
import type { CompiledNode, Field } from "@formgraph/schema";
import { useFormField, useRegisterElement } from "@formgraph/vue";
import { computed, ref, watch } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "NumberFieldRenderer" });

const props = defineProps<{
    readonly controller: FieldController<number | null>;
    readonly node: Readonly<Field>;
    readonly compiled: CompiledNode<Field>;
}>();

const { state, setValue, onFocus, onBlur, ids } = useFormField<number | null>(
    () => props.controller,
);
const inputRef = useRegisterElement(() => props.controller);

const draft = ref<string>(
    state.value.value === null || state.value.value === undefined
        ? ""
        : String(state.value.value),
);
const focused = ref(false);
const hasInputError = (feedback: readonly Notice[]) =>
    feedback.some((n) => n.source === "input");
let hasLocalWrite = false;
let lastLocalWrite: number | null | undefined;

watch(
    () => [state.value.value, hasInputError(state.value.feedback)] as const,
    ([val, inputErr], prev) => {
        const isOwnWrite = hasLocalWrite && Object.is(val, lastLocalWrite);
        hasLocalWrite = false;
        if (isOwnWrite) return;
        const prevInputErr = prev?.[1] ?? false;
        if (
            !inputErr &&
            (!focused.value || prevInputErr || val !== prev?.[0])
        ) {
            draft.value = val === null || val === undefined ? "" : String(val);
        }
    },
);

const describedBy = computed(() =>
    describeBy(
        Boolean(state.value.description),
        state.value.feedback.length > 0,
        ids.value,
    ),
);

const isInteger = computed(
    () =>
        (props.node.ui as { readonly variant?: string } | undefined)
            ?.variant === "x-integer",
);

const displayValue = computed(() => {
    const s = state.value;
    const inputErr = hasInputError(s.feedback);
    return focused.value || inputErr
        ? draft.value
        : s.value === null || s.value === undefined
          ? ""
          : String(s.value);
});

function handleInput(e: Event) {
    const raw = (e.target as HTMLInputElement).value;
    draft.value = raw;
    const result = parseNumberInput(raw, isInteger.value);
    if (result.kind === "empty") {
        hasLocalWrite = true;
        lastLocalWrite = null;
        props.controller.setInputError(null);
        setValue(null);
    } else if (result.kind === "invalid") {
        props.controller.setInputError(result.message);
    } else {
        hasLocalWrite = true;
        lastLocalWrite = result.value;
        props.controller.setInputError(null);
        setValue(result.value);
    }
}

function handleFocus() {
    focused.value = true;
    if (!hasInputError(state.value.feedback)) {
        draft.value =
            state.value.value === null || state.value.value === undefined
                ? ""
                : String(state.value.value);
    }
    onFocus();
}

function handleBlur() {
    focused.value = false;
    if (!hasInputError(state.value.feedback)) {
        draft.value =
            state.value.value === null || state.value.value === undefined
                ? ""
                : String(state.value.value);
    }
    onBlur();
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
            type="text"
            :inputmode="isInteger ? 'numeric' : 'decimal'"
            :data-testid="state.testId || undefined"
            :value="displayValue"
            :placeholder="state.placeholder || undefined"
            :disabled="state.disabled"
            :readonly="state.readOnly"
            :required="state.required"
            :aria-invalid="state.severity === 'error' ? 'true' : undefined"
            :aria-required="state.required ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="handleInput"
            @focus="handleFocus"
            @blur="handleBlur"
        />
        <FieldFeedback :id="ids.feedback" :feedback="state.feedback" />
    </div>
</template>
