import {
    createDefaultCatalog,
    type BuilderCatalog,
    type BuilderNodeTemplate,
} from "@formgraph/builder-core";

import {
    createInspectorRegistry,
    type InspectorRegistry,
    type InspectorSectionRegistration,
    type NodeInspectorRegistration,
} from "./inspectorRegistry";
import type { BuilderTemplateUiMeta } from "./templatePresentation";

/**
 * Composable builder plugin bundle: registers palette/catalog templates,
 * custom node inspectors, and predicate-matched inspector sections together
 * in one declarative unit.
 */
export interface BuilderPlugin<TMeta = BuilderTemplateUiMeta> {
    readonly id: string;
    readonly templates?: readonly BuilderNodeTemplate<string, TMeta>[];
    readonly nodeInspectors?: readonly NodeInspectorRegistration[];
    readonly sections?: readonly InspectorSectionRegistration[];
}

export interface ComposedBuilderExtensions {
    readonly catalog: BuilderCatalog;
    readonly inspectorRegistry: InspectorRegistry;
}

export function composeBuilderPlugins(options: {
    readonly baseCatalog?: BuilderCatalog;
    readonly baseInspectorRegistry?: InspectorRegistry;
    readonly plugins: readonly BuilderPlugin[];
}): ComposedBuilderExtensions {
    let catalog = options.baseCatalog ?? createDefaultCatalog();

    const extraTemplates: BuilderNodeTemplate[] = [];
    const extraNodeInspectors: NodeInspectorRegistration[] = [];
    const extraSections: InspectorSectionRegistration[] = [];

    for (const plugin of options.plugins) {
        if (plugin.templates && plugin.templates.length > 0) {
            extraTemplates.push(...plugin.templates);
        }
        if (plugin.nodeInspectors && plugin.nodeInspectors.length > 0) {
            extraNodeInspectors.push(...plugin.nodeInspectors);
        }
        if (plugin.sections && plugin.sections.length > 0) {
            extraSections.push(...plugin.sections);
        }
    }

    if (extraTemplates.length > 0) {
        catalog = catalog.withTemplates(extraTemplates);
    }

    const baseRegistry =
        options.baseInspectorRegistry ?? createInspectorRegistry();
    const inspectorRegistry = baseRegistry.withEntries({
        nodeInspectors: extraNodeInspectors,
        sections: extraSections,
    });

    return { catalog, inspectorRegistry };
}
