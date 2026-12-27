<script lang="ts">
    import type { FormEngine } from "@formgraph/engine/core";
    import type { CompiledNode } from "@formgraph/schema";

    import {
        FORM_ENGINE_KEY,
        useFormEngineGetter,
    } from "./context.js";
    import FormProvider from "./FormProvider.svelte";
    import { hasContext } from "svelte";
    import {
        defineRenderers,
        type AnyRendererComponent,
        type RendererRegistry,
    } from "./registry.svelte.js";
    import NodeView from "./renderer/NodeView.svelte";
    import type { WalkContext } from "./renderer/walkContext.js";

    const EMPTY_RENDERERS: RendererRegistry = defineRenderers({});

    let {
        engine = undefined,
        renderers = undefined,
        fallback = undefined,
        platform = "generic",
        dev = undefined,
        onWarning = undefined,
    }: {
        readonly engine?: FormEngine | undefined;
        readonly renderers?: RendererRegistry | undefined;
        readonly fallback?: AnyRendererComponent | undefined;
        readonly platform?: string | undefined;
        readonly dev?: boolean | undefined;
        readonly onWarning?:
            | ((code: string, path: string) => void)
            | undefined;
    } = $props();

    const getContextEngine = hasContext(FORM_ENGINE_KEY)
        ? useFormEngineGetter()
        : null;

    const activeEngine = $derived.by<FormEngine>(() => {
        if (engine) return engine;
        if (getContextEngine) return getContextEngine();
        throw new Error(
            "@formgraph/svelte: <FormRenderer> must be rendered inside <FormProvider> or given an `engine` prop.",
        );
    });

    const warnedFieldTypes = new Set<string>();
    let prevEngine: FormEngine | null = null;
    let prevRenderers: RendererRegistry | undefined;

    const walkCtx = $derived.by<WalkContext>(() => {
        const currentEngine = activeEngine;
        const currentRenderers = renderers ?? EMPTY_RENDERERS;
        if (prevEngine !== currentEngine || prevRenderers !== currentRenderers) {
            warnedFieldTypes.clear();
            prevEngine = currentEngine;
            prevRenderers = currentRenderers;
        }
        return {
            engine: currentEngine,
            renderers: currentRenderers,
            fallback,
            platform: platform ?? "generic",
            dev,
            warnedFieldTypes,
            onWarning,
        };
    });

    const rootNodes = $derived.by(() => {
        const currentEngine = activeEngine;
        const out: CompiledNode[] = [];
        for (const rootPath of currentEngine.schema.rootChildren) {
            const compiled = currentEngine.schema.nodes.get(rootPath);
            if (compiled) out.push(compiled);
        }
        return out;
    });
</script>

{#snippet nodes()}
    {#each rootNodes as compiled (compiled.id)}
        <NodeView {compiled} rowIndices={[]} ctx={walkCtx} />
    {/each}
{/snippet}

{#if engine}
    <FormProvider {engine}>
        {@render nodes()}
    </FormProvider>
{:else}
    {@render nodes()}
{/if}
