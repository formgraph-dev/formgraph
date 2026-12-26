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
                    adapter: "src/adapter.ts",
                    e2e: "src/e2e.ts",
                },
                formats: ["es"],
                fileName: (format, entryName) =>
                    `${entryName || "testing"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "Testing",
            },
        },
    },
});
