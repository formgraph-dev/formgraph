import { createConfig as createBaseConfig } from "@formgraph/vite-config/base";
import { createConfig } from "@formgraph/vite-config/library";
import solid from "@solidjs/vite-plugin";

import packageJson from "./package.json" with { type: "json" };

const isSsrBuild = process.env.SOLID_SSR === "1";

const buildLib = {
    entry: {
        index: "src/index.ts",
        renderers: "src/renderers/index.ts",
    },
    formats: ["es" as const],
    fileName: (format: string, entryName: string) =>
        `${entryName || "solid-web"}.${format === "cjs" ? "cjs" : "mjs"}`,
    name: "FormGraphSolidWeb",
};

export default isSsrBuild
    ? createBaseConfig({
          package: packageJson,
          externalizeDeps: true,
          overrides: {
              plugins: [
                  solid({
                      solid: {
                          generate: "ssr",
                          hydratable: false,
                      },
                  }),
              ],
              build: {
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
              plugins: [solid()],
              build: {
                  target: "esnext",
                  lib: buildLib,
              },
          },
      });
