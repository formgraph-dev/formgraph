# `@formgraph/solid`

Platform-agnostic SolidJS 2 adapter for FormGraph:

- `FormProvider`, `ScopeProvider`, `useFormEngine`, `useFormEngineAccessor`, `useScope`
- Reactive primitives: `useReadable`, `useField`, `useForm`, `useScopeController`, `useArray`, `useDynamicGroup`, `useContent`, `useWizard`, `useTracked`, `useRegisterElement`
- Ranked renderer registry (`defineRenderers`, `rankWith`, `isField`, `isFieldType`, `isKind`, `hasVariant`, `hasExt`, `and`, `or`, `not`)
- Headless `FormRenderer` with zero DOM or `@solidjs/web` dependencies (reusable for Solid native / custom renderers)

For HTML/DOM web forms with unstyled accessible reference renderers, use [`@formgraph/solid-web`](../solid-web).
