import { resolveRelativeDataPath } from "@formgraph/binding-core";
import type { FormEngine, ScopeController } from "@formgraph/engine/core";
import type { DataPath } from "@formgraph/schema";
import {
    createComponent,
    createContext,
    createMemo,
    useContext,
    type Accessor,
    type Element as SolidElement,
    type ParentProps,
} from "solid-js";

const NULL_SCOPE: Accessor<ScopeController | null> = () => null;

const FormEngineContext = createContext<Accessor<FormEngine> | null>(null);
const ScopeContext =
    createContext<Accessor<ScopeController | null>>(NULL_SCOPE);

export interface FormProviderProps extends ParentProps {
    readonly engine: FormEngine;
    readonly scope?: ScopeController | null | undefined;
}

/**
 * Provides a `FormEngine` instance (and optional root `ScopeController`)
 * to all descendant `@formgraph/solid` primitives and `FormRenderer` trees.
 */
export function FormProvider(props: FormProviderProps): SolidElement {
    const engineAccessor = createMemo(() => props.engine);
    const parentScope = useContext(ScopeContext);
    const scopeAccessor = createMemo<ScopeController | null>(() =>
        props.scope === undefined ? parentScope() : props.scope,
    );

    return createComponent(FormEngineContext, {
        value: engineAccessor,
        get children() {
            return createComponent(ScopeContext, {
                value: scopeAccessor,
                get children() {
                    return props.children;
                },
            });
        },
    });
}

export interface ScopeProviderProps extends ParentProps {
    readonly scope?: ScopeController | null | undefined;
    readonly path?: DataPath | undefined;
}

/**
 * Narrows the active `ScopeController` for a subtree.
 *
 * Accepts either an explicit `ScopeController` (`scope`) or a `path`
 * (resolved relative to the enclosing `ScopeProvider` when relative).
 */
export function ScopeProvider(props: ScopeProviderProps): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const parentScope = useContext(ScopeContext);

    const resolvedScope = createMemo<ScopeController | null>(() => {
        if (props.scope !== undefined) {
            return props.scope;
        }
        const path = props.path;
        if (path !== undefined) {
            const parent = parentScope();
            const fullPath = parent
                ? resolveRelativeDataPath(parent.path, path)
                : path;
            return engineAccessor().scope(fullPath);
        }
        return parentScope();
    });

    return createComponent(ScopeContext, {
        value: resolvedScope,
        get children() {
            return props.children;
        },
    });
}

/**
 * Returns a reactive `Accessor<FormEngine>` from the nearest `<FormProvider>`.
 *
 * Prefer this inside primitives and components that need to react when
 * `<FormProvider engine={...}>` swaps engines without remounting.
 */
export function useFormEngineAccessor(): Accessor<FormEngine> {
    const engineAccessor = useContext(FormEngineContext);
    if (!engineAccessor) {
        throw new Error(
            "@formgraph/solid: useFormEngine() must be called inside a <FormProvider>.",
        );
    }
    return engineAccessor;
}

/**
 * Returns the current `FormEngine` from the nearest `<FormProvider>`.
 */
export function useFormEngine(): FormEngine {
    return useFormEngineAccessor()();
}

/**
 * Returns a reactive `Accessor<ScopeController | null>` for the nearest
 * enclosing `<ScopeProvider>` (or `<FormProvider scope={...}>`).
 */
export function useFormScope(): Accessor<ScopeController | null> {
    return useContext(ScopeContext);
}
