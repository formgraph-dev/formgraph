# @formgraph/release

Release verification tooling for this repository. [Hatsu](https://github.com/cs-clarence/hatsu)
(`hatsu.config.ts` → `hatsu.config.lock.json`) + `git-cliff` (`cliff.toml`) decide which groups
bump, update versions and `src/package-version.ts`, generate changelogs, tag, and publish. This
package checks that `hatsu.config.lock.json` and the workspace agree. It's internal tooling:
private, never published, with no dependencies on other formgraph packages.

## Usage

```sh
# Check that hatsu.config.lock.json and the workspace agree (the unit tests run it too):
bun packages/release/src/cli.ts check

# Install Hatsu commit-msg git hook:
bun run hooks:install
```

### Adding a package

The `ts-package` Omni generator asks for the release group and edits `hatsu.config.ts` via anchors:
a core package goes into `core`'s trigger/manifest lists (and `npm` publisher if published), a
binding or tooling package gets its own driver group, and an unreleased one gets nothing. After
generating, run `hatsu config resolve`, `hatsu config sync`, and `hatsu ci generate --write`.

## Build and test

- `omni run -p @formgraph/release test:unit`: unit tests, including a check of this repository's
  `hatsu.config.lock.json` against its workspace.
- `omni run -p @formgraph/release build`: builds `dist`.
