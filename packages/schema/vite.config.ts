import { createConfig } from "@formgraph/vite-config/library";

import packageJson from "./package.json" with { type: "json" };

export default createConfig({
    package: packageJson,
    // `bcp-47` is ESM-only; inline it so the CJS build works under Node 18 `require()`.
    externalizeDeps: {
        dependencies: (id) =>
            id !== "bcp-47" &&
            !id.startsWith("bcp-47/") &&
            Object.keys(packageJson.dependencies).some(
                (key) => id === key || id.startsWith(`${key}/`),
            ),
        devDependencies: true,
        peerDependencies: true,
        nodeBuiltIns: true,
        bunBuiltIns: true,
        denoBuiltIns: true,
    },

    overrides: {
        build: {
            target: "es2020",
            lib: {
                entry: {
                    index: "src/index.ts",
                    "json-schema": "src/json-schema-entry.ts",
                },
                formats: ["es", "cjs"],
                fileName: (format, entryName) =>
                    `${entryName || "schema"}.${format === "cjs" ? "cjs" : "mjs"}`,
                name: "Schema",
            },
        },
    },
});
