# @formgraph/react

Platform-agnostic React 19 adapter, hooks, ranked renderer registry, and headless `FormRenderer` for FormGraph. Carries zero DOM/HTML dependencies so it runs identically on Web (`@formgraph/react-web`), React Native, TUI, and SSR.

## Exports

- `@formgraph/react`: `FormProvider`, `ScopeProvider`, `FormRenderer`, `useFormEngine`, `useFormScope`, `useReadable`, `useFormField`, `useFormState`, `useFormArray`, `useFormScopeController`, `useFormContent`, `useFormDynamicGroup`, `useFormWizard`, `useTracked`, `useRegisterElement`, `defineRenderers`, tester helpers (`rankWith`, `and`, `or`, `not`, `isField`, `isFieldType`, `hasVariant`, `hasExt`, `isKind`), `createReactFormEngine`, and `createDefaultOnSubmitFailed`.

For HTML/DOM reference renderers, fallbacks, and `createWebFocusDriver`, use `@formgraph/react-web`.

## Tasks

Run them with omni, for example `omni -i run -f=failed -p @formgraph/react test`.

| Task               | What it does                                                |
| ------------------ | ----------------------------------------------------------- |
| `build`            | Vite build into `dist/`.                                    |
| `check`            | Format, lint, and type checks (`lib: ["ESNext"]`).          |
| `test:unit`        | Unit tests: `src/**/*.spec.*`.                              |
| `test:integration` | Headless integration tests: `src/**/__tests__/**/*.spec.*`. |
| `publish`          | Publish to the registry (public).                           |

## Release

Follower release group peering on `@formgraph/engine`, `@formgraph/schema`, and `react`.
