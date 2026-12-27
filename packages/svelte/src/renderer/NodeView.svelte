<script lang="ts">
    import { resolveDataPath } from "@formgraph/binding-core";
    import type {
        ArrayNode,
        CompiledNode,
        Content,
        DynamicGroup,
        Field,
        Group,
    } from "@formgraph/schema";

    import ArrayNodeView from "./ArrayNodeView.svelte";
    import ContentNodeView from "./ContentNodeView.svelte";
    import DynamicGroupNodeView from "./DynamicGroupNodeView.svelte";
    import FieldNodeView from "./FieldNodeView.svelte";
    import GroupNodeView from "./GroupNodeView.svelte";
    import type { WalkContext } from "./walkContext.js";

    let {
        compiled,
        parent = undefined,
        rowIndices,
        ctx,
    }: {
        readonly compiled: CompiledNode;
        readonly parent?: CompiledNode | undefined;
        readonly rowIndices: readonly number[];
        readonly ctx: WalkContext;
    } = $props();

    const dataPath = $derived(resolveDataPath(compiled.schemaPath, rowIndices));
</script>

{#if compiled.kind === "field"}
    <FieldNodeView
        compiled={compiled as CompiledNode<Field>}
        {parent}
        {dataPath}
        {ctx}
    />
{:else if compiled.kind === "group"}
    <GroupNodeView
        compiled={compiled as CompiledNode<Group>}
        {parent}
        {rowIndices}
        {ctx}
    />
{:else if compiled.kind === "array"}
    <ArrayNodeView
        compiled={compiled as CompiledNode<ArrayNode>}
        {parent}
        {rowIndices}
        {ctx}
    />
{:else if compiled.kind === "dynamic-group"}
    <DynamicGroupNodeView
        compiled={compiled as CompiledNode<DynamicGroup>}
        {parent}
        {rowIndices}
        {ctx}
    />
{:else if compiled.kind === "content"}
    <ContentNodeView
        compiled={compiled as CompiledNode<Content>}
        {parent}
        {rowIndices}
        {ctx}
    />
{/if}
