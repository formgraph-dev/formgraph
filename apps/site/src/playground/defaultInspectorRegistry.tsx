import { isEditableFieldNode } from "@formgraph/builder-core";

import {
    composeBuilderPlugins,
    type BuilderPlugin,
    type ComposedBuilderExtensions,
} from "./builderPlugin";
import { conditionsInspectorSection } from "./components/ConditionEditor";
import { FIELD_BEHAVIOR_SECTIONS } from "./components/FieldBehaviorSections";
import { localizationInspectorSection } from "./components/LocalizationSection";
import {
    ArrayInspector,
    ContentInspector,
    FieldInspector,
    GroupInspector,
} from "./components/NodeInspectors";
import { OPTIONS_AND_ASSET_SECTIONS } from "./components/OptionsAndAssetSections";
import {
    createInspectorRegistry,
    type InspectorRegistry,
} from "./inspectorRegistry";
import { FIRST_PARTY_BUILDER_PLUGINS } from "./pluginSections";

function createCoreInspectorRegistry(): InspectorRegistry {
    return createInspectorRegistry({
        sections: [
            conditionsInspectorSection,
            ...OPTIONS_AND_ASSET_SECTIONS,
            ...FIELD_BEHAVIOR_SECTIONS,
            localizationInspectorSection,
        ],
        nodeInspectors: [
            {
                id: "builtin-field",
                match: (node) => isEditableFieldNode(node),
                priority: 0,
                render: (ctx) => (
                    <FieldInspector
                        node={ctx.node()}
                        idError={ctx.idError()}
                        containerTracks={ctx.containerTracks()}
                        onUpdate={ctx.onUpdate}
                    />
                ),
            },
            {
                id: "builtin-group",
                match: (node) => node.kind === "group",
                priority: 0,
                render: (ctx) => (
                    <GroupInspector
                        node={ctx.node()}
                        idError={ctx.idError()}
                        containerTracks={ctx.containerTracks()}
                        onTracksChange={ctx.onTracksChange}
                        onTracksHoldChange={ctx.onTracksHoldChange}
                        onUpdate={ctx.onUpdate}
                    />
                ),
            },
            {
                id: "builtin-content",
                match: (node) => node.kind === "content",
                priority: 0,
                render: (ctx) => (
                    <ContentInspector
                        node={ctx.node()}
                        idError={ctx.idError()}
                        containerTracks={ctx.containerTracks()}
                        onUpdate={ctx.onUpdate}
                    />
                ),
            },
            {
                id: "builtin-array",
                match: (node) => node.kind === "array",
                priority: 0,
                render: (ctx) => (
                    <ArrayInspector
                        node={ctx.node()}
                        idError={ctx.idError()}
                        containerTracks={ctx.containerTracks()}
                        onTracksChange={ctx.onTracksChange}
                        onTracksHoldChange={ctx.onTracksHoldChange}
                        onUpdate={ctx.onUpdate}
                    />
                ),
            },
        ],
    });
}

export function createDefaultBuilderExtensions(
    extraPlugins: readonly BuilderPlugin[] = [],
): ComposedBuilderExtensions {
    return composeBuilderPlugins({
        baseInspectorRegistry: createCoreInspectorRegistry(),
        plugins: [...FIRST_PARTY_BUILDER_PLUGINS, ...extraPlugins],
    });
}

export function createDefaultInspectorRegistry(): InspectorRegistry {
    return createDefaultBuilderExtensions().inspectorRegistry;
}
