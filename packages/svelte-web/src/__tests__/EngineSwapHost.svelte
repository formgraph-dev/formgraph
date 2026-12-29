<script lang="ts">
    import type { FormEngine } from "@formgraph/engine/core";
    import type { RendererRegistry } from "@formgraph/svelte";

    import FormRenderer from "../FormRenderer.svelte";

    let {
        initialEngine,
        renderers,
    }: {
        readonly initialEngine: FormEngine;
        readonly renderers: RendererRegistry;
    } = $props();

    let currentEngine = $state<FormEngine>(initialEngine);

    export function setEngine(next: FormEngine): void {
        currentEngine = next;
    }
</script>

<FormRenderer engine={currentEngine} {renderers} />
