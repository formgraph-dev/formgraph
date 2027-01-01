import { createConfig } from "@formgraph/vite-config/library";

import packageJson from "./package.json" with { type: "json" };

export default createConfig({
    package: packageJson,

    overrides: {
        build: {
            target: "esnext",
            lib: {
                entry: {
                    index: "src/index.ts",
                    wizard: "src/wizard/index.ts",
                    "draft-rows": "src/draft-rows/index.ts",
                },
                formats: ["es", "cjs"],
                fileName: (format, entryName) =>
                    `${entryName || "plugins"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "Plugins",
            },
        },
    },
});
