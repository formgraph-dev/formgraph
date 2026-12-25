# Contributing to formgraph

> **Keeping this up to date:** This document describes how the repository works today. Update it in the same PR as any change that alters the check commands, git workflow, or conventions described here, and fix or remove stale entries rather than leaving them.

## Checks

Run checks from the repository root. Omni caches task outputs and builds workspace dependencies (`^build`) automatically when a task requires them.

| Command                                            | Area                                                                                                           | Slow                                      | CI-only                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------- |
| `omni -i run -f=failed check:format`               | Formatting across all workspace packages (`oxfmt --check`)                                                     | No                                        | No                                                        |
| `omni -i run -f=failed check:lint`                 | Type-aware linting across all packages (`oxlint` from root; builds dependencies first)                         | Moderate                                  | No                                                        |
| `omni -i run -f=failed check:types`                | TypeScript type-checking (`tsconfig.json` and `tsconfig.node.json` when present; builds dependencies first)    | Moderate                                  | No                                                        |
| `omni -i run -f=failed build`                      | Build all workspace packages (`vite build`)                                                                    | Moderate                                  | No                                                        |
| `omni -i run -f=failed test`                       | All enabled test suites (`test:unit`, `test:integration`, `test:component`)                                    | Yes (especially browser/component suites) | No                                                        |
| `omni run -p <pkg> test:unit`                      | Unit tests for a single package (for example `@formgraph/release`)                                             | No                                        | No                                                        |
| `bun run build:packages`                           | Release-verification build across packages                                                                     | Moderate                                  | No                                                        |
| `bun run check:portability`                        | Verify built core packages contain no DOM/Node/non-Hermes globals or `node:` specifiers (run after `build`)    | No                                        | No                                                        |
| `bun run check:size`                               | Verify min+gz bundle sizes against the budgets in `docs/design/README.md` (run after `build`)                  | No                                        | No                                                        |
| `bun x hatsu config check`                         | Verify `hatsu.config.lock.json` and synced files (such as `cliff.toml`) match `hatsu.config.ts`                | No                                        | No                                                        |
| `bun x hatsu ci check`                             | Verify generated Hatsu GitHub Actions workflows are up to date                                                 | No                                        | No                                                        |
| `bun packages/release/src/cli.ts check`            | Verify `hatsu.config.lock.json` release groups agree with workspace packages                                   | No                                        | No                                                        |
| `bun x hatsu commit verify --range <base>..<head>` | Verify commit messages and PR title follow Conventional Commits (enforced in `.github/workflows/commits.yaml`) | No                                        | Yes (PRs / merge queue; optional locally via commit hook) |

CI runs `check`, `build`, and `test` in `.github/workflows/ci.yaml` and aggregates them into a single required gatekeeper status: **`CI Passed`**.

## Git workflow

- **Default branch:** `main`.
- **Branch naming:** Short-lived branches named `<type>/<short-slug>` (for example `docs/initial-design`).
- **Commit messages:** Conventional Commits (`feat`, `fix`, `perf`, `revert`, `refactor`, `docs`, `style`, `test`, `build`, `ci`, `chore`), enforced on PR titles and commits by `.github/workflows/commits.yaml` (Hatsu) and parsed for changelogs by `cliff.toml`.
- **Local commit hook (optional):** Run `bun run hooks:install` to install the Hatsu `commit-msg` hook locally.
- **Pull requests and merging:** PRs target `main`. Merge commits and GitHub merge queues (`merge_group`) are supported. Required check before merge: **`CI Passed`** (also required by Hatsu before tagging).
- **Releases:** Managed by Hatsu via `.github/workflows/release-pr.yaml`, `release-pr-sync.yaml`, `release-tag.yaml`, and `release.yaml`.
- **History hygiene:** Never force-push shared branches, rewrite published history, skip hooks (`--no-verify`), or commit secrets. Use `--force-with-lease` only on your own branch.
- **Ignore rules:** `.gitignore` covers build output (`dist`, `coverage`), dependencies (`node_modules`), local env files (`.env.local`, `.env.*.local`), Vitest browser artifacts (`.vitest`), local agent choices (`.agents/agent-choices.local.md`), and Omni-managed projections.

### Suggested repository admin settings

Configure these in GitHub repository settings (not enforced by files in this repo):

- Protect `main` with a ruleset requiring pull requests and the `CI Passed` status check before merge.
- Require at least one approving review before merge.
- Enable secret scanning and push protection.
- Enable automatic deletion of head branches after merge.
