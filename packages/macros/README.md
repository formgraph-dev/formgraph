# @formgraph/macros

Standard schema macro library for FormGraph. Provides 8 built-in macros (`yes-no`, `choice-with-other`, `multi-choice-with-none`, `carry-forward`, `variable`, `list`, `reset-when`, and `hierarchy`) plus `standardMacros` and `registerStandardMacros` for registering them onto a `@formgraph/schema` `MacroRegistry` or `@formgraph/engine` `Registry`.

All built-in macros are authored with `defineBuiltinMacro` from `@formgraph/schema`, which infers each macro's `expand` argument type directly from its Standard Schema v1 `args` validator.

## Tasks

Run them with omni, for example `omni -i run -f=failed test -p @formgraph/macros`.

| Task               | What it does                                       |
| ------------------ | -------------------------------------------------- |
| `build`            | Vite build into `dist/`.                           |
| `check:format`     | Format check (`oxfmt --check`).                    |
| `check:lint`       | Lint check (`oxlint`).                             |
| `check:types`      | TypeScript type check (`tsc --noEmit`).            |
| `test:unit`        | Unit tests: `src/**/*.spec.*`.                     |
| `test:integration` | Integration tests: `src/**/__tests__/**/*.spec.*`. |
| `publish`          | Publish to the registry (public).                  |

## Release

Follows the core version, with its own tag and changelog.
