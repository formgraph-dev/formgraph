import { playwright } from "@vitest/browser-playwright";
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
        },
    },
} satisfies UserWorkspaceConfig;
