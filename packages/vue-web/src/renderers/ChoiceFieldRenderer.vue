<script setup lang="ts">
import {
    CLEAR_OPTION_TOKEN,
    decodeSelectOptionToken,
    describeBy,
    encodeSelectOptionToken,
} from "@formgraph/binding-web";
import type { FieldController } from "@formgraph/engine/core";
import type { CompiledNode, Field, Json } from "@formgraph/schema";
import { useFormField, useRegisterElement } from "@formgraph/vue";
import { computed } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "ChoiceFieldRenderer" });

const props = defineProps<{
    readonly controller: FieldController<Json>;
    readonly node: Readonly<Field>;
    readonly compiled: CompiledNode<Field>;
}>();

const { state, setValue, onFocus, onBlur, ids } = useFormField<Json>(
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

const options = computed(() => state.value.options ?? []);
const isRadio = computed(
    () =>
        (props.node.ui as { readonly variant?: string } | undefined)
            ?.variant === "radio",
);
const selectedToken = computed(() =>
    encodeSelectOptionToken(state.value.value, options.value),
);

function handleRadioClick(e: Event) {
    if (state.value.readOnly) {
        e.preventDefault();
    }
}

function handleRadioChange(e: Event, optValue: Json, isChecked: boolean) {
    const target = e.target as HTMLInputElement;
    if (state.value.readOnly) {
        target.checked = isChecked;
        return;
    }
    setValue(optValue);
}

function handleSelectChange(e: Event) {
    const target = e.target as HTMLSelectElement;
    if (state.value.readOnly) {
        target.value = selectedToken.value;
        return;
    }
    const decoded = decodeSelectOptionToken(target.value, options.value);
    if (decoded.matched) {
        setValue(decoded.value);
    }
}
</script>

<template>
    <fieldset
        v-if="isRadio"
        :id="ids.input"
        :ref="inputRef"
        tabindex="-1"
        :data-testid="state.testId || undefined"
        :disabled="state.disabled"
        :aria-readonly="state.readOnly ? 'true' : undefined"
        :aria-invalid="state.severity === 'error' ? 'true' : undefined"
        :aria-required="state.required ? 'true' : undefined"
        :aria-describedby="describedBy"
    >
        <legend v-if="state.label" :id="ids.label">
            {{ state.label }}
        </legend>
        <p v-if="state.description" :id="ids.description">
            {{ state.description }}
        </p>
        <label
            v-for="(opt, idx) in options"
            :key="`${ids.input}-opt-${idx}`"
            :for="`${ids.input}-opt-${idx}`"
        >
            <input
                :id="`${ids.input}-opt-${idx}`"
                type="radio"
                :name="ids.input"
                :value="String(opt.value)"
                :checked="Object.is(state.value, opt.value)"
                :disabled="state.disabled || Boolean(opt.disabled)"
                :aria-readonly="state.readOnly ? 'true' : undefined"
                @click="handleRadioClick"
                @change="
                    handleRadioChange(
                        $event,
                        opt.value,
                        Object.is(state.value, opt.value),
                    )
                "
                @focus="onFocus"
                @blur="onBlur"
            />
            {{ opt.label }}
        </label>
        <FieldFeedback :id="ids.feedback" :feedback="state.feedback" />
    </fieldset>
    <div v-else>
        <label v-if="state.label" :id="ids.label" :for="ids.input">
            {{ state.label }}
        </label>
        <p v-if="state.description" :id="ids.description">
            {{ state.description }}
        </p>
        <select
            :id="ids.input"
            :ref="inputRef"
            :data-testid="state.testId || undefined"
            :value="selectedToken"
            :disabled="state.disabled"
            :aria-readonly="state.readOnly ? 'true' : undefined"
            :required="state.required"
            :aria-invalid="state.severity === 'error' ? 'true' : undefined"
            :aria-required="state.required ? 'true' : undefined"
            :aria-describedby="describedBy"
            @change="handleSelectChange"
            @focus="onFocus"
            @blur="onBlur"
        >
            <option :value="CLEAR_OPTION_TOKEN">
                {{ state.placeholder || "" }}
            </option>
            <option
                v-for="(opt, idx) in options"
                :key="idx"
                :value="String(idx)"
                :disabled="opt.disabled"
            >
                {{ opt.label }}
            </option>
        </select>
        <FieldFeedback :id="ids.feedback" :feedback="state.feedback" />
    </div>
</template>
