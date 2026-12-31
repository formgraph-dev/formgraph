import { css, cva } from "$css";
import type { FormMetadataPatch } from "@formgraph/builder-core";
import type { ContainerColumns, Node } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Separator } from "@pureform/solid-web/separator";
import { Tabs } from "@pureform/solid-web/tabs";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import { Copy, SlidersHorizontal, Trash2, X } from "lucide";
import {
    createMemo,
    Match,
    Show,
    Switch,
    type Element as SolidElement,
} from "solid-js";

import {
    applyContainerColumns,
    applyContainerTracks,
    findNodeAtPath,
    parseSchemaForBuilder,
    resolveContainerTracksAtPath,
    updateSchemaJsonWithNodes,
    validateBuilderId,
    type BuilderSchemaState,
} from "../builderModel";
import type { SchemaValidationResult } from "../validateSchema";
import { ActionTooltip } from "./ActionTooltip";
import {
    ContainerColumnsControl,
    formatContainerColumnsSummary,
    InspectorSection,
} from "./InspectorSection";
import {
    ArrayInspector,
    ContentInspector,
    FieldInspector,
    GroupInspector,
} from "./NodeInspectors";
import { SchemaEditor } from "./SchemaEditor";

export type InspectorTabId = "inspector" | "json";

const railStyles = cva({
    base: {
        display: "flex",
        flexDirection: "column",
        minHeight: "0",
        overflow: "hidden",
    },
    variants: {
        surface: {
            rail: {
                width: { base: "100%", lg: "25rem" },
                flexShrink: 0,
                borderInlineStartWidth: { base: "0", lg: "1px" },
                borderInlineStartStyle: "solid",
                borderInlineStartColor: "outlineVariant",
                borderBlockStartWidth: { base: "1px", lg: "0" },
                borderBlockStartStyle: "solid",
                borderBlockStartColor: "outlineVariant",
                backgroundColor: "surfaceContainerLowest",
            },
            sheet: {
                width: "100%",
                flex: "1 1 0",
                backgroundColor: "transparent",
            },
        },
    },
});

const tabScrollStyles = css({
    flex: "1 1 0",
    overflowY: "auto",
    padding: "0.85rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.85rem",
    minHeight: "0",
});

const nodeHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const nodeTitleGroupStyles = css({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    gap: "0.1rem",
});

const breadcrumbStyles = css({
    color: "onSurfaceVariant",
    fontFamily: "mono",
    fontSize: "0.75rem",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

const headerActionsStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.1rem",
    flexShrink: 0,
});

const metaGridStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const hintCardStyles = css({
    padding: "0.75rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
    color: "onSurfaceVariant",
    display: "flex",
    flexDirection: "column",
    gap: "0.3rem",
});

export interface BuilderInspectorProps {
    readonly surface?: "rail" | "sheet";
    readonly tab: InspectorTabId;
    readonly onChangeTab: (tab: InspectorTabId) => void;
    readonly presetId: string;
    readonly schemaText: string;
    readonly parsedState?: BuilderSchemaState | null;
    readonly validation: SchemaValidationResult;
    readonly activePath: readonly string[] | null;
    readonly onChangeSchemaText: (text: string) => void;
    readonly onFormatSchema: () => void;
    readonly onResetSchema: () => void;
    readonly onUpdateFormMetadata?: (patch: FormMetadataPatch) => void;
    readonly onUpdateNode: (path: readonly string[], next: Node) => void;
    readonly onDuplicateNode: (path: readonly string[]) => void;
    readonly onDeleteNode: (path: readonly string[]) => void;
    readonly onClearSelection: () => void;
    readonly onTracksChange?: (containerPath: readonly string[]) => void;
    readonly onTracksHoldChange?: (
        containerPath: readonly string[] | null,
    ) => void;
}

export function BuilderInspector(props: BuilderInspectorProps): SolidElement {
    const parsed = createMemo(() =>
        props.parsedState !== undefined
            ? props.parsedState
            : parseSchemaForBuilder(props.schemaText),
    );

    const selectedInfo = createMemo(() => {
        const state = parsed();
        const path = props.activePath;
        if (!state || !path || path.length === 0) return null;
        return findNodeAtPath(state.nodes, path);
    });

    const selectedIdError = createMemo(() => {
        const info = selectedInfo();
        if (!info) return undefined;
        const siblingIds = info.siblings
            .filter((_, idx) => idx !== info.index)
            .map((s) => s.id);
        return validateBuilderId(info.node.id, {
            siblingIds,
            label: "Node ID",
        });
    });

    const selectedContainerTracks = createMemo(() => {
        const state = parsed();
        const info = selectedInfo();
        if (!state || !info) return 12;
        return resolveContainerTracksAtPath(state, info.parentPath);
    });

    const updateFormMeta = (patch: {
        readonly formId?: string;
        readonly title?: string;
        readonly tracks?: number | undefined;
        readonly hasTracks?: boolean;
        readonly columns?: ContainerColumns | undefined;
        readonly hasColumns?: boolean;
    }) => {
        if (props.onUpdateFormMetadata) {
            const storePatch: {
                formId?: string;
                title?: string;
                tracks?: number | undefined;
                columns?: ContainerColumns | undefined;
            } = {};
            if (patch.formId !== undefined) storePatch.formId = patch.formId;
            if (patch.title !== undefined) storePatch.title = patch.title;
            if (patch.hasTracks) storePatch.tracks = patch.tracks;
            if (patch.hasColumns) storePatch.columns = patch.columns;
            props.onUpdateFormMetadata(storePatch);
            return;
        }
        const next = updateSchemaJsonWithNodes(props.schemaText, (schema) => {
            if (patch.formId !== undefined) {
                schema["formId"] = patch.formId;
            }
            if (patch.title !== undefined) {
                if (patch.title.trim()) schema["title"] = patch.title;
                else delete schema["title"];
            }
            if (patch.hasColumns) {
                applyContainerColumns(schema, patch.columns);
            }
            if (patch.hasTracks) {
                applyContainerTracks(schema, patch.tracks);
            }
        });
        if (next) props.onChangeSchemaText(next);
    };

    const formIdError = createMemo(() => {
        const state = parsed();
        if (!state) return undefined;
        return validateBuilderId(state.formId, { label: "Form ID" });
    });

    return (
        <aside
            class={railStyles({ surface: props.surface ?? "rail" })}
            aria-label="Form Builder inspectors"
        >
            <Tabs.Root
                value={props.tab}
                onValueChange={(d) => {
                    if (d.value) props.onChangeTab(d.value as InspectorTabId);
                }}
            >
                <Tabs.List aria-label="Inspector panels">
                    <Tabs.Tab value="inspector" controls>
                        <Tabs.Label>Inspector</Tabs.Label>
                        <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab value="json" controls>
                        <Tabs.Label>JSON</Tabs.Label>
                        <Tabs.Indicator />
                    </Tabs.Tab>
                </Tabs.List>
            </Tabs.Root>

            <Switch>
                <Match when={props.tab === "inspector"}>
                    <div class={tabScrollStyles}>
                        <Show
                            when={selectedInfo()}
                            fallback={
                                <>
                                    <div class={nodeHeaderStyles}>
                                        <div class={nodeTitleGroupStyles}>
                                            <Text
                                                as="h2"
                                                textStyle="titleSmall"
                                            >
                                                Form Settings
                                            </Text>
                                            <span class={breadcrumbStyles}>
                                                root schema
                                            </span>
                                        </div>
                                    </div>
                                    <Separator />
                                    <Show
                                        when={parsed()}
                                        fallback={
                                            <div class={hintCardStyles}>
                                                <Text
                                                    as="p"
                                                    textStyle="bodySmall"
                                                >
                                                    The JSON schema currently
                                                    has a syntax error. Open the
                                                    JSON tab to fix it.
                                                </Text>
                                            </div>
                                        }
                                    >
                                        {(state) => (
                                            <div class={metaGridStyles}>
                                                <TextField
                                                    variant="outlined"
                                                    label="Form ID"
                                                    value={state().formId}
                                                    error={formIdError()}
                                                    onValueChange={(d) =>
                                                        updateFormMeta({
                                                            formId: d.value,
                                                        })
                                                    }
                                                />
                                                <TextField
                                                    variant="outlined"
                                                    label="Form Title"
                                                    value={state().title}
                                                    onValueChange={(d) =>
                                                        updateFormMeta({
                                                            title: d.value,
                                                        })
                                                    }
                                                />
                                                <InspectorSection
                                                    title="Grid Layout"
                                                    icon={SlidersHorizontal}
                                                    summary={formatContainerColumnsSummary(
                                                        state().columns,
                                                        state().tracks,
                                                    )}
                                                    onReset={() => {
                                                        updateFormMeta({
                                                            tracks: undefined,
                                                            hasTracks: true,
                                                            columns: undefined,
                                                            hasColumns: true,
                                                        });
                                                        props.onTracksChange?.(
                                                            [],
                                                        );
                                                    }}
                                                    resetLabel="Reset grid layout"
                                                    defaultOpen
                                                >
                                                    <ContainerColumnsControl
                                                        tracks={state().tracks}
                                                        onChangeTracks={(
                                                            tracks,
                                                        ) => {
                                                            updateFormMeta({
                                                                tracks,
                                                                hasTracks: true,
                                                            });
                                                            props.onTracksChange?.(
                                                                [],
                                                            );
                                                        }}
                                                        onTracksHoldChange={(
                                                            holding,
                                                        ) =>
                                                            props.onTracksHoldChange?.(
                                                                holding
                                                                    ? []
                                                                    : null,
                                                            )
                                                        }
                                                        columns={
                                                            state().columns
                                                        }
                                                        onChange={(cols) =>
                                                            updateFormMeta({
                                                                columns: cols,
                                                                hasColumns: true,
                                                            })
                                                        }
                                                    />
                                                </InspectorSection>
                                            </div>
                                        )}
                                    </Show>
                                    <div class={hintCardStyles}>
                                        <Text as="p" textStyle="labelMedium">
                                            Tip
                                        </Text>
                                        <Text as="p" textStyle="bodySmall">
                                            Click any field or section on the
                                            canvas to edit its properties,
                                            layout span, and visibility rules.
                                            Drag components from the left
                                            palette directly into position.
                                        </Text>
                                    </div>
                                </>
                            }
                        >
                            {(info) => {
                                const currentPath = () => props.activePath!;
                                return (
                                    <>
                                        <div class={nodeHeaderStyles}>
                                            <div class={nodeTitleGroupStyles}>
                                                <Text
                                                    as="h2"
                                                    textStyle="titleSmall"
                                                >
                                                    {info().node.id}
                                                </Text>
                                                <span class={breadcrumbStyles}>
                                                    {currentPath().join(" / ")}{" "}
                                                    · {info().node.kind}
                                                </span>
                                            </div>
                                            <div class={headerActionsStyles}>
                                                <ActionTooltip text="Duplicate node">
                                                    <IconButton
                                                        type="button"
                                                        size="small"
                                                        aria-label="Duplicate selected node"
                                                        icon={
                                                            <LucideIcon
                                                                icon={Copy}
                                                                size={15}
                                                            />
                                                        }
                                                        onClick={() =>
                                                            props.onDuplicateNode(
                                                                currentPath(),
                                                            )
                                                        }
                                                    />
                                                </ActionTooltip>
                                                <ActionTooltip text="Delete node">
                                                    <IconButton
                                                        type="button"
                                                        size="small"
                                                        color="error"
                                                        aria-label="Delete selected node"
                                                        icon={
                                                            <LucideIcon
                                                                icon={Trash2}
                                                                size={15}
                                                            />
                                                        }
                                                        onClick={() =>
                                                            props.onDeleteNode(
                                                                currentPath(),
                                                            )
                                                        }
                                                    />
                                                </ActionTooltip>
                                                <ActionTooltip text="Back to form settings">
                                                    <IconButton
                                                        type="button"
                                                        size="small"
                                                        aria-label="Deselect node"
                                                        icon={
                                                            <LucideIcon
                                                                icon={X}
                                                                size={15}
                                                            />
                                                        }
                                                        onClick={() =>
                                                            props.onClearSelection()
                                                        }
                                                    />
                                                </ActionTooltip>
                                            </div>
                                        </div>
                                        <Separator />
                                        <Switch>
                                            <Match
                                                when={
                                                    info().node.kind === "field"
                                                }
                                            >
                                                <FieldInspector
                                                    node={info().node}
                                                    idError={selectedIdError()}
                                                    containerTracks={selectedContainerTracks()}
                                                    onUpdate={(next) =>
                                                        props.onUpdateNode(
                                                            currentPath(),
                                                            next,
                                                        )
                                                    }
                                                />
                                            </Match>
                                            <Match
                                                when={
                                                    info().node.kind === "group"
                                                }
                                            >
                                                <GroupInspector
                                                    node={info().node}
                                                    idError={selectedIdError()}
                                                    containerTracks={selectedContainerTracks()}
                                                    onTracksChange={() =>
                                                        props.onTracksChange?.(
                                                            currentPath(),
                                                        )
                                                    }
                                                    onTracksHoldChange={(
                                                        holding,
                                                    ) =>
                                                        props.onTracksHoldChange?.(
                                                            holding
                                                                ? currentPath()
                                                                : null,
                                                        )
                                                    }
                                                    onUpdate={(next) =>
                                                        props.onUpdateNode(
                                                            currentPath(),
                                                            next,
                                                        )
                                                    }
                                                />
                                            </Match>
                                            <Match
                                                when={
                                                    info().node.kind ===
                                                    "content"
                                                }
                                            >
                                                <ContentInspector
                                                    node={info().node}
                                                    idError={selectedIdError()}
                                                    containerTracks={selectedContainerTracks()}
                                                    onUpdate={(next) =>
                                                        props.onUpdateNode(
                                                            currentPath(),
                                                            next,
                                                        )
                                                    }
                                                />
                                            </Match>
                                            <Match
                                                when={
                                                    info().node.kind === "array"
                                                }
                                            >
                                                <ArrayInspector
                                                    node={info().node}
                                                    idError={selectedIdError()}
                                                    containerTracks={selectedContainerTracks()}
                                                    onTracksChange={() =>
                                                        props.onTracksChange?.(
                                                            currentPath(),
                                                        )
                                                    }
                                                    onTracksHoldChange={(
                                                        holding,
                                                    ) =>
                                                        props.onTracksHoldChange?.(
                                                            holding
                                                                ? currentPath()
                                                                : null,
                                                        )
                                                    }
                                                    onUpdate={(next) =>
                                                        props.onUpdateNode(
                                                            currentPath(),
                                                            next,
                                                        )
                                                    }
                                                />
                                            </Match>
                                        </Switch>
                                    </>
                                );
                            }}
                        </Show>
                    </div>
                </Match>

                <Match when={props.tab === "json"}>
                    <div class={tabScrollStyles}>
                        <SchemaEditor
                            presetId={props.presetId}
                            schemaText={props.schemaText}
                            validation={props.validation}
                            onChangeSchemaText={props.onChangeSchemaText}
                            onFormat={props.onFormatSchema}
                            onReset={props.onResetSchema}
                        />
                    </div>
                </Match>
            </Switch>
        </aside>
    );
}
