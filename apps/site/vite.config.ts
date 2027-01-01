import { fileURLToPath } from "node:url";

import pandacss from "@pandacss/vite";
import { pureformDocs } from "@pureform-docs/vite";
import pureform from "@pureform/bundler/vite";
import { serverFunctions } from "@solidjs/prerender/integration";
import solid from "@solidjs/vite-plugin";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { prerender } from "prerender-crawler/vite";
import { defineConfig, loadEnv } from "vite";

import { codegen } from "./pureform.codegen.ts";

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), "");
    const siteUrl =
        env.VITE_SITE_URL ||
        process.env.VITE_SITE_URL ||
        "https://formgraph.dev";

    return {
        plugins: [
            pureform(codegen),
            pureformDocs({
                dir: "content/docs",
                baseUrl: "/docs",
                siteUrl,
                title: "FormGraph",
                editSource: {
                    provider: "github",
                    owner: "formgraph-dev",
                    repo: "formgraph",
                    branch: "main",
                    dir: "apps/site/content/docs",
                },
                linkCheck: {
                    onBrokenLinks: "error",
                },
                sitemap: true,
                feed: true,
                llms: {
                    title: "FormGraph",
                    description:
                        "Schema-driven, framework-agnostic reactive forms engine with DAG dependency evaluation, 5-layer state, plugins, and adapters for React, Solid, Vue, and Svelte.",
                },
            }),
            tanstackRouter({
                target: "solid",
                autoCodeSplitting: true,
            }),
            pandacss({
                transform: true,
            }),
            solid({
                extensions: [".mdx", ".md"],
                start: {
                    middleware: "./src/middleware.ts",
                    serverRenderSetup: "./src/setup.tsx",
                    renderMode: "async",
                    nodeServer: true,
                },
                ssr: true,
                serverFunctions: true,
            }),
            prerender({
                mode: "static",
                pages: ["/", "/form"],
                integrations: [serverFunctions()],
            }),
        ],
        resolve: {
            tsconfigPaths: true,
        },
        server: {
            port: 3000,
            watch: {
                ignored: [
                    fileURLToPath(new URL("./dist/**", import.meta.url)),
                    "**/styled-system/**",
                    "**/.pureform/**",
                ],
            },
        },
        build: {
            target: "esnext",
            assetsInlineLimit: 0,
        },
    };
});
