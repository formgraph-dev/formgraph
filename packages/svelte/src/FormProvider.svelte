<script lang="ts">
    import type { FormEngine, ScopeController } from "@formgraph/engine/core";
    import { getContext, hasContext, setContext, type Snippet } from "svelte";

    import { FORM_ENGINE_KEY, SCOPE_KEY } from "./context.js";

    let {
        engine,
        scope = undefined,
        children,
    }: {
        readonly engine: FormEngine;
        readonly scope?: ScopeController | null | undefined;
        readonly children?: Snippet;
    } = $props();

    const parentEngine: (() => FormEngine) | null = hasContext(FORM_ENGINE_KEY)
        ? getContext<() => FormEngine>(FORM_ENGINE_KEY)
        : null;
    const parentScope: () => ScopeController | null = hasContext(SCOPE_KEY)
        ? getContext<() => ScopeController | null>(SCOPE_KEY)
        : () => null;

    setContext(FORM_ENGINE_KEY, () => engine);
    setContext(SCOPE_KEY, () => {
        if (scope !== undefined) return scope;
        if (parentEngine && parentEngine() !== engine) {
            return null;
        }
        return parentScope();
    });
</script>

{@render children?.()}
