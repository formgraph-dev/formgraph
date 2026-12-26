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
                },
                formats: ["es", "cjs"],
                fileName: (format, entryName) =>
                    `${entryName || "macros"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "Macros",
            },
        },
    },
});
