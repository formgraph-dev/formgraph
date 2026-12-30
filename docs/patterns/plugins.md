# Pattern: Authoring First-Party Plugins (`@formgraph/plugins`)

> **Canonical example:** `packages/plugins/src/wizard/index.ts` and `packages/plugins/src/wizard/wizard.spec.ts`

This guide documents how official first-party plugins are authored, typed, packaged, and verified in `@formgraph/plugins`.

## 1. Core vs. Official First-Party Boundary

| Location                       | Package                       | Privileges                                              | Auto-installed by `@formgraph/engine`? | Examples                                      |
| ------------------------------ | ----------------------------- | ------------------------------------------------------- | -------------------------------------- | --------------------------------------------- |
| `packages/engine/src/plugins/` | `@formgraph/engine/plugins/*` | May be `privileged: true` (core store/internals access) | Yes (except `debug`)                   | `history`, `drafts`, `assets`, `icu`, `debug` |
| `packages/plugins/src/<name>/` | `@formgraph/plugins/<name>`   | Strictly **unprivileged** (`privileged: false`)         | No — opt-in via `registry.plugin(...)` | `wizard`                                      |

**Rule of thumb:** Put a plugin in `@formgraph/plugins` whenever it can be built entirely on public `@formgraph/engine`, `@formgraph/engine/interop`, and `@formgraph/schema` APIs without touching `INTERNAL_ENGINE`. If a plugin needs a capability that isn't public yet, evaluate whether that capability belongs as a general public primitive on `FormEngine` or `PluginContext` (like `engine.validateSubtree(...)`, `ctx.onReconcile(...)`, `ctx.emitDiagnostic(...)`, `ctx.isDisposed()`, and `trackRead` on `@formgraph/engine/interop`).

## 2. Naming & Versioning (`<name>@<major>`)

- Schema options live under `FormSchema.pluginOptions` and `Node.pluginOptions`, keyed by `<pluginName>@<major>` (for example `"wizard@1"`).
- Official first-party plugin names are reserved in `BUILTIN_PLUGIN_NAMES` (`packages/schema/src/enums.ts`) so they do not require an `x-` prefix.
- Third-party plugins must use an `x-` prefix (for example `"x-analytics@1"`).
- Always declare an explicit positive integer `version` (e.g., `version: 1`) on `definePlugin(...)`. Breaking changes to option schemas increment the major version (`version: 2` -> `"wizard@2"`).

## 3. Strong Definition-Time Inference & Sync Validation

Declare synchronous `StandardSchemaV1` validators for `formOptions` and/or `nodeOptions` and narrow `nodeKinds` with `as const` when the plugin only applies to specific node kinds (omit `nodeKinds` when all node kinds are allowed):

```ts
export const wizard = definePlugin<
    "wizard",
    void,
    WizardMembers,
    Record<never, never>,
    false,
    1,
    typeof wizardFormOptionsSchema,
    typeof wizardNodeOptionsSchema,
    readonly ["group"]
>("wizard", {
    version: 1,
    formOptions: wizardFormOptionsSchema,
    nodeOptions: wizardNodeOptionsSchema,
    nodeKinds: ["group"] as const,
    setup(ctx) {
        // ...
    },
});
```

This single declaration drives both:

1. **Compile-time schema validation** (`compileSchema` via `CompileRegistry.pluginOptions`):
    - Missing plugin or version mismatch emits `E_UNKNOWN_PLUGIN_OPTION` by default (or `W_UNKNOWN_PLUGIN_OPTION` when `onMissingPlugin: "warning"`).
    - Disallowed `node.kind` emits `E_PLUGIN_OPTION_NODE_KIND`.
    - Invalid option payload emits `E_PLUGIN_OPTIONS` with exact JSON pointer paths.
2. **Definition-time TypeScript autocomplete** (`defineSchema(createRegistry().plugin(wizard), ...)`):
    - Autocompletes `"wizard@1"` and its option shape on `FormSchema.pluginOptions` and allowed `Node.pluginOptions`.
    - Rejects `"wizard@1"` on disallowed node kinds (such as `field`) at compile time.

**Sync-only rule:** Option `StandardSchemaV1` validators must be synchronous; returning a `Promise` is rejected with `E_PLUGIN_OPTIONS`.

## 4. Unprivileged Authoring Rules

Every plugin in `packages/plugins` must follow these rules:

- **No `INTERNAL_ENGINE` imports:** Import only from `@formgraph/engine/core`, `@formgraph/engine/interop`, and `@formgraph/schema`.
- **Platform-agnostic ESNext only:** No DOM, Node (`node:*`), or non-portable globals. Verified by `bun run check:portability`.
- **Reactive state via `interop`:** Use `trackRead` and `untracked` from `@formgraph/engine/interop` to expose `Readable<T>` signals that integrate with `useReadable` / `useTracked` across React, Solid, Vue, and Svelte.
- **Lifecycle hooks:** Subscribe to condition/visibility reconciliation with `ctx.onReconcile(...)`, focus reveal with `ctx.onReveal(...)`, runtime diagnostics with `ctx.emitDiagnostic(...)`, async cancellation guards with `ctx.isDisposed()`, and cleanup with `ctx.onDispose(...)`.
- **SSR & hydration:** Implement `exportState(): Json` and `resumeState(state: Json)` on the returned `PluginInstance` when the plugin holds navigation or UI state.
- **Decoupled rendering:** Never hardcode plugin keys into `@formgraph/binding-core`. Renderers match plugin-annotated nodes via `hasPluginOption("<name>@<major>", predicate?)` or standard `ui.variant`.

## 5. Adding a New Subpath to `@formgraph/plugins`

When adding a new official first-party plugin `<name>`:

1. Reserve `<name>` in `BUILTIN_PLUGIN_NAMES` and `BuiltinPluginName` in `packages/schema/src/enums.ts` (if it should be unprefixed).
2. Implement `packages/plugins/src/<name>/index.ts` and `packages/plugins/src/<name>/<name>.spec.ts` (including `defineSchema` type tests with `@ts-expect-error` for disallowed `nodeKinds` and invalid payloads).
3. Re-export the plugin and its types from `packages/plugins/src/index.ts`.
4. Add `"./<name>"` to `exports` in `packages/plugins/package.json` (`types: "./dist/<name>/index.d.ts"` / `"./dist/<name>/index.d.cts"`, `default: "./dist/<name>.mjs"` / `"./dist/<name>.cjs"`).
5. Add `<name>: "src/<name>/index.ts"` to `build.lib.entry` in `packages/plugins/vite.config.ts`.
6. Add a min+gz size budget entry for `@formgraph/plugins/<name>` in `scripts/check-size.ts`.
7. Verify with:
    ```bash
    omni -i run -f=failed --project @formgraph/plugins build check:types check:lint test:unit
    bun run check:portability
    bun run check:size
    ```
