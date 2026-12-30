<script lang="ts">
    import { describeBy } from "@formgraph/binding-web";
    import type { DynamicGroupController } from "@formgraph/engine/core";
    import type { CompiledNode, DynamicGroup } from "@formgraph/schema";
    import {
        registerElement,
        useFormDynamicGroup,
        useFormEngineGetter,
        useFormScopeController,
    } from "@formgraph/svelte";
    import type { Snippet } from "svelte";

    import FieldFeedback from "./FieldFeedback.svelte";

    let {
        controller,
        node,
        compiled,
        children,
    }: {
        readonly controller: DynamicGroupController;
        readonly node: Readonly<DynamicGroup>;
        readonly compiled: CompiledNode<DynamicGroup>;
        readonly children?: Snippet;
    } = $props();

    const engine = useFormEngineGetter();
    const dyn = useFormDynamicGroup(() => controller);
    const scope = useFormScopeController();
    const dynState = $derived(dyn.state.current);
    const scopeState = $derived(scope.state.current);

    const ids = $derived.by(() => {
        const dp = scopeState.path;
        const id = node.id;
        const key = node.dataScope && dp ? dp : dp ? `${dp}/${id}` : id;
        return engine().field(key).ids;
    });
    const label = $derived(
        node.label
            ? engine().resolveText(node.label, scopeState.path)
            : undefined,
    );
    const description = $derived(
        node.description
            ? engine().resolveText(node.description, scopeState.path)
            : undefined,
    );
    const describedBy = $derived(
        describeBy(Boolean(description), scopeState.feedback.length > 0, ids),
    );

    function handleRetry() {
        void controller.retry();
    }
</script>

<fieldset
    use:registerElement={scope.controller()}
    tabindex="-1"
    data-testid={scopeState.testId || undefined}
    data-status={dynState.status}
    disabled={scopeState.disabled}
    aria-describedby={describedBy}
>
    {#if label}
        <legend>{label}</legend>
    {/if}
    {#if description}
        <p id={ids.description}>{description}</p>
    {/if}
    {#if dynState.status === "loading"}
        <p role="status">Loading...</p>
    {/if}
    {#if dynState.status === "error"}
        <div role="alert">
            <p>{dynState.error?.message ?? "Failed to load group"}</p>
            <button type="button" onclick={handleRetry}>Retry</button>
        </div>
    {/if}
    {#if children}
        {@render children()}
    {/if}
    <FieldFeedback id={ids.feedback} feedback={scopeState.feedback} />
</fieldset>
