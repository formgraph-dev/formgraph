<script setup lang="ts">
import { resolveDataPath } from "@formgraph/binding-core";
import type { CompiledNode, Group } from "@formgraph/schema";
import { computed } from "vue";

import { useFormScopeController } from "../composables.js";
import { ScopeProvider } from "../context.js";
import NodeView from "./NodeView.vue";
import { resolveCompiledChild, type WalkContext } from "./walkContext.js";

defineOptions({ name: "FormGraphGroupNodeView" });

const props = defineProps<{
    readonly compiled: CompiledNode<Group>;
    readonly parent?: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}>();

const { state, controller } = useFormScopeController(() =>
    props.ctx.engine.scope(
        resolveDataPath(props.compiled.schemaPath, props.rowIndices),
    ),
);

const resolved = computed(() =>
    props.ctx.renderers.resolve(props.compiled, {
        platform: props.ctx.platform,
        parent: props.parent,
    }),
);

const shouldRender = computed(
    () => state.value.visible || Boolean(resolved.value.renderHidden),
);

const childNodes = computed(() => {
    const out: CompiledNode[] = [];
    for (const childPath of props.compiled.children) {
        const child = resolveCompiledChild(
            childPath,
            props.rowIndices,
            props.ctx,
        );
        if (child) out.push(child);
    }
    return out;
});
</script>

<template>
    <template v-if="shouldRender">
        <ScopeProvider v-if="compiled.isDataNode" :controller="controller">
            <component
                :is="resolved.component"
                v-if="resolved.component"
                :controller="controller"
                :node="compiled.node"
                :compiled="compiled"
            >
                <NodeView
                    v-for="child in childNodes"
                    :key="child.id"
                    :compiled="child"
                    :parent="compiled"
                    :row-indices="rowIndices"
                    :ctx="ctx"
                />
            </component>
            <component
                :is="ctx.fallback"
                v-else-if="ctx.fallback"
                :controller="controller"
                :node="compiled.node"
                :compiled="compiled"
                :dev="ctx.dev"
            >
                <NodeView
                    v-for="child in childNodes"
                    :key="child.id"
                    :compiled="child"
                    :parent="compiled"
                    :row-indices="rowIndices"
                    :ctx="ctx"
                />
            </component>
            <template v-else>
                <NodeView
                    v-for="child in childNodes"
                    :key="child.id"
                    :compiled="child"
                    :parent="compiled"
                    :row-indices="rowIndices"
                    :ctx="ctx"
                />
            </template>
        </ScopeProvider>
        <template v-else>
            <component
                :is="resolved.component"
                v-if="resolved.component"
                :controller="controller"
                :node="compiled.node"
                :compiled="compiled"
            >
                <NodeView
                    v-for="child in childNodes"
                    :key="child.id"
                    :compiled="child"
                    :parent="compiled"
                    :row-indices="rowIndices"
                    :ctx="ctx"
                />
            </component>
            <component
                :is="ctx.fallback"
                v-else-if="ctx.fallback"
                :controller="controller"
                :node="compiled.node"
                :compiled="compiled"
                :dev="ctx.dev"
            >
                <NodeView
                    v-for="child in childNodes"
                    :key="child.id"
                    :compiled="child"
                    :parent="compiled"
                    :row-indices="rowIndices"
                    :ctx="ctx"
                />
            </component>
            <template v-else>
                <NodeView
                    v-for="child in childNodes"
                    :key="child.id"
                    :compiled="child"
                    :parent="compiled"
                    :row-indices="rowIndices"
                    :ctx="ctx"
                />
            </template>
        </template>
    </template>
</template>
