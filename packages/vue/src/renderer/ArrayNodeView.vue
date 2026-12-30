<script setup lang="ts">
import { resolveDataPath } from "@formgraph/binding-core";
import type { ArrayNode, CompiledNode } from "@formgraph/schema";
import { computed, h, type VNodeChild } from "vue";

import { useFormArray } from "../composables.js";
import { ScopeProvider } from "../context.js";
import NodeView from "./NodeView.vue";
import { resolveCompiledChild, type WalkContext } from "./walkContext.js";

defineOptions({ name: "FormGraphArrayNodeView" });

const props = defineProps<{
    readonly compiled: CompiledNode<ArrayNode>;
    readonly parent?: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}>();

const { state, controller } = useFormArray(() =>
    props.ctx.engine.array(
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

function renderRow(index: number): VNodeChild {
    const rowController = controller.value.row(index);
    const nextIndices = [...props.rowIndices, index];
    return h(
        ScopeProvider,
        { controller: rowController },
        {
            default: () => {
                const out: VNodeChild[] = [];
                for (const childPath of props.compiled.children) {
                    const child = resolveCompiledChild(
                        childPath,
                        nextIndices,
                        props.ctx,
                    );
                    if (child) {
                        out.push(
                            h(NodeView, {
                                key: child.id,
                                compiled: child,
                                parent: props.compiled,
                                rowIndices: nextIndices,
                                ctx: props.ctx,
                            }),
                        );
                    }
                }
                return out;
            },
        },
    );
}
const RenderRowSlot = (slotProps: { readonly index: number }) =>
    renderRow(slotProps.index);
</script>

<template>
    <template v-if="shouldRender">
        <component
            :is="resolved.component"
            v-if="resolved.component"
            :controller="controller"
            :node="compiled.node"
            :compiled="compiled"
            :render-row="renderRow"
        >
            <template v-for="row in state.rows" :key="row.key">
                <RenderRowSlot :index="row.index" />
            </template>
        </component>
        <component
            :is="ctx.fallback"
            v-else-if="ctx.fallback"
            :controller="controller"
            :node="compiled.node"
            :compiled="compiled"
            :render-row="renderRow"
            :dev="ctx.dev"
        >
            <template v-for="row in state.rows" :key="row.key">
                <RenderRowSlot :index="row.index" />
            </template>
        </component>
        <template v-else>
            <template v-for="row in state.rows" :key="row.key">
                <RenderRowSlot :index="row.index" />
            </template>
        </template>
    </template>
</template>
