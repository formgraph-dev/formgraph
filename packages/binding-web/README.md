# `@formgraph/binding-web`

Shared web/DOM helpers for FormGraph framework adapters (`@formgraph/react`, `@formgraph/vue`, `@formgraph/solid`, `@formgraph/svelte`).

## Exports

- `createWebFocusDriver()` — default web/DOM `FocusDriver` invoking `.focus()` on focusable element handles.
- `createWebFormEngine(options)` — wraps `createAdapterFormEngine` from `@formgraph/binding-core` with `createWebFocusDriver()` as the default focus driver.
- `describeBy(hasDescription, hasFeedback, ids)` — builds an HTML `aria-describedby` attribute string.
- `resolveDateInputType(node)` — maps temporal field `granularity` / `ui.variant` to HTML `<input type>` (`"date" | "time" | "datetime-local"`).
- `parseNumberInput(text, isInteger?)` — parses raw web text input into empty, valid number, or validation message.
- `CLEAR_OPTION_TOKEN`, `encodeSelectOptionToken`, `decodeSelectOptionToken` — unambiguous `<select>` option value encoding for typed `SelectOption.value`.

## Tasks

Run them with omni, for example `omni run test -p @formgraph/binding-web`.

| Task        | What it does                   |
| ----------- | ------------------------------ |
| `build`     | Vite build into `dist/`.       |
| `check`     | Format, lint, and type checks. |
| `test:unit` | Unit tests: `src/**/*.spec.*`. |

## Release

Versioned with the core: one version, shared with every core package.
