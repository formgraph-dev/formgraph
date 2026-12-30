<script lang="ts">
    import {
        describeBy,
        formatReadOnlyFallbackValue,
    } from "@formgraph/binding-web";
    import type { FieldController } from "@formgraph/engine/core";
    import type { Field } from "@formgraph/schema";
    import {
        registerElement,
        useFormField,
        useFormEngineGetter,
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

    const engine = useFormEngineGetter();
    const field = useFormField(() => controller);
    const state = $derived(field.state.current);
    const ids = $derived(field.ids());
    const hasFeedback = $derived(state.feedback.length > 0);
    const describedBy = $derived(
        describeBy(Boolean(state.description), hasFeedback, ids),
    );
    const unsupportedText = $derived(
        engine().resolveText(
            {
                key: "formgraph.unsupported",
                default: "Not available on this device",
            },
            state.path,
        ),
    );
    const formattedValue = $derived(
        formatReadOnlyFallbackValue(state, unsupportedText),
    );
</script>

<div
    data-formgraph-fallback="readonly"
    data-testid={state.testId || undefined}
>
    <label id={ids.label} for={ids.input}>
        {state.label || node.id}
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
        {formattedValue}
    </div>
    {#if hasFeedback}
        <div id={ids.feedback} role="alert">
            {#each state.feedback as n, i (`${n.code}-${i}`)}
                <p>{n.message}</p>
            {/each}
        </div>
    {/if}
</div>
