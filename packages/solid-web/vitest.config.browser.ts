import type { FormSchema } from "@formgraph/schema";
import { playwright } from "@vitest/browser-playwright";
import type { Component } from "solid-js";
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
                async renderSolidWebSsr(
                    _ctx,
                    schema: FormSchema,
                    values: Record<string, unknown>,
                    idPrefix: string,
                ) {
                    const ssrModuleUrl = new URL(
                        "./dist/server/index.mjs",
                        import.meta.url,
                    ).href;
                    const [solidWeb, { renderToString }, { createComponent }] =
                        await Promise.all([
                            import(ssrModuleUrl) as Promise<{
                                createSolidWebFormEngine: (options: {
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
                                FormProvider: Component<{
                                    engine: unknown;
                                    children: unknown;
                                }>;
                                FormRenderer: Component<{
                                    dev?: boolean;
                                }>;
                            }>,
                            import("@solidjs/web"),
                            import("solid-js"),
                        ]);
                    const engine = solidWeb.createSolidWebFormEngine({
                        schema,
                        server: true,
                        idPrefix,
                        values: values as never,
                    });
                    try {
                        const html = renderToString(() =>
                            createComponent(solidWeb.FormProvider, {
                                engine,
                                get children() {
                                    return createComponent(
                                        solidWeb.FormRenderer,
                                        { dev: false },
                                    );
                                },
                            }),
                        );
                        return {
                            html,
                            exported: engine.exportState(),
                            emailIds: engine.field("email").ids,
                        };
                    } finally {
                        engine.dispose();
                    }
                },
            },
        },
    },
} satisfies UserWorkspaceConfig;
