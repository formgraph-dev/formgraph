import { defineConfig } from "oxlint";

// Enforces D24: platform-agnostic packages (core, contract) must not depend on DOM, Node, or
// Web-only globals or Node built-ins. Timing and dev probes go through the `Platform` hook.
export const BANNED_PLATFORM_GLOBALS = [
    "window",
    "document",
    "navigator",
    "location",
    "history",
    "localStorage",
    "sessionStorage",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "CustomEvent",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "structuredClone",
    "TextEncoder",
    "TextDecoder",
    "crypto",
    "Blob",
    "File",
    "FormData",
    "fetch",
    "Headers",
    "Request",
    "Response",
    "URL",
    "URLSearchParams",
    "Intl",
    "Buffer",
    "process",
    "performance",
] as const;

const config = createConfig();

export default config;

export function createConfig() {
    return defineConfig({
        rules: {
            "no-restricted-globals": ["error", ...BANNED_PLATFORM_GLOBALS],
            "no-restricted-imports": [
                "error",
                {
                    patterns: [
                        {
                            group: ["node:*", "bun:*", "deno:*"],
                            message:
                                "Platform-agnostic packages must not import runtime built-ins.",
                        },
                    ],
                },
            ],
        },
    });
}
