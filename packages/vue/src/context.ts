import { resolveRelativeDataPath } from "@formgraph/binding-core";
import type { FormEngine, ScopeController } from "@formgraph/engine/core";
import {
    computed,
    defineComponent,
    inject,
    provide,
    type ComputedRef,
    type InjectionKey,
    type PropType,
} from "vue";

export { resolveRelativeDataPath };

const FORM_ENGINE_KEY: InjectionKey<ComputedRef<FormEngine>> = Symbol(
    "@formgraph/vue:FormEngine",
);
const SCOPE_KEY: InjectionKey<ComputedRef<ScopeController | null>> = Symbol(
    "@formgraph/vue:Scope",
);

export interface FormProviderProps {
    readonly engine: FormEngine;
    readonly scope?: ScopeController | null;
}

export const FormProvider = defineComponent({
    name: "FormProvider",
    props: {
        engine: {
            type: Object as PropType<FormEngine>,
            required: true,
        },
        scope: {
            type: Object as PropType<ScopeController | null>,
            default: undefined,
        },
    },
    setup(props, { slots }) {
        const engineRef = computed(() => props.engine);
        provide(FORM_ENGINE_KEY, engineRef);
        if (props.scope !== undefined) {
            const scopeRef = computed(() => props.scope ?? null);
            provide(SCOPE_KEY, scopeRef);
        }
        return () => slots.default?.() ?? null;
    },
});

export interface ScopeProviderProps {
    readonly path?: string;
    readonly controller?: ScopeController;
}

export const ScopeProvider = defineComponent({
    name: "ScopeProvider",
    props: {
        path: {
            type: String,
            default: undefined,
        },
        controller: {
            type: Object as PropType<ScopeController>,
            default: undefined,
        },
    },
    setup(props, { slots }) {
        const engine = useFormEngine();
        const parentScope = useScope();

        const resolved = computed<ScopeController>(() => {
            if (props.controller) return props.controller;
            if (!props.path) {
                throw new Error(
                    "@formgraph/vue: <ScopeProvider> requires either `controller` or `path`.",
                );
            }
            const parent = parentScope.value;
            if (parent) {
                return engine.scope(
                    resolveRelativeDataPath(parent.path, props.path),
                );
            }
            return engine.scope(props.path);
        });

        provide(SCOPE_KEY, resolved);
        return () => slots.default?.() ?? null;
    },
});

export function useFormEngine(): FormEngine {
    const engineRef = inject(FORM_ENGINE_KEY, null);
    if (!engineRef) {
        throw new Error(
            "@formgraph/vue: useFormEngine() must be called inside <FormProvider>.",
        );
    }
    return engineRef.value;
}

const NULL_SCOPE: ComputedRef<ScopeController | null> = computed(() => null);

export function useScope(): ComputedRef<ScopeController | null> {
    return inject(SCOPE_KEY, NULL_SCOPE);
}
