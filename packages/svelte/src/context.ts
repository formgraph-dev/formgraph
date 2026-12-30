import { resolveRelativeDataPath } from "@formgraph/binding-core";
import type { FormEngine, ScopeController } from "@formgraph/engine/core";
import { getContext, hasContext, type Snippet } from "svelte";

export { resolveRelativeDataPath };

export const FORM_ENGINE_KEY = Symbol("@formgraph/svelte:FormEngine");
export const SCOPE_KEY = Symbol("@formgraph/svelte:Scope");

export interface FormProviderProps {
    readonly engine: FormEngine;
    readonly scope?: ScopeController | null | undefined;
    readonly children?: Snippet;
}

export interface ScopeProviderProps {
    readonly path?: string;
    readonly controller?: ScopeController;
    readonly children?: Snippet;
}

export function useFormEngineGetter(): () => FormEngine {
    if (!hasContext(FORM_ENGINE_KEY)) {
        throw new Error(
            "@formgraph/svelte: useFormEngine() must be called inside <FormProvider>.",
        );
    }
    return getContext<() => FormEngine>(FORM_ENGINE_KEY);
}

export function useFormEngine(): FormEngine {
    return useFormEngineGetter()();
}

const NULL_SCOPE = (): ScopeController | null => null;

export function useFormScope(): () => ScopeController | null {
    if (!hasContext(SCOPE_KEY)) {
        return NULL_SCOPE;
    }
    return getContext<() => ScopeController | null>(SCOPE_KEY);
}
