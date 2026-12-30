<script lang="ts">
    import type { ContentController } from "@formgraph/engine/core";
    import type { CompiledNode, Content } from "@formgraph/schema";
    import { useFormContent } from "@formgraph/svelte";

    let {
        controller,
        node,
        compiled: _compiled,
    }: {
        readonly controller: ContentController;
        readonly node: Readonly<Content>;
        readonly compiled: CompiledNode<Content>;
    } = $props();

    const content = useFormContent(() => controller);
    const state = $derived(content.state.current);
    const variant = $derived(
        (node.ui as { readonly variant?: string } | undefined)?.variant,
    );
</script>

{#if variant === "divider"}
    <hr />
{:else if variant === "heading"}
    <div>
        {#if state.label}
            <h3>{state.label}</h3>
        {/if}
        {#if state.description}
            <p>{state.description}</p>
        {/if}
    </div>
{:else if variant === "callout"}
    <aside role="note">
        {#if state.label}
            <strong>{state.label}</strong>
        {/if}
        {#if state.description}
            <p>{state.description}</p>
        {/if}
    </aside>
{:else}
    <div data-variant={variant}>
        {#if state.label}
            <p>{state.label}</p>
        {/if}
        {#if state.description}
            <p>{state.description}</p>
        {/if}
    </div>
{/if}
