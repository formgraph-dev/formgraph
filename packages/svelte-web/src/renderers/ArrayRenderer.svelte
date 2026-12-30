<script lang="ts">
    import { describeBy } from "@formgraph/binding-web";
    import type { ArrayController } from "@formgraph/engine/core";
    import type { ArrayNode, CompiledNode } from "@formgraph/schema";
    import {
        registerElement,
        useFormArray,
        useFormEngineGetter,
    } from "@formgraph/svelte";
    import type { Snippet } from "svelte";

    import FieldFeedback from "./FieldFeedback.svelte";

    let {
        controller,
        node,
        compiled,
        renderRow,
    }: {
        readonly controller: ArrayController;
        readonly node: Readonly<ArrayNode>;
        readonly compiled: CompiledNode<ArrayNode>;
        readonly renderRow: Snippet<[number]>;
    } = $props();

    const engine = useFormEngineGetter();
    const arr = useFormArray(() => controller);
    const state = $derived(arr.state.current);

    const ids = $derived(engine().field(state.path || compiled.id).ids);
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
    aria-invalid={state.severity === "error" ? "true" : undefined}
    aria-describedby={describedBy}
>
    {#if label}
        <legend>{label}</legend>
    {/if}
    {#if description}
        <p id={ids.description}>{description}</p>
    {/if}
    {#each state.rows as row (row.key)}
        <div data-row-key={row.key} data-row-index={row.index}>
            {@render renderRow(row.index)}
            {#if !state.readOnly}
                <div>
                    <button
                        type="button"
                        disabled={state.disabled || row.index === 0}
                        onclick={() => arr.move(row.index, row.index - 1)}
                    >
                        Move up
                    </button>
                    <button
                        type="button"
                        disabled={state.disabled ||
                            row.index >= state.rows.length - 1}
                        onclick={() => arr.move(row.index, row.index + 1)}
                    >
                        Move down
                    </button>
                    <button
                        type="button"
                        disabled={state.disabled}
                        onclick={() => arr.remove(row.index)}
                    >
                        Remove
                    </button>
                </div>
            {/if}
        </div>
    {/each}
    {#if !state.readOnly}
        <button
            type="button"
            disabled={state.disabled}
            onclick={() => arr.append()}
        >
            Add
        </button>
    {/if}
    <FieldFeedback id={ids.feedback} feedback={state.feedback} />
</fieldset>
