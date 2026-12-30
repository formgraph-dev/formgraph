import type { Component } from "svelte";

import type { FormProviderProps, ScopeProviderProps } from "./context.js";
import FormProviderSvelte from "./FormProvider.svelte";
import ScopeProviderSvelte from "./ScopeProvider.svelte";

export const FormProvider: Component<FormProviderProps> = FormProviderSvelte;
export const ScopeProvider: Component<ScopeProviderProps> = ScopeProviderSvelte;

export {
    useFormEngine,
    useFormEngineGetter,
    useFormScope,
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
    type SelectorPath,
    type SelectorPathValue,
    toStore,
    useFormArray,
    useFormContent,
    useFormDynamicGroup,
    useFormField,
    useFormState,
    useReadable,
    useRegisterElement,
    useFormScopeController,
    useTracked,
    useFormWizard,
    type ElementRegistrable,
    type MaybeGetter,
    type SvelteReadable,
    type UseFormArrayResult,
    type UseFormContentScopeOptions,
    type UseFormFieldResult,
    type UseFormWizardResult,
} from "./primitives.svelte.js";
export {
    and,
    defineRenderers,
    getNodeVariant,
    hasExt,
    hasPluginOption,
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
