# @formgraph/schema

Formgraph schema contract types, validation, migrations, JSON Schema generation, and diagnostics.

Pure ESNext and platform-agnostic (no DOM, Node, Bun, or Deno globals). Uses `zod` v4, `@standard-schema/spec`, and `bcp-47`.

## Modules (`src/`)

- `enums.ts`: Canonical kebab-case enum tuples (D21) and default limits.
- `standard-schema.ts`: Dependency-free Standard Schema v1 interface and JSON Pointer formatter.
- `diagnostics.ts`: Full diagnostic code catalog, strict-mode escalation, and constructors.
- `types.ts`: Input (`FormSchemaInput`) and normalized (`FormSchema`) schema types.
- `locales.ts`: Pure ESNext BCP 47 tag validation/normalization and core `{name}` message syntax checks.
- `migrate.ts`: Schema version parsing, `MigrationRegistry`, and major-version migration runner.
- `json-schema.ts`: Draft 2020-12 JSON Schema generator derived from `enums.ts`.
- `macros.ts`: Macro expansion (`expandSchema`), `createMacroRegistry`, and strongly typed `defineMacro` / `defineBuiltinMacro` helpers.
- `normalize.ts`: Input-to-normalized schema lowering with JSON Pointer provenance map.
- `validate.ts`: `validateSchemaInput` (Step 3), `schemaInputValidator` (Standard Schema v1), and `validateSchemaCore` (Step 6).
- `pipeline.ts`: `detectSchema` (Step 1) and `runSchemaPipeline` (Steps 1–4 & 6).
- `index.ts`: Package entry re-exporting the public API.

## Tasks

Run them with omni, for example `omni -i run -f=failed test -p @formgraph/schema`.

| Task                                        | What it does                                       |
| ------------------------------------------- | -------------------------------------------------- |
| `build`                                     | Vite build into `dist/`.                           |
| `check:format`, `check:lint`, `check:types` | Format, lint, and type checks.                     |
| `test:unit`                                 | Unit tests: `src/**/*.spec.*`.                     |
| `test:integration`                          | Integration tests: `src/**/__tests__/**/*.spec.*`. |
| `publish`                                   | Publish to the registry (public).                  |

## Release

Versioned with the core: one version, shared with every core package.
