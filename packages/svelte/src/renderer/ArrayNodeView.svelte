<script lang="ts">
    import { resolveDataPath } from "@formgraph/binding-core";
    import type { ArrayNode, CompiledNode } from "@formgraph/schema";

    import ScopeProvider from "../ScopeProvider.svelte";
    import { useFormArray } from "../primitives.svelte.js";
    import NodeView from "./NodeView.svelte";
    import { resolveCompiledChild, type WalkContext } from "./walkContext.js";

    let {
        compiled,
        parent = undefined,
        rowIndices,
        ctx,
    }: {
        readonly compiled: CompiledNode<ArrayNode>;
        readonly parent?: CompiledNode | undefined;
        readonly rowIndices: readonly number[];
        readonly ctx: WalkContext;
    } = $props();

    const arr = useFormArray(() =>
        ctx.engine.array(resolveDataPath(compiled.schemaPath, rowIndices)),
    );

    const resolved = $derived(
        ctx.renderers.resolve(compiled, {
            platform: ctx.platform,
            parent,
        }),
    );

    const shouldRender = $derived(
        arr.state.current.visible || Boolean(resolved.renderHidden),
    );

    function getRowChildren(index: number): {
        readonly nextIndices: readonly number[];
        readonly children: readonly CompiledNode[];
    } {
        const nextIndices = [...rowIndices, index];
        const children: CompiledNode[] = [];
        for (const childPath of compiled.children) {
            const child = resolveCompiledChild(childPath, nextIndices, ctx);
            if (child) children.push(child);
        }
        return { nextIndices, children };
    }
</script>

{#snippet renderRow(index: number)}
    <ScopeProvider controller={arr.controller().row(index)}>
        {#each getRowChildren(index).children as child (child.id)}
            <NodeView
                compiled={child}
                parent={compiled}
                rowIndices={getRowChildren(index).nextIndices}
                {ctx}
            />
        {/each}
    </ScopeProvider>
{/snippet}

{#snippet allRows()}
    {#each arr.state.current.rows as row (row.key)}
        {@render renderRow(row.index)}
    {/each}
{/snippet}

{#if shouldRender}
    {#if resolved.component}
        <resolved.component
            controller={arr.controller()}
            node={compiled.node}
            {compiled}
            {renderRow}
            children={allRows}
        />
    {:else if ctx.fallback}
        <ctx.fallback
            controller={arr.controller()}
            node={compiled.node}
            {compiled}
            {renderRow}
            dev={ctx.dev}
            children={allRows}
        />
    {:else}
        {@render allRows()}
    {/if}
{/if}
