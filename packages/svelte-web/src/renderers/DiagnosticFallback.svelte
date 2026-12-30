<script lang="ts">
    import { describeBy, truncateJson } from "@formgraph/binding-web";
    import type { FieldController } from "@formgraph/engine/core";
    import type { Field } from "@formgraph/schema";
    import {
        registerElement,
        useFormField,
        type FieldRendererProps,
    } from "@formgraph/svelte";

    let {
        controller,
        node,
        compiled: _compiled,
    }: {
        readonly controller: FieldController;
        readonly node: Readonly<Field>;
        readonly compiled: FieldRendererProps["compiled"];
    } = $props();

    const field = useFormField(() => controller);
    const state = $derived(field.state.current);
    const ids = $derived(field.ids());
    const hasFeedback = $derived(state.feedback.length > 0);
    const describedBy = $derived(
        describeBy(Boolean(state.description), hasFeedback, ids),
    );
</script>

<div
    data-formgraph-fallback="diagnostic"
    data-testid={state.testId || undefined}
    style="border: 1px dashed #d97706; padding: 0.5rem; background-color: #fffbeb;"
>
    <label id={ids.label} for={ids.input}>
        {`${state.label || node.id} (${node.fieldType})`}
    </label>
    {#if state.description}
        <p id={ids.description}>{state.description}</p>
    {/if}
    <div
        id={ids.input}
        use:registerElement={controller}
        tabindex="-1"
        role="textbox"
        aria-readonly="true"
        aria-labelledby={ids.label}
        aria-describedby={describedBy}
        aria-invalid={state.severity === "error" ? "true" : undefined}
        aria-required={state.required ? "true" : undefined}
        onfocus={field.onFocus}
        onblur={field.onBlur}
    >
        <code>{`${state.path}: ${truncateJson(state.value)}`}</code>
        <p>
            {`No renderer registered for fieldType "${node.fieldType}". Add a renderer or a contract fallback.`}
        </p>
    </div>
    {#if hasFeedback}
        <div id={ids.feedback} role="alert">
            {#each state.feedback as n, i (`${n.code}-${i}`)}
                <p>{n.message}</p>
            {/each}
        </div>
    {/if}
</div>
