import { resolve } from "node:path";

import { chromium, type Browser } from "playwright";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROUTES = ["/", "/builder"] as const;

const HYDRATION_PATTERN =
    /hydration\b.*mismatch|hydration key miss|unclaimed server-rendered node|no hydration keys|hydration module preload failed|hydration error/i;

describe("site SSR hydration e2e (dev diagnostics)", () => {
    let viteServer: ViteDevServer;
    let baseUrl: string;
    let browser: Browser;

    beforeAll(async () => {
        const siteRoot = resolve(import.meta.dirname, "..");
        viteServer = await createViteServer({
            root: siteRoot,
            configFile: resolve(siteRoot, "vite.config.ts"),
            server: {
                port: 0,
                strictPort: false,
                host: "127.0.0.1",
            },
            logLevel: "error",
        });
        await viteServer.listen();
        const resolved = viteServer.resolvedUrls?.local[0];
        if (!resolved) {
            throw new Error("Vite dev server failed to bind a local URL.");
        }
        baseUrl = resolved.replace(/\/$/, "");

        const executablePath = process.env["CHROMIUM_PATH"];
        browser = await chromium.launch(
            executablePath ? { executablePath } : {},
        );
    });

    afterAll(async () => {
        await browser?.close();
        await viteServer?.close();
    });

    for (const route of ROUTES) {
        it(`hydrates ${route} without hydration warnings or page errors`, async () => {
            const page = await browser.newPage();
            const hydrationMessages: string[] = [];
            const pageErrors: string[] = [];

            page.on("console", (msg) => {
                const text = msg.text();
                if (HYDRATION_PATTERN.test(text)) {
                    hydrationMessages.push(`[${msg.type()}] ${text}`);
                }
            });
            page.on("pageerror", (err) => {
                pageErrors.push(err.stack ?? err.message);
            });

            try {
                const res = await page.goto(`${baseUrl}${route}`, {
                    waitUntil: "networkidle",
                });
                expect(res?.status()).toBe(200);
                // Verify Solid client hydration actually executed and completed.
                await page.waitForFunction(
                    () =>
                        (
                            window as unknown as {
                                _$HY?: { done?: boolean };
                            }
                        )._$HY?.done === true,
                    undefined,
                    { timeout: 15_000 },
                );
                if (route === "/builder") {
                    await page.waitForSelector("form", { timeout: 10_000 });
                }
                expect(pageErrors).toEqual([]);
                expect(hydrationMessages).toEqual([]);
            } finally {
                await page.close();
            }
        });
    }
});
