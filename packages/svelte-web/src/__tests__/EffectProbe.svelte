<script lang="ts">
    import type { FormEngine } from "@formgraph/engine/core";
    import { FormProvider } from "@formgraph/svelte";

    import EffectProbeInner from "./EffectProbeInner.svelte";

    let {
        engine,
        effect: runEffect,
    }: {
        readonly engine: FormEngine;
        readonly effect: () => void;
    } = $props();
</script>

<FormProvider {engine}>
    <EffectProbeInner effect={runEffect} />
</FormProvider>
