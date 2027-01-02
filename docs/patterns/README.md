# Patterns

> **Keeping this up to date:** These docs describe the approaches this repository uses today. Update them in the same PR as any change that alters a pattern, including its example paths and this index, and fix or remove stale entries rather than leaving them.

| Pattern                                       | Covers                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Testing](./testing.md)                       | Vitest unit, integration, and browser component test layout and presets                                |
| [Packages](./packages.md)                     | Scaffolding, Omni presets, Vite/`unplugin-dts` builds, and shared workspace configs                    |
| [Bindings](./bindings.md)                     | Framework vs. platform binding layering and re-export-with-wrapper conventions                         |
| [Plugins](./plugins.md)                       | First-party unprivileged plugins (`@formgraph/plugins`), versioned `pluginOptions`, and inference      |
| [Core Runtime & Contracts](./core-runtime.md) | Core platform constraints, contract enums, diagnostics, layered `FormStore`, and `Readable<T>` interop |
| [Visual Builder](./builder.md)                | Headless `@formgraph/builder-core`, `InspectorRegistry`, `BuilderPlugin`, and touch/mobile adaptation  |
