import { css, cva } from "$css";
import {
    buildOutlineTree,
    countBuilderNodes,
    isDescendantOrSelfPath,
    type OutlineTreeNode,
} from "@formgraph/builder-core";
import type { Node } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Menu } from "@pureform/solid-web/menu";
import { Tabs } from "@pureform/solid-web/tabs";
import { Text } from "@pureform/solid-web/text";
import { Tree } from "@pureform/solid-web/tree";
import {
    AlertTriangle,
    ArrowDown,
    ArrowDownToLine,
    ArrowUp,
    ArrowUpFromLine,
    Calendar,
    CheckSquare,
    ChevronsDownUp,
    ChevronsUpDown,
    CircleAlert,
    Copy,
    CornerUpLeft,
    EllipsisVertical,
    Folder,
    GripVertical,
    Hash,
    type IconNode,
    Info,
    Layers,
    List,
    MessageSquare,
    Plus,
    Repeat,
    ToggleLeft,
    Trash2,
    Type,
} from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import { isWizardStepNode, type BuilderAddKind } from "../builderModel";
import type { NodeNoticeSummary } from "../notices";
import { ActionTooltip } from "./ActionTooltip";
import { arraysShallowEqual } from "./InspectorSection";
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
                width: "100%",
                height: "100%",
                flex: "1 1 0",
                backgroundColor: "surfaceContainerLowest",
            },
            sheet: {
                width: "100%",
                flex: "1 1 0",
                backgroundColor: "transparent",
                "& [data-outline-actions]": {
                    opacity: 1,
                },
            },
        },
    },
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

const paletteGridStyles = cva({
    base: {
        gap: "0.35rem",
    },
    variants: {
        surface: {
            rail: {
                display: "flex",
                flexDirection: "column",
            },
            sheet: {
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: "0.5rem",
            },
        },
    },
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
    gap: "0.15rem",
});

const outlineHeaderBarStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.35rem",
    paddingInline: "0.15rem",
});

const outlineRowStyles = cva({
    base: {
        position: "relative",
        cursor: "grab",
        userSelect: "none",
        "& [data-outline-actions]": {
            opacity: 0,
            transition: "opacity 120ms ease",
        },
        "&:hover [data-outline-actions], &:focus-within [data-outline-actions], &[data-selected='true'] [data-outline-actions], &[data-has-notice='true'] [data-outline-actions]":
            {
                opacity: 1,
            },
        _active: {
            cursor: "grabbing",
        },
    },
    variants: {
        dropZone: {
            none: {},
            into: {
                outlineWidth: "1.5px",
                outlineStyle: "dashed",
                outlineColor: "primary",
                backgroundColor:
                    "color-mix(in srgb, var(--colors-primary) 10%, transparent)",
            },
        },
        notice: {
            none: {},
            error: {
                outlineWidth: "1.5px",
                outlineStyle: "solid",
                outlineColor: "error",
                outlineOffset: "-1.5px",
            },
            warning: {
                outlineWidth: "1.5px",
                outlineStyle: "solid",
                outlineColor: "warning",
                outlineOffset: "-1.5px",
            },
        },
        dragging: {
            true: {
                opacity: 0.4,
            },
            false: {},
        },
    },
});

const outlineTreeContentStyles = css({
    minWidth: "0",
    flex: "1 1 auto",
    overflow: "hidden",
});

const outlineIndicatorStyles = css({
    cursor: "pointer",
    borderRadius: "small",
    padding: "0.1rem",
    _hover: {
        backgroundColor:
            "color-mix(in srgb, var(--colors-on-surface) 8%, transparent)",
    },
});

const outlineGroupStyles = css({
    position: "relative",
    _before: {
        content: '""',
        position: "absolute",
        insetBlock: "0.15rem",
        insetInlineStart: "0.7rem",
        width: "1px",
        backgroundColor: "outlineVariant",
        pointerEvents: "none",
    },
});

const outlineDropLineStyles = cva({
    base: {
        position: "absolute",
        insetInlineStart: "0.2rem",
        insetInlineEnd: "0.2rem",
        height: "2px",
        borderRadius: "full",
        backgroundColor: "primary",
        pointerEvents: "none",
        zIndex: 4,
    },
    variants: {
        edge: {
            before: {
                top: "-1px",
            },
            after: {
                bottom: "-1px",
            },
        },
    },
});

const outlineExpandIconStackStyles = css({
    display: "inline-grid",
    placeItems: "center",
    width: "14px",
    height: "14px",
});

const outlineExpandIconLayerStyles = cva({
    base: {
        gridArea: "1 / 1",
        display: "inline-flex",
        transition:
            "opacity 180ms cubic-bezier(0.2, 0, 0, 1), transform 180ms cubic-bezier(0.2, 0, 0, 1)",
        "@media (prefers-reduced-motion: reduce)": {
            transitionDuration: "0ms",
        },
    },
    variants: {
        visible: {
            true: {
                opacity: 1,
                transform: "scale(1)",
            },
            false: {
                opacity: 0,
                transform: "scale(0.6)",
            },
        },
    },
});

const outlineCountBadgeStyles = css({
    paddingInline: "0.35rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
    textStyle: "labelSmall",
    fontSize: "0.68rem",
    lineHeight: "1.1rem",
    flexShrink: 0,
});

const menuIconMoveStyles = css({
    color: "secondary",
});

const menuIconAddStyles = css({
    color: "primary",
});

const menuIconDuplicateStyles = css({
    color: "tertiary",
});

const menuIconDeleteStyles = css({
    color: "error",
});

const outlineRootDropZoneStyles = cva({
    base: {
        marginBlockStart: "0.25rem",
        padding: "0.45rem 0.6rem",
        borderRadius: "small",
        borderWidth: "1.5px",
        borderStyle: "dashed",
        textAlign: "center",
        textStyle: "labelSmall",
        transition:
            "border-color 140ms ease, background-color 140ms ease, color 140ms ease",
    },
    variants: {
        over: {
            true: {
                borderColor: "primary",
                backgroundColor:
                    "color-mix(in srgb, var(--colors-primary) 12%, transparent)",
                color: "primary",
            },
            false: {
                borderColor: "outlineVariant",
                backgroundColor: "transparent",
                color: "onSurfaceVariant",
            },
        },
    },
});

const outlineMenuContentStyles = css({
    maxHeight: "min(24rem, 70dvh)",
    overflowY: "auto",
});

const dangerMenuItemStyles = css({
    color: "error",
});

const outlineTextSlotStyles = css({
    display: "flex",
    alignItems: "center",
    minWidth: "0",
    flex: "1 1 auto",
    overflow: "hidden",
});

const outlineTextStyles = cva({
    base: {
        display: "block",
        minWidth: "0",
        maxWidth: "100%",
        overflow: "hidden",
        whiteSpace: "nowrap",
    },
    variants: {
        faded: {
            true: {
                maskImage:
                    "linear-gradient(to right, black calc(100% - 1.35rem), transparent)",
                WebkitMaskImage:
                    "linear-gradient(to right, black calc(100% - 1.35rem), transparent)",
            },
            false: {},
        },
    },
});

const outlineActionsStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.05rem",
    flexShrink: 0,
});

const outlineNoticeIconStyles = cva({
    base: {},
    variants: {
        severity: {
            error: {
                color: "error",
            },
            warning: {
                color: "warning",
            },
            info: {
                color: "info",
            },
        },
    },
});

function nodeIcon(node: Node): IconNode {
    if (node.kind === "group") {
        return isWizardStepNode(node) ? Layers : Folder;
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

function isContainerNode(node: Node): boolean {
    return node.kind === "group" || node.kind === "array";
}

type OutlineDropZone = "before" | "after" | "into" | null;

function makeAddSubmenuItems(prefix: "above" | "below" | "inside") {
    return [
        {
            kind: "group" as const,
            id: `add-${prefix}-fields`,
            label: "Fields",
            items: FIELD_PALETTE.map((item) => ({
                value: `add:${prefix}:${item.kind}`,
                label: item.label,
                leadingIcon: (
                    <span class={menuIconAddStyles}>
                        <LucideIcon icon={item.icon} size={14} />
                    </span>
                ),
            })),
        },
        {
            kind: "group" as const,
            id: `add-${prefix}-structure`,
            label: "Structure",
            items: STRUCTURE_PALETTE.map((item) => ({
                value: `add:${prefix}:${item.kind}`,
                label: item.label,
                leadingIcon: (
                    <span class={menuIconDuplicateStyles}>
                        <LucideIcon icon={item.icon} size={14} />
                    </span>
                ),
            })),
        },
    ];
}

function OutlineTruncatedLabel(props: { readonly text: string }): SolidElement {
    const [overflowed, setOverflowed] = createSignal(false);
    let textEl: HTMLSpanElement | undefined;

    const measure = () => {
        if (!textEl) return;
        setOverflowed(textEl.scrollWidth > textEl.clientWidth + 1);
    };

    createEffect(
        () => props.text,
        () => {
            if (typeof requestAnimationFrame === "function") {
                const raf = requestAnimationFrame(measure);
                return () => cancelAnimationFrame(raf);
            }
            measure();
        },
    );

    createEffect(
        () => undefined,
        () => {
            if (!textEl || typeof ResizeObserver === "undefined") return;
            measure();
            const ro = new ResizeObserver(measure);
            ro.observe(textEl);
            return () => ro.disconnect();
        },
    );

    return (
        <div class={outlineTextSlotStyles}>
            <ActionTooltip text={props.text} disabled={!overflowed()}>
                <span
                    ref={(el) => {
                        textEl = el;
                        measure();
                    }}
                    class={outlineTextStyles({ faded: overflowed() })}
                >
                    <Text as="span" textStyle="bodySmall">
                        {props.text}
                    </Text>
                </span>
            </ActionTooltip>
        </div>
    );
}

function OutlineRowMenuOpen(props: {
    readonly nodeId: string;
    readonly isContainer: boolean;
    readonly canUnparent: boolean;
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
    readonly onMoveUp: () => void;
    readonly onMoveDown: () => void;
    readonly onUnparent: () => void;
    readonly onAddAbove: (kind: BuilderAddKind) => void;
    readonly onAddBelow: (kind: BuilderAddKind) => void;
    readonly onAddInside: (kind: BuilderAddKind) => void;
    readonly onDuplicate: () => void;
    readonly onDelete: () => void;
}): SolidElement {
    const menuItems = createMemo(() => [
        {
            value: "sub:above",
            label: "Add node above",
            leadingIcon: (
                <span class={menuIconAddStyles}>
                    <LucideIcon icon={ArrowUpFromLine} size={14} />
                </span>
            ),
            items: makeAddSubmenuItems("above"),
        },
        {
            value: "sub:below",
            label: "Add node below",
            leadingIcon: (
                <span class={menuIconAddStyles}>
                    <LucideIcon icon={ArrowDownToLine} size={14} />
                </span>
            ),
            items: makeAddSubmenuItems("below"),
        },
        ...(props.isContainer
            ? [
                  {
                      value: "sub:inside",
                      label: "Add node inside",
                      leadingIcon: (
                          <span class={menuIconAddStyles}>
                              <LucideIcon icon={Plus} size={14} />
                          </span>
                      ),
                      items: makeAddSubmenuItems("inside"),
                  },
              ]
            : []),
        {
            value: "move-up",
            label: "Move up",
            disabled: !props.canMoveUp,
            leadingIcon: (
                <span class={menuIconMoveStyles}>
                    <LucideIcon icon={ArrowUp} size={14} />
                </span>
            ),
        },
        {
            value: "move-down",
            label: "Move down",
            disabled: !props.canMoveDown,
            leadingIcon: (
                <span class={menuIconMoveStyles}>
                    <LucideIcon icon={ArrowDown} size={14} />
                </span>
            ),
        },
        ...(props.canUnparent
            ? [
                  {
                      value: "unparent",
                      label: "Move out of group",
                      leadingIcon: (
                          <span class={menuIconMoveStyles}>
                              <LucideIcon icon={CornerUpLeft} size={14} />
                          </span>
                      ),
                  },
              ]
            : []),
        {
            value: "duplicate",
            label: "Duplicate",
            leadingIcon: (
                <span class={menuIconDuplicateStyles}>
                    <LucideIcon icon={Copy} size={14} />
                </span>
            ),
        },
        {
            value: "delete",
            label: <span class={dangerMenuItemStyles}>Delete</span>,
            valueText: "Delete",
            leadingIcon: (
                <span class={menuIconDeleteStyles}>
                    <LucideIcon icon={Trash2} size={14} />
                </span>
            ),
        },
    ]);

    return (
        <Menu
            defaultOpen
            submenu="drill"
            positioning={{
                strategy: "fixed",
                placement: "bottom-end",
                flip: true,
            }}
            trigger=" "
            items={menuItems()}
            class={{ content: outlineMenuContentStyles }}
            slotProps={{
                trigger: {
                    as: (triggerProps: Record<string, unknown>) => (
                        <IconButton
                            {...triggerProps}
                            type="button"
                            size="xsmall"
                            variant="standard"
                            aria-label={`Actions for ${props.nodeId}`}
                            icon={
                                <LucideIcon icon={EllipsisVertical} size={13} />
                            }
                        />
                    ),
                },
            }}
            onSelect={(details) => {
                const val = details.value;
                if (val.startsWith("add:above:")) {
                    props.onAddAbove(val.slice(10) as BuilderAddKind);
                } else if (val.startsWith("add:below:")) {
                    props.onAddBelow(val.slice(10) as BuilderAddKind);
                } else if (val.startsWith("add:inside:")) {
                    props.onAddInside(val.slice(11) as BuilderAddKind);
                } else if (val === "move-up") {
                    props.onMoveUp();
                } else if (val === "move-down") {
                    props.onMoveDown();
                } else if (val === "unparent") {
                    props.onUnparent();
                } else if (val === "duplicate") {
                    props.onDuplicate();
                } else if (val === "delete") {
                    props.onDelete();
                }
            }}
        />
    );
}

function OutlineRowMenu(props: {
    readonly nodeId: string;
    readonly isContainer: boolean;
    readonly canUnparent: boolean;
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
    readonly onMoveUp: () => void;
    readonly onMoveDown: () => void;
    readonly onUnparent: () => void;
    readonly onAddAbove: (kind: BuilderAddKind) => void;
    readonly onAddBelow: (kind: BuilderAddKind) => void;
    readonly onAddInside: (kind: BuilderAddKind) => void;
    readonly onDuplicate: () => void;
    readonly onDelete: () => void;
}): SolidElement {
    const [mounted, setMounted] = createSignal(false);

    return (
        <Show
            when={mounted()}
            fallback={
                <ActionTooltip text="Node actions">
                    <IconButton
                        type="button"
                        size="xsmall"
                        variant="standard"
                        aria-label={`Actions for ${props.nodeId}`}
                        icon={<LucideIcon icon={EllipsisVertical} size={13} />}
                        onClick={() => setMounted(true)}
                    />
                </ActionTooltip>
            }
        >
            {(_open) => <OutlineRowMenuOpen {...props} />}
        </Show>
    );
}

function OutlineBranch(props: {
    readonly items: readonly OutlineTreeNode[];
    readonly parentIndexPath: readonly number[];
    readonly activePath: readonly string[] | null;
    readonly collapsedKeys: () => ReadonlySet<string>;
    readonly onToggleCollapse: (key: string) => void;
    readonly onExpandKey: (key: string) => void;
    readonly dragging: () => PreviewDragState | null;
    readonly onDragStateChange: (next: PreviewDragState | null) => void;
    readonly onDropOnNode: (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: "before" | "after",
        payload: PreviewDragState,
    ) => void;
    readonly onDropOnContainer: (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
    ) => void;
    readonly onReorderNode: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onAddKindInto: (
        parentPath: readonly string[],
        kind: BuilderAddKind,
    ) => void;
    readonly onSelectNode: (path: readonly string[]) => void;
    readonly onDuplicateNode: (path: readonly string[]) => void;
    readonly onDeleteNode: (path: readonly string[]) => void;
    readonly nodeNotices?: ReadonlyMap<string, NodeNoticeSummary>;
    readonly onOpenNodeNotices?: (nodePathKey: string) => void;
}): SolidElement {
    return (
        <For each={props.items} keyed={(entry) => entry.value}>
            {(entry, index) => {
                const node = () => entry().node;
                const path = () => entry().path;
                const parentPath = () => entry().parentPath;
                const pathKey = () => entry().value;
                const indexPath = createMemo(() => [
                    ...props.parentIndexPath,
                    index(),
                ]);
                const isSelected = createMemo(() =>
                    pathsEqual(props.activePath, path()),
                );
                const container = createMemo(() => isContainerNode(node()));
                const childItems = () => entry().children;
                const hasBranch = () =>
                    Boolean(childItems() && childItems()!.length > 0);
                const displayLabel = () => entry().label;
                const isCollapsed = createMemo(() =>
                    props.collapsedKeys().has(pathKey()),
                );
                const noticeSummary = createMemo(() =>
                    props.nodeNotices?.get(pathKey()),
                );
                const [dropZone, setDropZone] =
                    createSignal<OutlineDropZone>(null);
                let rowEl: HTMLElement | undefined;

                const isDraggingSelf = createMemo(() => {
                    const d = props.dragging();
                    return Boolean(
                        d &&
                        d.kind === "node" &&
                        d.nodeId === node().id &&
                        pathsEqual(d.parentPath, parentPath()),
                    );
                });

                const canAcceptDrop = (
                    payload: PreviewDragState | null,
                ): boolean => {
                    if (!payload) return false;
                    if (payload.kind === "palette") return true;
                    if (
                        payload.nodeId === node().id &&
                        pathsEqual(payload.parentPath, parentPath())
                    ) {
                        return false;
                    }
                    const draggedPath = [...payload.parentPath, payload.nodeId];
                    return !isDescendantOrSelfPath(path(), draggedPath);
                };

                const computeZone = (e: DragEvent): OutlineDropZone => {
                    if (!rowEl) return "after";
                    const rect = rowEl.getBoundingClientRect();
                    const ratio =
                        rect.height > 0
                            ? (e.clientY - rect.top) / rect.height
                            : 0.5;
                    if (container()) {
                        if (ratio < 0.28) return "before";
                        if (ratio > 0.72) return "after";
                        return "into";
                    }
                    return ratio < 0.5 ? "before" : "after";
                };

                const readPayload = (
                    dt: DataTransfer | null,
                ): PreviewDragState | null => {
                    const active = props.dragging();
                    if (active) return active;
                    const raw = dt?.getData(PALETTE_DRAG_MIME);
                    return raw
                        ? { kind: "palette", addKind: raw as BuilderAddKind }
                        : null;
                };

                const rowClass = () =>
                    outlineRowStyles({
                        dropZone: dropZone() === "into" ? "into" : "none",
                        notice:
                            dropZone() === "into"
                                ? "none"
                                : noticeSummary()?.highestSeverity === "error"
                                  ? "error"
                                  : noticeSummary()?.highestSeverity ===
                                      "warning"
                                    ? "warning"
                                    : "none",
                        dragging: isDraggingSelf(),
                    });

                const dragHandlers = {
                    draggable: "true" as const,
                    onDragStart: (e: DragEvent) => {
                        e.stopPropagation();
                        props.onDragStateChange({
                            kind: "node",
                            parentPath: parentPath(),
                            nodeId: node().id,
                        });
                        if (e.dataTransfer) {
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", node().id);
                        }
                    },
                    onDragEnd: () => {
                        setDropZone(null);
                        props.onDragStateChange(null);
                    },
                    onDragOver: (e: DragEvent) => {
                        const payload = readPayload(e.dataTransfer);
                        if (!canAcceptDrop(payload)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.dataTransfer) {
                            e.dataTransfer.dropEffect =
                                payload?.kind === "palette" ? "copy" : "move";
                        }
                        setDropZone(computeZone(e));
                    },
                    onDragLeave: (e: DragEvent) => {
                        if (
                            rowEl &&
                            e.relatedTarget instanceof Node &&
                            rowEl.contains(e.relatedTarget)
                        ) {
                            return;
                        }
                        setDropZone(null);
                    },
                    onDrop: (e: DragEvent) => {
                        const payload = readPayload(e.dataTransfer);
                        const zone = dropZone();
                        setDropZone(null);
                        props.onDragStateChange(null);
                        if (!payload || !zone || !canAcceptDrop(payload)) {
                            return;
                        }
                        e.preventDefault();
                        e.stopPropagation();
                        if (zone === "into") {
                            props.onExpandKey(pathKey());
                            props.onDropOnContainer(path(), payload);
                        } else {
                            props.onDropOnNode(
                                parentPath(),
                                node().id,
                                zone,
                                payload,
                            );
                        }
                    },
                };

                const renderRowBody = () => (
                    <>
                        <Show
                            when={
                                dropZone() === "before" ||
                                dropZone() === "after"
                            }
                        >
                            <div
                                class={outlineDropLineStyles({
                                    edge:
                                        dropZone() === "before"
                                            ? "before"
                                            : "after",
                                })}
                                aria-hidden="true"
                            />
                        </Show>
                        <Tree.Leading>
                            <LucideIcon icon={nodeIcon(node())} size={14} />
                        </Tree.Leading>
                        <Tree.Content class={outlineTreeContentStyles}>
                            <Tree.Text>
                                <OutlineTruncatedLabel text={displayLabel()} />
                            </Tree.Text>
                        </Tree.Content>
                        <Tree.Trailing
                            onClick={(e: MouseEvent) => e.stopPropagation()}
                            onPointerDown={(e: PointerEvent) =>
                                e.stopPropagation()
                            }
                        >
                            <div
                                class={outlineActionsStyles}
                                data-outline-actions=""
                            >
                                <Show
                                    when={
                                        hasBranch() &&
                                        isCollapsed() &&
                                        childItems()!.length > 0
                                    }
                                >
                                    <span class={outlineCountBadgeStyles}>
                                        {childItems()!.length}
                                    </span>
                                </Show>
                                <Show when={noticeSummary()}>
                                    {(summary) => (
                                        <ActionTooltip
                                            text={`${summary().count} schema notice${summary().count === 1 ? "" : "s"} — click to view`}
                                        >
                                            <IconButton
                                                type="button"
                                                size="xsmall"
                                                variant="standard"
                                                color={
                                                    summary()
                                                        .highestSeverity ===
                                                    "error"
                                                        ? "error"
                                                        : undefined
                                                }
                                                class={{
                                                    icon: outlineNoticeIconStyles(
                                                        {
                                                            severity:
                                                                summary()
                                                                    .highestSeverity,
                                                        },
                                                    ),
                                                }}
                                                aria-label={`View ${summary().count} notice${summary().count === 1 ? "" : "s"} for ${displayLabel()}`}
                                                icon={
                                                    <LucideIcon
                                                        icon={
                                                            summary()
                                                                .highestSeverity ===
                                                            "error"
                                                                ? CircleAlert
                                                                : summary()
                                                                        .highestSeverity ===
                                                                    "warning"
                                                                  ? AlertTriangle
                                                                  : Info
                                                        }
                                                        size={13}
                                                    />
                                                }
                                                onClick={() =>
                                                    props.onOpenNodeNotices?.(
                                                        pathKey(),
                                                    )
                                                }
                                            />
                                        </ActionTooltip>
                                    )}
                                </Show>
                                <OutlineRowMenu
                                    nodeId={node().id}
                                    isContainer={container()}
                                    canUnparent={parentPath().length > 0}
                                    canMoveUp={entry().siblingIndex > 0}
                                    canMoveDown={
                                        entry().siblingIndex <
                                        entry().siblings.length - 1
                                    }
                                    onMoveUp={() => {
                                        const prev =
                                            entry().siblings[
                                                entry().siblingIndex - 1
                                            ];
                                        if (prev) {
                                            props.onReorderNode(
                                                parentPath(),
                                                node().id,
                                                prev.id,
                                            );
                                        }
                                    }}
                                    onMoveDown={() => {
                                        const next =
                                            entry().siblings[
                                                entry().siblingIndex + 1
                                            ];
                                        if (next) {
                                            props.onReorderNode(
                                                parentPath(),
                                                node().id,
                                                next.id,
                                            );
                                        }
                                    }}
                                    onUnparent={() => {
                                        const p = parentPath();
                                        if (p.length === 0) return;
                                        const grandParentPath = p.slice(0, -1);
                                        const parentId = p[p.length - 1]!;
                                        props.onDropOnNode(
                                            grandParentPath,
                                            parentId,
                                            "after",
                                            {
                                                kind: "node",
                                                parentPath: p,
                                                nodeId: node().id,
                                            },
                                        );
                                    }}
                                    onAddAbove={(kind) => {
                                        props.onDropOnNode(
                                            parentPath(),
                                            node().id,
                                            "before",
                                            { kind: "palette", addKind: kind },
                                        );
                                    }}
                                    onAddBelow={(kind) => {
                                        props.onDropOnNode(
                                            parentPath(),
                                            node().id,
                                            "after",
                                            { kind: "palette", addKind: kind },
                                        );
                                    }}
                                    onAddInside={(kind) => {
                                        props.onExpandKey(pathKey());
                                        props.onAddKindInto(path(), kind);
                                    }}
                                    onDuplicate={() =>
                                        props.onDuplicateNode(path())
                                    }
                                    onDelete={() => props.onDeleteNode(path())}
                                />
                            </div>
                        </Tree.Trailing>
                    </>
                );

                const onRowClick = (e: MouseEvent) => {
                    const target = e.target as HTMLElement | null;
                    if (
                        target?.closest(
                            "button, [role='menuitem'], [data-part='branch-indicator']",
                        )
                    ) {
                        return;
                    }
                    if (isSelected()) {
                        props.onSelectNode(path());
                    }
                };

                return (
                    <Show
                        when={hasBranch()}
                        fallback={
                            <Tree.Item
                                ref={(el: HTMLElement) => {
                                    rowEl = el;
                                }}
                                node={entry()}
                                indexPath={indexPath()}
                                class={rowClass()}
                                data-selected={
                                    isSelected() ? "true" : undefined
                                }
                                data-has-notice={
                                    noticeSummary() ? "true" : undefined
                                }
                                onClick={onRowClick}
                                {...dragHandlers}
                            >
                                {renderRowBody()}
                            </Tree.Item>
                        }
                    >
                        <Tree.Branch node={entry()} indexPath={indexPath()}>
                            <Tree.BranchControl
                                ref={(el: HTMLElement) => {
                                    rowEl = el;
                                }}
                                class={rowClass()}
                                data-selected={
                                    isSelected() ? "true" : undefined
                                }
                                data-has-notice={
                                    noticeSummary() ? "true" : undefined
                                }
                                onClick={onRowClick}
                                {...dragHandlers}
                            >
                                {renderRowBody()}
                                <Tree.Indicator
                                    class={outlineIndicatorStyles}
                                    onClick={(e: MouseEvent) => {
                                        e.stopPropagation();
                                        props.onToggleCollapse(pathKey());
                                    }}
                                />
                            </Tree.BranchControl>
                            <Tree.Group class={outlineGroupStyles}>
                                <OutlineBranch
                                    items={childItems()!}
                                    parentIndexPath={indexPath()}
                                    activePath={props.activePath}
                                    collapsedKeys={props.collapsedKeys}
                                    onToggleCollapse={props.onToggleCollapse}
                                    onExpandKey={props.onExpandKey}
                                    dragging={props.dragging}
                                    onDragStateChange={props.onDragStateChange}
                                    onDropOnNode={props.onDropOnNode}
                                    onDropOnContainer={props.onDropOnContainer}
                                    onReorderNode={props.onReorderNode}
                                    onAddKindInto={props.onAddKindInto}
                                    onSelectNode={props.onSelectNode}
                                    onDuplicateNode={props.onDuplicateNode}
                                    onDeleteNode={props.onDeleteNode}
                                    nodeNotices={props.nodeNotices}
                                    onOpenNodeNotices={props.onOpenNodeNotices}
                                />
                            </Tree.Group>
                        </Tree.Branch>
                    </Show>
                );
            }}
        </For>
    );
}

export type PaletteTabId = "components" | "outline";

export interface BuilderPaletteProps {
    readonly surface?: "rail" | "sheet";
    readonly hideTabs?: boolean;
    readonly tab?: PaletteTabId;
    readonly onChangeTab?: (tab: PaletteTabId) => void;
    readonly nodes: readonly Node[];
    readonly activePath: readonly string[] | null;
    readonly dragging: () => PreviewDragState | null;
    readonly onAddKind: (kind: BuilderAddKind) => void;
    readonly onAddKindInto: (
        parentPath: readonly string[],
        kind: BuilderAddKind,
    ) => void;
    readonly onDragStateChange: (next: PreviewDragState | null) => void;
    readonly onDropOnNode: (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: "before" | "after",
        payload: PreviewDragState,
    ) => void;
    readonly onDropOnContainer: (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
    ) => void;
    readonly onReorderNode: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onSelectNode: (path: readonly string[]) => void;
    readonly onDuplicateNode: (path: readonly string[]) => void;
    readonly onDeleteNode: (path: readonly string[]) => void;
    readonly onTouchDragStart?: (
        item: { readonly kind: BuilderAddKind; readonly label: string },
        clientX: number,
        clientY: number,
    ) => void;
    readonly onTouchDragMove?: (clientX: number, clientY: number) => void;
    readonly onTouchDragEnd?: (
        commit: boolean,
        clientX: number,
        clientY: number,
    ) => void;
    readonly nodeNotices?: ReadonlyMap<string, NodeNoticeSummary>;
    readonly onOpenNodeNotices?: (nodePathKey: string) => void;
}

export function BuilderPalette(props: BuilderPaletteProps): SolidElement {
    const [localTab, setLocalTab] = createSignal<PaletteTabId>("components");
    const tab = () => props.tab ?? localTab();
    const setTab = (next: PaletteTabId) => {
        if (props.onChangeTab) props.onChangeTab(next);
        else setLocalTab(next);
    };
    const [collapsedKeys, setCollapsedKeys] = createSignal<ReadonlySet<string>>(
        new Set(),
    );
    const [rootDropOver, setRootDropOver] = createSignal(false);
    const nodeCount = createMemo(() => countBuilderNodes(props.nodes));
    const outlineTree = createMemo(() => buildOutlineTree(props.nodes));
    const allContainerKeys = createMemo(() => {
        const keys: string[] = [];
        const walk = (items: readonly OutlineTreeNode[]) => {
            for (const item of items) {
                if (isContainerNode(item.node)) {
                    keys.push(item.value);
                    if (item.children && item.children.length > 0) {
                        walk(item.children);
                    }
                }
            }
        };
        walk(outlineTree().items);
        return keys;
    });
    const expandedValue = createMemo(
        () => allContainerKeys().filter((k) => !collapsedKeys().has(k)),
        { equals: arraysShallowEqual },
    );
    const selectedValue = createMemo(
        () =>
            props.activePath && props.activePath.length > 0
                ? [props.activePath.join("/")]
                : [],
        { equals: arraysShallowEqual },
    );
    const allCollapsed = createMemo(() => {
        const keys = allContainerKeys();
        if (keys.length === 0) return false;
        const collapsed = collapsedKeys();
        return keys.every((k) => collapsed.has(k));
    });

    const toggleCollapse = (key: string) => {
        setCollapsedKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const expandKey = (key: string) => {
        setCollapsedKeys((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
        });
    };

    const toggleAllContainers = () => {
        if (allCollapsed()) {
            setCollapsedKeys(new Set<string>());
        } else {
            setCollapsedKeys(new Set<string>(allContainerKeys()));
        }
    };

    let suppressNextClick = false;
    let suppressTimer: number | undefined;
    const [scrollBodyEl, setScrollBodyEl] = createSignal<HTMLDivElement | null>(
        null,
    );

    createEffect(
        () => scrollBodyEl(),
        (el) => {
            if (!el || !props.onTouchDragStart) return;
            let holdTimer: number | undefined;
            let active = false;
            let touchId: number | null = null;
            let lastX = 0;
            let lastY = 0;
            let pending: {
                kind: BuilderAddKind;
                label: string;
                startX: number;
                startY: number;
            } | null = null;

            const clearHold = () => {
                if (holdTimer !== undefined) {
                    window.clearTimeout(holdTimer);
                    holdTimer = undefined;
                }
            };

            const armSuppressClick = () => {
                suppressNextClick = true;
                if (suppressTimer !== undefined) {
                    window.clearTimeout(suppressTimer);
                    suppressTimer = undefined;
                }
            };

            const releaseSuppressClickSoon = () => {
                if (suppressTimer !== undefined) {
                    window.clearTimeout(suppressTimer);
                }
                suppressTimer = window.setTimeout(() => {
                    suppressNextClick = false;
                    suppressTimer = undefined;
                }, 400);
            };

            let prevDocUserSelect = "";
            let prevDocWebkitUserSelect = "";
            let prevDocTouchCallout = "";
            let docSelectionLocked = false;

            const lockDocSelection = () => {
                if (docSelectionLocked) return;
                docSelectionLocked = true;
                const s = document.documentElement.style;
                prevDocUserSelect = s.userSelect;
                prevDocWebkitUserSelect = s.webkitUserSelect;
                prevDocTouchCallout = s.getPropertyValue(
                    "-webkit-touch-callout",
                );
                s.userSelect = "none";
                s.webkitUserSelect = "none";
                s.setProperty("-webkit-touch-callout", "none");
                window.getSelection()?.removeAllRanges();
            };

            const unlockDocSelection = () => {
                if (!docSelectionLocked) return;
                docSelectionLocked = false;
                const s = document.documentElement.style;
                s.userSelect = prevDocUserSelect;
                s.webkitUserSelect = prevDocWebkitUserSelect;
                if (prevDocTouchCallout) {
                    s.setProperty("-webkit-touch-callout", prevDocTouchCallout);
                } else {
                    s.removeProperty("-webkit-touch-callout");
                }
            };

            const beginDrag = (
                kind: BuilderAddKind,
                label: string,
                clientX: number,
                clientY: number,
            ) => {
                if (active) return;
                clearHold();
                pending = null;
                active = true;
                lastX = clientX;
                lastY = clientY;
                lockDocSelection();
                armSuppressClick();
                props.onTouchDragStart?.({ kind, label }, clientX, clientY);
            };

            const findTouch = (list: TouchList): Touch | null => {
                if (touchId === null) return list[0] ?? null;
                for (let i = 0; i < list.length; i++) {
                    if (list[i]!.identifier === touchId) return list[i]!;
                }
                return null;
            };

            const onTouchStart = (e: TouchEvent) => {
                if (e.touches.length !== 1) {
                    if (pending) {
                        clearHold();
                        pending = null;
                        touchId = null;
                        unlockDocSelection();
                    }
                    return;
                }
                const target = e.target as HTMLElement | null;
                const tile = target?.closest(
                    "[data-palette-tile]",
                ) as HTMLElement | null;
                if (!tile) return;
                const kind = tile.getAttribute(
                    "data-palette-kind",
                ) as BuilderAddKind | null;
                const label = tile.getAttribute("data-palette-label");
                if (!kind || !label) return;
                const touch = e.touches[0]!;
                touchId = touch.identifier;
                lastX = touch.clientX;
                lastY = touch.clientY;
                if (target?.closest("[data-palette-grip]")) {
                    e.preventDefault();
                    beginDrag(kind, label, touch.clientX, touch.clientY);
                    return;
                }
                clearHold();
                lockDocSelection();
                pending = {
                    kind,
                    label,
                    startX: touch.clientX,
                    startY: touch.clientY,
                };
                holdTimer = window.setTimeout(() => {
                    if (!pending) return;
                    beginDrag(pending.kind, pending.label, lastX, lastY);
                }, 150);
            };

            const onTouchMove = (e: TouchEvent) => {
                const touch = findTouch(e.touches);
                if (!touch) return;
                lastX = touch.clientX;
                lastY = touch.clientY;
                if (active) {
                    e.preventDefault();
                    props.onTouchDragMove?.(touch.clientX, touch.clientY);
                    return;
                }
                if (
                    pending &&
                    Math.hypot(
                        touch.clientX - pending.startX,
                        touch.clientY - pending.startY,
                    ) > 8
                ) {
                    clearHold();
                    pending = null;
                    touchId = null;
                    unlockDocSelection();
                }
            };

            const endTouch = (commit: boolean, e: TouchEvent) => {
                if (touchId === null) return;
                const touch = findTouch(e.changedTouches);
                if (!touch) return;
                const x = touch.clientX;
                const y = touch.clientY;
                clearHold();
                pending = null;
                touchId = null;
                unlockDocSelection();
                if (active) {
                    active = false;
                    releaseSuppressClickSoon();
                    props.onTouchDragEnd?.(commit, x, y);
                }
            };

            const onTouchEnd = (e: TouchEvent) => endTouch(true, e);
            const onTouchCancel = (e: TouchEvent) => endTouch(false, e);
            const onContextMenu = (e: MouseEvent) => {
                if (active || pending) {
                    e.preventDefault();
                }
            };
            const onSelectStart = (e: Event) => {
                if (active || pending) {
                    e.preventDefault();
                }
            };

            el.addEventListener("touchstart", onTouchStart, { passive: false });
            el.addEventListener("touchmove", onTouchMove, { passive: false });
            el.addEventListener("touchend", onTouchEnd);
            el.addEventListener("touchcancel", onTouchCancel);
            document.addEventListener("selectstart", onSelectStart);
            window.addEventListener("contextmenu", onContextMenu);

            return () => {
                if (active) {
                    active = false;
                    releaseSuppressClickSoon();
                    props.onTouchDragEnd?.(false, lastX, lastY);
                }
                clearHold();
                pending = null;
                touchId = null;
                unlockDocSelection();
                el.removeEventListener("touchstart", onTouchStart);
                el.removeEventListener("touchmove", onTouchMove);
                el.removeEventListener("touchend", onTouchEnd);
                el.removeEventListener("touchcancel", onTouchCancel);
                document.removeEventListener("selectstart", onSelectStart);
                window.removeEventListener("contextmenu", onContextMenu);
            };
        },
    );

    const renderTile = (item: PaletteItemDef) => (
        <button
            type="button"
            class={paletteTileStyles}
            data-palette-tile=""
            data-palette-kind={item.kind}
            data-palette-label={item.label}
            draggable={props.onTouchDragStart ? undefined : "true"}
            style={
                props.onTouchDragStart
                    ? { "-webkit-touch-callout": "none" }
                    : undefined
            }
            onClick={() => {
                if (suppressNextClick) {
                    suppressNextClick = false;
                    return;
                }
                props.onAddKind(item.kind);
            }}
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
            <span
                class={tileGripStyles}
                data-palette-grip=""
                style={
                    props.onTouchDragStart
                        ? {
                              "touch-action": "none",
                              display: "inline-flex",
                              "align-items": "center",
                              "justify-content": "center",
                              width: "2.25rem",
                              height: "2.25rem",
                              "margin-inline-end": "-0.35rem",
                          }
                        : undefined
                }
                aria-hidden="true"
            >
                <LucideIcon icon={GripVertical} size={16} />
            </span>
        </button>
    );

    const surface = () => props.surface ?? "rail";

    return (
        <aside
            class={railStyles({ surface: surface() })}
            aria-label="Components and structure"
        >
            <Show when={!props.hideTabs}>
                <Tabs.Root
                    value={tab()}
                    onValueChange={(d) => {
                        if (d.value) setTab(d.value as PaletteTabId);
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
            </Show>

            <Show when={tab() === "components"}>
                <div ref={setScrollBodyEl} class={scrollBodyStyles}>
                    <Text as="p" textStyle="bodySmall" class={helperTextStyles}>
                        {surface() === "sheet"
                            ? "Tap to add, or drag the grip (or press & hold) to drop onto the form."
                            : "Drag onto the canvas into any position, or click to add."}
                    </Text>

                    <div class={groupBlockStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={groupTitleStyles}
                        >
                            Fields
                        </Text>
                        <div class={paletteGridStyles({ surface: surface() })}>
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
                        <div class={paletteGridStyles({ surface: surface() })}>
                            <For each={STRUCTURE_PALETTE}>{renderTile}</For>
                        </div>
                    </div>
                </div>
            </Show>

            <Show when={tab() === "outline"}>
                <div class={scrollBodyStyles}>
                    <Show when={allContainerKeys().length > 0}>
                        <div class={outlineHeaderBarStyles}>
                            <Text
                                as="span"
                                textStyle="bodySmall"
                                class={helperTextStyles}
                            >
                                Drag to rearrange or drop into groups
                            </Text>
                            <ActionTooltip
                                text={
                                    allCollapsed()
                                        ? "Expand all groups"
                                        : "Collapse all groups"
                                }
                            >
                                <IconButton
                                    type="button"
                                    size="xsmall"
                                    variant="standard"
                                    aria-label={
                                        allCollapsed()
                                            ? "Expand all groups"
                                            : "Collapse all groups"
                                    }
                                    icon={
                                        <span
                                            class={outlineExpandIconStackStyles}
                                        >
                                            <span
                                                class={outlineExpandIconLayerStyles(
                                                    {
                                                        visible: allCollapsed(),
                                                    },
                                                )}
                                            >
                                                <LucideIcon
                                                    icon={ChevronsUpDown}
                                                    size={14}
                                                />
                                            </span>
                                            <span
                                                class={outlineExpandIconLayerStyles(
                                                    {
                                                        visible:
                                                            !allCollapsed(),
                                                    },
                                                )}
                                            >
                                                <LucideIcon
                                                    icon={ChevronsDownUp}
                                                    size={14}
                                                />
                                            </span>
                                        </span>
                                    }
                                    onClick={toggleAllContainers}
                                />
                            </ActionTooltip>
                        </div>
                    </Show>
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
                            <Tree.Root
                                items={outlineTree().items}
                                density="-3"
                                selectedColor="secondary"
                                expandOnClick={false}
                                expandedValue={expandedValue()}
                                onExpandedValueChange={(d) => {
                                    const expandedSet = new Set(
                                        d.expandedValue,
                                    );
                                    setCollapsedKeys(
                                        new Set(
                                            allContainerKeys().filter(
                                                (k) => !expandedSet.has(k),
                                            ),
                                        ),
                                    );
                                }}
                                selectedValue={selectedValue()}
                                onSelectedValueChange={(d) => {
                                    const next = d.selectedValue[0];
                                    if (!next) return;
                                    const found =
                                        outlineTree().pathByValue.get(next);
                                    if (found) props.onSelectNode(found);
                                }}
                                tokens={{
                                    nodeHeight: "2rem",
                                    paddingInline: "0.4rem",
                                    gap: "0.35rem",
                                    indent: "0.95rem",
                                    nodeRadius: "0.45rem",
                                    iconSize: "0.95rem",
                                }}
                            >
                                <Tree.Tree aria-label="Form structure outline">
                                    <OutlineBranch
                                        items={outlineTree().items}
                                        parentIndexPath={[]}
                                        activePath={props.activePath}
                                        collapsedKeys={collapsedKeys}
                                        onToggleCollapse={toggleCollapse}
                                        nodeNotices={props.nodeNotices}
                                        onOpenNodeNotices={
                                            props.onOpenNodeNotices
                                        }
                                        onExpandKey={expandKey}
                                        dragging={props.dragging}
                                        onDragStateChange={
                                            props.onDragStateChange
                                        }
                                        onDropOnNode={props.onDropOnNode}
                                        onDropOnContainer={
                                            props.onDropOnContainer
                                        }
                                        onReorderNode={props.onReorderNode}
                                        onAddKindInto={props.onAddKindInto}
                                        onSelectNode={props.onSelectNode}
                                        onDuplicateNode={props.onDuplicateNode}
                                        onDeleteNode={props.onDeleteNode}
                                    />
                                </Tree.Tree>
                            </Tree.Root>
                            <Show when={props.dragging() !== null}>
                                <div
                                    class={outlineRootDropZoneStyles({
                                        over: rootDropOver(),
                                    })}
                                    onDragOver={(e) => {
                                        const payload = props.dragging();
                                        if (!payload) return;
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (e.dataTransfer) {
                                            e.dataTransfer.dropEffect =
                                                payload.kind === "palette"
                                                    ? "copy"
                                                    : "move";
                                        }
                                        if (!rootDropOver())
                                            setRootDropOver(true);
                                    }}
                                    onDragLeave={() => setRootDropOver(false)}
                                    onDrop={(e) => {
                                        const payload = props.dragging();
                                        setRootDropOver(false);
                                        props.onDragStateChange(null);
                                        if (!payload) return;
                                        e.preventDefault();
                                        e.stopPropagation();
                                        props.onDropOnContainer([], payload);
                                    }}
                                >
                                    {rootDropOver()
                                        ? "Release to move to root"
                                        : "Drop here to move to root"}
                                </div>
                            </Show>
                        </div>
                    </Show>
                </div>
            </Show>
        </aside>
    );
}
