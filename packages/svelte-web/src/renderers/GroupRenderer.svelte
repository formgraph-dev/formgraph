<script lang="ts">
    import { describeBy } from "@formgraph/binding-web";
    import type { ScopeController } from "@formgraph/engine/core";
    import type { CompiledNode, Group } from "@formgraph/schema";
    import {
        registerElement,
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
        readonly controller: ScopeController;
        readonly node: Readonly<Group>;
        readonly compiled: CompiledNode<Group>;
        readonly children?: Snippet;
    } = $props();

    const engine = useFormEngineGetter();
    const scope = useFormScopeController(() => controller);
    const state = $derived(scope.state.current);

    const ids = $derived.by(() => {
        const dp = state.path;
        const id = node.id;
        const key = node.dataScope && dp ? dp : dp ? `${dp}/${id}` : id;
        return engine().field(key).ids;
    });
    const label = $derived(
        node.label ? engine().resolveText(node.label, state.path) : undefined,
    );
    const description = $derived(
        node.description
            ? engine().resolveText(node.description, state.path)
            : undefined,
    );
    const describedBy = $derived(
        describeBy(Boolean(description), state.feedback.length > 0, ids),
    );
</script>

<fieldset
    use:registerElement={controller}
    tabindex="-1"
    data-testid={state.testId || undefined}
    disabled={state.disabled}
    aria-describedby={describedBy}
>
    {#if label}
        <legend>{label}</legend>
    {/if}
    {#if description}
        <p id={ids.description}>{description}</p>
    {/if}
    {#if children}
        {@render children()}
    {/if}
    <FieldFeedback id={ids.feedback} feedback={state.feedback} />
</fieldset>
