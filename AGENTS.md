# Repository Instructions

Follow the guidelines in `docs/guidelines`.

## Repository docs

- **Checks and Git workflow:** [CONTRIBUTING.md](./CONTRIBUTING.md)
- **Tooling and generators:** [docs/tooling.md](./docs/tooling.md)
- **Patterns:** [docs/patterns/README.md](./docs/patterns/README.md)
- **Architecture and design:** [docs/design/README.md](./docs/design/README.md)

## Artifacts

- **Design docs:** `docs/design/` (existing numbered design documents and ADR summary table).
- **Plans:** `docs/plans/<short-slug>.md` (create the folder on demand when writing the first plan; no sequence numbers; delete the plan when work finishes after moving durable information to a decision record, comment, or doc).
- **Decision records:** `docs/decisions/<short-slug>.md` (create the folder on demand when writing standalone ADRs; supersede with a new record rather than editing old ones).
- **Assessments:** Not a separate file — place at the top of the plan, or in the change description for small work.
- **User documentation & site:** `apps/site` (create when user-facing docs and playground are added; keep separate from `docs/guidelines` and `docs/design`).

## Agent rules

- Update `CONTRIBUTING.md`, `docs/tooling.md`, and `docs/patterns/` in the same change when you alter the check commands, tooling, a pattern, or the git workflow they describe.
- Commit, push, open pull requests, or change remotes/git config only when explicitly asked.
- Never hand-edit generated files or managed blocks (`hatsu.config.lock.json`, Hatsu-generated workflows in `.github/workflows/`, `@@hatsu-managed` blocks in `cliff.toml`, `@@omni-managed` blocks in `.gitignore`, or Omni-projected folders under `docs/guidelines/` and `.agents/skills/`).
- Run check commands non-interactively (for example `omni -i run -f=failed ...`).
