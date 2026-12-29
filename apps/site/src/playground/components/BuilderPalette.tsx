import { css, cva } from "$css";
import type { Node } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Tabs } from "@pureform/solid-web/tabs";
import { Text } from "@pureform/solid-web/text";
import {
    Calendar,
    CheckSquare,
    Copy,
    Folder,
    GripVertical,
    Hash,
    type IconNode,
    Layers,
    List,
    MessageSquare,
    Repeat,
    ToggleLeft,
    Trash2,
    Type,
} from "lucide";
import {
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import type { BuilderAddKind } from "../builderModel";
import { ActionTooltip } from "./ActionTooltip";
import {
    PALETTE_DRAG_MIME,
    pathsEqual,
    type PreviewDragState,
} from "./PreviewLinkContext";

interface PaletteItemDef {
    readonly kind: BuilderAddKind;
    readonly label: string;
    readonly hint: string;
    readonly icon: IconNode;
}

const FIELD_PALETTE: readonly PaletteItemDef[] = [
    { kind: "text", label: "Text", hint: "Single or multi-line", icon: Type },
    { kind: "number", label: "Number", hint: "Numeric input", icon: Hash },
    {
        kind: "boolean",
        label: "Boolean",
        hint: "Switch or checkbox",
        icon: ToggleLeft,
    },
    {
        kind: "date-time",
        label: "Date / Time",
        hint: "Date or timestamp",
        icon: Calendar,
    },
    { kind: "choice", label: "Choice", hint: "Single select", icon: List },
    {
        kind: "multi-choice",
        label: "Multi-choice",
        hint: "Checkboxes",
        icon: CheckSquare,
    },
];

const STRUCTURE_PALETTE: readonly PaletteItemDef[] = [
    {
        kind: "group",
        label: "Section",
        hint: "Group fields together",
        icon: Folder,
    },
    {
        kind: "step",
        label: "Wizard Step",
        hint: "Multi-step group",
        icon: Layers,
    },
    {
        kind: "array",
        label: "Repeatable Array",
        hint: "Dynamic list of items",
        icon: Repeat,
    },
    {
        kind: "content",
        label: "Callout",
        hint: "Static banner or note",
        icon: MessageSquare,
    },
];

const railStyles = css({
    width: { base: "100%", lg: "16.5rem" },
    flexShrink: 0,
    borderInlineEndWidth: { base: "0", lg: "1px" },
    borderInlineEndStyle: "solid",
    borderInlineEndColor: "outlineVariant",
    borderBlockEndWidth: { base: "1px", lg: "0" },
    borderBlockEndStyle: "solid",
    borderBlockEndColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    display: "flex",
    flexDirection: "column",
    minHeight: "0",
    overflow: "hidden",
});

const scrollBodyStyles = css({
    flex: "1 1 0",
    overflowY: "auto",
    padding: "0.75rem",
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    minHeight: "0",
});

const groupBlockStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.45rem",
});

const groupTitleStyles = css({
    color: "onSurfaceVariant",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    paddingInline: "0.15rem",
});

const paletteGridStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
});

const paletteTileStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.55rem",
    padding: "0.5rem 0.6rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surface",
    color: "onSurface",
    cursor: "grab",
    textAlign: "start",
    userSelect: "none",
    transition:
        "border-color 140ms ease, background-color 140ms ease, transform 120ms ease",
    _hover: {
        borderColor: "primary",
        backgroundColor: "surfaceContainerLow",
    },
    _active: {
        cursor: "grabbing",
        transform: "scale(0.985)",
    },
});

const tileIconBoxStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1.75rem",
    height: "1.75rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerHigh",
    color: "primary",
    flexShrink: 0,
});

const tileTextStyles = css({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1 1 auto",
});

const tileHintStyles = css({
    color: "onSurfaceVariant",
    fontSize: "0.72rem",
    lineHeight: "1rem",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

const tileGripStyles = css({
    color: "onSurfaceVariant",
    opacity: 0.6,
    flexShrink: 0,
});

const helperTextStyles = css({
    color: "onSurfaceVariant",
    paddingInline: "0.15rem",
});

const outlineListStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.2rem",
});

const outlineRowStyles = cva({
    base: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.35rem",
        paddingBlock: "0.3rem",
        paddingInline: "0.45rem",
        borderRadius: "small",
        cursor: "pointer",
        transition: "background-color 120ms ease",
        "& > [data-outline-actions]": {
            opacity: 0,
            transition: "opacity 120ms ease",
        },
        "&:hover > [data-outline-actions], &[data-selected='true'] > [data-outline-actions]":
            {
                opacity: 1,
            },
    },
    variants: {
        selected: {
            true: {
                backgroundColor: "secondaryContainer",
                color: "onSecondaryContainer",
            },
            false: {
                backgroundColor: "transparent",
                color: "onSurface",
                _hover: {
                    backgroundColor: "surfaceContainerHigh",
                },
            },
        },
    },
});

const outlineLabelStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.4rem",
    minWidth: "0",
    flex: "1 1 auto",
    overflow: "hidden",
});

const outlineTextStyles = css({
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

const outlineActionsStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.05rem",
    flexShrink: 0,
});

function nodeIcon(node: Node): IconNode {
    if (node.kind === "group") {
        return (node as { readonly step?: boolean }).step ? Layers : Folder;
    }
    if (node.kind === "array") return Repeat;
    if (node.kind === "content") return MessageSquare;
    const ft = (node as { readonly fieldType?: string }).fieldType;
    if (ft === "number") return Hash;
    if (ft === "boolean") return ToggleLeft;
    if (ft === "date-time") return Calendar;
    if (ft === "choice") return List;
    if (ft === "multi-choice") return CheckSquare;
    return Type;
}

function nodeDisplayLabel(node: Node): string {
    const raw = node as unknown as Record<string, unknown>;
    if (typeof raw["label"] === "string" && raw["label"].trim()) {
        return raw["label"];
    }
    return node.id;
}

function getChildNodes(node: Node): readonly Node[] {
    const raw = node as unknown as Record<string, unknown>;
    if (raw["kind"] === "group" && Array.isArray(raw["children"])) {
        return raw["children"] as readonly Node[];
    }
    if (
        raw["kind"] === "array" &&
        raw["item"] &&
        typeof raw["item"] === "object" &&
        Array.isArray((raw["item"] as Record<string, unknown>)["children"])
    ) {
        return (raw["item"] as Record<string, unknown>)[
            "children"
        ] as readonly Node[];
    }
    return [];
}

function countNodes(nodes: readonly Node[]): number {
    let total = 0;
    for (const node of nodes) {
        total += 1;
        total += countNodes(getChildNodes(node));
    }
    return total;
}

function OutlineBranch(props: {
    readonly nodes: readonly Node[];
    readonly parentPath: readonly string[];
    readonly depth: number;
    readonly activePath: readonly string[] | null;
    readonly onDragStateChange: (next: PreviewDragState | null) => void;
    readonly onSelectNode: (path: readonly string[]) => void;
    readonly onDuplicateNode: (path: readonly string[]) => void;
    readonly onDeleteNode: (path: readonly string[]) => void;
}): SolidElement {
    return (
        <For each={props.nodes}>
            {(node) => {
                const path = () => [...props.parentPath, node.id];
                const isSelected = () => pathsEqual(props.activePath, path());
                const children = () => getChildNodes(node);

                return (
                    <>
                        <div
                            class={outlineRowStyles({ selected: isSelected() })}
                            style={{
                                "padding-inline-start": `${0.45 + props.depth * 0.85}rem`,
                            }}
                            draggable="true"
                            data-selected={isSelected() ? "true" : undefined}
                            onClick={() => props.onSelectNode(path())}
                            onDragStart={(e) => {
                                e.stopPropagation();
                                props.onDragStateChange({
                                    kind: "node",
                                    parentPath: props.parentPath,
                                    nodeId: node.id,
                                });
                                if (e.dataTransfer) {
                                    e.dataTransfer.effectAllowed = "move";
                                    e.dataTransfer.setData(
                                        "text/plain",
                                        node.id,
                                    );
                                }
                            }}
                            onDragEnd={() => props.onDragStateChange(null)}
                        >
                            <div class={outlineLabelStyles}>
                                <LucideIcon icon={nodeIcon(node)} size={14} />
                                <Text
                                    as="span"
                                    textStyle="bodySmall"
                                    class={outlineTextStyles}
                                >
                                    {nodeDisplayLabel(node)}
                                </Text>
                            </div>
                            <div
                                class={outlineActionsStyles}
                                data-outline-actions=""
                                onClick={(e) => e.stopPropagation()}
                            >
                                <ActionTooltip text="Duplicate">
                                    <IconButton
                                        type="button"
                                        size="xsmall"
                                        variant="standard"
                                        aria-label={`Duplicate ${node.id}`}
                                        icon={
                                            <LucideIcon icon={Copy} size={12} />
                                        }
                                        onClick={() =>
                                            props.onDuplicateNode(path())
                                        }
                                    />
                                </ActionTooltip>
                                <ActionTooltip text="Delete">
                                    <IconButton
                                        type="button"
                                        size="xsmall"
                                        variant="standard"
                                        color="error"
                                        aria-label={`Delete ${node.id}`}
                                        icon={
                                            <LucideIcon
                                                icon={Trash2}
                                                size={12}
                                            />
                                        }
                                        onClick={() =>
                                            props.onDeleteNode(path())
                                        }
                                    />
                                </ActionTooltip>
                            </div>
                        </div>
                        <Show when={children().length > 0}>
                            <OutlineBranch
                                nodes={children()}
                                parentPath={path()}
                                depth={props.depth + 1}
                                activePath={props.activePath}
                                onDragStateChange={props.onDragStateChange}
                                onSelectNode={props.onSelectNode}
                                onDuplicateNode={props.onDuplicateNode}
                                onDeleteNode={props.onDeleteNode}
                            />
                        </Show>
                    </>
                );
            }}
        </For>
    );
}

export interface BuilderPaletteProps {
    readonly nodes: readonly Node[];
    readonly activePath: readonly string[] | null;
    readonly onAddKind: (kind: BuilderAddKind) => void;
    readonly onDragStateChange: (next: PreviewDragState | null) => void;
    readonly onSelectNode: (path: readonly string[]) => void;
    readonly onDuplicateNode: (path: readonly string[]) => void;
    readonly onDeleteNode: (path: readonly string[]) => void;
}

export function BuilderPalette(props: BuilderPaletteProps): SolidElement {
    const [tab, setTab] = createSignal("components");
    const nodeCount = createMemo(() => countNodes(props.nodes));

    const renderTile = (item: PaletteItemDef) => (
        <button
            type="button"
            class={paletteTileStyles}
            draggable="true"
            onClick={() => props.onAddKind(item.kind)}
            onDragStart={(e) => {
                props.onDragStateChange({
                    kind: "palette",
                    addKind: item.kind,
                });
                if (e.dataTransfer) {
                    e.dataTransfer.effectAllowed = "copy";
                    e.dataTransfer.setData(PALETTE_DRAG_MIME, item.kind);
                    e.dataTransfer.setData("text/plain", item.label);
                }
            }}
            onDragEnd={() => props.onDragStateChange(null)}
        >
            <span class={tileIconBoxStyles}>
                <LucideIcon icon={item.icon} size={15} />
            </span>
            <span class={tileTextStyles}>
                <Text as="span" textStyle="labelMedium">
                    {item.label}
                </Text>
                <span class={tileHintStyles}>{item.hint}</span>
            </span>
            <span class={tileGripStyles} aria-hidden="true">
                <LucideIcon icon={GripVertical} size={14} />
            </span>
        </button>
    );

    return (
        <aside class={railStyles} aria-label="Components and structure">
            <Tabs.Root
                value={tab()}
                onValueChange={(d) => {
                    if (d.value) setTab(d.value);
                }}
            >
                <Tabs.List aria-label="Left panel view">
                    <Tabs.Tab value="components" controls>
                        <Tabs.Label>Components</Tabs.Label>
                        <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab value="outline" controls>
                        <Tabs.Label>Outline ({nodeCount()})</Tabs.Label>
                        <Tabs.Indicator />
                    </Tabs.Tab>
                </Tabs.List>
            </Tabs.Root>

            <Show when={tab() === "components"}>
                <div class={scrollBodyStyles}>
                    <Text as="p" textStyle="bodySmall" class={helperTextStyles}>
                        Drag onto the canvas into any position, or click to add.
                    </Text>

                    <div class={groupBlockStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={groupTitleStyles}
                        >
                            Fields
                        </Text>
                        <div class={paletteGridStyles}>
                            <For each={FIELD_PALETTE}>{renderTile}</For>
                        </div>
                    </div>

                    <div class={groupBlockStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={groupTitleStyles}
                        >
                            Layout &amp; Structure
                        </Text>
                        <div class={paletteGridStyles}>
                            <For each={STRUCTURE_PALETTE}>{renderTile}</For>
                        </div>
                    </div>
                </div>
            </Show>

            <Show when={tab() === "outline"}>
                <div class={scrollBodyStyles}>
                    <Show
                        when={props.nodes.length > 0}
                        fallback={
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={helperTextStyles}
                            >
                                No nodes yet. Drag a component onto the canvas
                                to begin.
                            </Text>
                        }
                    >
                        <div class={outlineListStyles}>
                            <OutlineBranch
                                nodes={props.nodes}
                                parentPath={[]}
                                depth={0}
                                activePath={props.activePath}
                                onDragStateChange={props.onDragStateChange}
                                onSelectNode={props.onSelectNode}
                                onDuplicateNode={props.onDuplicateNode}
                                onDeleteNode={props.onDeleteNode}
                            />
                        </div>
                    </Show>
                </div>
            </Show>
        </aside>
    );
}
