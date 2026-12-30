<script lang="ts">
    import { resolveDataPath } from "@formgraph/binding-core";
    import type { CompiledNode, Content } from "@formgraph/schema";

    import { useFormContent } from "../primitives.svelte.js";
    import type { WalkContext } from "./walkContext.js";

    let {
        compiled,
        parent = undefined,
        rowIndices,
        ctx,
    }: {
        readonly compiled: CompiledNode<Content>;
        readonly parent?: CompiledNode | undefined;
        readonly rowIndices: readonly number[];
        readonly ctx: WalkContext;
    } = $props();

    const content = useFormContent(() => {
        const scopePath =
            rowIndices.length > 0 && compiled.dataScope.includes("[*]")
                ? resolveDataPath(compiled.dataScope, rowIndices)
                : undefined;
        return ctx.engine.content(compiled.schemaPath, scopePath);
    });

    const resolved = $derived(
        ctx.renderers.resolve(compiled, {
            platform: ctx.platform,
            parent,
        }),
    );

    const shouldRender = $derived(
        content.state.current.visible || Boolean(resolved.renderHidden),
    );
</script>

{#if shouldRender}
    {#if resolved.component}
        <resolved.component
            controller={content.controller()}
            node={compiled.node}
            {compiled}
        />
    {:else if ctx.fallback}
        <ctx.fallback
            controller={content.controller()}
            node={compiled.node}
            {compiled}
            dev={ctx.dev}
        />
    {/if}
{/if}
