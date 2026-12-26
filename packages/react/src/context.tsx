import type { FormEngine, ScopeController } from "@formgraph/engine/core";
import { createContext, useContext, useMemo, type ReactNode } from "react";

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

/**
 * Resolves a relative data path (`"."`, `"./child"`, `"../sibling"`, or a plain
 * child segment) against a scope's base `DataPath`.
 */
export function resolveRelativeDataPath(basePath: string, rel: string): string {
    if (rel === ".") return basePath;
    const segments = basePath ? basePath.split(".") : [];
    let rest = rel;
    while (rest.startsWith("./") || rest.startsWith("../") || rest === "..") {
        if (rest.startsWith("./")) {
            rest = rest.slice(2);
        } else if (rest.startsWith("../")) {
            segments.pop();
            rest = rest.slice(3);
        } else {
            segments.pop();
            rest = "";
        }
    }
    if (rest && rest !== ".") {
        segments.push(rest);
    }
    return segments.join(".");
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

export function useScope(): ScopeController | null {
    return useContext(ScopeContext);
}
