import type { FormSchema, Node } from "@formgraph/schema";
import type { Accessor, Element as SolidElement } from "solid-js";

export interface InspectorContext {
    readonly node: Accessor<Node>;
    readonly path: Accessor<readonly string[]>;
    readonly schema: Accessor<FormSchema | null>;
    readonly fieldPaths: Accessor<readonly string[]>;
    readonly idError: Accessor<string | undefined>;
    readonly containerTracks: Accessor<number>;
    readonly surface: Accessor<"rail" | "sheet">;
    readonly onUpdate: (next: Node) => void;
    readonly onTracksChange?: () => void;
    readonly onTracksHoldChange?: (holding: boolean) => void;
}

export interface NodeInspectorRegistration {
    readonly id: string;
    readonly match: (node: Node) => boolean;
    /** Higher priority wins when multiple inspectors match. Defaults to 0. */
    readonly priority?: number;
    readonly render: (ctx: InspectorContext) => SolidElement;
}

export interface InspectorSectionRegistration {
    readonly id: string;
    readonly match: (node: Node) => boolean;
    /** Lower order renders earlier. Defaults to 100. */
    readonly order?: number;
    readonly render: (ctx: InspectorContext) => SolidElement;
}

export interface InspectorRegistryInit {
    readonly nodeInspectors?: readonly NodeInspectorRegistration[];
    readonly sections?: readonly InspectorSectionRegistration[];
}

export interface InspectorRegistry {
    readonly nodeInspectors: readonly NodeInspectorRegistration[];
    readonly sections: readonly InspectorSectionRegistration[];
    resolveNodeInspector(node: Node): NodeInspectorRegistration | null;
    resolveSections(node: Node): readonly InspectorSectionRegistration[];
    withEntries(extra: InspectorRegistryInit): InspectorRegistry;
}

function mergeById<T extends { readonly id: string }>(
    base: readonly T[],
    extra: readonly T[] | undefined,
): readonly T[] {
    if (!extra || extra.length === 0) return base;
    const byId = new Map<string, T>();
    for (const item of base) byId.set(item.id, item);
    for (const item of extra) byId.set(item.id, item);
    return Array.from(byId.values());
}

export function createInspectorRegistry(
    init: InspectorRegistryInit = {},
): InspectorRegistry {
    const nodeInspectors = init.nodeInspectors ?? [];
    const sections = init.sections ?? [];

    return {
        nodeInspectors,
        sections,
        resolveNodeInspector(node) {
            let best: NodeInspectorRegistration | null = null;
            let bestPriority = Number.NEGATIVE_INFINITY;
            for (const entry of nodeInspectors) {
                if (!entry.match(node)) continue;
                const prio = entry.priority ?? 0;
                if (prio >= bestPriority) {
                    best = entry;
                    bestPriority = prio;
                }
            }
            return best;
        },
        resolveSections(node) {
            return sections
                .filter((section) => section.match(node))
                .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
        },
        withEntries(extra) {
            return createInspectorRegistry({
                nodeInspectors: mergeById(nodeInspectors, extra.nodeInspectors),
                sections: mergeById(sections, extra.sections),
            });
        },
    };
}
