#!/usr/bin/env bun
// Verifies that built ES2020/Hermes-targeted core packages contain no forbidden
// DOM, Node, or post-ES2020/non-Hermes globals or `node:` specifiers (D24).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const CORE_PACKAGES = [
    "packages/contract",
    "packages/expr-jsonlogic",
    "packages/core",
] as const;

interface ForbiddenPattern {
    readonly name: string;
    readonly regex: RegExp;
}

const FORBIDDEN_PATTERNS: readonly ForbiddenPattern[] = [
    { name: "node: specifier", regex: /["']node:[a-z0-9_-]+["']/g },
    { name: "DOM window global", regex: /\bwindow\b/g },
    { name: "DOM document global", regex: /\bdocument\b/g },
    { name: "Node Buffer global", regex: /\bBuffer\b/g },
    { name: "Web TextEncoder global", regex: /\bTextEncoder\b/g },
    { name: "Web TextDecoder global", regex: /\bTextDecoder\b/g },
    { name: "structuredClone global", regex: /\bstructuredClone\b/g },
    {
        name: "Node process global",
        regex: /\bprocess\.(?:env|argv|cwd|nextTick|platform|version)\b/g,
    },
    { name: "dynamic eval", regex: /\beval\s*\(/g },
    { name: "new Function", regex: /\bnew\s+Function\s*\(/g },
];

function collectJsFiles(dir: string): string[] {
    if (!existsSync(dir)) {
        return [];
    }
    const results: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...collectJsFiles(full));
        } else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) {
            results.push(full);
        }
    }
    return results;
}

const rootDir = resolve(import.meta.dirname, "..");
let filesChecked = 0;
let violations = 0;

for (const pkgDir of CORE_PACKAGES) {
    const distDir = resolve(rootDir, pkgDir, "dist");
    const files = collectJsFiles(distDir);
    for (const file of files) {
        filesChecked++;
        const source = readFileSync(file, "utf8");
        for (const pattern of FORBIDDEN_PATTERNS) {
            pattern.regex.lastIndex = 0;
            const match = pattern.regex.exec(source);
            if (match) {
                console.error(
                    `[FAIL] ${file}: forbidden ES2020/Hermes pattern '${pattern.name}' matched '${match[0]}'`,
                );
                violations++;
            }
        }
    }
}

if (filesChecked === 0) {
    console.error(
        "No built dist/*.js files found for ES2020 core packages. Run build first.",
    );
    process.exit(1);
}

if (violations > 0) {
    console.error(
        `\nES2020/Hermes portability check failed with ${String(violations)} violation(s).`,
    );
    process.exit(1);
}

console.log(
    `ES2020/Hermes portability check passed (${String(filesChecked)} built file(s) verified).`,
);
