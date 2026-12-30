import { defineConfig } from "@hatsu-js/config";
import { githubActions } from "@hatsu-js/presets";

const CORE_NPM_PACKAGES: ReadonlyArray<{ name: string; dir: string }> = [
    { name: "@formgraph/schema", dir: "packages/schema" },
    { name: "@formgraph/expr-jsonlogic", dir: "packages/expr-jsonlogic" },
    { name: "@formgraph/expr-fn", dir: "packages/expr-fn" },
    { name: "@formgraph/engine", dir: "packages/engine" },
    { name: "@formgraph/binding-core", dir: "packages/binding-core" },
    { name: "@formgraph/binding-web", dir: "packages/binding-web" },
    { name: "@formgraph/layout-core", dir: "packages/layout-core" },
    { name: "@formgraph/layout-web", dir: "packages/layout-web" },
    { name: "@formgraph/plugins", dir: "packages/plugins" },
    { name: "@formgraph/builder-core", dir: "packages/builder-core" },
    // @anchor:new-core-npm-package
];

const FOLLOWER_NPM_GROUPS: ReadonlyArray<{
    id: string;
    group: string;
    dir: string;
}> = [
    { id: "npm-macros", group: "@formgraph/macros", dir: "packages/macros" },
    { id: "npm-testing", group: "@formgraph/testing", dir: "packages/testing" },
    { id: "npm-react", group: "@formgraph/react", dir: "packages/react" },
    {
        id: "npm-react-web",
        group: "@formgraph/react-web",
        dir: "packages/react-web",
    },
    { id: "npm-vue", group: "@formgraph/vue", dir: "packages/vue" },
    {
        id: "npm-vue-web",
        group: "@formgraph/vue-web",
        dir: "packages/vue-web",
    },
    { id: "npm-solid", group: "@formgraph/solid", dir: "packages/solid" },
    {
        id: "npm-solid-web",
        group: "@formgraph/solid-web",
        dir: "packages/solid-web",
    },
    { id: "npm-svelte", group: "@formgraph/svelte", dir: "packages/svelte" },
    {
        id: "npm-svelte-web",
        group: "@formgraph/svelte-web",
        dir: "packages/svelte-web",
    },
    {
        id: "npm-devtools",
        group: "@formgraph/devtools",
        dir: "packages/devtools",
    },
    // @anchor:new-follower-npm-package
];

const INDEPENDENT_NPM_GROUPS: ReadonlyArray<{
    id: string;
    group: string;
    dir: string;
}> = [
    // @anchor:new-independent-npm-package
];

const npmTargets = (tag: string) => ({
    ...(CORE_NPM_PACKAGES.length > 0 ? { npm: { tag } } : {}),
    ...Object.fromEntries(
        [...FOLLOWER_NPM_GROUPS, ...INDEPENDENT_NPM_GROUPS].map((entry) => [
            entry.id,
            { tag },
        ]),
    ),
});

export default defineConfig(githubActions(), {
    repository: {
        forge: "github",
        owner: "formgraph-dev",
        name: "formgraph",
        baseBranch: "main",
    },
    engine: {
        adapter: "git-cliff",
    },
    channels: [
        {
            name: "rc",
            rank: 1,
            preRelease: "-rc.N",
            supports: ["major", "minor", "patch"],
            targets: {
                ...npmTargets("next"),
                "github-release": { exact: true },
            },
        },
        {
            name: "stable",
            rank: 2,
            supports: ["major", "minor", "patch"],
            targets: {
                ...npmTargets("latest"),
                "github-release": { exact: true },
            },
        },
    ],
    versioning: {
        groups: {
            core: {
                role: "driver",
                versionSource: "package.json",
                trigger: {
                    from: "paths",
                    include: [
                        "packages/schema/**",
                        "packages/expr-jsonlogic/**",
                        "packages/expr-fn/**",
                        "packages/engine/**",
                        "packages/macros/**",
                        "packages/testing/**",
                        "packages/react/**",
                        "packages/react-web/**",
                        "packages/vue/**",
                        "packages/vue-web/**",
                        "packages/solid/**",
                        "packages/solid-web/**",
                        "packages/svelte/**",
                        "packages/svelte-web/**",
                        "packages/devtools/**",
                        "packages/binding-core/**",
                        "packages/binding-web/**",
                        "packages/layout-core/**",
                        "packages/layout-web/**",
                        "packages/plugins/**",
                        "packages/builder-core/**",
                        // @anchor:new-core-trigger
                    ],
                },
                tag: "v{{version}}",
                files: [
                    { path: "package.json", kind: "manifest" },
                    {
                        path: "packages/schema/package.json",
                        kind: "manifest",
                    },
                    {
                        path: "packages/expr-jsonlogic/package.json",
                        kind: "manifest",
                    },
                    { path: "packages/expr-fn/package.json", kind: "manifest" },
                    { path: "packages/engine/package.json", kind: "manifest" },
                    {
                        path: "packages/binding-core/package.json",
                        kind: "manifest",
                    },
                    {
                        path: "packages/binding-web/package.json",
                        kind: "manifest",
                    },
                    {
                        path: "packages/layout-core/package.json",
                        kind: "manifest",
                    },
                    {
                        path: "packages/layout-web/package.json",
                        kind: "manifest",
                    },
                    { path: "packages/plugins/package.json", kind: "manifest" },
                    {
                        path: "packages/builder-core/package.json",
                        kind: "manifest",
                    },
                    // @anchor:new-core-manifest
                    {
                        path: "bun.lock",
                        kind: "lockfile",
                        refresh: ["bun", "install", "--lockfile-only"],
                    },
                ],
                changelog: { path: "CHANGELOG.md", rollup: true },
            },
            "@formgraph/macros": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    { path: "packages/macros/package.json", kind: "manifest" },
                ],
                changelog: {
                    path: "packages/macros/CHANGELOG.md",
                    scope: ["packages/macros/**"],
                    rollup: true,
                },
            },
            "@formgraph/testing": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    { path: "packages/testing/package.json", kind: "manifest" },
                ],
                changelog: {
                    path: "packages/testing/CHANGELOG.md",
                    scope: ["packages/testing/**"],
                    rollup: true,
                },
            },
            "@formgraph/react": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    { path: "packages/react/package.json", kind: "manifest" },
                ],
                changelog: {
                    path: "packages/react/CHANGELOG.md",
                    scope: ["packages/react/**"],
                    rollup: true,
                },
            },
            "@formgraph/react-web": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    {
                        path: "packages/react-web/package.json",
                        kind: "manifest",
                    },
                ],
                changelog: {
                    path: "packages/react-web/CHANGELOG.md",
                    scope: ["packages/react-web/**"],
                    rollup: true,
                },
            },
            "@formgraph/vue": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    { path: "packages/vue/package.json", kind: "manifest" },
                ],
                changelog: {
                    path: "packages/vue/CHANGELOG.md",
                    scope: ["packages/vue/**"],
                    rollup: true,
                },
            },
            "@formgraph/vue-web": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    {
                        path: "packages/vue-web/package.json",
                        kind: "manifest",
                    },
                ],
                changelog: {
                    path: "packages/vue-web/CHANGELOG.md",
                    scope: ["packages/vue-web/**"],
                    rollup: true,
                },
            },
            "@formgraph/solid": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    { path: "packages/solid/package.json", kind: "manifest" },
                ],
                changelog: {
                    path: "packages/solid/CHANGELOG.md",
                    scope: ["packages/solid/**"],
                    rollup: true,
                },
            },
            "@formgraph/solid-web": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    {
                        path: "packages/solid-web/package.json",
                        kind: "manifest",
                    },
                ],
                changelog: {
                    path: "packages/solid-web/CHANGELOG.md",
                    scope: ["packages/solid-web/**"],
                    rollup: true,
                },
            },
            "@formgraph/svelte": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    { path: "packages/svelte/package.json", kind: "manifest" },
                ],
                changelog: {
                    path: "packages/svelte/CHANGELOG.md",
                    scope: ["packages/svelte/**"],
                    rollup: true,
                },
            },
            "@formgraph/svelte-web": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    {
                        path: "packages/svelte-web/package.json",
                        kind: "manifest",
                    },
                ],
                changelog: {
                    path: "packages/svelte-web/CHANGELOG.md",
                    scope: ["packages/svelte-web/**"],
                    rollup: true,
                },
            },
            "@formgraph/devtools": {
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files: [
                    {
                        path: "packages/devtools/package.json",
                        kind: "manifest",
                    },
                ],
                changelog: {
                    path: "packages/devtools/CHANGELOG.md",
                    scope: ["packages/devtools/**"],
                    rollup: true,
                },
            },
            // @anchor:new-follower-package
            // @anchor:new-binding-package
            // @anchor:new-tooling-package
        },
    },
    releasePr: {
        enabled: true,
        defaultChannel: "rc",
        sync: {
            enabled: true,
            autoOpen: false,
        },
    },
    tagging: {
        requiredChecks: [{ name: "CI Passed" }],
    },
    ci: {
        adapter: "github-actions",
        node: "26",
        cli: {
            version: "0.12.0",
            integrity: "sha256-mf/cfQ4e/ITnK2krHX5h81Q3xIj5EOA1puHfOEjmwVM=",
        },
    },
    publish: {
        enabled: true,
        verify: [["bun", "run", "build:packages"]],
        publishers: [
            ...(CORE_NPM_PACKAGES.length > 0
                ? [
                      {
                          id: "npm",
                          adapter: "npm" as const,
                          order: 1,
                          groups: ["core"],
                          options: {
                              provenance: true,
                              packages: [...CORE_NPM_PACKAGES],
                          },
                      },
                  ]
                : []),
            ...FOLLOWER_NPM_GROUPS.map((entry, index) => ({
                id: entry.id,
                adapter: "npm" as const,
                order: index + 2,
                groups: ["core"],
                options: {
                    provenance: true,
                    packages: [{ name: entry.group, dir: entry.dir }],
                },
            })),
            ...INDEPENDENT_NPM_GROUPS.map((entry, index) => ({
                id: entry.id,
                adapter: "npm" as const,
                order: FOLLOWER_NPM_GROUPS.length + index + 2,
                groups: [entry.group],
                options: {
                    provenance: true,
                    packages: [{ name: entry.group, dir: entry.dir }],
                },
            })),
            {
                id: "github-release",
                adapter: "github-release",
                order: 100,
                options: {
                    generateNotes: true,
                },
            },
        ],
    },
});
