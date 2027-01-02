import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: {
        conditions: ["browser", "development"],
    },
    ssr: {
        resolve: {
            conditions: ["browser", "development"],
        },
    },
    test: {
        environment: "node",
        server: {
            deps: {
                inline: ["solid-js"],
            },
        },
        include: ["src/**/*.spec.ts"],
    },
});
