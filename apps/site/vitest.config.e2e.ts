import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        environment: "node",
        include: ["e2e/**/*.e2e.spec.ts"],
        testTimeout: 30_000,
        hookTimeout: 30_000,
    },
});
