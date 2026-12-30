<script setup lang="ts">
import { resolveDataPath } from "@formgraph/binding-core";
import type { CompiledNode, DynamicGroup } from "@formgraph/schema";
import { computed } from "vue";

import { useFormDynamicGroup, useFormScopeController } from "../composables.js";
import { ScopeProvider } from "../context.js";
import NodeView from "./NodeView.vue";
import { resolveCompiledChild, type WalkContext } from "./walkContext.js";

defineOptions({ name: "FormGraphDynamicGroupNodeView" });

const props = defineProps<{
    readonly compiled: CompiledNode<DynamicGroup>;
    readonly parent?: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}>();

const { state: dynamicState, controller } = useFormDynamicGroup(() =>
    props.ctx.engine.dynamicGroup(
        resolveDataPath(props.compiled.schemaPath, props.rowIndices),
    ),
);
const { state: scopeState, controller: scopeController } =
    useFormScopeController(() =>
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
    () => scopeState.value.visible || Boolean(resolved.value.renderHidden),
);

const liveCompiled = computed(() => {
    void dynamicState.value.rootChildPaths;
    const dataPath = resolveDataPath(
        props.compiled.schemaPath,
        props.rowIndices,
    );
    return (
        props.ctx.engine.resolveNode(dataPath) ??
        props.ctx.engine.schema.nodes.get(props.compiled.schemaPath) ??
        props.compiled
    );
});

const childNodes = computed(() => {
    const out: CompiledNode[] = [];
    for (const childSchemaPath of dynamicState.value.rootChildPaths) {
        const child = resolveCompiledChild(
            childSchemaPath,
            props.rowIndices,
            props.ctx,
        );
        if (child) out.push(child);
    }
    return out;
});

const rendererController = computed(() =>
    resolved.value.usesScopeController
        ? scopeController.value
        : controller.value,
);
</script>

<template>
    <ScopeProvider v-if="shouldRender" :controller="scopeController">
        <component
            :is="resolved.component"
            v-if="resolved.component"
            :controller="rendererController"
            :node="compiled.node"
            :compiled="compiled"
        >
            <NodeView
                v-for="child in childNodes"
                :key="child.id"
                :compiled="child"
                :parent="liveCompiled"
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
                :parent="liveCompiled"
                :row-indices="rowIndices"
                :ctx="ctx"
            />
        </component>
        <template v-else>
            <NodeView
                v-for="child in childNodes"
                :key="child.id"
                :compiled="child"
                :parent="liveCompiled"
                :row-indices="rowIndices"
                :ctx="ctx"
            />
        </template>
    </ScopeProvider>
</template>
