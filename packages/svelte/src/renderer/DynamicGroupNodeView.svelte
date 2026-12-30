<script lang="ts">
    import { resolveDataPath } from "@formgraph/binding-core";
    import type { CompiledNode, DynamicGroup } from "@formgraph/schema";

    import ScopeProvider from "../ScopeProvider.svelte";
    import { useFormDynamicGroup, useFormScopeController } from "../primitives.svelte.js";
    import NodeView from "./NodeView.svelte";
    import { resolveCompiledChild, type WalkContext } from "./walkContext.js";

    let {
        compiled,
        parent = undefined,
        rowIndices,
        ctx,
    }: {
        readonly compiled: CompiledNode<DynamicGroup>;
        readonly parent?: CompiledNode | undefined;
        readonly rowIndices: readonly number[];
        readonly ctx: WalkContext;
    } = $props();

    const dyn = useFormDynamicGroup(() =>
        ctx.engine.dynamicGroup(
            resolveDataPath(compiled.schemaPath, rowIndices),
        ),
    );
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

    const liveCompiled = $derived.by(() => {
        void dyn.state.current.rootChildPaths;
        const dataPath = resolveDataPath(compiled.schemaPath, rowIndices);
        return (
            ctx.engine.resolveNode(dataPath) ??
            ctx.engine.schema.nodes.get(compiled.schemaPath) ??
            compiled
        );
    });

    const childNodes = $derived.by(() => {
        const out: CompiledNode[] = [];
        for (const childSchemaPath of dyn.state.current.rootChildPaths) {
            const child = resolveCompiledChild(
                childSchemaPath,
                rowIndices,
                ctx,
            );
            if (child) out.push(child);
        }
        return out;
    });

    const rendererController = $derived(
        resolved.usesScopeController ? scope.controller() : dyn.controller(),
    );
</script>

{#snippet dynamicChildren()}
    {#each childNodes as child (child.id)}
        <NodeView compiled={child} parent={liveCompiled} {rowIndices} {ctx} />
    {/each}
{/snippet}

{#snippet renderedBody()}
    {#if resolved.component}
        <resolved.component
            controller={rendererController}
            node={compiled.node}
            {compiled}
            children={dynamicChildren}
        />
    {:else if ctx.fallback}
        <ctx.fallback
            controller={dyn.controller()}
            node={compiled.node}
            {compiled}
            dev={ctx.dev}
            children={dynamicChildren}
        />
    {:else}
        {@render dynamicChildren()}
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
