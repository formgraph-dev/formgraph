import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { checkRelease, type WorkspacePackage } from "./check";
import {
    CORE_PACKAGE,
    corePackagesPaths,
    parseHatsuGroups,
    type ReleaseGroup,
} from "./cog";
import {
    readSourceVersion,
    setLockVersion,
    setManifestVersion,
    setSourceVersion,
    SOURCE_VERSION_FILE,
} from "./version";

const HATSU_LOCK = "hatsu.config.lock.json";

/** The repository root: the nearest directory, from `from` up, holding a hatsu.config.lock.json. */
export function findRoot(from: string): string {
    let dir = from;
    while (!existsSync(join(dir, HATSU_LOCK))) {
        const parent = dirname(dir);
        if (parent === dir) throw new Error(`no ${HATSU_LOCK} above ${from}`);
        dir = parent;
    }
    return dir;
}

export function readHatsuGroups(root: string): ReleaseGroup[] {
    return parseHatsuGroups(readFileSync(join(root, HATSU_LOCK), "utf8"));
}

/** The workspace's packages, from the root package.json's `<dir>/*` workspace globs. */
export function readWorkspace(root: string): WorkspacePackage[] {
    const manifest = JSON.parse(
        readFileSync(join(root, "package.json"), "utf8"),
    ) as {
        workspaces?: string[];
    };
    const packages: WorkspacePackage[] = [];
    for (const glob of manifest.workspaces ?? []) {
        const parent = /^(.+)\/\*$/.exec(glob)?.[1];
        if (!parent)
            throw new Error(`workspace glob "${glob}" isn't "<dir>/*"`);
        if (!existsSync(join(root, parent))) continue;
        for (const child of readdirSync(join(root, parent), {
            withFileTypes: true,
        })) {
            const file = join(root, parent, child.name, "package.json");
            if (!child.isDirectory() || !existsSync(file)) continue;
            const {
                name,
                version,
                private: isPrivate,
            } = JSON.parse(readFileSync(file, "utf8")) as {
                name: string;
                version?: string;
                private?: boolean;
            };
            const sourceFile = join(
                root,
                parent,
                child.name,
                SOURCE_VERSION_FILE,
            );
            const sourceVersion = existsSync(sourceFile)
                ? readSourceVersion(readFileSync(sourceFile, "utf8"))
                : undefined;
            packages.push({
                path: `${parent}/${child.name}`,
                name,
                version: version ?? "",
                ...(isPrivate ? { private: true } : {}),
                ...(sourceVersion === undefined ? {} : { sourceVersion }),
            });
        }
    }
    return packages;
}

/** Checks the repository's hatsu.config.lock.json against its workspace; see `checkRelease`. */
export function checkRepository(root: string): string[] {
    return checkRelease(readHatsuGroups(root), readWorkspace(root));
}

/** The package directories a release group versions: the core's, or its own path. */
export function releasePaths(
    groups: readonly ReleaseGroup[],
    name: string,
): string[] {
    if (name === CORE_PACKAGE) return corePackagesPaths(groups);
    const entry = groups.find((candidate) => candidate.name === name);
    if (!entry) throw new Error(`${HATSU_LOCK} has no group ${name}`);
    return [entry.path];
}

/**
 * Sets the version of a release group (every core package for `core`) in each
 * package.json, each `src/package-version.ts`, and bun.lock. Returns the files it changed, relative to the root.
 */
export function setVersion(
    root: string,
    name: string,
    version: string,
    options: { dryRun?: boolean } = {},
): string[] {
    const changed: string[] = [];
    const lockFile = join(root, "bun.lock");
    let lock = existsSync(lockFile)
        ? readFileSync(lockFile, "utf8")
        : undefined;
    const before = lock;

    if (name === CORE_PACKAGE) {
        const rootManifestPath = join(root, "package.json");
        if (existsSync(rootManifestPath)) {
            const rootManifest = readFileSync(rootManifestPath, "utf8");
            const parsed = JSON.parse(rootManifest) as { version?: unknown };
            if (typeof parsed.version === "string") {
                const updatedRoot = setManifestVersion(rootManifest, version);
                if (updatedRoot !== rootManifest) {
                    if (!options.dryRun)
                        writeFileSync(rootManifestPath, updatedRoot);
                    changed.push("package.json");
                }
            }
        }
    }

    for (const path of releasePaths(readHatsuGroups(root), name)) {
        const file = join(root, path, "package.json");
        const manifest = readFileSync(file, "utf8");
        const updated = setManifestVersion(manifest, version);
        if (updated !== manifest) {
            if (!options.dryRun) writeFileSync(file, updated);
            changed.push(`${path}/package.json`);
        }
        const sourceFile = join(root, path, SOURCE_VERSION_FILE);
        if (existsSync(sourceFile)) {
            const source = readFileSync(sourceFile, "utf8");
            const updatedSource = setSourceVersion(source, version);
            if (updatedSource !== source) {
                if (!options.dryRun) writeFileSync(sourceFile, updatedSource);
                changed.push(`${path}/${SOURCE_VERSION_FILE}`);
            }
        }
        if (lock !== undefined) lock = setLockVersion(lock, path, version);
    }

    if (lock !== undefined && lock !== before) {
        if (!options.dryRun) writeFileSync(lockFile, lock);
        changed.push("bun.lock");
    }
    return changed;
}
