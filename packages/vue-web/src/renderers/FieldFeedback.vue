<script setup lang="ts">
import type { Notice } from "@formgraph/engine/core";

defineOptions({ name: "FieldFeedback" });

defineProps<{
    readonly id: string;
    readonly feedback: readonly Notice[];
}>();
</script>

<template>
    <div v-if="feedback.length > 0" :id="id" role="alert">
        <p
            v-for="(notice, i) in feedback"
            :key="`${notice.code}-${i}`"
            :data-severity="notice.severity"
        >
            {{ notice.message }}
        </p>
    </div>
</template>
