import { css } from "$css";
import type { Node } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Select } from "@pureform/solid-web/select";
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
    Folder,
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
    type Element as SolidElement,
} from "solid-js";

import {
    createNewNode,
    duplicateNode,
    parseSchemaForBuilder,
    type BuilderAddKind,
} from "../builderModel";
import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";
import { createFlipAnimator } from "./flip";
import { Collapsible, InspectorSection } from "./InspectorSection";
import {
    ArrayInspector,
    ContentInspector,
    FieldInspector,
    GroupInspector,
} from "./NodeInspectors";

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

const addSelectWrapStyles = css({
    minWidth: "12.5rem",
    flex: "1 1 12.5rem",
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

const nodeActionsStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.15rem",
    flexShrink: 0,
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
    readonly group: string;
}[] = [
    { value: "text", label: "Text field", group: "Fields" },
    { value: "number", label: "Number field", group: "Fields" },
    { value: "boolean", label: "Boolean (checkbox / switch)", group: "Fields" },
    { value: "date-time", label: "Date / Time field", group: "Fields" },
    { value: "choice", label: "Choice (select)", group: "Fields" },
    { value: "multi-choice", label: "Multi-choice", group: "Fields" },
    { value: "group", label: "Group / Section", group: "Structure" },
    { value: "step", label: "Wizard step", group: "Structure" },
    { value: "array", label: "Repeatable array", group: "Structure" },
    { value: "content", label: "Callout / Banner", group: "Structure" },
];

const NESTED_ADD_ITEMS = ADD_NODE_ITEMS.filter((item) => item.value !== "step");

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
    return typeof raw === "string" && raw.trim() ? raw : node.id;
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
        span?.["md"] ?? span?.["sm"] ?? span?.["lg"] ?? span?.["xs"] ?? span?.["xl"];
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

interface NodeListEditorProps {
    readonly nodes: readonly Node[];
    readonly nested?: boolean;
    readonly onChangeNodes: (next: readonly Node[]) => void;
}

function NodeListEditor(props: NodeListEditorProps): SolidElement {
    const flip = createFlipAnimator();
    const [addKind, setAddKind] = createSignal<BuilderAddKind>("text");
    const [expandedId, setExpandedId] = createSignal<string | null>(null);
    const [pendingRemove, setPendingRemove] = createSignal<{
        readonly index: number;
        readonly id: string;
    } | null>(null);

    const addItems = () => (props.nested ? NESTED_ADD_ITEMS : ADD_NODE_ITEMS);

    const addNode = () => {
        const created = createNewNode(
            addKind(),
            props.nodes.map((n) => n.id),
        );
        flip.run(
            () => {
                props.onChangeNodes([...props.nodes, created]);
                setExpandedId(created.id);
            },
            { scrollToNew: true },
        );
    };

    const updateNodeAt = (index: number, nextNode: Node) => {
        const prev = props.nodes[index];
        const next = [...props.nodes];
        next[index] = nextNode;
        if (prev && expandedId() === prev.id && nextNode.id !== prev.id) {
            setExpandedId(nextNode.id);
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
        flip.run(
            () => {
                const next = [...props.nodes];
                next.splice(index + 1, 0, copy);
                props.onChangeNodes(next);
                setExpandedId(copy.id);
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

    const removeAt = (index: number, id: string) => {
        flip.remove(id, () => {
            const next = props.nodes.filter((_, i) => i !== index);
            if (expandedId() === id) setExpandedId(null);
            props.onChangeNodes(next);
        });
    };

    return (
        <div class={props.nested ? nestedListStyles : nodeListStyles}>
            <div class={addRowStyles}>
                <div class={addSelectWrapStyles}>
                    <Select
                        variant="outlined"
                        label={props.nested ? "Add child" : "Add node"}
                        aria-label={
                            props.nested
                                ? "Child node type to add"
                                : "Node type to add"
                        }
                        value={addKind()}
                        items={addItems()}
                        onValueChange={(d) => {
                            if (d.value) {
                                setAddKind(d.value as BuilderAddKind);
                            }
                        }}
                    />
                </div>
                <Button
                    type="button"
                    variant={props.nested ? "tonal" : "filled"}
                    size={props.nested ? "small" : undefined}
                    label="Add"
                    icon={<LucideIcon icon={Plus} size={16} />}
                    onClick={addNode}
                />
            </div>

            <Show
                when={props.nodes.length > 0}
                fallback={
                    <div class={emptyListStyles}>
                        <Text as="p" textStyle="bodySmall">
                            No {props.nested ? "child " : ""}nodes yet. Choose a
                            type above and click Add.
                        </Text>
                    </div>
                }
            >
                {(_hasNodes) => (
                    <For each={props.nodes} keyed={(n) => n.id}>
                        {(node, index) => {
                            const isExpanded = createMemo(
                                () => expandedId() === node().id,
                            );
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

                            return (
                                <div
                                    ref={(el) => flip.register(node().id, el)}
                                >
                                    <Card.Root variant="outlined">
                                        <div class={nodeCardStyles}>
                                            <div class={nodeHeaderStyles}>
                                                <div
                                                    class={nodeTitleGroupStyles}
                                                >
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
                                                                {node().id} ·{" "}
                                                                {typeSummaryForNode(
                                                                    node(),
                                                                )}
                                                            </span>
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
                                                            onClick={() =>
                                                                setExpandedId(
                                                                    isExpanded()
                                                                        ? null
                                                                        : node()
                                                                              .id,
                                                                )
                                                            }
                                                        />
                                                    </ActionTooltip>
                                                    <ActionTooltip text="Duplicate">
                                                        <IconButton
                                                            type="button"
                                                            size="small"
                                                            aria-label={`Duplicate ${node().id}`}
                                                            icon={
                                                                <LucideIcon
                                                                    icon={Copy}
                                                                    size={15}
                                                                />
                                                            }
                                                            onClick={() =>
                                                                duplicateAt(
                                                                    index(),
                                                                )
                                                            }
                                                        />
                                                    </ActionTooltip>
                                                    <ActionTooltip
                                                        text={
                                                            index() === 0
                                                                ? "Already at top"
                                                                : "Move up"
                                                        }
                                                    >
                                                        <IconButton
                                                            type="button"
                                                            size="small"
                                                            aria-label={`Move ${node().id} up`}
                                                            disabled={
                                                                index() === 0
                                                            }
                                                            icon={
                                                                <LucideIcon
                                                                    icon={
                                                                        ArrowUp
                                                                    }
                                                                    size={16}
                                                                />
                                                            }
                                                            onClick={() =>
                                                                moveAt(
                                                                    index(),
                                                                    -1,
                                                                )
                                                            }
                                                        />
                                                    </ActionTooltip>
                                                    <ActionTooltip
                                                        text={
                                                            index() >=
                                                            props.nodes.length -
                                                                1
                                                                ? "Already at bottom"
                                                                : "Move down"
                                                        }
                                                    >
                                                        <IconButton
                                                            type="button"
                                                            size="small"
                                                            aria-label={`Move ${node().id} down`}
                                                            disabled={
                                                                index() >=
                                                                props.nodes
                                                                    .length -
                                                                    1
                                                            }
                                                            icon={
                                                                <LucideIcon
                                                                    icon={
                                                                        ArrowDown
                                                                    }
                                                                    size={16}
                                                                />
                                                            }
                                                            onClick={() =>
                                                                moveAt(
                                                                    index(),
                                                                    1,
                                                                )
                                                            }
                                                        />
                                                    </ActionTooltip>
                                                    <ActionTooltip text="Remove">
                                                        <IconButton
                                                            type="button"
                                                            size="small"
                                                            color="error"
                                                            aria-label={`Remove ${node().id}`}
                                                            icon={
                                                                <LucideIcon
                                                                    icon={
                                                                        Trash2
                                                                    }
                                                                    size={16}
                                                                />
                                                            }
                                                            onClick={() =>
                                                                setPendingRemove(
                                                                    {
                                                                        index: index(),
                                                                        id: node()
                                                                            .id,
                                                                    },
                                                                )
                                                            }
                                                        />
                                                    </ActionTooltip>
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
                    if (target) removeAt(target.index, target.id);
                }}
            />
        </div>
    );
}

export interface VisualBuilderProps {
    readonly schemaText: string;
    readonly active?: boolean;
    readonly onChangeSchemaText: (nextText: string) => void;
}

interface InternalBuilderState {
    readonly raw: Record<string, unknown>;
    readonly formId: string;
    readonly title: string;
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
            nodes: Array.isArray(raw["structure"])
                ? (raw["structure"] as readonly Node[])
                : summary.nodes,
        };
    } catch {
        return null;
    }
}

export function VisualBuilder(props: VisualBuilderProps): SolidElement {
    let lastSyncedText: string | null = props.schemaText;
    const [parsed, setParsed] = createSignal<InternalBuilderState | null>(
        parseInternalBuilderState(props.schemaText),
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
                typeof nextRaw["formId"] === "string"
                    ? nextRaw["formId"]
                    : "custom-form",
            title: typeof nextRaw["title"] === "string" ? nextRaw["title"] : "",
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
                {(state) => (
                    <>
                        <InspectorSection
                            title="Form settings"
                            icon={Settings}
                            summary={
                                state().title
                                    ? `${state().title} · ${state().formId}`
                                    : state().formId
                            }
                        >
                            <div class={metaGridStyles}>
                                <TextField
                                    variant="outlined"
                                    label="Form title"
                                    value={state().title}
                                    onValueChange={(ev) =>
                                        updateSchema((schema) => {
                                            const trimmed = ev.value.trim();
                                            if (trimmed) {
                                                schema["title"] = trimmed;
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
                                    onValueChange={(ev) =>
                                        updateSchema((schema) => {
                                            schema["formId"] =
                                                ev.value.trim() ||
                                                "custom-form";
                                        })
                                    }
                                />
                            </div>
                        </InspectorSection>

                        <NodeListEditor
                            nodes={state().nodes}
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
                )}
            </Show>
        </div>
    );
}
