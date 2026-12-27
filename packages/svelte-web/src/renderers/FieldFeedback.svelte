<script lang="ts">
    import type { Notice } from "@formgraph/engine/core";

    let {
        id,
        feedback,
    }: {
        readonly id: string;
        readonly feedback: readonly Notice[];
    } = $props();
</script>

{#if feedback.length > 0}
    <div {id} role="alert">
        {#each feedback as notice, i (`${notice.code}-${i}`)}
            <p data-severity={notice.severity}>
                {notice.message}
            </p>
        {/each}
    </div>
{/if}
