#!/usr/bin/env bun
// Checks min+gz bundle sizes of built workspace package entries against the
// budgets in docs/design/README.md. Entries whose packages have not been
// created yet are skipped; any built entry exceeding its budget fails CI.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";

interface SizeBudget {
    readonly name: string;
    readonly file: string;
    readonly maxBytes: number;
}

const KB = 1024;

// Budgets from docs/design/README.md (min+gz).
const BUDGETS: readonly SizeBudget[] = [
    {
        name: "@formgraph/engine/core",
        file: "packages/core/dist/core.mjs",
        maxBytes: 15 * KB,
    },
    {
        name: "@formgraph/engine/icu",
        file: "packages/core/dist/icu.mjs",
        maxBytes: 2.5 * KB,
    },
    {
        name: "@formgraph/engine/plugins/assets",
        file: "packages/core/dist/plugins/assets.mjs",
        maxBytes: 2 * KB,
    },
    {
        name: "@formgraph/engine",
        file: "packages/core/dist/index.mjs",
        maxBytes: 23 * KB,
    },
    {
        name: "@formgraph/engine/plugins/debug",
        file: "packages/core/dist/plugins/debug.mjs",
        maxBytes: 6 * KB,
    },
    {
        name: "@formgraph/expr-jsonlogic",
        file: "packages/expr-jsonlogic/dist/index.mjs",
        maxBytes: 4 * KB,
    },
    {
        name: "@formgraph/react",
        file: "packages/react/dist/index.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/vue",
        file: "packages/vue/dist/index.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/solid",
        file: "packages/solid/dist/index.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/svelte",
        file: "packages/svelte/dist/index.mjs",
        maxBytes: 3 * KB,
    },
    {
        name: "@formgraph/devtools",
        file: "packages/devtools/dist/index.mjs",
        maxBytes: 35 * KB,
    },
];

const rootDir = resolve(import.meta.dirname, "..");
let checked = 0;
let failed = 0;

for (const budget of BUDGETS) {
    const absPath = resolve(rootDir, budget.file);
    const pkgDistDir = resolve(
        rootDir,
        budget.file.slice(0, budget.file.indexOf("/dist/") + "/dist".length),
    );
    if (!existsSync(absPath)) {
        if (existsSync(pkgDistDir)) {
            console.error(
                `[FAIL] ${budget.name}: expected built entry '${budget.file}' is missing.`,
            );
            failed++;
        }
        continue;
    }
    checked++;
    const raw = readFileSync(absPath);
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

// Report @formgraph/contract size for visibility (no hard budget in README.md).
const contractDist = resolve(rootDir, "packages/contract/dist/index.mjs");
if (existsSync(contractDist)) {
    const raw = readFileSync(contractDist);
    const gz = gzipSync(raw, { level: 9 });
    console.log(
        `[INFO] @formgraph/contract: ${(gz.byteLength / KB).toFixed(2)} kB gz (${String(raw.byteLength)} B raw)`,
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
