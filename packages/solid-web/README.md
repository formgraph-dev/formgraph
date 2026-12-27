# `@formgraph/solid-web`

Web/DOM adapter for `@formgraph/solid`:

- Re-exports all primitives, providers, registry helpers, and types from `@formgraph/solid`
- Web `FormRenderer` pre-wired with accessible unstyled HTML reference renderers and `platform="web"`
- `createSolidWebFormEngine` and `createWebFocusDriver` (from `@formgraph/binding-web`)
- `./renderers` subpath export with individual reference renderers and fallbacks
