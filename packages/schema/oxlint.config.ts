import { createConfig as createPlatformAgnosticConfig } from "@formgraph/oxlint-config/platform-agnostic";
import { defineConfig } from "oxlint";

export default defineConfig({
    overrides: [
        {
            files: ["src/**/*.ts"],
            ...createPlatformAgnosticConfig(),
        },
    ],
});
