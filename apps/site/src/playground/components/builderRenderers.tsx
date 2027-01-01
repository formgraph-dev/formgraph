import {
    CanvasDropZone,
    PreviewNodePathProvider,
    PreviewNodeShell,
    TrackGuideOverlay,
    useBuilderEditMode,
} from "./PreviewLinkContext";
import { createPureformRenderers } from "./pureformRenderers";

/**
 * Form Builder renderers: wraps the shared production `pureformRenderers`
 * with edit-mode node shells, path tracking, track guides, and drop zones.
 */
export const builderRenderers = createPureformRenderers({
    NodeShell: PreviewNodeShell,
    NodePathProvider: PreviewNodePathProvider,
    ContainerOverlay: (props) => (
        <>
            <TrackGuideOverlay tracks={props.tracks ?? 12} gap={props.gap} />
            {props.children}
            <CanvasDropZone
                empty={props.empty}
                label={props.label}
                nodes={props.nodes}
                tracks={props.tracks}
                columns={props.columns}
                defaultSpan={props.defaultSpan}
            />
        </>
    ),
    useIsEditMode: useBuilderEditMode,
});
