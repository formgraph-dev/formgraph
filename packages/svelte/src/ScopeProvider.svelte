<script lang="ts">
    import { resolveRelativeDataPath } from "@formgraph/binding-core";
    import type { ScopeController } from "@formgraph/engine/core";
    import { setContext, type Snippet } from "svelte";

    import { SCOPE_KEY, useFormEngineGetter, useFormScope } from "./context.js";

    let {
        path = undefined,
        controller = undefined,
        children,
    }: {
        readonly path?: string | undefined;
        readonly controller?: ScopeController | undefined;
        readonly children?: Snippet;
    } = $props();

    const getEngine = useFormEngineGetter();
    const getParentScope = useFormScope();

    const resolved = $derived.by<ScopeController>(() => {
        if (controller) return controller;
        if (path === undefined) {
            throw new Error(
                "@formgraph/svelte: <ScopeProvider> requires either `controller` or `path`.",
            );
        }
        const engine = getEngine();
        const parent = getParentScope();
        if (parent) {
            return engine.scope(resolveRelativeDataPath(parent.path, path));
        }
        return engine.scope(path);
    });

    setContext(SCOPE_KEY, () => resolved);
</script>

{@render children?.()}
