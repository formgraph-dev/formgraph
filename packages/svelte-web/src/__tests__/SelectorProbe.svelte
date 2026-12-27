<script lang="ts">
    import type { FormEngine } from "@formgraph/engine/core";
    import { FormProvider } from "@formgraph/svelte";

    import SelectorProbeInner from "./SelectorProbeInner.svelte";

    let {
        engine,
        select,
        onRender,
    }: {
        readonly engine: FormEngine;
        readonly select: () => unknown;
        readonly onRender: (value: unknown) => void;
    } = $props();
</script>

<FormProvider {engine}>
    <SelectorProbeInner {select} {onRender} />
</FormProvider>
