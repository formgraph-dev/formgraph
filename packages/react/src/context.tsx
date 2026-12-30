import { resolveRelativeDataPath } from "@formgraph/binding-core";
import type { FormEngine, ScopeController } from "@formgraph/engine/core";
import { createContext, useContext, useMemo, type ReactNode } from "react";

export { resolveRelativeDataPath };

const FormEngineContext = createContext<FormEngine | null>(null);
const ScopeContext = createContext<ScopeController | null>(null);

export interface FormProviderProps {
    readonly engine: FormEngine;
    readonly scope?: ScopeController | null;
    readonly children?: ReactNode;
}

export function FormProvider({ engine, scope, children }: FormProviderProps) {
    const content =
        scope !== undefined ? (
            <ScopeContext.Provider value={scope}>
                {children}
            </ScopeContext.Provider>
        ) : (
            children
        );
    return (
        <FormEngineContext.Provider value={engine}>
            {content}
        </FormEngineContext.Provider>
    );
}

export interface ScopeProviderProps {
    readonly path?: string;
    readonly controller?: ScopeController;
    readonly children?: ReactNode;
}

export function ScopeProvider({
    path,
    controller,
    children,
}: ScopeProviderProps) {
    const engine = useFormEngine();
    const parentScope = useContext(ScopeContext);

    const resolved = useMemo<ScopeController>(() => {
        if (controller) return controller;
        if (!path) {
            throw new Error(
                "@formgraph/react: <ScopeProvider> requires either `controller` or `path`.",
            );
        }
        if (parentScope) {
            return engine.scope(
                resolveRelativeDataPath(parentScope.path, path),
            );
        }
        return engine.scope(path);
    }, [controller, engine, parentScope, path]);

    return (
        <ScopeContext.Provider value={resolved}>
            {children}
        </ScopeContext.Provider>
    );
}

export function useFormEngine(): FormEngine {
    const engine = useContext(FormEngineContext);
    if (!engine) {
        throw new Error(
            "@formgraph/react: useFormEngine() must be called inside <FormProvider>.",
        );
    }
    return engine;
}

export function useFormScope(): ScopeController | null {
    return useContext(ScopeContext);
}
