<script lang="ts">
    import type { FieldController } from "@formgraph/engine/core";
    import type { CompiledNode, Field } from "@formgraph/schema";
    import { useFormField } from "@formgraph/svelte";

    let {
        controller,
        node: _node,
        compiled: _compiled,
    }: {
        readonly controller: FieldController<string>;
        readonly node: Readonly<Field>;
        readonly compiled: CompiledNode<Field>;
    } = $props();

    const field = useFormField<string>(() => controller);
    const fieldState = $derived(field.state.current);
</script>

<div data-custom-badge="true">{`BADGE:${fieldState.value ?? ""}`}</div>
