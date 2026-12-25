import { CORE_PACKAGE, type ReleaseGroup } from "./cog";

export interface WorkspacePackage {
    /** The directory, relative to the repository root, with `/` separators. */
    path: string;
    name: string;
    version: string;
    /** Whether package.json marks the package `"private": true` (internal, not released). */
    private?: boolean;
    /** The version its `src/package-version.ts` holds, when it has one. */
    sourceVersion?: string;
}

/** Workspace packages under this directory are released; apps and tests aren't. */
const RELEASED_DIR = "packages/";

/**
 * Checks that hatsu.config.lock.json and the workspace agree: every package under `packages/`
 * is in a release group (the core, a core follower, or its own independent group), every group
 * entry names a real package, the core's packages (including followers) share one version, and
 * a package's `src/package-version.ts` matches its package.json. Returns the problems found,
 * empty when there are none.
 */
export function checkRelease(
    groups: readonly ReleaseGroup[],
    workspace: readonly WorkspacePackage[],
): string[] {
    const issues: string[] = [];
    const byPath = new Map(workspace.map((entry) => [entry.path, entry]));
    const core = groups.find((entry) => entry.name === CORE_PACKAGE);
    if (!core) return [`hatsu.config.lock.json has no ${CORE_PACKAGE} group`];

    const corePackagePaths = new Set<string>();
    for (const glob of core.include) {
        const path = /^(.+)\/\*\*$/.exec(glob)?.[1];
        if (!path)
            issues.push(
                `${CORE_PACKAGE} includes "${glob}"; use "<package dir>/**"`,
            );
        else if (!byPath.has(path))
            issues.push(
                `${CORE_PACKAGE} includes ${path}, which isn't a workspace package`,
            );
        else corePackagePaths.add(path);
    }

    const ownPaths = new Set<string>();
    for (const entry of groups) {
        if (entry.name === CORE_PACKAGE) continue;
        const found = byPath.get(entry.path);
        if (!found) {
            issues.push(
                `hatsu.config.lock.json group ${entry.name} has path "${entry.path}", which isn't a workspace package`,
            );
            continue;
        }
        if (found.name !== entry.name) {
            issues.push(
                `hatsu.config.lock.json group ${entry.name} is named ${found.name} in ${entry.path}/package.json`,
            );
        }
        if (entry.follows === CORE_PACKAGE) {
            if (!corePackagePaths.has(entry.path)) {
                issues.push(
                    `${entry.name} follows ${CORE_PACKAGE} but isn't in ${CORE_PACKAGE}'s trigger.include`,
                );
            }
        } else if (corePackagePaths.has(entry.path)) {
            issues.push(
                `${entry.name} is in the ${CORE_PACKAGE} and has its own hatsu.config.lock.json group; keep one`,
            );
        }
        ownPaths.add(entry.path);
    }

    for (const entry of workspace) {
        if (
            entry.path.startsWith(RELEASED_DIR) &&
            !entry.private &&
            !corePackagePaths.has(entry.path) &&
            !ownPaths.has(entry.path)
        ) {
            issues.push(
                `${entry.name} (${entry.path}) is in no release group; add it to the ${CORE_PACKAGE} or give it a hatsu.config.ts group`,
            );
        }
    }

    const versions = new Map<string, string[]>();
    for (const path of corePackagePaths) {
        const entry = byPath.get(path);
        if (!entry) continue;
        versions.set(entry.version, [
            ...(versions.get(entry.version) ?? []),
            entry.name,
        ]);
    }
    if (versions.size > 1) {
        const listed = [...versions].map(
            ([version, names]) => `${version} (${names.join(", ")})`,
        );
        issues.push(
            `the ${CORE_PACKAGE}'s packages differ in version: ${listed.join("; ")}`,
        );
    }

    for (const entry of workspace) {
        if (
            entry.sourceVersion !== undefined &&
            entry.sourceVersion !== entry.version
        ) {
            issues.push(
                `${entry.name}'s src/package-version.ts says ${entry.sourceVersion}, and its package.json ${entry.version}`,
            );
        }
    }

    return issues;
}
