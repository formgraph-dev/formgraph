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
                    core: "src/core.ts",
                    interop: "src/interop.ts",
                    "plugins/index": "src/plugins/index.ts",
                    "plugins/assets": "src/plugins/assets.ts",
                    "plugins/history": "src/plugins/history.ts",
                    "plugins/icu": "src/plugins/icu.ts",
                    "plugins/drafts": "src/plugins/drafts.ts",
                    "plugins/wizard": "src/plugins/wizard.ts",
                    "plugins/debug": "src/plugins/debug.ts",
                },
                formats: ["es", "cjs"],
                fileName: (format, entryName) =>
                    `${entryName || "engine"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "Engine",
            },
        },
    },
});
