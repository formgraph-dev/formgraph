<script lang="ts">
    import {
        describeBy,
        formatDateInputValue,
        parseDateInputValue,
        resolveDateInputType,
    } from "@formgraph/binding-web";
    import type { FieldController } from "@formgraph/engine/core";
    import type { CompiledNode, Field } from "@formgraph/schema";
    import { registerElement, useFormField } from "@formgraph/svelte";

    import FieldFeedback from "./FieldFeedback.svelte";

    let {
        controller,
        node,
        compiled: _compiled,
    }: {
        readonly controller: FieldController<string | null>;
        readonly node: Readonly<Field>;
        readonly compiled: CompiledNode<Field>;
    } = $props();

    const field = useFormField<string | null>(() => controller);
    const state = $derived(field.state.current);
    const ids = $derived(field.ids());
    const describedBy = $derived(
        describeBy(
            Boolean(state.description),
            state.feedback.length > 0,
            ids,
        ),
    );

    const inputType = $derived(resolveDateInputType(node));
    const formattedValue = $derived(formatDateInputValue(state.value, node));

    function handleInput(e: Event) {
        const input = e.currentTarget as HTMLInputElement;
        if (input.validity?.badInput) {
            controller.setInputError("Invalid date or time value");
            return;
        }
        const raw = input.value;
        if (raw === "") {
            controller.setInputError(null);
            field.setValue(null);
            return;
        }
        const parsed = parseDateInputValue(raw, node);
        if (parsed === null) {
            controller.setInputError("Invalid date or time value");
            return;
        }
        controller.setInputError(null);
        field.setValue(parsed);
    }
</script>

<div>
    {#if state.label}
        <label id={ids.label} for={ids.input}>{state.label}</label>
    {/if}
    {#if state.description}
        <p id={ids.description}>{state.description}</p>
    {/if}
    <input
        id={ids.input}
        use:registerElement={controller}
        type={inputType}
        data-testid={state.testId || undefined}
        value={formattedValue}
        disabled={state.disabled}
        readonly={state.readOnly}
        required={state.required}
        aria-invalid={state.severity === "error" ? "true" : undefined}
        aria-required={state.required ? "true" : undefined}
        aria-describedby={describedBy}
        oninput={handleInput}
        onfocus={field.onFocus}
        onblur={field.onBlur}
    />
    <FieldFeedback id={ids.feedback} feedback={state.feedback} />
</div>
