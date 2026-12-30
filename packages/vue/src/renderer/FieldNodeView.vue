<script setup lang="ts">
import { emitMissingRendererWarning } from "@formgraph/binding-core";
import type { CompiledNode, DataPath, Field } from "@formgraph/schema";
import { computed } from "vue";

import { useFormField } from "../composables.js";
import type { WalkContext } from "./walkContext.js";

defineOptions({ name: "FormGraphFieldNodeView" });

const props = defineProps<{
    readonly compiled: CompiledNode<Field>;
    readonly parent?: CompiledNode | undefined;
    readonly dataPath: DataPath;
    readonly ctx: WalkContext;
}>();

const { state: visible, controller } = useFormField(
    () => props.ctx.engine.field(props.dataPath),
    "visible",
);

const resolved = computed(() => {
    const res = props.ctx.renderers.resolve(props.compiled, {
        platform: props.ctx.platform,
        parent: props.parent,
    });
    if (res.isFallback) {
        emitMissingRendererWarning(
            props.compiled,
            props.dataPath,
            props.ctx.warnedFieldTypes,
            props.ctx.onWarning,
        );
    }
    return res;
});

const shouldRender = computed(
    () => visible.value || Boolean(resolved.value.renderHidden),
);
</script>

<template>
    <template v-if="shouldRender">
        <component
            :is="resolved.component"
            v-if="resolved.component"
            :controller="controller"
            :node="compiled.node"
            :compiled="compiled"
        />
        <component
            :is="ctx.fallback"
            v-else-if="ctx.fallback"
            :controller="controller"
            :node="compiled.node"
            :compiled="compiled"
            :dev="ctx.dev"
        />
    </template>
</template>
