<script lang="ts">
    import {
        CLEAR_OPTION_TOKEN,
        decodeSelectOptionToken,
        describeBy,
        encodeSelectOptionToken,
    } from "@formgraph/binding-web";
    import type { FieldController } from "@formgraph/engine/core";
    import type { CompiledNode, Field, Json } from "@formgraph/schema";
    import { registerElement, useFormField } from "@formgraph/svelte";

    import FieldFeedback from "./FieldFeedback.svelte";

    let {
        controller,
        node,
        compiled: _compiled,
    }: {
        readonly controller: FieldController<Json>;
        readonly node: Readonly<Field>;
        readonly compiled: CompiledNode<Field>;
    } = $props();

    const field = useFormField<Json>(() => controller);
    const state = $derived(field.state.current);
    const ids = $derived(field.ids());
    const describedBy = $derived(
        describeBy(
            Boolean(state.description),
            state.feedback.length > 0,
            ids,
        ),
    );

    const options = $derived(state.options ?? []);
    const isRadio = $derived(
        (node.ui as { readonly variant?: string } | undefined)?.variant ===
            "radio",
    );
    const selectedToken = $derived(
        encodeSelectOptionToken(state.value, options),
    );
    const selectDomValue = $derived(
        selectedToken === CLEAR_OPTION_TOKEN ? "" : selectedToken,
    );

    function handleRadioClick(e: Event) {
        if (state.readOnly) {
            e.preventDefault();
        }
    }

    function handleRadioChange(e: Event, optValue: Json, isChecked: boolean) {
        const target = e.currentTarget as HTMLInputElement;
        if (state.readOnly) {
            target.checked = isChecked;
            return;
        }
        field.setValue(optValue);
    }

    function handleSelectChange(e: Event) {
        const target = e.currentTarget as HTMLSelectElement;
        if (state.readOnly) {
            target.value = selectDomValue;
            return;
        }
        const token = target.value === "" ? CLEAR_OPTION_TOKEN : target.value;
        const decoded = decodeSelectOptionToken(token, options);
        if (decoded.matched) {
            field.setValue(decoded.value);
        }
    }
</script>

{#if isRadio}
    <fieldset
        id={ids.input}
        use:registerElement={controller}
        tabindex="-1"
        data-testid={state.testId || undefined}
        disabled={state.disabled}
        aria-readonly={state.readOnly ? "true" : undefined}
        aria-invalid={state.severity === "error" ? "true" : undefined}
        aria-required={state.required ? "true" : undefined}
        aria-describedby={describedBy}
    >
        {#if state.label}
            <legend id={ids.label}>{state.label}</legend>
        {/if}
        {#if state.description}
            <p id={ids.description}>{state.description}</p>
        {/if}
        {#each options as opt, idx (`${ids.input}-opt-${idx}`)}
            <label for={`${ids.input}-opt-${idx}`}>
                <input
                    id={`${ids.input}-opt-${idx}`}
                    type="radio"
                    name={ids.input}
                    value={String(opt.value)}
                    checked={Object.is(state.value, opt.value)}
                    disabled={state.disabled || Boolean(opt.disabled)}
                    required={state.required}
                    aria-readonly={state.readOnly ? "true" : undefined}
                    onclick={handleRadioClick}
                    onchange={(e) =>
                        handleRadioChange(
                            e,
                            opt.value,
                            Object.is(state.value, opt.value),
                        )}
                    onfocus={field.onFocus}
                    onblur={field.onBlur}
                />
                {opt.label}
            </label>
        {/each}
        <FieldFeedback id={ids.feedback} feedback={state.feedback} />
    </fieldset>
{:else}
    <div>
        {#if state.label}
            <label id={ids.label} for={ids.input}>{state.label}</label>
        {/if}
        {#if state.description}
            <p id={ids.description}>{state.description}</p>
        {/if}
        <select
            id={ids.input}
            use:registerElement={controller}
            data-testid={state.testId || undefined}
            value={selectDomValue}
            disabled={state.disabled}
            aria-readonly={state.readOnly ? "true" : undefined}
            required={state.required}
            aria-invalid={state.severity === "error" ? "true" : undefined}
            aria-required={state.required ? "true" : undefined}
            aria-describedby={describedBy}
            onchange={handleSelectChange}
            onfocus={field.onFocus}
            onblur={field.onBlur}
        >
            <option value="">
                {state.placeholder || ""}
            </option>
            {#each options as opt, idx (idx)}
                <option value={String(idx)} disabled={opt.disabled}>
                    {opt.label}
                </option>
            {/each}
        </select>
        <FieldFeedback id={ids.feedback} feedback={state.feedback} />
    </div>
{/if}
