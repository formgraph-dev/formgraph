<script lang="ts">
    import { resolveDataPath } from "@formgraph/binding-core";
    import type { CompiledNode, Group } from "@formgraph/schema";

    import ScopeProvider from "../ScopeProvider.svelte";
    import { useFormScopeController } from "../primitives.svelte.js";
    import NodeView from "./NodeView.svelte";
    import { resolveCompiledChild, type WalkContext } from "./walkContext.js";

    let {
        compiled,
        parent = undefined,
        rowIndices,
        ctx,
    }: {
        readonly compiled: CompiledNode<Group>;
        readonly parent?: CompiledNode | undefined;
        readonly rowIndices: readonly number[];
        readonly ctx: WalkContext;
    } = $props();

    const scope = useFormScopeController(() =>
        ctx.engine.scope(resolveDataPath(compiled.schemaPath, rowIndices)),
    );

    const resolved = $derived(
        ctx.renderers.resolve(compiled, {
            platform: ctx.platform,
            parent,
        }),
    );

    const shouldRender = $derived(
        scope.state.current.visible || Boolean(resolved.renderHidden),
    );

    const childNodes = $derived.by(() => {
        const out: CompiledNode[] = [];
        for (const childPath of compiled.children) {
            const child = resolveCompiledChild(childPath, rowIndices, ctx);
            if (child) out.push(child);
        }
        return out;
    });
</script>

{#snippet groupChildren()}
    {#each childNodes as child (child.id)}
        <NodeView compiled={child} parent={compiled} {rowIndices} {ctx} />
    {/each}
{/snippet}

{#snippet renderedBody()}
    {#if resolved.component}
        <resolved.component
            controller={scope.controller()}
            node={compiled.node}
            {compiled}
            children={groupChildren}
        />
    {:else if ctx.fallback}
        <ctx.fallback
            controller={scope.controller()}
            node={compiled.node}
            {compiled}
            dev={ctx.dev}
            children={groupChildren}
        />
    {:else}
        {@render groupChildren()}
    {/if}
{/snippet}

{#if shouldRender}
    {#if compiled.isDataNode}
        <ScopeProvider controller={scope.controller()}>
            {@render renderedBody()}
        </ScopeProvider>
    {:else}
        {@render renderedBody()}
    {/if}
{/if}
