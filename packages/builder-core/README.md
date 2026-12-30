# @formgraph/builder-core

Platform-agnostic headless form-builder core, reactive state store, strongly-typed plugin system, and optional JSON text bridge for FormGraph.

- **Object-first & immutable:** Operates directly on `FormSchema` and `Node` objects without DOM or Node.js globals (`@formgraph/tsconfig/esnext.json`, Hermes/React Native safe).
- **Reactive `Readable<T>` store:** `createBuilderStore` tracks reads via `@formgraph/engine/interop` (`trackRead`) with selection, undo/redo history, validation, and built-in mutations.
- **Strongly-typed plugins & custom actions:** `defineBuilderPlugin` and `defineBuilderAction` support tuple-inferred `store.actions`, `store.plugins`, lifecycle hooks (`beforeCommand`, `afterCommand`, `onValidate`, `dispose`), and custom node templates.
- **Optional text bridge:** `createSchemaTextBridge` synchronizes `FormSchema` state with raw JSON text editors.

## Modules

In `src/`:

- `index.ts`: public entrypoint.
- `types.ts`: draft, geometry, validation, notice, store, and plugin contracts.
- `tree.ts`, `geometry.ts`, `drafts.ts`, `catalog.ts`: immutable tree operations, responsive layout geometry, node/draft round-tripping, and node templates.
- `validation.ts`, `notices.ts`: schema validation, compilation, ICU checks, and structured builder notices.
- `plugins.ts`, `store.ts`: strongly-typed plugin/action composition and reactive `createBuilderStore`.
- `textBridge.ts`: optional JSON text synchronization bridge.

## Tasks

Run them with omni, for example `omni -i run -f=failed -p=@formgraph/builder-core test:unit`.

| Task           | What it does                      |
| -------------- | --------------------------------- |
| `build`        | Vite build into `dist/`.          |
| `check:format` | Formatting check via `oxfmt`.     |
| `check:lint`   | Type-aware lint via `oxlint`.     |
| `check:types`  | Type checking via `tsc`.          |
| `test:unit`    | Unit tests: `src/**/*.spec.*`.    |
| `publish`      | Publish to the registry (public). |

## Release

Versioned with the `core` release group: one version, shared with every core package.
