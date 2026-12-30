# `@formgraph/vue`

Platform-agnostic Vue 3 adapter for FormGraph (`docs/design/11-rendering-and-adapters.md`).

Zero DOM or HTML dependencies — usable on Web (via `@formgraph/vue-web`), native Vue runtimes, TUI, and SSR.

## Exports

- **Context:** `FormProvider`, `ScopeProvider`, `useFormEngine`, `useFormScope`
- **Composables:** `useReadable`, `useFormField`, `useFormState`, `useFormScopeController`, `useFormArray`, `useFormDynamicGroup`, `useFormContent`, `useFormWizard`, `useTracked`, `useRegisterElement`, `shallowEqual`
- **Renderer registry:** `defineRenderers`, `rankWith`, `and`, `or`, `not`, `isKind`, `isField`, `isFieldType`, `hasVariant`, `hasExt`, `getNodeVariant`
- **Headless renderer:** `FormRenderer` (renders container children via the default slot)
- **Platform:** `createVueFormEngine`, `createDefaultOnSubmitFailed`

## Tasks

| Task           | Command                                             |
| -------------- | --------------------------------------------------- |
| `check:format` | `omni -i run -f=failed @formgraph/vue#check:format` |
| `check:lint`   | `omni -i run -f=failed @formgraph/vue#check:lint`   |
| `check:types`  | `omni -i run -f=failed @formgraph/vue#check:types`  |
| `build`        | `omni -i run -f=failed @formgraph/vue#build`        |
| `test`         | `omni -i run -f=failed @formgraph/vue#test`         |
