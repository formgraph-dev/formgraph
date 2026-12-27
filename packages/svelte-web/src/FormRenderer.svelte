<script lang="ts">
    import {
        FormRenderer as HeadlessFormRenderer,
        type FormRendererProps,
    } from "@formgraph/svelte";

    import BuiltInFallback from "./renderers/BuiltInFallback.svelte";
    import { referenceRenderers } from "./renderers/reference.js";

    let {
        engine,
        renderers = referenceRenderers,
        platform = "web",
        fallback = BuiltInFallback,
        dev,
        onWarning,
    }: FormRendererProps = $props();
</script>

<HeadlessFormRenderer
    {engine}
    {renderers}
    {platform}
    {fallback}
    {dev}
    {onWarning}
/>
