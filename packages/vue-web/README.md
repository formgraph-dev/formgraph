# `@formgraph/vue-web`

Web/DOM binding for `@formgraph/vue`, following `docs/patterns/bindings.md`.

Re-exports all composables, providers, and registry helpers from `@formgraph/vue` with web-configured `FormRenderer`, `createVueWebFormEngine` (also exported as `createVueFormEngine`), `createWebFocusDriver`, unstyled accessible HTML reference renderers, and built-in fallbacks (`DiagnosticFallback`, `ReadOnlyFallback`, `BuiltInFallback`).

## Tasks

| Task           | Command                                                 |
| -------------- | ------------------------------------------------------- |
| `check:format` | `omni -i run -f=failed @formgraph/vue-web#check:format` |
| `check:lint`   | `omni -i run -f=failed @formgraph/vue-web#check:lint`   |
| `check:types`  | `omni -i run -f=failed @formgraph/vue-web#check:types`  |
| `build`        | `omni -i run -f=failed @formgraph/vue-web#build`        |
| `test`         | `omni -i run -f=failed @formgraph/vue-web#test`         |
