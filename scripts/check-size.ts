#!/usr/bin/env bun
// Checks min+gz bundle sizes of built workspace package entries against the
// budgets in docs/design/README.md. Entries whose packages have not been
// created yet are skipped; any built entry exceeding its budget fails CI.

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";

interface SizeBudget {
    readonly name: string;
    readonly file: string;
    readonly maxBytes: number;
}

const KB = 1024;

// Post-prototyping 1.0 size budgets (min+gz) matching docs/design/README.md.
const BUDGETS: readonly SizeBudget[] = [
    {
        name: "@formgraph/engine/core",
        file: "packages/engine/dist/core.mjs",
        maxBytes: 80 * KB,
    },
    {
        name: "@formgraph/engine/plugins/icu",
        file: "packages/engine/dist/plugins/icu.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/engine/plugins/assets",
        file: "packages/engine/dist/plugins/assets.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/engine",
        file: "packages/engine/dist/index.mjs",
        maxBytes: 92 * KB,
    },
    {
        name: "@formgraph/engine/plugins/debug",
        file: "packages/engine/dist/plugins/debug.mjs",
        maxBytes: 6 * KB,
    },
    {
        name: "@formgraph/plugins/wizard",
        file: "packages/plugins/dist/wizard.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/plugins/draft-rows",
        file: "packages/plugins/dist/draft-rows.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/expr-jsonlogic",
        file: "packages/expr-jsonlogic/dist/index.mjs",
        maxBytes: 4 * KB,
    },
    {
        name: "@formgraph/expr-fn",
        file: "packages/expr-fn/dist/index.mjs",
        maxBytes: 2 * KB,
    },
    {
        name: "@formgraph/macros",
        file: "packages/macros/dist/index.mjs",
        maxBytes: 4 * KB,
    },
    {
        name: "@formgraph/binding-core",
        file: "packages/binding-core/dist/index.mjs",
        maxBytes: 4 * KB,
    },
    {
        name: "@formgraph/binding-web",
        file: "packages/binding-web/dist/index.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/layout-core",
        file: "packages/layout-core/dist/index.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/layout-web",
        file: "packages/layout-web/dist/index.mjs",
        maxBytes: 2 * KB,
    },
    {
        name: "@formgraph/react",
        file: "packages/react/dist/index.mjs",
        maxBytes: 3.5 * KB,
    },
    {
        name: "@formgraph/react-web",
        file: "packages/react-web/dist/index.mjs",
        maxBytes: 4 * KB,
    },
    {
        name: "@formgraph/vue",
        file: "packages/vue/dist/index.mjs",
        maxBytes: 4.5 * KB,
    },
    {
        name: "@formgraph/vue-web",
        file: "packages/vue-web/dist/index.mjs",
        maxBytes: 6 * KB,
    },
    {
        name: "@formgraph/solid",
        file: "packages/solid/dist/index.mjs",
        maxBytes: 3.5 * KB,
    },
    {
        name: "@formgraph/solid-web",
        file: "packages/solid-web/dist/index.mjs",
        maxBytes: 7 * KB,
    },
    {
        name: "@formgraph/svelte",
        file: "packages/svelte/dist/index.mjs",
        maxBytes: 5 * KB,
    },
    {
        name: "@formgraph/svelte-web",
        file: "packages/svelte-web/dist/index.mjs",
        maxBytes: 7 * KB,
    },
    {
        name: "@formgraph/devtools",
        file: "packages/devtools/dist/index.mjs",
        maxBytes: 12 * KB,
    },
];

function isDeclaredExport(pkgDir: string, relDistFile: string): boolean {
    const pkgJsonPath = resolve(pkgDir, "package.json");
    if (!existsSync(pkgJsonPath)) {
        return false;
    }
    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
        exports?: Record<
            string,
            string | { import?: string; default?: string }
        >;
    };
    const exportsField = pkg.exports;
    if (!exportsField || typeof exportsField !== "object") {
        return false;
    }
    const target = `./${relDistFile}`;
    for (const entry of Object.values(exportsField)) {
        if (typeof entry === "string" && entry === target) {
            return true;
        }
        if (
            entry &&
            typeof entry === "object" &&
            (entry.import === target || entry.default === target)
        ) {
            return true;
        }
    }
    return false;
}

const jsMinifier = new Bun.Transpiler({
    loader: "js",
    minifyWhitespace: true,
});

function collectReachableChunks(entryAbsPath: string): Buffer {
    const visited = new Set<string>();
    const chunks: Buffer[] = [];
    const visit = (filePath: string): void => {
        if (visited.has(filePath) || !existsSync(filePath)) {
            return;
        }
        visited.add(filePath);
        const text = readFileSync(filePath, "utf8");
        chunks.push(Buffer.from(jsMinifier.transformSync(text), "utf8"));
        const dir = dirname(filePath);
        const importPattern =
            /(?:import|export)\s*(?:[^"'`]*?from\s*)?["'](\.\.?\/[^"'`]+\.(?:m?js))["']/g;
        const imports: string[] = [];
        for (const match of text.matchAll(importPattern)) {
            const rel = match[1];
            if (rel) {
                imports.push(resolve(dir, rel));
            }
        }
        for (const target of imports) {
            visit(target);
        }
    };
    visit(entryAbsPath);
    return Buffer.concat(chunks);
}

const rootDir = resolve(import.meta.dirname, "..");
let checked = 0;
let failed = 0;

for (const budget of BUDGETS) {
    const absPath = resolve(rootDir, budget.file);
    const distIdx = budget.file.indexOf("/dist/");
    const pkgDir = resolve(rootDir, budget.file.slice(0, distIdx));
    const relDistFile = budget.file.slice(distIdx + 1);
    const pkgDistDir = resolve(pkgDir, "dist");
    if (!existsSync(absPath)) {
        if (existsSync(pkgDistDir) && isDeclaredExport(pkgDir, relDistFile)) {
            console.error(
                `[FAIL] ${budget.name}: expected built entry '${budget.file}' is missing.`,
            );
            failed++;
        }
        continue;
    }
    checked++;
    const raw = collectReachableChunks(absPath);
    const gz = gzipSync(raw, { level: 9 });
    const gzKb = (gz.byteLength / KB).toFixed(2);
    const maxKb = (budget.maxBytes / KB).toFixed(2);
    const ok = gz.byteLength <= budget.maxBytes;
    const status = ok ? "PASS" : "FAIL";
    console.log(
        `[${status}] ${budget.name}: ${gzKb} kB / ${maxKb} kB (${String(gz.byteLength)} B gz, ${String(raw.byteLength)} B raw)`,
    );
    if (!ok) {
        failed++;
    }
}

// Report @formgraph/schema size for visibility (no hard budget in README.md).
const schemaDist = resolve(rootDir, "packages/schema/dist/index.mjs");
if (existsSync(schemaDist)) {
    const raw = readFileSync(schemaDist);
    const gz = gzipSync(raw, { level: 9 });
    console.log(
        `[INFO] @formgraph/schema: ${(gz.byteLength / KB).toFixed(2)} kB gz (${String(raw.byteLength)} B raw)`,
    );
}

if (failed > 0) {
    console.error(
        `\nSize budget check failed (${String(failed)} over budget).`,
    );
    process.exit(1);
}

console.log(
    `\nSize budget check passed (${String(checked)} budgeted entries verified).`,
);
