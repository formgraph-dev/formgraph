import { describe, expect, test } from "vitest";

import { CORE_PACKAGE, corePackagesPaths, parseHatsuGroups } from "./cog";

const LOCK = JSON.stringify({
    schemaVersion: 1,
    config: {
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    versionSource: "package.json",
                    trigger: {
                        from: "paths",
                        include: ["packages/core/**", "packages/theme/**"],
                    },
                },
                "@scope/solid": {
                    role: "driver",
                    versionSource: "packages/solid/package.json",
                    trigger: {
                        from: "paths",
                        include: ["packages/solid/**"],
                    },
                },
            },
        },
    },
});

describe("parseHatsuGroups", () => {
    test("reads each group's name, path, and include globs", () => {
        expect(parseHatsuGroups(LOCK)).toEqual([
            {
                name: CORE_PACKAGE,
                path: ".",
                include: ["packages/core/**", "packages/theme/**"],
                role: "driver",
            },
            {
                name: "@scope/solid",
                path: "packages/solid",
                include: ["packages/solid/**"],
                role: "driver",
            },
        ]);
    });

    test("derives a follower group's path from its manifest file", () => {
        const lock = JSON.stringify({
            schemaVersion: 1,
            config: {
                versioning: {
                    groups: {
                        "@scope/solid": {
                            role: "follower",
                            follows: "core",
                            files: [
                                {
                                    path: "packages/solid/package.json",
                                    kind: "manifest",
                                },
                            ],
                        },
                    },
                },
            },
        });
        expect(parseHatsuGroups(lock)).toEqual([
            {
                name: "@scope/solid",
                path: "packages/solid",
                include: [],
                role: "follower",
                follows: "core",
            },
        ]);
    });

    test("returns empty array when no groups exist", () => {
        expect(parseHatsuGroups("{}")).toEqual([]);
    });
});

describe("corePackagesPaths", () => {
    test("turns the core's globs into package directories", () => {
        expect(corePackagesPaths(parseHatsuGroups(LOCK))).toEqual([
            "packages/core",
            "packages/theme",
        ]);
    });

    test("rejects a glob that isn't a whole package directory", () => {
        const packages = [
            {
                name: CORE_PACKAGE,
                path: ".",
                include: ["packages/core/src/*.ts"],
            },
        ];
        expect(() => corePackagesPaths(packages)).toThrow(
            'use "<package dir>/**"',
        );
    });

    test("fails without a core group", () => {
        expect(() => corePackagesPaths([])).toThrow("no core group");
    });
});
