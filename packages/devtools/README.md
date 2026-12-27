# `@formgraph/devtools`

Framework-agnostic, read-only inspector UI for FormGraph forms.

Consumes only the versioned `@formgraph/engine/plugins/debug` DTO protocol (D30) with zero imports from core internals:

- **State & Fields**: layer presence, effective policy flags, value/baseline inspection with explicit redaction/truncation/metadata-only indicators, pagination, and search/filtering.
- **Dependency Graph (DAG)**: upstream dependencies, downstream dependents, facet edges, and click-to-navigate causal chains.
- **Timeline**: live bounded event stream, pause/resume, dropped-event & sequence-gap banners, and expandable JSON event details.
- **Notices & Conflicts**: aggregated notice counts, conflict highlights, and privacy-respecting notice details.
- **Mount anywhere**: `mountDevtools(target, { source })`, `<formgraph-devtools>` Shadow DOM custom element (`defineDevtoolsElement()`), or headless `createDevtoolsController(...)`.
