<script lang="ts">
    import type { FieldController } from "@formgraph/engine/core";
    import type { CompiledNode, Field } from "@formgraph/schema";
    import { registerElement, useFormField } from "@formgraph/svelte";

    import type {
        ConformanceFieldHelpers,
        ConformanceFieldSpec,
    } from "./conformanceTypes.js";

    let {
        controller,
        node: _node,
        compiled: _compiled,
        spec,
        helpers,
    }: {
        readonly controller: FieldController;
        readonly node: Readonly<Field>;
        readonly compiled: CompiledNode<Field>;
        readonly spec: ConformanceFieldSpec;
        readonly helpers: ConformanceFieldHelpers;
    } = $props();

    const field = useFormField(() => controller);
    const fieldState = $derived(field.state.current);
    const ids = $derived(field.ids());
    const instanceState: Record<string, unknown> = {};

    $effect(() => {
        const s = fieldState;
        const currentIds = ids;
        const currentController = controller;
        return helpers.trackElement({
            path: s.path,
            testId: s.testId,
            ids: currentIds,
            focus() {
                void currentController.focus();
            },
        });
    });

    const displayText = $derived.by(() => {
        const s = fieldState;
        spec.render({
            controller,
            state: s,
            instanceState,
        });
        return helpers.formatDisplayValue(s.value);
    });
</script>

<div
    id={ids.input}
    use:registerElement={controller}
    tabindex="0"
    data-path={fieldState.path}
    data-testid={fieldState.testId || undefined}
>
    {displayText}
</div>
