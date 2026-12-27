import type { Component } from "svelte";

import type { FormProviderProps, ScopeProviderProps } from "./context.js";
import FormProviderSvelte from "./FormProvider.svelte";
import ScopeProviderSvelte from "./ScopeProvider.svelte";

export const FormProvider: Component<FormProviderProps> = FormProviderSvelte;
export const ScopeProvider: Component<ScopeProviderProps> = ScopeProviderSvelte;

export {
    useFormEngine,
    useFormEngineGetter,
    useScope,
    type FormProviderProps,
    type ScopeProviderProps,
} from "./context.js";
export { FormRenderer, type FormRendererProps } from "./FormRenderer.js";
export {
    createDefaultOnSubmitFailed,
    createSvelteFormEngine,
} from "./platform.js";
export {
    registerElement,
    shallowEqual,
    toStore,
    useArray,
    useContent,
    useDynamicGroup,
    useField,
    useForm,
    useReadable,
    useRegisterElement,
    useScopeController,
    useTracked,
    useWizard,
    type ElementRegistrable,
    type MaybeGetter,
    type SvelteReadable,
    type UseArrayResult,
    type UseContentScopeOptions,
    type UseFieldResult,
    type UseWizardResult,
} from "./primitives.svelte.js";
export {
    and,
    defineRenderers,
    getNodeVariant,
    hasExt,
    hasVariant,
    isField,
    isFieldType,
    isKind,
    not,
    or,
    rankWith,
    type AnyRendererComponent,
    type ArrayRendererProps,
    type ContentRendererProps,
    type DynamicGroupRendererProps,
    type FallbackRendererProps,
    type FieldRendererProps,
    type GroupRendererProps,
    type MissingRendererEntry,
    type NodePredicate,
    type PerKindFallbackConfig,
    type RegisterRendererOptions,
    type RendererRegistry,
    type RendererRegistryConfig,
    type ResolvedRenderer,
    type Tester,
    type TesterContext,
} from "./registry.svelte.js";
