<script setup lang="ts">
import type { CompiledNode } from "@formgraph/schema";
import { computed } from "vue";

import { useFormEngineRef } from "./context.js";
import {
    defineRenderers,
    type AnyRendererComponent,
    type RendererRegistry,
} from "./registry.js";
import NodeView from "./renderer/NodeView.vue";
import type { WalkContext } from "./renderer/walkContext.js";

const EMPTY_RENDERERS: RendererRegistry = defineRenderers({});

defineOptions({ name: "FormRenderer" });

const props = withDefaults(
    defineProps<{
        readonly renderers?: RendererRegistry | undefined;
        readonly fallback?: AnyRendererComponent | undefined;
        readonly platform?: string | undefined;
        readonly dev?: boolean | undefined;
        readonly onWarning?: ((code: string, path: string) => void) | undefined;
    }>(),
    {
        platform: "generic",
        dev: undefined,
    },
);

const engineRef = useFormEngineRef();
const warnedFieldTypes = new Set<string>();
let prevEngine = engineRef.value;
let prevRenderers = props.renderers;

const walkCtx = computed<WalkContext>(() => {
    const engine = engineRef.value;
    const currentRenderers = props.renderers ?? EMPTY_RENDERERS;
    if (prevEngine !== engine || prevRenderers !== currentRenderers) {
        warnedFieldTypes.clear();
        prevEngine = engine;
        prevRenderers = currentRenderers;
    }
    return {
        engine,
        renderers: currentRenderers,
        fallback: props.fallback,
        platform: props.platform ?? "generic",
        dev: props.dev,
        warnedFieldTypes,
        onWarning: props.onWarning,
    };
});

const rootNodes = computed(() => {
    const engine = engineRef.value;
    const out: CompiledNode[] = [];
    for (const rootPath of engine.schema.rootChildren) {
        const compiled = engine.schema.nodes.get(rootPath);
        if (compiled) out.push(compiled);
    }
    return out;
});
</script>

<template>
    <NodeView
        v-for="compiled in rootNodes"
        :key="compiled.id"
        :compiled="compiled"
        :row-indices="[]"
        :ctx="walkCtx"
    />
</template>
