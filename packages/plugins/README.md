# `@formgraph/plugins`

Official, unprivileged first-party plugins for FormGraph.

Each plugin is published as a tree-shakeable subpath export and uses only public `@formgraph/engine`, `@formgraph/engine/interop`, and `@formgraph/schema` APIs.

## Available Plugins

### `@formgraph/plugins/wizard`

Multi-step wizard navigation plugin (`"wizard@1"`).

```ts
import { createFormEngine, createRegistry } from "@formgraph/engine";
import { wizard } from "@formgraph/plugins/wizard";
import { defineSchema } from "@formgraph/schema";

const registry = createRegistry().plugin(wizard);

const schema = defineSchema(registry, {
    schemaVersion: "1.0",
    formId: "onboarding",
    pluginOptions: {
        "wizard@1": { allowLinearJump: false },
    },
    nodes: [
        {
            kind: "group",
            id: "account",
            label: "Account",
            pluginOptions: { "wizard@1": { step: true } },
            nodes: [{ kind: "field", id: "email", fieldType: "text" }],
        },
        {
            kind: "group",
            id: "confirm",
            label: "Confirm",
            pluginOptions: { "wizard@1": { step: true } },
            nodes: [{ kind: "field", id: "agree", fieldType: "boolean" }],
        },
    ],
});

const engine = createFormEngine({ schema, registry });
const w = engine.wizard();
```

## Tasks

Run them with omni, for example `omni -i run -f=failed --project @formgraph/plugins build check:types check:lint test:unit`.

| Task        | What it does                                   |
| ----------- | ---------------------------------------------- |
| `build`     | Vite build into `dist/` (ESM + CJS + `.d.ts`). |
| `check`     | Format, lint, and type checks.                 |
| `test:unit` | Unit and type tests: `src/**/*.spec.ts`.       |

See [docs/patterns/plugins.md](../../docs/patterns/plugins.md) for the first-party plugin authoring pattern.
