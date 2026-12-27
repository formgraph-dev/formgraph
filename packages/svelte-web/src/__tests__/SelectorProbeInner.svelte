<script lang="ts">
    import { useForm } from "@formgraph/svelte";

    let {
        select,
        onRender,
    }: {
        readonly select: () => unknown;
        readonly onRender: (value: unknown) => void;
    } = $props();

    const value = useForm(() => select());

    $effect(() => {
        onRender(value.current);
    });
</script>
