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
                    renderers: "src/renderers/index.ts",
                },
                formats: ["es"],
                fileName: (format, entryName) =>
                    `${entryName || "solid-web"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "FormGraphSolidWeb",
            },
        },
    },
});
