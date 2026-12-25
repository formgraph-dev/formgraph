# Core Runtime and Contracts (Proposed)

> **Keeping this up to date:** Entries below are **proposed** from `docs/design/` because core product packages are not yet implemented. Replace "proposed" with real example paths once code follows each pattern, and update [docs/patterns/README.md](./README.md) in the same PR.

- **Platform-agnostic core *(proposed)*:** Keep `@formgraph/contract` and `@formgraph/engine` free of runtime framework/DOM/Node-only globals, targeting ES2020 with `Promise`, `Map`/`WeakMap`, and `AbortController` (reason: `docs/design/README.md` D24, `docs/design/11-rendering-and-adapters.md`).
- **Enumerated contract values *(proposed)*:** Define each enumerated string set as a single exported `const` kebab-case tuple from which TypeScript types, runtime validators, and JSON Schema derive; prefix host/third-party extensions with `x-` (reason: `docs/design/README.md` D21, `docs/design/01-schema-contract.md`).
- **Diagnostics *(proposed)*:** Use one shared `Diagnostic` shape and centralized error/warning code catalog, collecting all load-time problems before failing (reason: `docs/design/README.md` D20, `docs/design/17-diagnostics.md`).
