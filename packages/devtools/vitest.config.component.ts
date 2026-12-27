import componentTestConfig from "@formgraph/vitest-config/component";
import { mergeConfig } from "vitest/config";

import baseConfig from "./vite.config.ts";
import browser from "./vitest.config.browser.ts";

export default mergeConfig(
    mergeConfig(baseConfig, componentTestConfig),
    browser,
);
