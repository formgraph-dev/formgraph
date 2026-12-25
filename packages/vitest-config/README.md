# @formgraph/vitest-config

The workspace's shared Vitest configuration: one project config per kind of test, which each
package merges into its own `vitest.config.*.ts`, and a global setup for browser-mode projects. It
depends on nothing but Vite and Vitest (peers); every package with tests depends on it.

## What's in it

The package ships its TypeScript sources (`./*` maps to `src/*.ts`); there is no build.

| Subpath                                   | What it is                                                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@formgraph/vitest-config/unit`           | Unit tests: `src/**/*.test.*` outside `__tests__/` and the component tests, a 1 s limit per test, and the type assertions in the same specs checked                                                     |
| `@formgraph/vitest-config/component`      | Component tests: `src/**/*.component.spec.*`, real components rendered in a browser (browser mode; the package sets the provider and instances), a 30 s limit per test, and the type assertions checked |
| `@formgraph/vitest-config/integration`    | Integration tests: `src/**/__tests__/**/*.test.*`                                                                                                                                                       |
| `@formgraph/vitest-config/service`        | Service tests: `src/**/*.service.test.*`                                                                                                                                                                |
| `@formgraph/vitest-config/e2e`            | End-to-end and smoke tests: `src/**/*.e2e.test.*`                                                                                                                                                       |
| `@formgraph/vitest-config/coverage`       | The V8 coverage defaults every config above carries, inert unless a run passes `--coverage`                                                                                                             |
| `@formgraph/vitest-config/browser-warmup` | A global setup for a browser-mode project: compiles the test files' modules before any test runs                                                                                                        |
