<script lang="ts">
    import { describeBy } from "@formgraph/binding-web";
    import type { FieldController } from "@formgraph/engine/core";
    import type { CompiledNode, Field } from "@formgraph/schema";
    import { registerElement, useFormField } from "@formgraph/svelte";

    import FieldFeedback from "./FieldFeedback.svelte";

    let {
        controller,
        node: _node,
        compiled: _compiled,
    }: {
        readonly controller: FieldController<boolean>;
        readonly node: Readonly<Field>;
        readonly compiled: CompiledNode<Field>;
    } = $props();

    const field = useFormField<boolean>(() => controller);
    const state = $derived(field.state.current);
    const ids = $derived(field.ids());
    const describedBy = $derived(
        describeBy(
            Boolean(state.description),
            state.feedback.length > 0,
            ids,
        ),
    );

    function handleClick(e: Event) {
        if (state.readOnly) {
            e.preventDefault();
        }
    }

    function handleChange(e: Event) {
        const target = e.currentTarget as HTMLInputElement;
        if (state.readOnly) {
            target.checked = Boolean(state.value);
            return;
        }
        field.setValue(target.checked);
    }
</script>

<div>
    <input
        id={ids.input}
        use:registerElement={controller}
        type="checkbox"
        data-testid={state.testId || undefined}
        checked={Boolean(state.value)}
        disabled={state.disabled}
        aria-readonly={state.readOnly ? "true" : undefined}
        required={state.required}
        aria-invalid={state.severity === "error" ? "true" : undefined}
        aria-required={state.required ? "true" : undefined}
        aria-describedby={describedBy}
        onclick={handleClick}
        onchange={handleChange}
        onfocus={field.onFocus}
        onblur={field.onBlur}
    />
    {#if state.label}
        <label id={ids.label} for={ids.input}>{state.label}</label>
    {/if}
    {#if state.description}
        <p id={ids.description}>{state.description}</p>
    {/if}
    <FieldFeedback id={ids.feedback} feedback={state.feedback} />
</div>
