# ADR: Versioned `pluginOptions`, Unprivileged `wizard`, and `@formgraph/plugins`

## Status

Accepted

## Context

Previously, FormGraph's multi-step wizard relied on three tightly coupled mechanisms:

1. A wizard-specific `step?: boolean` property hardcoded on `Group` in `@formgraph/schema`.
2. Privileged `INTERNAL_ENGINE` access in `packages/engine/src/plugins/wizard.ts` for step subtree validation, reconciliation notifications, diagnostic emission, and disposal checks.
3. Hardcoded `"step"` and `"step:*"` group renderer keys in `@formgraph/binding-core`.

This made `wizard` impossible to build as an external plugin and offered no general way for first-party or third-party plugins (tabs, accordions, analytics, etc.) to declare validated, typed schema options.

## Decision

1. **Versioned `pluginOptions` contract (`@formgraph/schema`):**
    - Removed `Group.step` and added `pluginOptions?: Readonly<Record<string, Json>>` to `FormSchema` and every `Node` variant, keyed by `<pluginName>@<major>` (official names in `BUILTIN_PLUGIN_NAMES`, third-party plugins prefixed with `x-`).
    - Added `PluginOptionSpec` on `CompileRegistry.pluginOptions`, `onMissingPlugin?: "error" | "warning"` (default `"error"`) on `CompileSchemaOptions` / `LoadOptions` / `CreateFormEngineOptions`, and five diagnostics (`E_PLUGIN_OPTION_KEY`, `E_UNKNOWN_PLUGIN_OPTION`, `W_UNKNOWN_PLUGIN_OPTION`, `E_PLUGIN_OPTION_NODE_KIND`, `E_PLUGIN_OPTIONS`).
    - Extended `PluginEntry` in `packages/schema/src/inference.ts` and `definePlugin` / `Registry` in `@formgraph/engine` so `defineSchema(registry, ...)` infers and autocompletes exact `"<name>@<major>"` keys, option payloads, and `nodeKinds` constraints (mirroring macros).

2. **Public unprivileged engine capabilities (`@formgraph/engine`):**
    - Added public `FormEngine.validateSubtree(predicate, opts?)`, `PluginContext.{onReconcile, emitDiagnostic, isDisposed}`, and exported `trackRead` on `@formgraph/engine/interop`.
    - Fixed `FormEngineWith<R>` by adding a defaulted `Plugins` type parameter on `FormEngine` so plugin-augmented engines remain assignable to `FormEngine` (e.g. `<FormProvider engine={engine}>`).

3. **Official first-party plugins package (`@formgraph/plugins`):**
    - Created `packages/plugins` (`@formgraph/plugins`, subpath `@formgraph/plugins/wizard`) as a platform-agnostic ESNext package checked by `check-portability.ts` and `check-size.ts`.
    - Moved `wizard` out of `@formgraph/engine` into `@formgraph/plugins/wizard` as a strictly unprivileged plugin (`privileged: false`, zero `INTERNAL_ENGINE` imports) declaring `"wizard@1"` with `nodeKinds: ["group"]` and synchronous `StandardSchemaV1` schemas.

4. **Decoupled renderer matching & adapter typing (`@formgraph/binding-core`):**
    - Removed `"step"` / `"step:*"` from `GroupRendererKey` and added generic `hasPluginOption(key, predicate?)`.
    - Added structural `WizardController`, `WizardNextResult`, and `StepInfo` types to `@formgraph/binding-core` so `useFormWizard()` in `@formgraph/{react,solid,vue,svelte}` stays typed without depending on `@formgraph/plugins`.

## Consequences

- **Positive:** Any navigation or section plugin can now be written externally with the same compile-time validation and `defineSchema` autocomplete as first-party plugins; `@formgraph/engine` no longer bundles `wizard` by default; renderer registries stay plugin-agnostic.
- **Breaking (pre-v1):** Schemas using `group.step: true` must migrate to `pluginOptions: { "wizard@1": { step: true } }`, and hosts using `wizard` must register `wizard` from `@formgraph/plugins/wizard` on their registry.
