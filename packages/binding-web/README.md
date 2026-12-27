# `@formgraph/binding-web`

Shared web/DOM helpers for FormGraph framework adapters (`@formgraph/react`, `@formgraph/vue`, `@formgraph/solid`, `@formgraph/svelte`).

## Exports

Re-exports all items from `@formgraph/binding-core`, replacing `createAdapterFormEngine` with the web-wrapped `createWebFormEngine` (exported under both names), plus web-only helpers:

- `createWebFocusDriver()` — default web/DOM `FocusDriver` invoking `.focus()` on focusable element handles.
- `createWebFormEngine(options)` (also exported as `createAdapterFormEngine`) — wraps `createAdapterFormEngine` from `@formgraph/binding-core` with `createWebFocusDriver()` as the default focus driver.
- `describeBy(hasDescription, hasFeedback, ids)` — builds an HTML `aria-describedby` attribute string.
- `resolveDateInputType(node)` — maps temporal field `granularity` / `ui.variant` to HTML `<input type>` (`"date" | "time" | "datetime-local"`).
- `CLEAR_OPTION_TOKEN`, `encodeSelectOptionToken`, `decodeSelectOptionToken` — unambiguous `<select>` option value encoding for typed `SelectOption.value`.

## Tasks

Run them with omni, for example `omni run test -p @formgraph/binding-web`.

| Task           | What it does                   |
| -------------- | ------------------------------ |
| `build`        | Vite build into `dist/`.       |
| `check:format` | Formatting check with `oxfmt`. |
| `check:lint`   | Lint check with `oxlint`.      |
| `check:types`  | TypeScript type check (`tsc`). |
| `test:unit`    | Unit tests: `src/**/*.spec.*`. |

## Release

Versioned with the core: one version, shared with every core package.
