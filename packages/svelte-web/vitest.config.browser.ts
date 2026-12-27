import type { FormSchema } from "@formgraph/schema";
import { playwright } from "@vitest/browser-playwright";
import type { Component } from "svelte";
import type { UserWorkspaceConfig } from "vitest/config";

const executablePath = process.env.CHROMIUM_PATH;

export default {
    test: {
        browser: {
            enabled: true,
            headless: true,
            provider: playwright({
                launchOptions: executablePath ? { executablePath } : {},
            }),
            instances: [{ browser: "chromium" }],
            commands: {
                async renderSvelteWebSsr(
                    _ctx,
                    schema: FormSchema,
                    values: Record<string, unknown>,
                    idPrefix: string,
                ) {
                    const ssrModuleUrl = new URL(
                        "./dist/server/index.js",
                        import.meta.url,
                    ).href;
                    const [svelteWeb, { render }] = await Promise.all([
                        import(ssrModuleUrl) as Promise<{
                            createSvelteWebFormEngine: (options: {
                                schema: FormSchema;
                                server: boolean;
                                idPrefix: string;
                                values: Record<string, unknown>;
                            }) => {
                                exportState: () => unknown;
                                field: (path: string) => {
                                    ids: { input: string; label: string };
                                };
                                dispose: () => void;
                            };
                            FormRenderer: Component<{
                                engine?: unknown;
                                renderers?: unknown;
                                dev?: boolean;
                            }>;
                            referenceRenderers: unknown;
                        }>,
                        import("svelte/server"),
                    ]);
                    const engine = svelteWeb.createSvelteWebFormEngine({
                        schema,
                        server: true,
                        idPrefix,
                        values: values as never,
                    });
                    try {
                        const result = render(svelteWeb.FormRenderer, {
                            props: {
                                engine,
                                renderers: svelteWeb.referenceRenderers,
                                dev: false,
                            },
                        });
                        return {
                            html: result.body,
                            exported: engine.exportState(),
                            emailIds: engine.field("email").ids,
                            rowIds: engine.field("items[0].name").ids,
                        };
                    } finally {
                        engine.dispose();
                    }
                },
            },
        },
    },
} satisfies UserWorkspaceConfig;
