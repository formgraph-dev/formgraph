# Tooling

> **Keeping this up to date:** This document describes the tools and generators used in this repository today. Update it in the same PR as any change that adds, removes, or changes a tool, runtime, or generator, and fix or remove stale entries rather than leaving them.

## Toolchain

- **Bun (`1.5.0`)**: Package manager (`bun.lock`, `package.json` `packageManager` and `catalog`) and script runtime — `bun install`, `bun run <script>`, `bun x <bin>`.
- **Node.js (`v26`)**: Used by Hatsu workflows and scripts — `node`.
- **Omni (`0.21.0`)**: Monorepo task runner, cache, generator runner, and projection sync (`workspace.omni.yaml`, `omni/presets/`) — `omni -i run <task>`, `omni run -p <pkg> <task>`, `omni ignore sync`.

## Quality and build tools

- **oxfmt**: Code formatter (`oxfmt.config.ts`, `@formgraph/oxfmt-config`) — `bun x oxfmt --check` or `omni -i run -f=failed check:format`.
- **oxlint + oxlint-tsgolint**: Type-aware linter and type checker (`oxlint.config.ts`, `@formgraph/oxlint-config`); runs from the workspace root so root `options` apply — `omni -i run -f=failed check:lint`.
- **TypeScript (`7.1.0-beta` / `@typescript/typescript6`)**: Type checking with shared presets in `@formgraph/tsconfig` — `omni -i run -f=failed check:types`.
- **Vite + Rolldown + unplugin-dts**: Package bundling and `.d.ts` generation via `@formgraph/vite-config` — `omni -i run -f=failed build`.
- **Vitest + `@vitest/browser-playwright`**: Unit, integration, and browser component test runner via `@formgraph/vitest-config` — `omni -i run -f=failed test`. Playwright is invoked via `bun x playwright` (not installed globally; browser binaries are installed with `bun x playwright install --with-deps chromium` when running component tests).
- **Bundle-size & runtime portability checks**: `scripts/check-size.ts` (`bun run check:size`) verifies min+gz bundle sizes against the budgets in `docs/design/README.md`; `scripts/check-portability.ts` (`bun run check:portability`) scans built core package outputs (`packages/{contract,expr-jsonlogic,expr-fn,engine}/dist`) for forbidden DOM/Node/non-Hermes globals and `node:` specifiers (D24). Both run in CI's `build` job.

## Release and changelog tools

- **Hatsu (`@hatsu-js/cli`)**: Release versioning, lockfile config (`hatsu.config.ts` → `hatsu.config.lock.json`), commit verification, and GitHub Actions release workflow generation — `bun x hatsu <subcommand>`.
- **git-cliff**: Changelog generation and version bump detection (`cliff.toml`, synced by `hatsu config sync`) — `git-cliff`.
- **Release group verifier (`@formgraph/release`)**: Checks that `hatsu.config.lock.json` agrees with workspace packages — `bun packages/release/src/cli.ts check`.

## Environment

- No container or devcontainer is required for local development.
- Machine-specific overrides (such as `CHROMIUM_PATH` for Vitest browser tests) go in git-ignored `.env.local` or `.env.*.local`.

## Machine CLIs

Confirmed available on this machine:

- `omni` — workspace task runner and generator CLI
- `bun` — package manager and JS/TS runtime
- `node`, `npm`, `npx` — Node.js runtime and package CLIs
- `git` — version control
- `gh` — GitHub CLI
- `git-cliff` — changelog generator
- `docker` — container runtime (available on machine; not currently required by workspace tasks)

## Dev tools and code generators

- **Omni `ts-package` generator** (`omni/generators/ts-package/generator.omni.yaml`): Scaffolds a new TypeScript package (library, UI library, app, script, service tests, or e2e tests), configures its `project.omni.yaml`, Vite/Vitest/tsconfig files, and updates release anchors in `hatsu.config.ts` — run with `omni generate ts-package` (or `omni gen ts-package`). Generated package files are committed and edited normally.
- **Hatsu config & workflow sync**: After editing `hatsu.config.ts` (including after `ts-package` updates anchors), run `bun x hatsu config resolve`, `bun x hatsu config sync`, and `bun x hatsu ci generate --write`.
    - Outputs: `hatsu.config.lock.json`, managed `@@hatsu-managed` blocks in `cliff.toml`, and generated workflows (`.github/workflows/commits.yaml`, `release-pr.yaml`, `release-pr-sync.yaml`, `release-tag.yaml`, `release.yaml`).
    - These generated files and managed blocks are committed to git and **must not be hand-edited**.
- **Omni projections & ignore sync**: `workspace.omni.yaml` projects `docs/guidelines/` (`swe-docs`) and `.agents/skills/` (`swe-skills`, local `skills`) and maintains the `@@omni-managed` block in `.gitignore` — synced via `omni` (do not hand-edit projected folders or the `@@omni-managed` block).
