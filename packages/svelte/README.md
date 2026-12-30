# `@formgraph/svelte`

Platform-agnostic Svelte 5 adapter for FormGraph:

- `Readable<T>` → Svelte 5 reactivity bridge (`createSubscriber` + Svelte `$store` contract)
- `FormProvider`, `ScopeProvider`, `useFormEngine`, `useFormScope`, `useReadable`, `useTracked`, `useFormField`, `useFormState`, `useFormArray`, `useFormScopeController`, `useFormDynamicGroup`, `useFormContent`, `useFormWizard`, `useRegisterElement`, `registerElement`, `toStore`
- Ranked renderer registry (`defineRenderers` + tester DSL)
- Headless `<FormRenderer />`

For web/DOM reference renderers, fallbacks, and focus management, use `@formgraph/svelte-web`.
