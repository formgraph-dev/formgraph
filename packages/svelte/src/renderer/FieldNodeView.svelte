<script lang="ts">
    import { emitMissingRendererWarning } from "@formgraph/binding-core";
    import type { CompiledNode, DataPath, Field } from "@formgraph/schema";

    import { useFormField } from "../primitives.svelte.js";
    import type { WalkContext } from "./walkContext.js";

    let {
        compiled,
        parent = undefined,
        dataPath,
        ctx,
    }: {
        readonly compiled: CompiledNode<Field>;
        readonly parent?: CompiledNode | undefined;
        readonly dataPath: DataPath;
        readonly ctx: WalkContext;
    } = $props();

    const field = useFormField(() => ctx.engine.field(dataPath), "visible");

    const resolved = $derived(
        ctx.renderers.resolve(compiled, {
            platform: ctx.platform,
            parent,
        }),
    );

    // Emit missing-renderer warnings outside `$derived` so host callbacks that
    // mutate Svelte `$state` are never invoked during derived evaluation.
    if (typeof document === "undefined" && resolved.isFallback) {
        emitMissingRendererWarning(
            compiled,
            dataPath,
            ctx.warnedFieldTypes,
            ctx.onWarning,
        );
    }

    $effect(() => {
        if (resolved.isFallback) {
            emitMissingRendererWarning(
                compiled,
                dataPath,
                ctx.warnedFieldTypes,
                ctx.onWarning,
            );
        }
    });

    const shouldRender = $derived(
        field.state.current || Boolean(resolved.renderHidden),
    );
</script>

{#if shouldRender}
    {#if resolved.component}
        <resolved.component
            controller={field.controller()}
            node={compiled.node}
            {compiled}
        />
    {:else if ctx.fallback}
        <ctx.fallback
            controller={field.controller()}
            node={compiled.node}
            {compiled}
            dev={ctx.dev}
        />
    {/if}
{/if}
