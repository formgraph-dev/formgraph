#!/usr/bin/env bun
// Builds all Vite-based workspace packages under `packages/` in topological dependency order.
// Used by Hatsu's release build verification (`publish.verify`) where Omni is not installed.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { findRoot } from "./workspace";

interface PackageInfo {
    name: string;
    dir: string;
    deps: string[];
    hasBuildScript: boolean;
    exports?: unknown;
}

function collectExportPaths(value: unknown, out: Set<string>): void {
    if (typeof value === "string") {
        if (value.startsWith("./")) out.add(value);
        return;
    }
    if (value && typeof value === "object") {
        for (const v of Object.values(value as Record<string, unknown>)) {
            collectExportPaths(v, out);
        }
    }
}

const root = findRoot(process.cwd());
const packagesDir = join(root, "packages");
const packages = new Map<string, PackageInfo>();

for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(packagesDir, entry.name);
    const manifestPath = join(dir, "package.json");
    if (!existsSync(manifestPath) || !existsSync(join(dir, "vite.config.ts"))) {
        continue;
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        name: string;
        scripts?: Record<string, string>;
        exports?: unknown;
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
    };
    const deps = Object.keys({
        ...manifest.dependencies,
        ...manifest.peerDependencies,
    });
    packages.set(manifest.name, {
        name: manifest.name,
        dir,
        deps,
        hasBuildScript: Boolean(manifest.scripts?.build),
        exports: manifest.exports,
    });
}

const ordered: PackageInfo[] = [];
const state = new Map<string, "visiting" | "visited">();

function visit(name: string): void {
    const current = state.get(name);
    if (current === "visited") return;
    if (current === "visiting") {
        throw new Error(`Circular workspace dependency involving ${name}`);
    }
    const pkg = packages.get(name);
    if (!pkg) return;
    state.set(name, "visiting");
    for (const dep of pkg.deps) {
        if (packages.has(dep)) visit(dep);
    }
    state.set(name, "visited");
    ordered.push(pkg);
}

for (const name of [...packages.keys()].sort()) {
    visit(name);
}

for (const pkg of ordered) {
    console.log(`Building ${pkg.name}...`);
    const args = pkg.hasBuildScript ? ["run", "build"] : ["x", "vite", "build"];
    const result = spawnSync("bun", args, {
        cwd: pkg.dir,
        stdio: "inherit",
    });
    if (result.status !== 0) {
        process.exit(result.status ?? 1);
    }
    const exportPaths = new Set<string>();
    collectExportPaths(pkg.exports, exportPaths);
    for (const rel of exportPaths) {
        if (!existsSync(join(pkg.dir, rel))) {
            console.error(
                `Missing declared export artifact for ${pkg.name}: ${rel}`,
            );
            process.exit(1);
        }
    }
}
