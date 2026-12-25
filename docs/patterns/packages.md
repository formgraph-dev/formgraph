# Packages

> **Keeping this up to date:** This doc describes how workspace packages are structured today. Update it, its example paths, and [docs/patterns/README.md](./README.md) in the same PR when package conventions change.

- **Scaffolding:** Create new TypeScript packages with the Omni `ts-package` generator rather than by hand so `project.omni.yaml`, configs, and `hatsu.config.ts` release anchors stay consistent (example: `omni/generators/ts-package/generator.omni.yaml`).
- **Task presets:** Extend the matching preset under `omni/presets/` (such as `@workspace/omni/presets/ts-vite-lib.omni.yaml`) in each package's `project.omni.yaml` instead of duplicating task definitions (examples: `packages/release/project.omni.yaml`, `omni/presets/ts-vite.omni.yaml`).
- **Shared configs and builds:** Consume `@formgraph/tsconfig`, `@formgraph/vite-config` (Vite + `unplugin-dts`), `@formgraph/vitest-config`, `@formgraph/oxlint-config`, and `@formgraph/oxfmt-config` via `workspace:^`, and keep shared external dependency versions in the root `package.json` `catalog` (examples: `packages/release/vite.config.ts`, `package.json`).
