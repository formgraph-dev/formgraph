<script lang="ts">
    import type { ContentController } from "@formgraph/engine/core";
    import { useFormContent } from "@formgraph/svelte";

    let {
        controller,
    }: {
        readonly controller: ContentController;
    } = $props();

    const content = useFormContent(() => controller);
    const state = $derived(content.state.current);
</script>

<div>
    {#if state.label}
        <p>{state.label}</p>
    {/if}
    {#if state.description}
        <p>{state.description}</p>
    {/if}
</div>
