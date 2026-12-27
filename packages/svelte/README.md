# `@formgraph/svelte`

Platform-agnostic Svelte 5 adapter for FormGraph:

- `Readable<T>` → Svelte 5 reactivity bridge (`createSubscriber` + Svelte `$store` contract)
- `FormProvider`, `ScopeProvider`, `useFormEngine`, `useScope`, `useReadable`, `useTracked`, `useField`, `useForm`, `useArray`, `useScopeController`, `useDynamicGroup`, `useContent`, `useWizard`, `useRegisterElement`, `registerElement`, `toStore`
- Ranked renderer registry (`defineRenderers` + tester DSL)
- Headless `<FormRenderer />`

For web/DOM reference renderers, fallbacks, and focus management, use `@formgraph/svelte-web`.
