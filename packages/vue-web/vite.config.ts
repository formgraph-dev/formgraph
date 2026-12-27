import { createConfig } from "@formgraph/vite-config/library";
import vue from "@vitejs/plugin-vue";

import packageJson from "./package.json" with { type: "json" };

export default createConfig({
    package: packageJson,
    dtsProcessor: "vue",

    overrides: {
        plugins: [vue()],
        build: {
            target: "esnext",
            lib: {
                entry: {
                    index: "src/index.ts",
                    renderers: "src/renderers/index.ts",
                },
                formats: ["es"],
                fileName: (format, entryName) =>
                    `${entryName || "vue-web"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "FormGraphVueWeb",
            },
        },
    },
});
