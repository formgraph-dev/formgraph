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
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
    };
    const deps = Object.keys({
        ...manifest.dependencies,
        ...manifest.peerDependencies,
    });
    packages.set(manifest.name, { name: manifest.name, dir, deps });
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
    const result = spawnSync("bun", ["x", "vite", "build"], {
        cwd: pkg.dir,
        stdio: "inherit",
    });
    if (result.status !== 0) {
        process.exit(result.status ?? 1);
    }
}
