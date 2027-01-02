import type { FormSchema, Node } from "@formgraph/schema";

import { fieldDraftToNode } from "./drafts";
import type {
    BuilderAddKind,
    BuilderFieldDraft,
    BuilderFieldType,
    NodePath,
} from "./types";
import { deepClone, makeUniqueId } from "./utils";

export interface BuilderTemplateCreateContext {
    readonly existingIds: readonly string[];
    readonly parentPath: NodePath;
}

export interface BuilderTemplateCanInsertContext {
    readonly schema: FormSchema;
    readonly parentPath: NodePath;
    readonly parentNode: Node | null;
}

export interface BuilderNodeTemplate<
    TKind extends string = string,
    TMeta = unknown,
> {
    readonly kind: TKind;
    readonly label: string;
    readonly description?: string;
    readonly category?: string;
    readonly meta?: TMeta;
    readonly canInsert?: (ctx: BuilderTemplateCanInsertContext) => boolean;
    readonly create: (ctx: BuilderTemplateCreateContext) => Node;
}

export interface BuilderCatalog<TMeta = unknown> {
    readonly templates: readonly BuilderNodeTemplate<string, TMeta>[];
    get(kind: string): BuilderNodeTemplate<string, TMeta> | undefined;
    withTemplates(
        templates: readonly BuilderNodeTemplate<string, TMeta>[],
    ): BuilderCatalog<TMeta>;
}

export function canInsertTemplate(
    template: BuilderNodeTemplate<string, any>,
    ctx: BuilderTemplateCanInsertContext,
): boolean {
    return template.canInsert ? template.canInsert(ctx) : true;
}

export function createNewFieldDraft(
    fieldType: BuilderFieldType,
    existingIds: Iterable<string>,
): BuilderFieldDraft {
    const prefix = fieldType.replace(/[^a-z]/g, "") || "field";
    return {
        id: makeUniqueId(prefix, existingIds),
        fieldType,
        label: `New ${fieldType} field`,
        description: "",
        placeholder: "",
        required: false,
        variant: fieldType === "boolean" ? "switch" : "",
        options:
            fieldType === "choice" || fieldType === "multi-choice"
                ? [
                      { value: "a", label: "Option A" },
                      { value: "b", label: "Option B" },
                  ]
                : [],
        visibleWhenPath: "",
        visibleWhenValue: "",
        granularity: fieldType === "date-time" ? "date" : undefined,
    };
}

export function createBuiltInNode(
    kind: BuilderAddKind,
    existingIds: Iterable<string>,
): Node {
    if (kind === "group" || kind === "step") {
        const id = makeUniqueId(
            kind === "step" ? "step" : "section",
            existingIds,
        );
        return {
            kind: "group",
            id,
            label: kind === "step" ? "New Step" : "New Section",
            dataScope: true,
            ...(kind === "step"
                ? { pluginOptions: { "wizard@1": { step: true } } }
                : {}),
            nodes: [fieldDraftToNode(createNewFieldDraft("text", []))],
        } as unknown as Node;
    }
    if (kind === "array") {
        const id = makeUniqueId("items", existingIds);
        return {
            kind: "array",
            id,
            label: "Items",
            minItems: 0,
            item: {
                kind: "group",
                id: "item",
                nodes: [fieldDraftToNode(createNewFieldDraft("text", []))],
            },
        } as unknown as Node;
    }
    if (kind === "content") {
        const id = makeUniqueId("callout", existingIds);
        return {
            kind: "content",
            id,
            label: "Note",
            description: "Helpful context for the user.",
            ui: { variant: "callout", tone: "info" },
        } as unknown as Node;
    }
    return fieldDraftToNode(createNewFieldDraft(kind, existingIds));
}

const DEFAULT_TEMPLATES: readonly BuilderNodeTemplate<BuilderAddKind>[] = [
    {
        kind: "text",
        label: "Text",
        description: "Single or multi-line",
        category: "field",
        create: ({ existingIds }) => createBuiltInNode("text", existingIds),
    },
    {
        kind: "number",
        label: "Number",
        description: "Numeric input",
        category: "field",
        create: ({ existingIds }) => createBuiltInNode("number", existingIds),
    },
    {
        kind: "boolean",
        label: "Boolean",
        description: "Switch or checkbox",
        category: "field",
        create: ({ existingIds }) => createBuiltInNode("boolean", existingIds),
    },
    {
        kind: "date-time",
        label: "Date / Time",
        description: "Date or timestamp",
        category: "field",
        create: ({ existingIds }) =>
            createBuiltInNode("date-time", existingIds),
    },
    {
        kind: "choice",
        label: "Choice",
        description: "Single select",
        category: "field",
        create: ({ existingIds }) => createBuiltInNode("choice", existingIds),
    },
    {
        kind: "multi-choice",
        label: "Multi-choice",
        description: "Checkboxes",
        category: "field",
        create: ({ existingIds }) =>
            createBuiltInNode("multi-choice", existingIds),
    },
    {
        kind: "asset",
        label: "File Upload",
        description: "Single asset",
        category: "field",
        create: ({ existingIds }) => createBuiltInNode("asset", existingIds),
    },
    {
        kind: "multi-asset",
        label: "Multi-File",
        description: "Multiple assets",
        category: "field",
        create: ({ existingIds }) =>
            createBuiltInNode("multi-asset", existingIds),
    },
    {
        kind: "group",
        label: "Section",
        description: "Group fields together",
        category: "container",
        create: ({ existingIds }) => createBuiltInNode("group", existingIds),
    },
    {
        kind: "step",
        label: "Wizard Step",
        description: "Multi-step group",
        category: "container",
        create: ({ existingIds }) => createBuiltInNode("step", existingIds),
    },
    {
        kind: "array",
        label: "Repeatable Array",
        description: "Dynamic list of items",
        category: "container",
        create: ({ existingIds }) => createBuiltInNode("array", existingIds),
    },
    {
        kind: "content",
        label: "Callout",
        description: "Static banner or note",
        category: "content",
        create: ({ existingIds }) => createBuiltInNode("content", existingIds),
    },
];

function buildCatalog(
    templates: readonly BuilderNodeTemplate[],
): BuilderCatalog {
    const byKind = new Map<string, BuilderNodeTemplate>();
    const ordered: BuilderNodeTemplate[] = [];
    for (const tpl of templates) {
        if (byKind.has(tpl.kind)) {
            const idx = ordered.findIndex((t) => t.kind === tpl.kind);
            if (idx !== -1) ordered[idx] = tpl;
        } else {
            ordered.push(tpl);
        }
        byKind.set(tpl.kind, tpl);
    }
    return {
        templates: ordered,
        get(kind: string) {
            return byKind.get(kind);
        },
        withTemplates(extra: readonly BuilderNodeTemplate[]) {
            return buildCatalog([...ordered, ...extra]);
        },
    };
}

export function createDefaultCatalog(
    extraTemplates?: readonly BuilderNodeTemplate[],
): BuilderCatalog {
    return extraTemplates && extraTemplates.length > 0
        ? buildCatalog([...DEFAULT_TEMPLATES, ...extraTemplates])
        : buildCatalog(DEFAULT_TEMPLATES);
}

export function createNewNode(
    kind: string,
    existingIds: readonly string[],
    options?: {
        readonly catalog?: BuilderCatalog;
        readonly parentPath?: NodePath;
    },
): Node | null {
    const catalog = options?.catalog ?? createDefaultCatalog();
    const template = catalog.get(kind);
    if (!template) return null;
    return template.create({
        existingIds,
        parentPath: options?.parentPath ?? [],
    });
}

export function duplicateNode(node: Node, existingIds: Iterable<string>): Node {
    const clone = deepClone(node as unknown as Record<string, unknown>);
    const baseId = typeof clone["id"] === "string" ? clone["id"] : "node";
    const used =
        existingIds instanceof Set ? existingIds : new Set(existingIds);
    let candidate = `${baseId}Copy`;
    let idx = 2;
    while (used.has(candidate)) {
        candidate = `${baseId}Copy${idx}`;
        idx += 1;
    }
    clone["id"] = candidate;
    return clone as unknown as Node;
}
