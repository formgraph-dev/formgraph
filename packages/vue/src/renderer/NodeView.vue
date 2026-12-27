<script setup lang="ts">
import { resolveDataPath } from "@formgraph/binding-core";
import type {
    ArrayNode,
    CompiledNode,
    Content,
    DynamicGroup,
    Field,
    Group,
} from "@formgraph/schema";

import ArrayNodeView from "./ArrayNodeView.vue";
import ContentNodeView from "./ContentNodeView.vue";
import DynamicGroupNodeView from "./DynamicGroupNodeView.vue";
import FieldNodeView from "./FieldNodeView.vue";
import GroupNodeView from "./GroupNodeView.vue";
import type { WalkContext } from "./walkContext.js";

defineOptions({ name: "FormGraphNodeView" });

defineProps<{
    readonly compiled: CompiledNode;
    readonly parent?: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}>();
</script>

<template>
    <FieldNodeView
        v-if="compiled.kind === 'field'"
        :compiled="compiled as CompiledNode<Field>"
        :parent="parent"
        :data-path="resolveDataPath(compiled.schemaPath, rowIndices)"
        :ctx="ctx"
    />
    <GroupNodeView
        v-else-if="compiled.kind === 'group'"
        :compiled="compiled as CompiledNode<Group>"
        :parent="parent"
        :row-indices="rowIndices"
        :ctx="ctx"
    />
    <ArrayNodeView
        v-else-if="compiled.kind === 'array'"
        :compiled="compiled as CompiledNode<ArrayNode>"
        :parent="parent"
        :row-indices="rowIndices"
        :ctx="ctx"
    />
    <DynamicGroupNodeView
        v-else-if="compiled.kind === 'dynamic-group'"
        :compiled="compiled as CompiledNode<DynamicGroup>"
        :parent="parent"
        :row-indices="rowIndices"
        :ctx="ctx"
    />
    <ContentNodeView
        v-else-if="compiled.kind === 'content'"
        :compiled="compiled as CompiledNode<Content>"
        :parent="parent"
        :row-indices="rowIndices"
        :ctx="ctx"
    />
</template>
