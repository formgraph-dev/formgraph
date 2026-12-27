# @formgraph/binding-core

Framework-agnostic adapter binding primitives shared by `@formgraph/react`, `@formgraph/vue`, `@formgraph/solid`, and `@formgraph/svelte`.

Includes:

- Ranked-tester renderer registry (`defineRenderers`, `rankWith`, `and`, `or`, `not`, `isField`, `isFieldType`, `isKind`, `getNodeVariant`, `hasVariant`, `hasExt`) and generic base renderer prop contracts.
- Relative and wildcard path resolution (`resolveRelativeDataPath`, `resolveDataPath`, `resolveScopedPath`).
- Shared subscription multiplexing (`subscribeShared`) and `shallowEqual`.
- Platform-agnostic engine helpers (`createDefaultOnSubmitFailed`, `createAdapterFormEngine`) and numeric input parsing (`parseNumberInput`). Web/DOM helpers such as `createWebFocusDriver` and `describeBy` live in `@formgraph/binding-web`.
- Fallback utilities (`truncateJson`, `formatReadOnlyFallbackValue`, `isDevRuntime`, `emitMissingRendererWarning`).

In `src/`:

- `index.ts`: public entry point.
- `registry.ts`: generic ranked-tester renderer registry, predicates, and base renderer prop contracts.
- `paths.ts`: relative and wildcard path helpers.
- `subscribe.ts`: shared subscription multiplexing and `shallowEqual`.
- `platform.ts`: default `onSubmitFailed` and `createAdapterFormEngine`.
- `inputs.ts`: platform-agnostic numeric input parsing (`parseNumberInput`).
- `fallback.ts`: fallback value formatting, dev-mode detection, and `W_NO_RENDERER` deduplication.

## Tasks

Run them with omni, for example `omni run test -p @formgraph/binding-core`.

| Task           | What it does                   |
| -------------- | ------------------------------ |
| `build`        | Vite build into `dist/`.       |
| `check:format` | Formatting check with `oxfmt`. |
| `check:lint`   | Lint check with `oxlint`.      |
| `check:types`  | TypeScript type check (`tsc`). |
| `test:unit`    | Unit tests: `src/**/*.spec.*`. |

## Release

Versioned with the core: one version, shared with every core package.
