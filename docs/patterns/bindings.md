# Bindings

> **Keeping this up to date:** This doc describes how framework and platform binding packages are structured today. Update it, its example paths, and [docs/patterns/README.md](./README.md) in the same PR when binding conventions change.

FormGraph splits bindings along two axes — **framework** vs. **platform** — so every framework core stays 100% platform-agnostic (Web, React Native, native runtimes, TUI, SSR) while platform packages offer a single-import drop-in experience.

## Package layering

1. **Shared platform-agnostic core (`@formgraph/binding-core`):**
    - Zero DOM/HTML/platform assumptions (`lib: ["ESNext"]`).
    - Holds shared renderer registry & testers, path utilities, subscription multiplexing, fallback formatting/warnings, `parseNumberInput`, `createDefaultOnSubmitFailed`, and `createAdapterFormEngine`.
    - Example: `packages/binding-core/src/index.ts`.
2. **Shared platform bindings (`@formgraph/binding-<platform>`, e.g. `@formgraph/binding-web`):**
    - Re-exports every item from `@formgraph/binding-core` verbatim, **except** items it wraps or specializes, where it exports its platform wrapper in place of the base export (for example, `createWebFormEngine` exported as both `createWebFormEngine` and `createAdapterFormEngine`).
    - Adds platform-only, framework-agnostic helpers (for web: `createWebFocusDriver`, `describeBy`, `resolveDateInputType`, and `<select>` option token helpers).
    - Example: `packages/binding-web/src/index.ts`.
3. **Framework core (`@formgraph/<framework>`, e.g. `@formgraph/react`, `@formgraph/vue`, `@formgraph/solid`, `@formgraph/svelte`):**
    - 100% platform-agnostic (`lib: ["ESNext"]`, no `react-dom` or DOM peer dependencies, zero HTML elements).
    - Exports providers/context, hooks/composables/primitives, typed renderer registry, headless `FormRenderer` (accepting an optional `fallback` component prop), and platform-agnostic `create<Framework>FormEngine`.
    - Example: `packages/react/src/index.ts`, `packages/react/src/FormRenderer.tsx`.
4. **Framework platform package (`@formgraph/<framework>-<platform>`, e.g. `@formgraph/react-web`, `@formgraph/react-native`, `@formgraph/solid-web`):**
    - Depends on `@formgraph/<framework>` and `@formgraph/binding-<platform>` (never needs to duplicate `@formgraph/binding-core` directly because `binding-<platform>` re-exports it).
    - Re-exports every item from `@formgraph/<framework>` verbatim, **except** items it wraps or specializes, where it exports its platform wrapper instead:
        - `FormRenderer` wraps the framework core's headless `FormRenderer` with platform defaults (`platform="web"`, `referenceRenderers`, `fallback={BuiltInFallback}`).
        - `create<Framework>FormEngine` (also aliased as `create<Framework><Platform>FormEngine`) wraps engine creation with the platform focus driver (e.g. `createWebFocusDriver`).
    - Exports platform reference renderers and built-in fallbacks from both the root entry and the `./renderers` subpath.
    - Example: `packages/react-web/src/index.ts`, `packages/react-web/src/FormRenderer.tsx`.

## Consumer rule

- Platform-specific apps (web, React Native, etc.) only need to import from `@formgraph/<framework>-<platform>` (for example `@formgraph/react-web`) — they get all hooks, providers, registry helpers, and platform-configured `FormRenderer` / `create<Framework>FormEngine` from one package.
- Cross-platform libraries or custom runtimes without a platform package import `@formgraph/<framework>` directly and supply their own renderers, `fallback`, and `focusDriver`.
