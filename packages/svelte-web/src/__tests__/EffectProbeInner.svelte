<script lang="ts">
    import { useTracked } from "@formgraph/svelte";

    let {
        effect: runEffect,
    }: {
        readonly effect: () => void;
    } = $props();

    const tracked = useTracked(
        () => {
            runEffect();
            return 0;
        },
        () => false,
    );

    $effect(() => {
        if (tracked.current === -1) {
            // unreachable; keeps the tracked subscription active
        }
    });
</script>
