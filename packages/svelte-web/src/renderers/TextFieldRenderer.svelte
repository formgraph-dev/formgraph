<script lang="ts">
    import { describeBy } from "@formgraph/binding-web";
    import type { FieldController } from "@formgraph/engine/core";
    import type { CompiledNode, Field } from "@formgraph/schema";
    import { registerElement, useFormField } from "@formgraph/svelte";

    import FieldFeedback from "./FieldFeedback.svelte";

    let {
        controller,
        node,
        compiled: _compiled,
    }: {
        readonly controller: FieldController<string>;
        readonly node: Readonly<Field>;
        readonly compiled: CompiledNode<Field>;
    } = $props();

    const field = useFormField<string>(() => controller);
    const state = $derived(field.state.current);
    const ids = $derived(field.ids());
    const describedBy = $derived(
        describeBy(
            Boolean(state.description),
            state.feedback.length > 0,
            ids,
        ),
    );

    const variant = $derived(
        (node.ui as { readonly variant?: string } | undefined)?.variant,
    );
    const isTextarea = $derived(variant === "textarea");
    const inputType = $derived(
        variant === "password" || variant === "x-password"
            ? "password"
            : variant === "email" || variant === "x-email"
              ? "email"
              : variant === "url" || variant === "x-url"
                ? "url"
                : "text",
    );

    function handleTextareaInput(e: Event) {
        field.setValue((e.currentTarget as HTMLTextAreaElement).value);
    }

    function handleInput(e: Event) {
        field.setValue((e.currentTarget as HTMLInputElement).value);
    }
</script>

<div>
    {#if state.label}
        <label id={ids.label} for={ids.input}>{state.label}</label>
    {/if}
    {#if state.description}
        <p id={ids.description}>{state.description}</p>
    {/if}
    {#if isTextarea}
        <textarea
            id={ids.input}
            use:registerElement={controller}
            data-testid={state.testId || undefined}
            value={typeof state.value === "string" ? state.value : ""}
            placeholder={state.placeholder || undefined}
            disabled={state.disabled}
            readonly={state.readOnly}
            required={state.required}
            aria-invalid={state.severity === "error" ? "true" : undefined}
            aria-required={state.required ? "true" : undefined}
            aria-describedby={describedBy}
            oninput={handleTextareaInput}
            onfocus={field.onFocus}
            onblur={field.onBlur}
        ></textarea>
    {:else}
        <input
            id={ids.input}
            use:registerElement={controller}
            type={inputType}
            data-testid={state.testId || undefined}
            value={typeof state.value === "string" ? state.value : ""}
            placeholder={state.placeholder || undefined}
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
    {/if}
    <FieldFeedback id={ids.feedback} feedback={state.feedback} />
</div>
