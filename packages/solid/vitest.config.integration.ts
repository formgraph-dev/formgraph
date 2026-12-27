import integrationTestConfig from "@formgraph/vitest-config/integration";
import { mergeConfig, type UserWorkspaceConfig } from "vitest/config";

import baseConfig from "./vite.config.ts";

export default mergeConfig(mergeConfig(baseConfig, integrationTestConfig), {
    resolve: {
        conditions: ["browser", "development"],
    },
    ssr: {
        resolve: {
            conditions: ["browser", "development"],
        },
    },
    test: {
        testTimeout: 5000,
        server: {
            deps: {
                inline: ["solid-js"],
            },
        },
        include: [
            "./src/**/__tests__/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}",
        ],
    },
} satisfies UserWorkspaceConfig);
