import { defineConfig } from "oxlint";

// Enforce D30: @formgraph/devtools runtime code may only consume the versioned
// `@formgraph/engine/plugins/debug` DTO protocol — never `@formgraph/engine`
// core internals, store, or other subpaths.
export default defineConfig({
    overrides: [
        {
            files: ["src/**/*.ts"],
            rules: {
                "eslint/no-restricted-imports": [
                    "error",
                    {
                        paths: [
                            {
                                name: "@formgraph/engine",
                                message:
                                    "@formgraph/devtools must only consume @formgraph/engine/plugins/debug (D30).",
                            },
                            {
                                name: "@formgraph/engine/core",
                                message:
                                    "@formgraph/devtools must not import core internals (D30).",
                            },
                            {
                                name: "@formgraph/engine/interop",
                                message:
                                    "@formgraph/devtools must not import engine interop internals (D30).",
                            },
                            {
                                name: "@formgraph/engine/icu",
                                message:
                                    "@formgraph/devtools must not import engine icu internals (D30).",
                            },
                            {
                                name: "@formgraph/engine/plugins",
                                message:
                                    "@formgraph/devtools must only import @formgraph/engine/plugins/debug (D30).",
                            },
                        ],
                        patterns: [
                            {
                                group: [
                                    "**/engine/src/**",
                                    "../engine/**",
                                    "../../engine/**",
                                    "@formgraph/engine/src/**",
                                ],
                                message:
                                    "@formgraph/devtools must not import core internals (D30).",
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ["src/**/*.spec.ts", "src/**/*.test.ts"],
            rules: {
                "eslint/no-restricted-imports": "off",
            },
        },
    ],
});
