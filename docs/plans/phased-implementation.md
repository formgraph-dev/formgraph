# Phased Implementation Plan

> **Plan lifecycle:** Temporary working document tracking the implementation of `docs/design/` (D1–D30, M0–M5). Check off each phase (`- [x]`) once its PR is merged and verified. Delete this file after Phase 20 finishes and all durable details live in code comments, `CONTRIBUTING.md`, `docs/tooling.md`, `docs/patterns/`, and `apps/docs`.

---

## Assessment

- **Kind:** **New project** (no product packages exist yet under `packages/`; only workspace tooling exists). Transitions to **Large work** once `@formgraph/contract` and `@formgraph/engine` are in place.
- **Risk tier:** **High** — defines public contracts, JSON Schema, security boundaries (expression step budgets, regex safety, `allow`/limits, privacy/redaction), ES2020 platform portability, and multi-package release groups.
- **Four questions:**
    1. _Scope of change:_ 10+ new workspace packages (`contract`, `expr-jsonlogic`, `core`, `macros`, `testing`, `react`, `vue`, `solid`, `svelte`, `devtools`), `apps/docs`, CI size/ES2020 checks, and Hatsu release config.
    2. _Unknowns:_ Keystroke latency at 1,000 fields / 100 rows (< 1 ms p95), TypeScript type-inference performance (`Registry<E>` / `defineContract`), and Rolldown bundle sizes against the budgets in `docs/design/README.md`.
    3. _Reversibility:_ Pre-1.0 PRs are individually revertible (`git revert`), though public contract shapes and `FormStore`/`Readable` boundaries become costly to change once adapters depend on them.
    4. _Collaborators & time:_ Multi-week effort across sequential core phases and parallelizable integration phases.
- **Main unknowns:** Scheduler/DAG tick latency at 1,000 fields / 100 rows; TS compiler latency for `defineContract`; final min+gz bundle sizes.
- **Chosen next step:** Execute Phase 1 (`@formgraph/contract` scaffold, types, diagnostics, and validation).
- **What would trigger re-planning:** Missing the < 1 ms p95 benchmark in Phase 5 (revisit Q12 incremental aggregates), exceeding CI bundle budgets, or discovering a spec conflict in `docs/design/`.

---

## Goal & Worked Example

### Goal

Implement `formgraph` end-to-end from `docs/design/` — starting with the platform-agnostic core (`@formgraph/contract`, `@formgraph/expr-jsonlogic`, `@formgraph/engine`) and following with macros, testing harness, framework adapters (`react`, `vue`, `solid`, `svelte`), `@formgraph/devtools`, hardening, and `apps/docs` — in **20 single-PR phases**, each strictly **≤ 100 file changes**, independently verifiable, and safe to stop after.

### Worked Example (Acceptance Target)

- **Happy path:** Load a multi-section order contract (customer group, repeating line-items array with computed line totals and order total, cascading `country → region → city` options), edit fields, validate synchronously and asynchronously, and submit an outbound-transformed payload.
- **Complexities:** Reordering/deleting array rows preserves per-row `rowKey` meta and notices; loading an entity does not trigger user-edit effects or clear cascading selects; locale switching updates labels/messages without mutating values; concurrent async option/validation calls cancel superseded work; `applyExternal` surfaces conflicts on dirty paths.
- **Edge cases:** Bare-name paths, dependency cycles, missing plugins (`E_PLUGIN_MISSING`), ambiguous multi-select cascade options (`E_AMBIGUOUS_OPTION`), unparseable raw input (`setInputError`), expression step-budget exhaustion, and stale draft restoration.

---

## Scope

- **In scope:**
    - Core packages: `@formgraph/contract`, `@formgraph/expr-jsonlogic`, `@formgraph/engine` (`packages/engine` with `.`, `./core`, `./interop`, `./icu`, `./plugins/*`).
    - Ecosystem & integrations: `@formgraph/macros`, `@formgraph/testing`, `@formgraph/react`, `@formgraph/vue`, `@formgraph/solid`, `@formgraph/svelte`, `@formgraph/devtools`, and `apps/docs` (user documentation + live contract playground).
    - CI checks (bundle-size budgets, ES2020/Hermes verification) and contributor doc updates (`CONTRIBUTING.md`, `docs/tooling.md`, `docs/patterns/`).
- **Out of scope:** Visual form builder/CMS UI, server-side validation execution, styled component kits, and offline sync/conflict resolution (per `docs/design/README.md` Non-goals).

---

## Assumptions & Open Questions

- **Observed:** Monorepo tooling (`bun`, `omni`, `oxfmt`, `oxlint`, `@formgraph/tsconfig/es2020.json`, `@formgraph/vite-config`, `@formgraph/vitest-config`, `hatsu.config.ts`, `omni/generators/ts-package`) is already configured and working. All design decisions D1–D30 and Q1–Q11 are resolved in `docs/design/`.
- **Assumed:** Scaffolding a single new package with `omni generate ts-package` plus Hatsu sync touches ~15–20 files, leaving plenty of headroom under the 100-file PR cap for implementation and tests.
- **Open question (non-blocking):** Q12 (incremental aggregates) remains deferred unless the Phase 5 benchmark (1,000 fields / 100 rows) misses the < 1 ms p95 target.

---

## Impact

- **Packages created:** `packages/{contract,expr-jsonlogic,core,macros,testing,react,vue,solid,svelte,devtools}` and `apps/docs`.
- **Shared files touched:** `hatsu.config.ts` (via `ts-package` anchors), `hatsu.config.lock.json`, `cliff.toml`, `.github/workflows/*` (via Hatsu sync), `bun.lock`, `package.json` (`catalog` when adding shared external deps), `packages/oxlint-config`, `CONTRIBUTING.md`, `docs/tooling.md`, `docs/patterns/core-runtime.md`.

---

## Approach & Rejected Options

- **Chosen approach:** Vertical-slice phases ordered by risk and dependency — Core first (Track A, Phases 1–12), then Integrations & Ecosystem (Track B, Phases 13–20). Each phase maps to 1 PR (target 20–55 files, hard cap ≤ 100 files) with at most one new package scaffolded per PR.
- **Schema, validation & utility libraries:**
    - **Zod v4 (`zod`):** Schema-first single source of truth for contract definitions, enums (`z.enum`), TypeScript types (`z.infer<typeof ...>`, extended via `interface ... extends` where augmentation/extensibility is needed), runtime validation (module-level static schemas; Zod v4 automatically falls back when `new Function` is blocked by CSP and respects caller-configured `z.config({ jitless: true })`), and draft 2020-12 JSON Schema generation (`z.toJSONSchema`).
    - **Standard Schema (`@standard-schema/spec`):** Public schema interop boundary (`StandardSchemaV1`) for contract validators and plugin field-type `config`/`ui` schemas so consumers may plug in Zod, Valibot, ArkType, or any Standard Schema v1 library.
    - **Low-risk focused utilities:** Prefer well-maintained, architecture-neutral utility packages when they fit our ES2020/CSP constraints (e.g., `bcp-47` for RFC 5646 locale tag validation & normalization without `Intl`, `json-logic-engine` extended via `LogicEngine` for `@formgraph/expr-jsonlogic`).
- **Rejected options:**
    - _One PR per roadmap milestone (M0–M5):_ M1, M2, and M4 would each exceed 100 files and mix unrelated concerns.
    - _Layer-only splits (all types, then all runtime, then all tests):_ Delivers nothing verifiable until the final PR.

---

## Per-PR Workflow & Verification Rules

Every phase PR must follow these repository rules:

1. **Scaffolding:** Use `omni generate ts-package` for new packages, then run `bun x hatsu config resolve`, `bun x hatsu config sync`, and `bun x hatsu ci generate --write`. Never hand-edit generated files or managed blocks.
2. **Checks:** Run non-interactively before marking a phase done:
    - `omni -i run -f=failed check:format check:lint check:types build test`
    - When `hatsu.config.ts` changes: `bun x hatsu config check`, `bun x hatsu ci check`, and `bun packages/release/src/cli.ts check`.
3. **Undo:** Every phase is a self-contained PR. Undo by reverting the PR commit (and re-running Hatsu sync if the reverted PR added a package).
4. **PR size guard:** Hard limit **≤ 100 changed files** per PR. If a phase approaches ~80 files during implementation, split the remainder into a follow-up PR before opening review.

---

## Phased Plan Checklist

### Track A — Core

- [x] **Phase 1 — `@formgraph/contract` scaffold, types, diagnostics & validation (M0a)**
    - **Est. size:** ~35–45 files | **Depends on:** none
    - **Deliverables:**
        - Scaffold `packages/contract` (`lib`, `core` release group, `@formgraph/tsconfig/es2020.json`) + Hatsu sync.
        - Add ES2020 no-DOM/no-Node-global lint rule in `@formgraph/oxlint-config` (D24).
        - Implement schema-first Zod v4 enum & contract schemas (D21 `z.enum` + static module-level schemas), inferred TypeScript types (`z.infer` + `interface ... extends`), `Diagnostic` shape & code catalog (`17`), Standard Schema v1 (`@standard-schema/spec`) contract validator, `z.toJSONSchema` JSON Schema generator, `bcp-47` locale validation/normalization, migration runner (`01 §7.2`, empty steps), and load pipeline steps 1–4 & 6 (`01 §7.1`).
    - **Check:** Unit/integration tests for valid & invalid contracts, diagnostic codes, and JSON Schema output + workspace & Hatsu checks.

- [x] **Phase 2 — Path grammar, `CompiledSchema`, limits & inspection DTOs (M0b)**
    - **Est. size:** ~25–35 files | **Depends on:** Phase 1
    - **Deliverables:**
        - In `packages/contract`: explicit path grammar (`/`, `./`, `../`, `$…`, D11), compiler to `CompiledSchema` (`01 §7.3`, `04`), `Limits` & `allow` enforcement (`01 §7.4`, `05 §4`), inspection protocol identities & DTO schemas (`22`).
        - Add CI bundle-size check script (against budgets in `docs/design/README.md`) and ES2020/Hermes CI check; update `CONTRIBUTING.md` and `docs/tooling.md`.
    - **Check:** Path resolution, bare-name rejection, `CompiledSchema`, limits, and DTO schema tests + CI size-check script.

- [x] **Phase 3 — `@formgraph/expr-jsonlogic` & `@formgraph/expr-fn` evaluators & function registry (M1a)**
    - **Est. size:** ~25–35 files | **Depends on:** Phase 2
    - **Deliverables:**
        - Scaffold `packages/expr-jsonlogic` (`lib`, `core` release group, `es2020.json`) + Hatsu sync.
        - Implement explicit `{ lang, expr }` evaluator contract (D19), synchronous pure `json-logic` evaluator built on `json-logic-engine`'s `LogicEngine` interpreter (`run()`, zero `new Function`; D5, D6, D15), exact static `collectDeps`, step budget (`limits.evalSteps`), `fn` registry, and aggregate operators (`sum`/`count`/`min`/`max`, `07 §3.2`).
    - **Check:** Evaluator, dependency inference, `fn` registry, and step-budget exhaustion tests + ≤ 4 kB size budget.

- [x] **Phase 4 — `@formgraph/engine` scaffold, `FormStore`, layers, arrays & `Readable` interop (M1b)**
    - **Est. size:** ~40–55 files | **Depends on:** Phase 2 _(parallelizable with Phase 3)_
    - **Deliverables:**
        - Scaffold `packages/engine` (`@formgraph/engine`, entries: `.`, `./core`, `./interop`; `core` release group, `es2020.json`) + Hatsu sync.
        - Implement presence-based value layers (`current` > `loaded` > `default`, D1), transactional `FormStore` with commit entries & `CommitHooks` (D2), path-indexed `Readable<T>`, structural sharing, stable `rowKey`s & atomic array operations (D4), `observeReads`/`untracked` + `engine.batch` (D27), `ORIGIN_POLICY` table (D3), and core observation boundary with disabled-probe benchmark (D30).
        - Update `docs/patterns/core-runtime.md` replacing "proposed" with real paths.
    - **Check:** Unit + property tests (precedence, array ops) + disabled-probe overhead benchmark + Hatsu checks.

- [x] **Phase 5 — DAG, scheduler, conditions, hidden policy & sync validation (M1c)**
    - **Est. size:** ~35–45 files | **Depends on:** Phases 3, 4
    - **Deliverables:**
        - In `packages/engine`: dependency graph & cycle detection, batched scheduler (`04 §6`), conditions (`visible`, `disabled`, `readonly`, `required`), hidden/disabled policy (D8), sync validation + implied rules (`01 §3.3.1`), Standard Schema field validators (`06 §2.1`), severity/notices model, `setInputError` (D14), regex safety hook (`06 §2.2`), `content` node controller (D29), full `FieldState` with passthrough text resolver, and tick/graph/validation inspection probes (`22 §8`).
    - **Check:** Vertical-slice worked example test, starter contract fuzzer, and **1,000-field / 100-row < 1 ms p95 keystroke benchmark** (riskiest assumption gate).

- [ ] **Phase 6 — Typed registries, `defineContract`, `FormEngineWith` & plugin host API (M1d)**
    - **Est. size:** ~30–40 files | **Depends on:** Phase 5
    - **Deliverables:**
        - In `packages/contract` & `packages/engine`: `Registry<E>` typed registration & `registry.extend`, `defineContract(registry, c)`, `loadContract` overloads, `ValuesOf`/`PathsOf`/`PayloadOf`/`FormEngineWith` (D26, `21`), and type-performance benchmark.
        - Plugin host API (`03 §8.1`, D23, D28): `registry.plugin(factory)`, `PluginStore` vs `PrivilegedPluginStore`, controller extension, submit-hook slots, `E_PLUGIN_MISSING` & `E_PLUGIN_CONFLICT`.
    - **Check:** Runtime + type-level (`expectTypeOf`) tests + type-performance benchmark.

- [ ] **Phase 7 — Option sources, cascading selects & provider async options (M2a)**
    - **Est. size:** ~30–40 files | **Depends on:** Phase 6
    - **Deliverables:**
        - In `packages/engine`: static & map option sources, provider options with pagination/cancellation/generation checks (D9, D17), origin-aware cascade invalidation (D12), async cascade validity checks, reverse fill, `in-options`, `whenEmpty`, auto-select, and multi-select parents with `E_AMBIGUOUS_OPTION` & `groupBy` (`13`).
    - **Check:** Cascading, cancellation, race-condition, reverse-fill, and `groupBy` integration tests.

- [ ] **Phase 8 — Async validation, loading, submission, conflicts & server-safe mode (M2b)**
    - **Est. size:** ~35–45 files | **Depends on:** Phase 7
    - **Deliverables:**
        - In `packages/engine`: async validation with cancellation/generation checks, `load`/`reload` policies, serialization & submission pipeline, inbound/outbound transformers, external error mapping, plugin submit hooks & `ctx.notices.set`, `applyExternal`/`resolveConflict` (`09 §7`), `EngineState` & server-safe mode, dynamic sub-forms (`08 §5`), and inspection probes for async/load/submit/reconciliation (`22 §8`).
    - **Check:** Load/reload, submit, external error, conflict resolution, dynamic sub-form, and SSR-safe integration tests.

- [ ] **Phase 9 — Effects, computed values & `assets` built-in plugin (M2c + M3a)**
    - **Est. size:** ~30–40 files | **Depends on:** Phase 8
    - **Deliverables:**
        - In `packages/engine`: full computed values & declarative effect actions with origin policies (`07`).
        - `@formgraph/engine/plugins/assets`: asset stores, pending-work gate, `toSnapshot` field-type hooks (`08 §2.1`), wired into default `@formgraph/engine` entry.
    - **Check:** Effect/computed/asset upload/pending-gate/submit tests + ≤ 15 kB core / ~1.5 kB `assets` size budgets.

- [ ] **Phase 10 — Localization, core `{name}` formatter & `icu` built-in plugin (M3b)**
    - **Est. size:** ~25–35 files | **Depends on:** Phase 6 _(parallelizable with Phases 7–9)_
    - **Deliverables:**
        - In `packages/engine`: `LocalizableString`, resolver chain (host → contract `locales` → fallback → `default`, D18), BCP 47 normalization, `localeSources`, `setLocale` (no state mutation), core `{name}` formatter, `@formgraph/engine/icu` plugin (`10 §2.1`), and localization inspection probes.
    - **Check:** Locale resolution, fallback, pluralization/ICU tests + ~2 kB `icu` size budget.

- [ ] **Phase 11 — Macro engine (`expandContract`), JSON Schema import/export & `@formgraph/macros` (M3c)**
    - **Est. size:** ~40–55 files | **Depends on:** Phases 6, 9
    - **Deliverables:**
        - In `packages/contract`: macro registry, `expandContract` (load step 5 + re-normalization, depth/output limits, `sources` side map, `15`), `toPayloadSchema` (`09 §6`), `fromJsonSchema` (`01 §8`), and macro inspection probes.
        - Scaffold `packages/macros` (`@formgraph/macros`, `lib`, `follower` release group) + Hatsu sync: `hierarchy` reference macro (`15 §7.1`) + standard macro library tested against `16-cookbook.md`.
    - **Check:** Macro expansion equivalence tests against cookbook long forms + JSON Schema round-trip tests + Hatsu checks.

- [ ] **Phase 12 — Built-in plugins: `history`, `drafts`, `wizard` & `debug` (M4a)**
    - **Est. size:** ~35–45 files | **Depends on:** Phases 8, 9, 10
    - **Deliverables:**
        - In `packages/engine`: `@formgraph/engine/plugins/{history,drafts,wizard,debug}` + `./plugins` barrel.
        - Wire `history` (undo/redo, typing coalescing), `drafts` (snapshot/restore + stale-draft conflicts, D22), and `wizard` (`step: true`) into default `@formgraph/engine` entry.
        - Keep `debug` (opt-in read-only inspection, bounded retention, privacy/redaction, versioned DTO protocol, D30) excluded from default entry and barrel.
    - **Check:** Plugin integration tests + ≤ 23 kB default entry & ≤ 6 kB `debug` size budgets.

---

### Track B — Integrations & Ecosystem

- [ ] **Phase 13 — `@formgraph/testing` harness & adapter conformance suite (M4b)**
    - **Est. size:** ~30–40 files | **Depends on:** Phase 12
    - **Deliverables:**
        - Scaffold `packages/testing` (`lib`, `follower` release group) + Hatsu sync.
        - Implement in-memory registry, fakes, controllable clock, `fill`/`expect` helpers (`11 §9`), and reusable adapter conformance test suite (`11 §10`).
    - **Check:** Unit/integration tests exercising the harness against `@formgraph/engine` + Hatsu checks.

- [ ] **Phase 14 — `@formgraph/react` adapter, reference renderers & SSR glue (M4c)**
    - **Est. size:** ~40–55 files | **Depends on:** Phase 13
    - **Deliverables:**
        - Scaffold `packages/react` (`ui-lib`, `binding` release group) + Hatsu sync.
        - Implement `useField`, `useTracked` (via `observeReads`), `useForm`, `useArray`, `useWizard`, SSR `getServerSnapshot`, ranked-tester renderer registry (`11 §4`), and unstyled accessible reference renderers (`11 §8`).
    - **Check:** Unit + integration + Playwright browser component tests + adapter conformance suite + ≤ 3 kB adapter budget.

- [ ] **Phase 15 — `@formgraph/vue` adapter & conformance (M4d)**
    - **Est. size:** ~35–45 files | **Depends on:** Phase 13 _(parallelizable with Phases 14, 16, 17)_
    - **Deliverables:**
        - Scaffold `packages/vue` (`ui-lib`, `binding` release group) + Hatsu sync.
        - Implement Vue reactivity bridge on `observeReads`, composables, ranked-tester renderer registry, SSR glue, and unstyled reference renderers.
    - **Check:** Unit + integration + browser component tests + adapter conformance suite + ≤ 3 kB budget.

- [ ] **Phase 16 — `@formgraph/solid` adapter & conformance (M4e)**
    - **Est. size:** ~35–45 files | **Depends on:** Phase 13 _(parallelizable with Phases 14, 15, 17)_
    - **Deliverables:**
        - Scaffold `packages/solid` (`ui-lib`, `binding` release group) + Hatsu sync.
        - Implement Solid signal bridge on `observeReads`, primitives, ranked-tester renderer registry, SSR glue, and unstyled reference renderers.
    - **Check:** Unit + integration + browser component tests + adapter conformance suite + ≤ 3 kB budget.

- [ ] **Phase 17 — `@formgraph/svelte` adapter & conformance (M4f)**
    - **Est. size:** ~35–45 files | **Depends on:** Phase 13 _(parallelizable with Phases 14, 15, 16)_
    - **Deliverables:**
        - Scaffold `packages/svelte` (`ui-lib`, `binding` release group) + Hatsu sync.
        - Implement Svelte reactivity bridge on `observeReads`, runes/stores, ranked-tester renderer registry, SSR glue, and unstyled reference renderers.
    - **Check:** Unit + integration + browser component tests + adapter conformance suite + ≤ 3 kB budget.

- [ ] **Phase 18 — `@formgraph/devtools` inspector UI (M4g)**
    - **Est. size:** ~40–55 files | **Depends on:** Phase 12 _(parallelizable with Phases 14–17)_
    - **Deliverables:**
        - Scaffold `packages/devtools` (`ui-lib`, `binding` release group) + Hatsu sync.
        - Implement read-only inspector UI consuming only the versioned `debug` plugin DTO protocol (state layers, DAG/causes, timeline, notices, redaction indicators; D30) with zero imports from core internals.
    - **Check:** Unit + browser component tests + ≤ 35 kB budget + lint rule blocking core-internal imports.

- [ ] **Phase 19 — Hardening, fuzzing/property suite, security review & 1.0 readiness (M5a)**
    - **Est. size:** ~20–35 files | **Depends on:** Phases 14–18
    - **Deliverables:**
        - Expand contract fuzzing and property tests across all subsystems; verify all perf (< 1 ms p95, disabled-probe overhead) and bundle-size budgets.
        - Complete security review of limits, regex safety, `allow`, trust boundaries (`05 §4`), and debug redaction (`22 §5`).
        - Finalize `schemaVersion: "1.0"` and update `CONTRIBUTING.md`, `docs/tooling.md`, and `docs/patterns/`.
    - **Check:** Full `omni -i run -f=failed check:format check:lint check:types build test` + security & benchmark pass.

- [ ] **Phase 20 — `apps/docs` user documentation site & live contract playground (M5b)**
    - **Est. size:** ~45–75 files | **Depends on:** Phases 14, 18, 19
    - **Deliverables:**
        - Scaffold `apps/docs` (kept separate from `docs/guidelines` and `docs/design` per `AGENTS.md`).
        - Ship core user docs (getting started, contract guide, cookbook examples, adapter guides, API reference) and an interactive live contract playground powered by `@formgraph/engine`, `@formgraph/react`, and `@formgraph/devtools`.
    - **Check:** Docs build, type-check, link/lint checks, and smoke test of the live playground.

---

## Risks & Mitigations

| Risk                                                             | Likelihood / Impact | Mitigation                                                                                                                 |
| ---------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Keystroke tick exceeds 1 ms p95 at 1,000 fields / 100 rows       | Medium / High       | Benchmarked in Phase 5 before async/plugins/adapters; if missed, evaluate Q12 incremental aggregates before Phase 7.       |
| Bundle size exceeds budgets (≤ 15 kB core / ≤ 23 kB default)     | Medium / Medium     | CI size-limit script lands in Phase 2 and gates every subsequent PR.                                                       |
| TypeScript inference slowness on large `defineContract` calls    | Medium / Medium     | Type-performance benchmark in Phase 6; fall back to `formgraph typegen` (`21 §5`) if needed.                               |
| PR exceeds 100 files due to `ts-package` + Hatsu generated files | Low / Medium        | At most one new package scaffolded per PR; split tests or secondary features into a follow-up PR if approaching ~80 files. |
| Platform-specific globals leak into `contract` or `core`         | Low / High          | ES2020 `tsconfig` + `oxlint` global ban in Phase 1 + Hermes CI check in Phase 2.                                           |
