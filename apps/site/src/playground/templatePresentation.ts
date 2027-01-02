import {
    isWizardStepNode,
    type BuilderNodeTemplate,
} from "@formgraph/builder-core";
import type { Node } from "@formgraph/schema";
import {
    Box,
    Calendar,
    CheckSquare,
    Folder,
    Hash,
    type IconNode,
    Layers,
    List,
    MessageSquare,
    Paperclip,
    Puzzle,
    Repeat,
    Sparkles,
    ToggleLeft,
    Type,
} from "lucide";

/**
 * Optional UI-layer presentation metadata that a host app or plugin can attach
 * to `BuilderNodeTemplate.meta` without leaking UI concerns into
 * `@formgraph/builder-core`.
 */
export interface BuilderTemplateUiMeta {
    readonly icon?: IconNode;
    readonly categoryLabel?: string;
}

export interface PaletteTemplateGroup {
    readonly id: string;
    readonly label: string;
    readonly templates: readonly BuilderNodeTemplate[];
}

const TEMPLATE_KIND_ICONS: Readonly<Record<string, IconNode>> = {
    text: Type,
    number: Hash,
    boolean: ToggleLeft,
    "date-time": Calendar,
    choice: List,
    "multi-choice": CheckSquare,
    asset: Paperclip,
    "multi-asset": Paperclip,
    group: Folder,
    step: Layers,
    array: Repeat,
    content: MessageSquare,
    "dynamic-group": Sparkles,
    macro: Puzzle,
};

function readUiMeta(meta: unknown): BuilderTemplateUiMeta | null {
    if (!meta || typeof meta !== "object") return null;
    return meta as BuilderTemplateUiMeta;
}

export function resolveTemplateIcon(template: BuilderNodeTemplate): IconNode {
    const uiMeta = readUiMeta(template.meta);
    if (uiMeta?.icon) return uiMeta.icon;
    return TEMPLATE_KIND_ICONS[template.kind] ?? Box;
}

export function resolveNodeIcon(node: Node): IconNode {
    const kind = node.kind as string;
    if (kind === "group") {
        return isWizardStepNode(node) ? Layers : Folder;
    }
    if (kind === "array") return Repeat;
    if (kind === "content") return MessageSquare;
    if (kind === "dynamic-group") return Sparkles;
    if (kind === "macro") return Puzzle;
    const ft = (node as { readonly fieldType?: string }).fieldType;
    if (ft && TEMPLATE_KIND_ICONS[ft]) {
        return TEMPLATE_KIND_ICONS[ft]!;
    }
    return Type;
}

function categoryGroupId(template: BuilderNodeTemplate): {
    readonly id: string;
    readonly label: string;
} {
    const uiMeta = readUiMeta(template.meta);
    const cat = template.category ?? "other";
    if (cat === "field") return { id: "field", label: "Fields" };
    if (cat === "container" || cat === "layout" || cat === "content") {
        return { id: "structure", label: "Layout & Structure" };
    }
    if (cat === "plugin") {
        return {
            id: "plugin",
            label: uiMeta?.categoryLabel ?? "Plugins",
        };
    }
    const label =
        uiMeta?.categoryLabel ?? cat.charAt(0).toUpperCase() + cat.slice(1);
    return { id: cat, label };
}

const GROUP_ORDER: Readonly<Record<string, number>> = {
    field: 0,
    structure: 1,
    plugin: 2,
};

export function groupCatalogTemplates(
    templates: readonly BuilderNodeTemplate[],
): readonly PaletteTemplateGroup[] {
    const map = new Map<
        string,
        { label: string; items: BuilderNodeTemplate[] }
    >();
    for (const tpl of templates) {
        const { id, label } = categoryGroupId(tpl);
        let bucket = map.get(id);
        if (!bucket) {
            bucket = { label, items: [] };
            map.set(id, bucket);
        }
        bucket.items.push(tpl);
    }
    return Array.from(map.entries())
        .sort(([a], [b]) => {
            const oa = GROUP_ORDER[a] ?? 99;
            const ob = GROUP_ORDER[b] ?? 99;
            return oa !== ob ? oa - ob : a.localeCompare(b);
        })
        .map(([id, { label, items }]) => ({
            id,
            label,
            templates: items,
        }));
}
