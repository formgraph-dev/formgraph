<script lang="ts">
    import { describeBy, parseNumberInput } from "@formgraph/binding-web";
    import type { FieldController, Notice } from "@formgraph/engine/core";
    import type { CompiledNode, Field } from "@formgraph/schema";
    import { registerElement, useFormField } from "@formgraph/svelte";

    import FieldFeedback from "./FieldFeedback.svelte";

    let {
        controller,
        node,
        compiled: _compiled,
    }: {
        readonly controller: FieldController<number | null>;
        readonly node: Readonly<Field>;
        readonly compiled: CompiledNode<Field>;
    } = $props();

    const field = useFormField<number | null>(() => controller);
    const fieldState = $derived(field.state.current);
    const ids = $derived(field.ids());

    const hasInputError = (feedback: readonly Notice[]) =>
        feedback.some((n) => n.source === "input");

    const formatNumber = (val: number | null | undefined): string =>
        val === null || val === undefined ? "" : String(val);

    let draft = $state("");
    let focused = $state(false);
    let initialized = false;
    let hasLocalWrite = false;
    let lastLocalWrite: number | null | undefined;
    let prevValue: number | null | undefined;
    let prevInputErr = false;

    $effect(() => {
        const val = fieldState.value;
        const inputErr = hasInputError(fieldState.feedback);
        if (!initialized) {
            initialized = true;
            prevValue = val;
            prevInputErr = inputErr;
            draft = formatNumber(val);
            return;
        }
        const isOwnWrite = hasLocalWrite && Object.is(val, lastLocalWrite);
        hasLocalWrite = false;
        if (
            !isOwnWrite &&
            !inputErr &&
            (!focused || prevInputErr || val !== prevValue)
        ) {
            draft = formatNumber(val);
        }
        prevValue = val;
        prevInputErr = inputErr;
    });

    const describedBy = $derived(
        describeBy(
            Boolean(fieldState.description),
            fieldState.feedback.length > 0,
            ids,
        ),
    );

    const isInteger = $derived(
        (node.ui as { readonly variant?: string } | undefined)?.variant ===
            "x-integer",
    );

    const displayValue = $derived(
        focused || hasInputError(fieldState.feedback)
            ? draft
            : formatNumber(fieldState.value),
    );

    function handleInput(e: Event) {
        const raw = (e.currentTarget as HTMLInputElement).value;
        draft = raw;
        const result = parseNumberInput(raw, isInteger);
        if (result.kind === "empty") {
            hasLocalWrite = true;
            lastLocalWrite = null;
            controller.setInputError(null);
            field.setValue(null);
        } else if (result.kind === "invalid") {
            controller.setInputError(result.message);
        } else {
            hasLocalWrite = true;
            lastLocalWrite = result.value;
            controller.setInputError(null);
            field.setValue(result.value);
        }
    }

    function handleFocus() {
        focused = true;
        if (!hasInputError(fieldState.feedback)) {
            draft = formatNumber(fieldState.value);
        }
        field.onFocus();
    }

    function handleBlur() {
        focused = false;
        if (!hasInputError(fieldState.feedback)) {
            draft = formatNumber(fieldState.value);
        }
        field.onBlur();
    }
</script>

<div>
    {#if fieldState.label}
        <label id={ids.label} for={ids.input}>{fieldState.label}</label>
    {/if}
    {#if fieldState.description}
        <p id={ids.description}>{fieldState.description}</p>
    {/if}
    <input
        id={ids.input}
        use:registerElement={controller}
        type="text"
        inputmode={isInteger ? "numeric" : "decimal"}
        data-testid={fieldState.testId || undefined}
        value={displayValue}
        placeholder={fieldState.placeholder || undefined}
        disabled={fieldState.disabled}
        readonly={fieldState.readOnly}
        required={fieldState.required}
        aria-invalid={fieldState.severity === "error" ? "true" : undefined}
        aria-required={fieldState.required ? "true" : undefined}
        aria-describedby={describedBy}
        oninput={handleInput}
        onfocus={handleFocus}
        onblur={handleBlur}
    />
    <FieldFeedback id={ids.feedback} feedback={fieldState.feedback} />
</div>
