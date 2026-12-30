<script setup lang="ts">
import type { ArrayController } from "@formgraph/engine/core";
import type { ArrayNode, CompiledNode } from "@formgraph/schema";
import {
    useFormArray,
    useFormEngineRef,
    useRegisterElement,
} from "@formgraph/vue";
import { computed } from "vue";

import FieldFeedback from "./FieldFeedback.vue";

defineOptions({ name: "ArrayRenderer" });

const props = defineProps<{
    readonly controller: ArrayController;
    readonly node: Readonly<ArrayNode>;
    readonly compiled: CompiledNode<ArrayNode>;
    readonly renderRow: (index: number) => unknown;
}>();

const engineRef = useFormEngineRef();
const { state, append, remove, move } = useFormArray(() => props.controller);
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

const RenderRowSlot = (slotProps: { readonly index: number }) =>
    props.renderRow(slotProps.index);
</script>

<template>
    <fieldset
        :ref="refEl"
        tabindex="-1"
        :data-testid="state.testId || undefined"
        :disabled="state.disabled"
        :aria-invalid="state.severity === 'error' ? 'true' : undefined"
    >
        <legend v-if="label">{{ label }}</legend>
        <p v-if="description">{{ description }}</p>
        <div
            v-for="row in state.rows"
            :key="row.key"
            :data-row-key="row.key"
            :data-row-index="row.index"
        >
            <RenderRowSlot :index="row.index" />
            <div v-if="!state.readOnly">
                <button
                    type="button"
                    :disabled="state.disabled || row.index === 0"
                    @click="move(row.index, row.index - 1)"
                >
                    Move up
                </button>
                <button
                    type="button"
                    :disabled="
                        state.disabled || row.index >= state.rows.length - 1
                    "
                    @click="move(row.index, row.index + 1)"
                >
                    Move down
                </button>
                <button
                    type="button"
                    :disabled="state.disabled"
                    @click="remove(row.index)"
                >
                    Remove
                </button>
            </div>
        </div>
        <button
            v-if="!state.readOnly"
            type="button"
            :disabled="state.disabled"
            @click="append()"
        >
            Add
        </button>
        <FieldFeedback
            :id="`${controller.path}-feedback`"
            :feedback="state.feedback"
        />
    </fieldset>
</template>
