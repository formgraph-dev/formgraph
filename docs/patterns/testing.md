# Testing

> **Keeping this up to date:** This doc describes how tests are structured today. Update it, its example paths, and [docs/patterns/README.md](./README.md) in the same PR when testing conventions change.

- **Unit tests:** Colocate with source files as `*.spec.ts`, using Vitest (`describe`, `test`, `expect`) and `@formgraph/vitest-config` via `vitest.config.unit.ts` (examples: `packages/release/src/check.spec.ts`, `packages/release/vitest.config.unit.ts`).
- **Integration tests:** Place in `src/__tests__/integration.spec.ts` with `vitest.config.integration.ts`, wired to Omni's `test:integration` task (examples: `omni/presets/ts-vite.omni.yaml`, `omni/generators/ts-package/generator.omni.yaml`).
- **Browser component tests:** Use `src/**/*.component.{test,spec}.*` with `vitest.config.component.ts` and `@vitest/browser-playwright`, enabled per UI package in `project.omni.yaml` (example: `omni/presets/ts-vite.omni.yaml`).
