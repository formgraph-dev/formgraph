<script lang="ts">
    import type { FormEngine } from "@formgraph/engine/core";
    import { FormProvider, type RendererRegistry } from "@formgraph/svelte";

    import FormRenderer from "../FormRenderer.svelte";

    let {
        engine,
        registry,
        onWarning,
        dev,
    }: {
        readonly engine: FormEngine;
        readonly registry: RendererRegistry;
        readonly onWarning?: ((code: string, path: string) => void) | undefined;
        readonly dev?: boolean | undefined;
    } = $props();
</script>

<FormProvider {engine}>
    <FormRenderer renderers={registry} {onWarning} {dev} />
</FormProvider>
