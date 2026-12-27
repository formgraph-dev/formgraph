import integrationTestConfig from "@formgraph/vitest-config/integration";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { mergeConfig, type UserWorkspaceConfig } from "vitest/config";

export default mergeConfig(integrationTestConfig, {
    plugins: [
        svelte({
            dynamicCompileOptions: () =>
                ({
                    generate: "client",
                }) as never,
        }),
    ],
    resolve: {
        conditions: ["browser"],
    },
    ssr: {
        noExternal: ["svelte"],
        resolve: {
            conditions: ["browser"],
        },
    },
    test: {
        testTimeout: 10000,
        server: {
            deps: {
                inline: ["svelte"],
            },
        },
        include: [
            "./src/**/__tests__/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}",
        ],
    },
} satisfies UserWorkspaceConfig);
