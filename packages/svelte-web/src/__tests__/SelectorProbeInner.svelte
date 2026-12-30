<script lang="ts">
    import { useFormState } from "@formgraph/svelte";

    let {
        select,
        onRender,
    }: {
        readonly select: () => unknown;
        readonly onRender: (value: unknown) => void;
    } = $props();

    const value = useFormState(() => select());

    $effect(() => {
        onRender(value.current);
    });
</script>
