# @formgraph/binding-core

Framework-agnostic adapter binding primitives shared by `@formgraph/react`, `@formgraph/vue`, `@formgraph/solid`, and `@formgraph/svelte`.

Includes:

- Ranked-tester renderer registry (`defineRenderers`, `rankWith`, `and`, `or`, `not`, `isField`, `isFieldType`, `isKind`, `getNodeVariant`, `hasVariant`, `hasExt`) and generic base renderer prop contracts.
- Relative and wildcard path resolution (`resolveRelativeDataPath`, `resolveDataPath`, `resolveScopedPath`).
- Shared subscription multiplexing (`subscribeShared`) and `shallowEqual`.
- Web platform helpers (`createWebFocusDriver`, `createDefaultOnSubmitFailed`, `createAdapterFormEngine`).
- Fallback and accessibility utilities (`truncateJson`, `formatReadOnlyFallbackValue`, `describeBy`, `isDevRuntime`, `emitMissingRendererWarning`).

In `src/`:

- `index.ts`: public entry point.
- `registry.ts`: generic ranked-tester renderer registry, predicates, and base renderer prop contracts.
- `paths.ts`: relative and wildcard path helpers.
- `subscribe.ts`: shared subscription multiplexing and `shallowEqual`.
- `platform.ts`: web focus driver, default `onSubmitFailed`, and `createAdapterFormEngine`.
- `fallback.ts`: fallback value formatting, ARIA `describeBy`, dev-mode detection, and `W_NO_RENDERER` deduplication.

## Tasks

Run them with omni, for example `omni run test -p @formgraph/binding-core`.

| Task        | What it does                   |
| ----------- | ------------------------------ |
| `build`     | Vite build into `dist/`.       |
| `check`     | Format, lint, and type checks. |
| `test:unit` | Unit tests: `src/**/*.spec.*`. |

## Release

Versioned with the core: one version, shared with every core package.
