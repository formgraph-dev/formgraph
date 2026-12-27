import { createConfig } from "@formgraph/vite-config/library";

import packageJson from "./package.json" with { type: "json" };

export default createConfig({
    package: packageJson,

    overrides: {
        build: {
            target: "esnext",
            lib: {
                entry: "src/index.ts",
                formats: ["es"],
                fileName: (format, entryName) =>
                    `${entryName || "index"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "FormGraphSolid",
            },
        },
    },
});
