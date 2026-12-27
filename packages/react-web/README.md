# @formgraph/react-web

Web/DOM `FormRenderer`, unstyled accessible HTML reference renderers, fallbacks, and web focus helpers for `@formgraph/react`.

## Exports

- `@formgraph/react-web`: re-exports all providers, hooks, and registry helpers from `@formgraph/react`, replacing wrapped items with their web equivalents (`FormRenderer` pre-configured with `platform="web"`, `referenceRenderers`, and `BuiltInFallback`; `createReactFormEngine` / `createReactWebFormEngine`), plus `createWebFocusDriver` and all HTML reference & fallback renderers.
- `@formgraph/react-web/renderers`: unstyled accessible HTML reference renderers and built-in fallbacks.

## Tasks

Run them with omni, for example `omni -i run -f=failed -p @formgraph/react-web test`.

| Task             | What it does                                                                            |
| ---------------- | --------------------------------------------------------------------------------------- |
| `build`          | Vite build into `dist/`.                                                                |
| `check`          | Format, lint, and type checks.                                                          |
| `test:unit`      | Unit & SSR tests: `src/**/*.spec.*`.                                                    |
| `test:component` | Browser component & adapter conformance tests: `src/**/*.component.spec.*` in Chromium. |
| `publish`        | Publish to the registry (public).                                                       |

## Release

Follower release group peering on `@formgraph/engine`, `@formgraph/schema`, `react`, and optional `react-dom`.
