import { describe, expect, test } from "vitest";

import { checkRelease, type WorkspacePackage } from "./check";
import { CORE_PACKAGE, type ReleaseGroup } from "./cog";

const corePackage = (...paths: string[]): ReleaseGroup => ({
    name: CORE_PACKAGE,
    path: ".",
    include: paths.map((path) => `${path}/**`),
});
const own = (name: string, path: string): ReleaseGroup => ({
    name,
    path,
    include: [`${path}/**`],
});
const follower = (name: string, path: string): ReleaseGroup => ({
    name,
    path,
    include: [],
    role: "follower",
    follows: CORE_PACKAGE,
});
const pkg = (
    path: string,
    name: string,
    version = "0.1.0",
): WorkspacePackage => ({
    path,
    name,
    version,
});

const WORKSPACE = [
    pkg("packages/core", "@scope/core"),
    pkg("packages/theme", "@scope/theme"),
    pkg("packages/solid", "@scope/solid", "0.3.0"),
    pkg("apps/demo", "@scope/demo"),
];

describe("checkRelease", () => {
    test("passes when every package is in one group", () => {
        const groups = [
            corePackage("packages/core", "packages/theme"),
            own("@scope/solid", "packages/solid"),
        ];
        expect(checkRelease(groups, WORKSPACE)).toEqual([]);
    });

    test("needs a core group", () => {
        expect(checkRelease([], WORKSPACE)).toEqual([
            "hatsu.config.lock.json has no core group",
        ]);
    });

    test("finds a package in no group", () => {
        const groups = [
            corePackage("packages/core"),
            own("@scope/solid", "packages/solid"),
        ];
        expect(checkRelease(groups, WORKSPACE)).toEqual([
            "@scope/theme (packages/theme) is in no release group; add it to the core or give it a hatsu.config.ts group",
        ]);
    });

    test("finds a package in both groups", () => {
        const groups = [
            corePackage("packages/core", "packages/theme"),
            own("@scope/theme", "packages/theme"),
            own("@scope/solid", "packages/solid"),
        ];
        expect(checkRelease(groups, WORKSPACE)).toEqual([
            "@scope/theme is in the core and has its own hatsu.config.lock.json group; keep one",
        ]);
    });

    test("finds entries that name no package, or the wrong one", () => {
        const groups = [
            {
                ...corePackage("packages/core", "packages/theme"),
                include: [
                    "packages/core/**",
                    "packages/theme/**",
                    "packages/gone/**",
                    "packages/*.ts",
                ],
            },
            own("@scope/solid", "packages/solid"),
            own("@scope/react", "packages/react"),
            own("@scope/renamed", "apps/demo"),
        ];
        expect(checkRelease(groups, WORKSPACE)).toEqual([
            "core includes packages/gone, which isn't a workspace package",
            'core includes "packages/*.ts"; use "<package dir>/**"',
            'hatsu.config.lock.json group @scope/react has path "packages/react", which isn\'t a workspace package',
            "hatsu.config.lock.json group @scope/renamed is named @scope/demo in apps/demo/package.json",
        ]);
    });

    test("finds core packages whose versions differ", () => {
        const groups = [
            corePackage("packages/core", "packages/theme"),
            own("@scope/solid", "packages/solid"),
        ];
        const workspace = [
            ...WORKSPACE.slice(1),
            pkg("packages/core", "@scope/core", "0.2.0"),
        ];
        expect(checkRelease(groups, workspace)).toEqual([
            "the core's packages differ in version: 0.2.0 (@scope/core); 0.1.0 (@scope/theme)",
        ]);
    });

    test("passes when a follower group is in core and shares its version", () => {
        const groups = [
            corePackage("packages/core", "packages/theme", "packages/solid"),
            follower("@scope/solid", "packages/solid"),
        ];
        const workspace = [
            pkg("packages/core", "@scope/core"),
            pkg("packages/theme", "@scope/theme"),
            pkg("packages/solid", "@scope/solid"),
            pkg("apps/demo", "@scope/demo"),
        ];
        expect(checkRelease(groups, workspace)).toEqual([]);
    });

    test("finds a follower group missing from core's trigger.include", () => {
        const groups = [
            corePackage("packages/core", "packages/theme"),
            follower("@scope/solid", "packages/solid"),
        ];
        expect(checkRelease(groups, WORKSPACE)).toEqual([
            "@scope/solid follows core but isn't in core's trigger.include",
        ]);
    });

    test("finds a src/package-version.ts that differs from package.json", () => {
        const groups = [
            corePackage("packages/core", "packages/theme"),
            own("@scope/solid", "packages/solid"),
        ];
        const workspace = [
            ...WORKSPACE.slice(1),
            { ...pkg("packages/core", "@scope/core"), sourceVersion: "0.0.9" },
        ];
        expect(checkRelease(groups, workspace)).toEqual([
            "@scope/core's src/package-version.ts says 0.0.9, and its package.json 0.1.0",
        ]);
    });
});
