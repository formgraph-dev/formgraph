# Pattern: Visual Builder Architecture & Extensibility

> **Canonical examples:** `packages/builder-core/src/catalog.ts`, `apps/site/src/playground/inspectorRegistry.ts`, `apps/site/src/playground/builderPlugin.ts`, `apps/site/src/playground/components/MobileBuilderChrome.tsx`

This guide documents how `@formgraph/builder-core` stays headless and UI-agnostic while the site playground (`apps/site/src/playground`) composes palette templates, inspectors, plugins, and responsive/input-mode adaptations on top.

## 1. Headless Core vs. UI Presentation Boundary

- **`@formgraph/builder-core`** is platform-agnostic ESNext with **no icons, SVG strings, CSS classes, or framework imports**.
    - `BuilderNodeTemplate<TKind, TMeta>` carries structural metadata (`kind`, `label`, `description`, `category`, `canInsert`, `create`) plus an opaque generic `meta?: TMeta` slot.
    - Built-in templates (`DEFAULT_TEMPLATES`) are registered in `createDefaultCatalog()` and extended immutably via `catalog.withTemplates(...)`.
- **UI layers** (such as `apps/site/src/playground/templatePresentation.ts`) attach icons, badges, and palette category presentation via a typed `BuilderTemplateUiMeta` map keyed by template `kind` (with an optional fallback icon for unknown/custom templates).

**Rule of thumb:** Never add UI-library types, icon names, or DOM APIs to `@formgraph/builder-core`. Put presentation metadata in the UI layer and pass it through `TMeta` or a lookup map.

## 2. Composable `InspectorRegistry` & Non-Destructive Fallback

The inspector in `apps/site/src/playground/inspectorRegistry.ts` separates:

1. **Node inspectors (`NodeInspectorRegistration`)** — predicate-matched (`match(node)`) with numeric `priority` (highest wins; built-ins use `priority: 0`). Custom field types or plugin nodes override built-in editors without modifying core components.
2. **Inspector sections (`InspectorSectionRegistration`)** — predicate-matched (`match(node)`) and sorted by `order` (for example conditions, options/assets, validations/computed/effects, localization, and plugin options).
3. **Non-destructive fallback (`FallbackInspector`)** — whenever a node has an unknown `kind` or `fieldType` with no matching node inspector, the builder renders a read-only summary plus a safe JSON editor and never drops unrecognized properties.

## 3. Bundling Extensions with `BuilderPlugin`

Use `BuilderPlugin` and `composeBuilderPlugins(...)` (`apps/site/src/playground/builderPlugin.ts`) to register a feature's catalog templates, custom node inspectors, and inspector sections together:

```ts
const myPlugin: BuilderPlugin = {
    id: "x-rating@1",
    templates: [ratingTemplate],
    nodeInspectors: [ratingNodeInspector],
    sections: [ratingScaleSection],
};

const { catalog, inspectorRegistry } = createDefaultBuilderExtensions([
    myPlugin,
]);
```

First-party plugins (`wizard@1` and `draft-rows@1` in `apps/site/src/playground/pluginSections.tsx`) follow this exact pattern rather than branching on plugin keys inside `NodeInspectors.tsx`.

## 4. Schema-Complete Pure Helpers

Keep schema mutation and parsing logic in pure `.ts` modules (`conditionHelpers.ts`, `fieldBehaviorHelpers.ts`, `optionsAndAssetHelpers.ts`, `formSettingsHelpers.ts`, `pluginHelpers.ts`) separate from `.tsx` Solid components:

- Vitest in `@formgraph/site` runs pure `.ts` modules directly without JSX transform overhead.
- Each helper module has a colocated `.spec.ts` covering round-trip edits, edge cases, and non-destructive preservation of sibling properties.

## 5. Responsive Layout & Input-Mode Adaptation

Separate **viewport size** from **pointer input mode** (`apps/site/src/playground/components/MobileBuilderChrome.tsx`):

- **`useIsMobileBuilder()`** (`max-width: 1023px`) selects between the desktop 3-pane workspace and the compact mobile layout (canvas + bottom bar + drawers for Palette, Inspector, and Outline/JSON).
- **`useIsCoarsePointer()`** (`(pointer: coarse)`) adapts interactions regardless of viewport width (covering phones, tablets, and touch laptops):
    - **Shared components** (`PalettePanel`, `BuilderInspector`, `PreviewNodeShell`) stay unified and adapt tap targets and interactions rather than duplicating markup.
    - **Coarse-pointer adaptations:** HTML5 `draggable="true"` grips are hidden on touch/coarse pointers; tap-to-insert (palette) and explicit `ArrowUp`/`ArrowDown` move buttons (floating controls and mobile selection bar) serve as primary reorder/insert controls with enlarged `size="small"` buttons.
    - **Specialized chrome** (`MobileBuilderChrome.tsx`) stays separate only where desktop 3-pane chrome and mobile bottom-bar/drawer chrome differ fundamentally.
