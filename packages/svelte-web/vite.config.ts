import { createConfig as createBaseConfig } from "@formgraph/vite-config/base";
import { createConfig } from "@formgraph/vite-config/library";
import { svelte } from "@sveltejs/vite-plugin-svelte";

import packageJson from "./package.json" with { type: "json" };

const isSsrBuild = process.env.SVELTE_SSR === "1";

const buildLib = {
    entry: {
        index: "src/index.ts",
        renderers: "src/renderers/index.ts",
    },
    formats: ["es" as const],
    fileName: (format: string, entryName: string) =>
        `${entryName || "svelte-web"}.${format === "cjs" ? "cjs" : "mjs"}`,
    name: "FormGraphSvelteWeb",
};

export default isSsrBuild
    ? createBaseConfig({
          package: packageJson,
          externalizeDeps: true,
          overrides: {
              plugins: [svelte()],
              build: {
                  ssr: true,
                  target: "esnext",
                  outDir: "dist/server",
                  emptyOutDir: true,
                  lib: buildLib,
              },
          },
      })
    : createConfig({
          package: packageJson,
          overrides: {
              plugins: [svelte()],
              build: {
                  target: "esnext",
                  lib: buildLib,
              },
          },
      });
