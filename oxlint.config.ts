import { createConfig } from "@formgraph/oxlint-config/base";
import { ignorePatterns } from "@formgraph/oxlint-config/ignores";
import { defineConfig } from "oxlint";

// The workspace's root config. Its `options` apply only while it is the root, so a package's lint
// runs from the workspace root (`check:lint`); a package's own config is nested under it and adds
// its plugins and rules.
export default defineConfig({
    options: {
        reportUnusedDisableDirectives: "deny",
        typeAware: true,
        typeCheck: true,
    },
    extends: [createConfig()],
    ignorePatterns,
});
