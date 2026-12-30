<script setup lang="ts">
import { resolveDataPath } from "@formgraph/binding-core";
import type { CompiledNode, Content } from "@formgraph/schema";
import { computed } from "vue";

import { useFormContent } from "../composables.js";
import type { WalkContext } from "./walkContext.js";

defineOptions({ name: "FormGraphContentNodeView" });

const props = defineProps<{
    readonly compiled: CompiledNode<Content>;
    readonly parent?: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}>();

const { state, controller } = useFormContent(() => {
    const scopePath =
        props.rowIndices.length > 0 && props.compiled.dataScope.includes("[*]")
            ? resolveDataPath(props.compiled.dataScope, props.rowIndices)
            : undefined;
    return props.ctx.engine.content(props.compiled.schemaPath, scopePath);
});

const resolved = computed(() =>
    props.ctx.renderers.resolve(props.compiled, {
        platform: props.ctx.platform,
        parent: props.parent,
    }),
);

const shouldRender = computed(
    () => state.value.visible || Boolean(resolved.value.renderHidden),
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
