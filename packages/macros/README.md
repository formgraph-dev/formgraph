# @formgraph/macros

Standard macro library for Formgraph schemas

> Placeholder: say what the package is for, who uses it, and what it depends on, then keep the
> sections below in step with the package.

## Layout

At the package's root:

- `package.json`: the name, the version, the `exports`, and the dependencies.
- `project.omni.yaml`: the omni project: the preset it extends, and which tasks are enabled.
- `vite.config.ts`: the package's Vite config, built on the shared one from `vite-config`.
- `tsconfig*.json`: the TypeScript configs of the sources, the Node config files, and the declarations.
- `vitest.config.unit.ts`: the unit tests' Vitest config.
- `vitest.config.integration.ts`: the integration tests' Vitest config.

In `src/`:

- `index.ts`: the package's entry.
- `add.ts`: an example module. Replace it.
- `add.spec.ts`: an example unit test. Unit tests sit next to the code they test.
- `__tests__/`: integration tests.

## Tasks

Run them with omni, for example `omni run test -p @formgraph/macros`.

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
