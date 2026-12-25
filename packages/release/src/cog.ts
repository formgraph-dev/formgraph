import { dirname } from "node:path";

/** The Hatsu versioning group that versions every core package together. */
export const CORE_PACKAGE = "core";

export interface ReleaseGroup {
    name: string;
    path: string;
    include: string[];
    role?: "driver" | "follower";
    follows?: string;
}

interface HatsuLockGroup {
    role?: "driver" | "follower";
    follows?: string;
    versionSource?: string;
    files?: Array<{
        path: string;
        kind?: string;
    }>;
    trigger?: {
        from?: string;
        include?: string[];
    };
}

interface HatsuLock {
    config?: {
        versioning?: {
            groups?: Record<string, HatsuLockGroup>;
        };
    };
}

/**
 * Reads `config.versioning.groups` from `hatsu.config.lock.json`: each group's
 * name, directory path (derived from `versionSource` or its manifest file),
 * `trigger.include` globs, and follower metadata when present.
 */
export function parseHatsuGroups(json: string): ReleaseGroup[] {
    const parsed = JSON.parse(json) as HatsuLock;
    const groups = parsed.config?.versioning?.groups ?? {};
    return Object.entries(groups).map(([name, group]) => {
        const manifestPath =
            group.versionSource ??
            group.files?.find((file) => file.kind === "manifest")?.path ??
            group.files?.[0]?.path;
        return {
            name,
            path: manifestPath ? dirname(manifestPath) : ".",
            include: group.trigger?.include ?? [],
            ...(group.role ? { role: group.role } : {}),
            ...(group.follows ? { follows: group.follows } : {}),
        };
    });
}

/**
 * The directories of the core's packages, from its `include` globs (each one
 * `<dir>/**`). Throws when a glob has another shape.
 */
export function corePackagesPaths(packages: readonly ReleaseGroup[]): string[] {
    const corePackage = packages.find((entry) => entry.name === CORE_PACKAGE);
    if (!corePackage)
        throw new Error(`hatsu.config.lock.json has no ${CORE_PACKAGE} group`);
    return corePackage.include.map((glob) => {
        const match = /^(.+)\/\*\*$/.exec(glob);
        if (!match?.[1]) {
            throw new Error(
                `${CORE_PACKAGE} includes "${glob}"; use "<package dir>/**"`,
            );
        }
        return match[1];
    });
}
