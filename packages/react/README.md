# @formgraph/react

React 19 adapter, hooks, ranked renderer registry, SSR glue, and unstyled accessible reference renderers for FormGraph.

## Exports

- `@formgraph/react`: `FormProvider`, `ScopeProvider`, `FormRenderer`, `useFormEngine`, `useScope`, `useReadable`, `useField`, `useForm`, `useArray`, `useScopeController`, `useContent`, `useDynamicGroup`, `useWizard`, `useTracked`, `useRegisterElement`, `defineRenderers`, tester helpers (`rankWith`, `and`, `or`, `not`, `isField`, `isFieldType`, `hasVariant`, `hasExt`, `isKind`), `createReactFormEngine`, `createWebFocusDriver`, `createDefaultOnSubmitFailed`, `DiagnosticFallback`, `ReadOnlyFallback`, `BuiltInFallback`, and `referenceRenderers`.
- `@formgraph/react/renderers`: unstyled accessible reference renderers and built-in fallbacks.

## Tasks

Run them with omni, for example `omni -i run -f=failed -p @formgraph/react test`.

| Task               | What it does                                                                            |
| ------------------ | --------------------------------------------------------------------------------------- |
| `build`            | Vite build into `dist/`.                                                                |
| `check`            | Format, lint, and type checks.                                                          |
| `test:unit`        | Unit tests: `src/**/*.spec.*`.                                                          |
| `test:component`   | Browser component & adapter conformance tests: `src/**/*.component.spec.*` in Chromium. |
| `test:integration` | SSR integration tests: `src/**/__tests__/**/*.spec.*`.                                  |
| `publish`          | Publish to the registry (public).                                                       |

## Release

Independent `binding` release group peering on `@formgraph/engine`, `@formgraph/schema`, `react`, and optional `react-dom`.
