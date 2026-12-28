import { css, cx } from "$css";
import type { ContainerColumns, Node } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Menu } from "@pureform/solid-web/menu";
import { Separator } from "@pureform/solid-web/separator";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
    ArrowDown,
    ArrowUp,
    Calendar,
    CheckSquare,
    ChevronDown,
    ChevronUp,
    Copy,
    EllipsisVertical,
    Folder,
    GripVertical,
    Hash,
    type IconNode,
    Layers,
    List,
    MessageSquare,
    Plus,
    Repeat,
    Settings,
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
    untrack,
    type Element as SolidElement,
} from "solid-js";

import {
    applyContainerColumns,
    createNewNode,
    duplicateNode,
    extractContainerColumns,
    parseSchemaForBuilder,
    validateBuilderId,
    type BuilderAddKind,
} from "../builderModel";
import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";
import { createFlipAnimator } from "./flip";
import {
    Collapsible,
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
import { pathsEqual } from "./PreviewLinkContext";

const wrapStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.9rem",
});

const metaGridStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.65rem",
});

const addRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.5rem",
});

const nodeListStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const nestedListStyles = css({
    paddingInlineStart: "0.75rem",
    borderInlineStartWidth: "2px",
    borderInlineStartStyle: "solid",
    borderInlineStartColor: "outlineVariant",
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const nodeCardStyles = css({
    display: "flex",
    flexDirection: "column",
});

const activeNodeRingStyles = css({
    borderRadius: "medium",
    outlineWidth: "2px",
    outlineStyle: "solid",
    outlineColor: "primary",
    outlineOffset: "2px",
});

const draggingCardStyles = css({
    opacity: 0.45,
});

const dropOverCardStyles = css({
    borderRadius: "medium",
    outlineWidth: "2px",
    outlineStyle: "dashed",
    outlineColor: "primary",
    outlineOffset: "3px",
});

const dragHandleStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1.4rem",
    height: "1.85rem",
    borderRadius: "small",
    color: "onSurfaceVariant",
    cursor: "grab",
    flexShrink: 0,
    userSelect: "none",
    _hover: {
        backgroundColor: "surfaceContainerHigh",
        color: "onSurface",
    },
    _active: {
        cursor: "grabbing",
    },
});

const collapsibleInnerStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    paddingBlockStart: "0.75rem",
});

const nodeHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const nodeTitleGroupStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.55rem",
    minWidth: "0",
    flex: "1 1 auto",
});

const nodeIconWrapStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1.85rem",
    height: "1.85rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
    flexShrink: 0,
});

const nodeTitleTextStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.15rem",
    minWidth: "0",
});

const nodeTitleLineStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.4rem",
});

const codeIdStyles = css({
    textStyle: "code",
    fontSize: "0.75rem",
    color: "onSurfaceVariant",
});

const badgePillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    padding: "0.08rem 0.45rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
    textStyle: "labelSmall",
});

const requiredPillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    padding: "0.08rem 0.45rem",
    borderRadius: "full",
    backgroundColor: "primaryContainer",
    color: "onPrimaryContainer",
    textStyle: "labelSmall",
});

const errorPillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    padding: "0.08rem 0.45rem",
    borderRadius: "full",
    backgroundColor: "errorContainer",
    color: "onErrorContainer",
    textStyle: "labelSmall",
});

const nodeActionsStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.15rem",
    flexShrink: 0,
});

const dangerMenuItemStyles = css({
    color: "error",
});

const emptyListStyles = css({
    padding: "1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    color: "onSurfaceVariant",
    textAlign: "center",
});

const ADD_NODE_ITEMS: readonly {
    readonly value: BuilderAddKind;
    readonly label: string;
    readonly group: "Fields" | "Structure";
    readonly icon: IconNode;
}[] = [
    { value: "text", label: "Text field", group: "Fields", icon: Type },
    { value: "number", label: "Number field", group: "Fields", icon: Hash },
    {
        value: "boolean",
        label: "Boolean (checkbox / switch)",
        group: "Fields",
        icon: ToggleLeft,
    },
    {
        value: "date-time",
        label: "Date / Time field",
        group: "Fields",
        icon: Calendar,
    },
    { value: "choice", label: "Choice (select)", group: "Fields", icon: List },
    {
        value: "multi-choice",
        label: "Multi-choice",
        group: "Fields",
        icon: CheckSquare,
    },
    {
        value: "group",
        label: "Group / Section",
        group: "Structure",
        icon: Folder,
    },
    { value: "step", label: "Wizard step", group: "Structure", icon: Layers },
    {
        value: "array",
        label: "Repeatable array",
        group: "Structure",
        icon: Repeat,
    },
    {
        value: "content",
        label: "Callout / Banner",
        group: "Structure",
        icon: MessageSquare,
    },
];

const ADD_FIELD_ITEMS = ADD_NODE_ITEMS.filter((i) => i.group === "Fields");
const ADD_STRUCTURE_ITEMS = ADD_NODE_ITEMS.filter(
    (i) => i.group === "Structure",
);
const NESTED_STRUCTURE_ITEMS = ADD_STRUCTURE_ITEMS.filter(
    (i) => i.value !== "step",
);

function AddNodeMenu(props: {
    readonly nested?: boolean;
    readonly onAdd: (kind: BuilderAddKind) => void;
}): SolidElement {
    const [mounted, setMounted] = createSignal(false);
    const label = () => (props.nested ? "Add child" : "Add node");
    const structureItems = () =>
        props.nested ? NESTED_STRUCTURE_ITEMS : ADD_STRUCTURE_ITEMS;

    return (
        <Show
            when={mounted()}
            fallback={
                <Button
                    type="button"
                    variant={props.nested ? "tonal" : "filled"}
                    size={props.nested ? "small" : undefined}
                    label={label()}
                    icon={<LucideIcon icon={Plus} size={16} />}
                    onClick={() => setMounted(true)}
                />
            }
        >
            {(_ready) => (
                <Menu.Root
                    defaultOpen
                    onSelect={(details) => {
                        if (details.value) {
                            props.onAdd(details.value as BuilderAddKind);
                        }
                    }}
                >
                    <Menu.Trigger
                        as={Button}
                        type="button"
                        variant={props.nested ? "tonal" : "filled"}
                        size={props.nested ? "small" : undefined}
                        label={label()}
                        icon={<LucideIcon icon={Plus} size={16} />}
                    />
                    <Menu.Positioner>
                        <Menu.Content>
                            <Menu.ItemGroup id="fields" first>
                                <Menu.ItemGroupLabel htmlFor="fields">
                                    Fields
                                </Menu.ItemGroupLabel>
                                <For
                                    each={ADD_FIELD_ITEMS}
                                    keyed={(item) => item.value}
                                >
                                    {(item) => (
                                        <Menu.Item value={item().value}>
                                            <Menu.ItemLeading>
                                                <LucideIcon
                                                    icon={item().icon}
                                                    size={15}
                                                />
                                            </Menu.ItemLeading>
                                            <Menu.ItemContent>
                                                <Menu.ItemLabel>
                                                    {item().label}
                                                </Menu.ItemLabel>
                                            </Menu.ItemContent>
                                        </Menu.Item>
                                    )}
                                </For>
                            </Menu.ItemGroup>
                            <Menu.ItemGroup id="structure" last>
                                <Menu.ItemGroupLabel htmlFor="structure">
                                    Structure
                                </Menu.ItemGroupLabel>
                                <For
                                    each={structureItems()}
                                    keyed={(item) => item.value}
                                >
                                    {(item) => (
                                        <Menu.Item value={item().value}>
                                            <Menu.ItemLeading>
                                                <LucideIcon
                                                    icon={item().icon}
                                                    size={15}
                                                />
                                            </Menu.ItemLeading>
                                            <Menu.ItemContent>
                                                <Menu.ItemLabel>
                                                    {item().label}
                                                </Menu.ItemLabel>
                                            </Menu.ItemContent>
                                        </Menu.Item>
                                    )}
                                </For>
                            </Menu.ItemGroup>
                        </Menu.Content>
                    </Menu.Positioner>
                </Menu.Root>
            )}
        </Show>
    );
}

function iconForNode(node: Node): IconNode {
    if (node.kind === "group") {
        return (node as { readonly step?: boolean }).step === true
            ? Layers
            : Folder;
    }
    if (node.kind === "array") return Repeat;
    if (node.kind === "content") return MessageSquare;
    if (node.kind === "field") {
        switch (node.fieldType) {
            case "number":
                return Hash;
            case "boolean":
                return ToggleLeft;
            case "date-time":
                return Calendar;
            case "choice":
                return List;
            case "multi-choice":
                return CheckSquare;
            default:
                return Type;
        }
    }
    return Type;
}

function labelForNode(node: Node): string {
    const raw = (node as { readonly label?: unknown }).label;
    return typeof raw === "string" && raw.trim() ? raw : node.id || "(unnamed)";
}

function typeSummaryForNode(node: Node): string {
    if (node.kind === "field") return node.fieldType;
    if (node.kind === "group") {
        return (node as { readonly step?: boolean }).step === true
            ? "wizard step"
            : "group";
    }
    return node.kind;
}

function nodeBadges(node: Node): readonly {
    readonly text: string;
    readonly primary?: boolean;
}[] {
    const raw = node as unknown as Record<string, unknown>;
    const conds =
        typeof raw["conditions"] === "object" && raw["conditions"] !== null
            ? (raw["conditions"] as Record<string, unknown>)
            : undefined;
    const badges: { readonly text: string; readonly primary?: boolean }[] = [];
    if (conds?.["required"] === true) {
        badges.push({ text: "Required", primary: true });
    }
    if (conds?.["visible"] !== undefined) {
        badges.push({ text: "Conditional" });
    }
    if (conds?.["readOnly"] === true) {
        badges.push({ text: "Read-only" });
    }
    const layout =
        typeof raw["layout"] === "object" && raw["layout"] !== null
            ? (raw["layout"] as Record<string, unknown>)
            : undefined;
    const span =
        layout && typeof layout["span"] === "object" && layout["span"] !== null
            ? (layout["span"] as Record<string, unknown>)
            : undefined;
    const primarySpan =
        span?.["md"] ??
        span?.["sm"] ??
        span?.["lg"] ??
        span?.["xs"] ??
        span?.["xl"];
    if (typeof primarySpan === "number") {
        badges.push({ text: `${primarySpan}/12` });
    }
    if (typeof layout?.["order"] === "number") {
        badges.push({ text: `order: ${layout["order"]}` });
    }
    if (node.kind === "group") {
        const ui =
            typeof raw["ui"] === "object" && raw["ui"] !== null
                ? (raw["ui"] as Record<string, unknown>)
                : undefined;
        if (typeof ui?.["columns"] === "number") {
            badges.push({ text: `${ui["columns"]} cols` });
        }
        const count = Array.isArray(raw["children"])
            ? raw["children"].length
            : 0;
        badges.push({ text: `${count} ${count === 1 ? "item" : "items"}` });
    }
    if (node.kind === "array") {
        const item = raw["item"] as Record<string, unknown> | undefined;
        if (item && Array.isArray(item["children"])) {
            const count = item["children"].length;
            badges.push({
                text: `${count} ${count === 1 ? "field" : "fields"}/row`,
            });
        }
    }
    return badges;
}

const nodeKeyMap = new WeakMap<Node, string>();
let nodeKeySeq = 0;

function getNodeKey(node: Node): string {
    let key = nodeKeyMap.get(node);
    if (!key) {
        key = `node-${++nodeKeySeq}`;
        nodeKeyMap.set(node, key);
    }
    return key;
}

function transferNodeKey(prev: Node | undefined, next: Node): void {
    if (!prev || prev === next) return;
    const key = nodeKeyMap.get(prev);
    if (key) nodeKeyMap.set(next, key);
}

export interface BuilderFocusRequest {
    readonly path: readonly string[];
    readonly seq: number;
}

function NodeActionMenu(props: {
    readonly nodeId: string;
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
    readonly onMoveUp: () => void;
    readonly onMoveDown: () => void;
    readonly onDuplicate: () => void;
    readonly onRemove: () => void;
}): SolidElement {
    const [mounted, setMounted] = createSignal(false);

    return (
        <Show
            when={mounted()}
            fallback={
                <ActionTooltip text="More actions">
                    <IconButton
                        type="button"
                        size="small"
                        aria-label={`More actions for ${props.nodeId || "node"}`}
                        icon={<LucideIcon icon={EllipsisVertical} size={16} />}
                        onClick={() => setMounted(true)}
                    />
                </ActionTooltip>
            }
        >
            {(_ready) => (
                <Menu.Root
                    defaultOpen
                    onSelect={(details) => {
                        if (details.value === "move-up") {
                            props.onMoveUp();
                        } else if (details.value === "move-down") {
                            props.onMoveDown();
                        } else if (details.value === "duplicate") {
                            props.onDuplicate();
                        } else if (details.value === "remove") {
                            props.onRemove();
                        }
                    }}
                >
                    <ActionTooltip text="More actions">
                        <Menu.Trigger
                            as={IconButton}
                            type="button"
                            size="small"
                            aria-label={`More actions for ${props.nodeId || "node"}`}
                            icon={
                                <LucideIcon icon={EllipsisVertical} size={16} />
                            }
                        />
                    </ActionTooltip>
                    <Menu.Positioner>
                        <Menu.Content>
                            <Menu.Item
                                value="move-up"
                                disabled={!props.canMoveUp}
                            >
                                <Menu.ItemLeading>
                                    <LucideIcon icon={ArrowUp} size={15} />
                                </Menu.ItemLeading>
                                <Menu.ItemContent>
                                    <Menu.ItemLabel>Move up</Menu.ItemLabel>
                                </Menu.ItemContent>
                            </Menu.Item>
                            <Menu.Item
                                value="move-down"
                                disabled={!props.canMoveDown}
                            >
                                <Menu.ItemLeading>
                                    <LucideIcon icon={ArrowDown} size={15} />
                                </Menu.ItemLeading>
                                <Menu.ItemContent>
                                    <Menu.ItemLabel>Move down</Menu.ItemLabel>
                                </Menu.ItemContent>
                            </Menu.Item>
                            <Menu.Item value="duplicate">
                                <Menu.ItemLeading>
                                    <LucideIcon icon={Copy} size={15} />
                                </Menu.ItemLeading>
                                <Menu.ItemContent>
                                    <Menu.ItemLabel>Duplicate</Menu.ItemLabel>
                                </Menu.ItemContent>
                            </Menu.Item>
                            <Menu.Item
                                value="remove"
                                class={dangerMenuItemStyles}
                            >
                                <Menu.ItemLeading>
                                    <LucideIcon icon={Trash2} size={15} />
                                </Menu.ItemLeading>
                                <Menu.ItemContent>
                                    <Menu.ItemLabel>Remove</Menu.ItemLabel>
                                </Menu.ItemContent>
                            </Menu.Item>
                        </Menu.Content>
                    </Menu.Positioner>
                </Menu.Root>
            )}
        </Show>
    );
}

interface NodeListEditorProps {
    readonly nodes: readonly Node[];
    readonly nested?: boolean;
    readonly parentPath?: readonly string[];
    readonly activePath?: readonly string[] | null;
    readonly focusRequest?: BuilderFocusRequest | null;
    readonly onActivePathChange?: (path: readonly string[] | null) => void;
    readonly onChangeNodes: (next: readonly Node[]) => void;
}

function NodeListEditor(props: NodeListEditorProps): SolidElement {
    const flip = createFlipAnimator();
    const cardElements = new Map<string, HTMLElement>();
    const [expandedKey, setExpandedKey] = createSignal<string | null>(null);
    const [draggingKey, setDraggingKey] = createSignal<string | null>(null);
    const [dropOverKey, setDropOverKey] = createSignal<string | null>(null);
    const [pendingRemove, setPendingRemove] = createSignal<{
        readonly index: number;
        readonly id: string;
        readonly key: string;
    } | null>(null);

    const parentPath = () => props.parentPath ?? [];

    createEffect(
        () => props.focusRequest,
        (req) => {
            if (!req) return;
            if (req.path.length === 0) {
                setExpandedKey(null);
                return;
            }
            const prefix = untrack(parentPath);
            if (req.path.length <= prefix.length) return;
            for (let i = 0; i < prefix.length; i += 1) {
                if (req.path[i] !== prefix[i]) return;
            }
            const targetId = req.path[prefix.length];
            const nodes = untrack(() => props.nodes);
            const match = nodes.find((n) => n.id === targetId);
            if (!match) return;
            const key = getNodeKey(match);
            setExpandedKey(key);
            if (req.path.length === prefix.length + 1) {
                let innerRaf = 0;
                const outerRaf = requestAnimationFrame(() => {
                    innerRaf = requestAnimationFrame(() => {
                        const el = cardElements.get(key);
                        if (!el) return;
                        const rect = el.getBoundingClientRect();
                        const viewportH =
                            window.innerHeight ||
                            document.documentElement.clientHeight;
                        const inView =
                            rect.top >= 0 && rect.bottom <= viewportH;
                        if (inView) return;
                        const reduced =
                            typeof window !== "undefined" &&
                            typeof window.matchMedia === "function" &&
                            window.matchMedia(
                                "(prefers-reduced-motion: reduce)",
                            ).matches;
                        el.scrollIntoView({
                            behavior: reduced ? "auto" : "smooth",
                            block: "nearest",
                        });
                    });
                });
                return () => {
                    cancelAnimationFrame(outerRaf);
                    if (innerRaf) cancelAnimationFrame(innerRaf);
                };
            }
            return;
        },
    );

    const addNode = (kind: BuilderAddKind) => {
        const created = createNewNode(
            kind,
            props.nodes.map((n) => n.id),
        );
        const key = getNodeKey(created);
        flip.run(
            () => {
                props.onChangeNodes([...props.nodes, created]);
                setExpandedKey(key);
                props.onActivePathChange?.([...parentPath(), created.id]);
            },
            { scrollToNew: true },
        );
    };

    const updateNodeAt = (index: number, nextNode: Node) => {
        const prev = props.nodes[index];
        transferNodeKey(prev, nextNode);
        const next = [...props.nodes];
        next[index] = nextNode;
        if (prev && prev.id !== nextNode.id) {
            const key = getNodeKey(nextNode);
            if (expandedKey() === key) {
                props.onActivePathChange?.([...parentPath(), nextNode.id]);
            }
        }
        props.onChangeNodes(next);
    };

    const duplicateAt = (index: number) => {
        const source = props.nodes[index];
        if (!source) return;
        const copy = duplicateNode(
            source,
            props.nodes.map((n) => n.id),
        );
        const key = getNodeKey(copy);
        flip.run(
            () => {
                const next = [...props.nodes];
                next.splice(index + 1, 0, copy);
                props.onChangeNodes(next);
                setExpandedKey(key);
                props.onActivePathChange?.([...parentPath(), copy.id]);
            },
            { scrollToNew: true },
        );
    };

    const moveAt = (index: number, delta: -1 | 1) => {
        const target = index + delta;
        if (target < 0 || target >= props.nodes.length) return;
        flip.run(() => {
            const next = [...props.nodes];
            const item = next[index]!;
            next[index] = next[target]!;
            next[target] = item;
            props.onChangeNodes(next);
        });
    };

    const reorderByKeys = (fromKey: string, toKey: string) => {
        if (fromKey === toKey) return;
        const fromIdx = props.nodes.findIndex((n) => getNodeKey(n) === fromKey);
        const toIdx = props.nodes.findIndex((n) => getNodeKey(n) === toKey);
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
        flip.run(() => {
            const next = [...props.nodes];
            const [moved] = next.splice(fromIdx, 1);
            if (moved) {
                next.splice(toIdx, 0, moved);
                props.onChangeNodes(next);
            }
        });
    };

    const removeAt = (index: number, key: string) => {
        flip.remove(key, () => {
            const next = props.nodes.filter((_, i) => i !== index);
            if (expandedKey() === key) {
                setExpandedKey(null);
                const prefix = parentPath();
                props.onActivePathChange?.(prefix.length > 0 ? prefix : null);
            }
            cardElements.delete(key);
            props.onChangeNodes(next);
        });
    };

    return (
        <div class={props.nested ? nestedListStyles : nodeListStyles}>
            <div class={addRowStyles}>
                <AddNodeMenu nested={props.nested} onAdd={addNode} />
            </div>

            <Show
                when={props.nodes.length > 0}
                fallback={
                    <div class={emptyListStyles}>
                        <Text as="p" textStyle="bodySmall">
                            No {props.nested ? "child " : ""}nodes yet. Click{" "}
                            {props.nested ? "Add child" : "Add node"} above to
                            create one.
                        </Text>
                    </div>
                }
            >
                {(_hasNodes) => (
                    <For each={props.nodes} keyed={getNodeKey}>
                        {(node, index) => {
                            const nodeKey = getNodeKey(untrack(node));
                            const isExpanded = createMemo(
                                () => expandedKey() === nodeKey,
                            );
                            const idError = createMemo(() => {
                                const currentIdx = index();
                                const siblingIds = props.nodes
                                    .filter((_, i) => i !== currentIdx)
                                    .map((n) => n.id);
                                return validateBuilderId(node().id, {
                                    siblingIds,
                                });
                            });
                            const badges = createMemo(() => nodeBadges(node()));

                            const groupChildren = (): readonly Node[] => {
                                const raw = node() as unknown as Record<
                                    string,
                                    unknown
                                >;
                                return Array.isArray(raw["children"])
                                    ? (raw["children"] as readonly Node[])
                                    : [];
                            };

                            const arrayItemChildren = ():
                                | readonly Node[]
                                | null => {
                                const raw = node() as unknown as Record<
                                    string,
                                    unknown
                                >;
                                const item = raw["item"] as
                                    | Record<string, unknown>
                                    | undefined;
                                if (
                                    item &&
                                    item["kind"] === "group" &&
                                    Array.isArray(item["children"])
                                ) {
                                    return item["children"] as readonly Node[];
                                }
                                return null;
                            };

                            const nodePath = createMemo(() => [
                                ...parentPath(),
                                node().id,
                            ]);
                            const isActiveTarget = createMemo(() =>
                                pathsEqual(props.activePath, nodePath()),
                            );

                            return (
                                <div
                                    data-builder-node={node().id}
                                    ref={(el) => {
                                        flip.register(nodeKey, el);
                                        cardElements.set(nodeKey, el);
                                    }}
                                    class={cx(
                                        isActiveTarget()
                                            ? activeNodeRingStyles
                                            : undefined,
                                        draggingKey() === nodeKey
                                            ? draggingCardStyles
                                            : undefined,
                                        dropOverKey() === nodeKey
                                            ? dropOverCardStyles
                                            : undefined,
                                    )}
                                    onDragOver={(e) => {
                                        const fromKey = draggingKey();
                                        if (!fromKey || fromKey === nodeKey) {
                                            return;
                                        }
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (e.dataTransfer) {
                                            e.dataTransfer.dropEffect = "move";
                                        }
                                        if (dropOverKey() !== nodeKey) {
                                            setDropOverKey(nodeKey);
                                        }
                                    }}
                                    onDragLeave={(e) => {
                                        const host = cardElements.get(nodeKey);
                                        if (
                                            host &&
                                            e.relatedTarget instanceof Node &&
                                            host.contains(e.relatedTarget)
                                        ) {
                                            return;
                                        }
                                        if (dropOverKey() === nodeKey) {
                                            setDropOverKey(null);
                                        }
                                    }}
                                    onDrop={(e) => {
                                        const fromKey = draggingKey();
                                        if (!fromKey || fromKey === nodeKey) {
                                            return;
                                        }
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setDropOverKey(null);
                                        setDraggingKey(null);
                                        reorderByKeys(fromKey, nodeKey);
                                    }}
                                >
                                    <Card.Root variant="outlined">
                                        <div class={nodeCardStyles}>
                                            <div class={nodeHeaderStyles}>
                                                <div
                                                    class={nodeTitleGroupStyles}
                                                >
                                                    <span
                                                        class={dragHandleStyles}
                                                        draggable="true"
                                                        role="button"
                                                        tabindex={-1}
                                                        title="Drag to reorder"
                                                        aria-label={`Drag ${node().id || "node"} to reorder`}
                                                        onDragStart={(e) => {
                                                            e.stopPropagation();
                                                            setDraggingKey(
                                                                nodeKey,
                                                            );
                                                            if (
                                                                e.dataTransfer
                                                            ) {
                                                                e.dataTransfer.effectAllowed =
                                                                    "move";
                                                                e.dataTransfer.setData(
                                                                    "text/plain",
                                                                    nodeKey,
                                                                );
                                                                const host =
                                                                    cardElements.get(
                                                                        nodeKey,
                                                                    );
                                                                if (host) {
                                                                    e.dataTransfer.setDragImage(
                                                                        host,
                                                                        24,
                                                                        24,
                                                                    );
                                                                }
                                                            }
                                                        }}
                                                        onDragEnd={() => {
                                                            setDraggingKey(
                                                                null,
                                                            );
                                                            setDropOverKey(
                                                                null,
                                                            );
                                                        }}
                                                    >
                                                        <LucideIcon
                                                            icon={GripVertical}
                                                            size={15}
                                                        />
                                                    </span>
                                                    <span
                                                        class={
                                                            nodeIconWrapStyles
                                                        }
                                                    >
                                                        <LucideIcon
                                                            icon={iconForNode(
                                                                node(),
                                                            )}
                                                            size={16}
                                                        />
                                                    </span>
                                                    <div
                                                        class={
                                                            nodeTitleTextStyles
                                                        }
                                                    >
                                                        <div
                                                            class={
                                                                nodeTitleLineStyles
                                                            }
                                                        >
                                                            <Text
                                                                as="span"
                                                                textStyle="titleSmall"
                                                            >
                                                                {labelForNode(
                                                                    node(),
                                                                )}
                                                            </Text>
                                                            <span
                                                                class={
                                                                    codeIdStyles
                                                                }
                                                            >
                                                                {node().id ||
                                                                    "(no id)"}{" "}
                                                                ·{" "}
                                                                {typeSummaryForNode(
                                                                    node(),
                                                                )}
                                                            </span>
                                                            <Show
                                                                when={idError()}
                                                            >
                                                                {(err) => (
                                                                    <span
                                                                        class={
                                                                            errorPillStyles
                                                                        }
                                                                    >
                                                                        {err()}
                                                                    </span>
                                                                )}
                                                            </Show>
                                                        </div>
                                                        <Show
                                                            when={
                                                                badges()
                                                                    .length > 0
                                                            }
                                                        >
                                                            {(_hasBadges) => (
                                                                <div
                                                                    class={
                                                                        nodeTitleLineStyles
                                                                    }
                                                                >
                                                                    <For
                                                                        each={badges()}
                                                                        keyed={(
                                                                            b,
                                                                        ) =>
                                                                            b.text
                                                                        }
                                                                    >
                                                                        {(
                                                                            b,
                                                                        ) => (
                                                                            <span
                                                                                class={
                                                                                    b()
                                                                                        .primary
                                                                                        ? requiredPillStyles
                                                                                        : badgePillStyles
                                                                                }
                                                                            >
                                                                                {
                                                                                    b()
                                                                                        .text
                                                                                }
                                                                            </span>
                                                                        )}
                                                                    </For>
                                                                </div>
                                                            )}
                                                        </Show>
                                                    </div>
                                                </div>

                                                <div class={nodeActionsStyles}>
                                                    <ActionTooltip
                                                        text={
                                                            isExpanded()
                                                                ? "Collapse"
                                                                : "Edit node"
                                                        }
                                                    >
                                                        <IconButton
                                                            type="button"
                                                            size="small"
                                                            aria-label={
                                                                isExpanded()
                                                                    ? `Collapse ${node().id}`
                                                                    : `Edit ${node().id}`
                                                            }
                                                            icon={
                                                                <LucideIcon
                                                                    icon={
                                                                        isExpanded()
                                                                            ? ChevronUp
                                                                            : ChevronDown
                                                                    }
                                                                    size={16}
                                                                />
                                                            }
                                                            onClick={() => {
                                                                if (
                                                                    isExpanded()
                                                                ) {
                                                                    setExpandedKey(
                                                                        null,
                                                                    );
                                                                    const prefix =
                                                                        parentPath();
                                                                    props.onActivePathChange?.(
                                                                        prefix.length >
                                                                            0
                                                                            ? prefix
                                                                            : null,
                                                                    );
                                                                } else {
                                                                    setExpandedKey(
                                                                        nodeKey,
                                                                    );
                                                                    props.onActivePathChange?.(
                                                                        nodePath(),
                                                                    );
                                                                }
                                                            }}
                                                        />
                                                    </ActionTooltip>
                                                    <NodeActionMenu
                                                        nodeId={node().id}
                                                        canMoveUp={index() > 0}
                                                        canMoveDown={
                                                            index() <
                                                            props.nodes.length -
                                                                1
                                                        }
                                                        onMoveUp={() =>
                                                            moveAt(index(), -1)
                                                        }
                                                        onMoveDown={() =>
                                                            moveAt(index(), 1)
                                                        }
                                                        onDuplicate={() =>
                                                            duplicateAt(index())
                                                        }
                                                        onRemove={() =>
                                                            setPendingRemove({
                                                                index: index(),
                                                                id: node().id,
                                                                key: nodeKey,
                                                            })
                                                        }
                                                    />
                                                </div>
                                            </div>

                                            <Collapsible open={isExpanded()}>
                                                <div
                                                    class={
                                                        collapsibleInnerStyles
                                                    }
                                                >
                                                    <Separator />
                                                    <Show
                                                        when={
                                                            node().kind ===
                                                            "field"
                                                        }
                                                    >
                                                        {(_isField) => (
                                                            <FieldInspector
                                                                node={node()}
                                                                idError={idError()}
                                                                onUpdate={(
                                                                    next,
                                                                ) =>
                                                                    updateNodeAt(
                                                                        index(),
                                                                        next,
                                                                    )
                                                                }
                                                            />
                                                        )}
                                                    </Show>
                                                    <Show
                                                        when={
                                                            node().kind ===
                                                            "group"
                                                        }
                                                    >
                                                        {(_isGroup) => (
                                                            <GroupInspector
                                                                node={node()}
                                                                idError={idError()}
                                                                onUpdate={(
                                                                    next,
                                                                ) =>
                                                                    updateNodeAt(
                                                                        index(),
                                                                        next,
                                                                    )
                                                                }
                                                                childrenEditor={
                                                                    <NodeListEditor
                                                                        nested
                                                                        nodes={groupChildren()}
                                                                        parentPath={nodePath()}
                                                                        activePath={
                                                                            props.activePath
                                                                        }
                                                                        focusRequest={
                                                                            props.focusRequest
                                                                        }
                                                                        onActivePathChange={
                                                                            props.onActivePathChange
                                                                        }
                                                                        onChangeNodes={(
                                                                            nextChildren,
                                                                        ) => {
                                                                            const raw =
                                                                                node() as unknown as Record<
                                                                                    string,
                                                                                    unknown
                                                                                >;
                                                                            updateNodeAt(
                                                                                index(),
                                                                                {
                                                                                    ...raw,
                                                                                    children:
                                                                                        nextChildren,
                                                                                } as unknown as Node,
                                                                            );
                                                                        }}
                                                                    />
                                                                }
                                                            />
                                                        )}
                                                    </Show>
                                                    <Show
                                                        when={
                                                            node().kind ===
                                                            "content"
                                                        }
                                                    >
                                                        {(_isContent) => (
                                                            <ContentInspector
                                                                node={node()}
                                                                idError={idError()}
                                                                onUpdate={(
                                                                    next,
                                                                ) =>
                                                                    updateNodeAt(
                                                                        index(),
                                                                        next,
                                                                    )
                                                                }
                                                            />
                                                        )}
                                                    </Show>
                                                    <Show
                                                        when={
                                                            node().kind ===
                                                            "array"
                                                        }
                                                    >
                                                        {(_isArray) => (
                                                            <ArrayInspector
                                                                node={node()}
                                                                idError={idError()}
                                                                onUpdate={(
                                                                    next,
                                                                ) =>
                                                                    updateNodeAt(
                                                                        index(),
                                                                        next,
                                                                    )
                                                                }
                                                                itemChildrenEditor={
                                                                    <Show
                                                                        when={arrayItemChildren()}
                                                                    >
                                                                        {(
                                                                            kids,
                                                                        ) => (
                                                                            <NodeListEditor
                                                                                nested
                                                                                nodes={kids()}
                                                                                parentPath={nodePath()}
                                                                                activePath={
                                                                                    props.activePath
                                                                                }
                                                                                focusRequest={
                                                                                    props.focusRequest
                                                                                }
                                                                                onActivePathChange={
                                                                                    props.onActivePathChange
                                                                                }
                                                                                onChangeNodes={(
                                                                                    nextKids,
                                                                                ) => {
                                                                                    const raw =
                                                                                        node() as unknown as Record<
                                                                                            string,
                                                                                            unknown
                                                                                        >;
                                                                                    const prevItem =
                                                                                        raw[
                                                                                            "item"
                                                                                        ] as Record<
                                                                                            string,
                                                                                            unknown
                                                                                        >;
                                                                                    updateNodeAt(
                                                                                        index(),
                                                                                        {
                                                                                            ...raw,
                                                                                            item: {
                                                                                                ...prevItem,
                                                                                                children:
                                                                                                    nextKids,
                                                                                            },
                                                                                        } as unknown as Node,
                                                                                    );
                                                                                }}
                                                                            />
                                                                        )}
                                                                    </Show>
                                                                }
                                                            />
                                                        )}
                                                    </Show>
                                                </div>
                                            </Collapsible>
                                        </div>
                                    </Card.Root>
                                </div>
                            );
                        }}
                    </For>
                )}
            </Show>

            <ConfirmDialog
                open={pendingRemove() !== null}
                headline="Remove node?"
                body={`Remove "${pendingRemove()?.id ?? ""}" from the schema?`}
                confirmLabel="Remove"
                onCancel={() => setPendingRemove(null)}
                onConfirm={() => {
                    const target = pendingRemove();
                    setPendingRemove(null);
                    if (target) removeAt(target.index, target.key);
                }}
            />
        </div>
    );
}

export interface VisualBuilderProps {
    readonly schemaText: string;
    readonly active?: boolean;
    readonly activePath?: readonly string[] | null;
    readonly focusRequest?: BuilderFocusRequest | null;
    readonly onActivePathChange?: (path: readonly string[] | null) => void;
    readonly onChangeSchemaText: (nextText: string) => void;
}

interface InternalBuilderState {
    readonly raw: Record<string, unknown>;
    readonly formId: string;
    readonly title: string;
    readonly columns?: ContainerColumns | undefined;
    readonly nodes: readonly Node[];
}

function parseInternalBuilderState(
    schemaText: string,
): InternalBuilderState | null {
    const summary = parseSchemaForBuilder(schemaText);
    if (!summary) return null;
    try {
        const raw = JSON.parse(schemaText) as Record<string, unknown>;
        return {
            raw,
            formId: summary.formId,
            title: summary.title,
            columns: summary.columns,
            nodes: Array.isArray(raw["structure"])
                ? (raw["structure"] as readonly Node[])
                : summary.nodes,
        };
    } catch {
        return null;
    }
}

export function VisualBuilder(props: VisualBuilderProps): SolidElement {
    let lastSyncedText: string | null = untrack(() => props.schemaText);
    const [parsed, setParsed] = createSignal<InternalBuilderState | null>(
        parseInternalBuilderState(lastSyncedText),
    );

    createEffect(
        () => [props.active ?? true, props.schemaText] as const,
        ([isActive, nextText]) => {
            if (!isActive || nextText === lastSyncedText) return;
            lastSyncedText = nextText;
            setParsed(parseInternalBuilderState(nextText));
        },
    );

    const updateSchema = (
        updater: (schema: Record<string, unknown>, structure: Node[]) => void,
    ) => {
        const current = parsed();
        if (!current) return;
        const nextRaw: Record<string, unknown> = { ...current.raw };
        const nextStructure: Node[] = [...current.nodes];
        updater(nextRaw, nextStructure);
        nextRaw["structure"] = nextStructure;
        const nextState: InternalBuilderState = {
            raw: nextRaw,
            formId:
                typeof nextRaw["formId"] === "string" ? nextRaw["formId"] : "",
            title: typeof nextRaw["title"] === "string" ? nextRaw["title"] : "",
            columns: extractContainerColumns(nextRaw["layout"]),
            nodes: nextStructure,
        };
        const nextText = `${JSON.stringify(nextRaw, null, 2)}\n`;
        lastSyncedText = nextText;
        setParsed(nextState);
        props.onChangeSchemaText(nextText);
    };

    return (
        <div class={wrapStyles}>
            <Show
                when={parsed()}
                fallback={
                    <Card.Root variant="outlined">
                        <div class={nodeCardStyles}>
                            <Text as="p" textStyle="bodyMedium">
                                Fix the JSON syntax error in the JSON Schema tab
                                to use the Visual Builder.
                            </Text>
                        </div>
                    </Card.Root>
                }
            >
                {(state) => {
                    const formSummary = () => {
                        const parts: string[] = [];
                        if (state().title) parts.push(state().title);
                        if (state().formId) parts.push(state().formId);
                        const cols = formatContainerColumnsSummary(
                            state().columns,
                        );
                        if (cols) parts.push(cols);
                        return parts.join(" · ");
                    };
                    return (
                        <>
                            <InspectorSection
                                title="Form settings"
                                icon={Settings}
                                summary={formSummary()}
                            >
                                <div class={metaGridStyles}>
                                    <TextField
                                        variant="outlined"
                                        label="Form title"
                                        value={state().title}
                                        onValueChange={(ev) =>
                                            updateSchema((schema) => {
                                                if (ev.value.length > 0) {
                                                    schema["title"] = ev.value;
                                                } else {
                                                    delete schema["title"];
                                                }
                                            })
                                        }
                                    />
                                    <TextField
                                        variant="outlined"
                                        label="Form ID"
                                        value={state().formId}
                                        error={validateBuilderId(
                                            state().formId,
                                            {
                                                label: "Form ID",
                                            },
                                        )}
                                        onValueChange={(ev) =>
                                            updateSchema((schema) => {
                                                schema["formId"] = ev.value;
                                            })
                                        }
                                    />
                                </div>
                                <ContainerColumnsControl
                                    label="Form columns"
                                    columns={state().columns}
                                    onChange={(next) =>
                                        updateSchema((schema) => {
                                            applyContainerColumns(schema, next);
                                        })
                                    }
                                />
                            </InspectorSection>

                            <NodeListEditor
                                nodes={state().nodes}
                                activePath={props.activePath}
                                focusRequest={props.focusRequest}
                                onActivePathChange={props.onActivePathChange}
                                onChangeNodes={(nextNodes) =>
                                    updateSchema((_schema, structure) => {
                                        structure.splice(
                                            0,
                                            structure.length,
                                            ...nextNodes,
                                        );
                                    })
                                }
                            />
                        </>
                    );
                }}
            </Show>
        </div>
    );
}
