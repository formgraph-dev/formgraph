<script lang="ts">
    import { isDevRuntime } from "@formgraph/binding-web";
    import type {
        ContentController,
        FieldController,
    } from "@formgraph/engine/core";
    import type { CompiledNode, Field, Node } from "@formgraph/schema";
    import type { FieldRendererProps } from "@formgraph/svelte";
    import type { Snippet } from "svelte";

    import BuiltInContentFallback from "./BuiltInContentFallback.svelte";
    import DiagnosticFallback from "./DiagnosticFallback.svelte";
    import ReadOnlyFallback from "./ReadOnlyFallback.svelte";

    let {
        controller,
        node,
        compiled,
        dev = undefined,
        children,
    }: {
        readonly controller: unknown;
        readonly node: Readonly<Node>;
        readonly compiled: CompiledNode;
        readonly dev?: boolean | undefined;
        readonly children?: Snippet;
    } = $props();

    const isDev = $derived(dev ?? isDevRuntime());
</script>

{#if compiled.kind === "field"}
    {#if isDev}
        <DiagnosticFallback
            controller={controller as FieldController}
            node={node as Readonly<Field>}
            compiled={compiled as FieldRendererProps["compiled"]}
        />
    {:else}
        <ReadOnlyFallback
            controller={controller as FieldController}
            node={node as Readonly<Field>}
            compiled={compiled as FieldRendererProps["compiled"]}
        />
    {/if}
{:else if compiled.kind === "content"}
    <BuiltInContentFallback controller={controller as ContentController} />
{:else if children}
    {@render children()}
{/if}
