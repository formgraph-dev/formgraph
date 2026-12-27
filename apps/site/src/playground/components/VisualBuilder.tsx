import { css } from "$css";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Checkbox } from "@pureform/solid-web/checkbox";
import { NativeSelect } from "@pureform/solid-web/native-select";
import { Separator } from "@pureform/solid-web/separator";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import {
    builderDraftToNode,
    createNewFieldDraft,
    isEditableFieldNode,
    nodeToBuilderDraft,
    parseSchemaForBuilder,
    updateSchemaJsonWithNodes,
    type BuilderFieldDraft,
    type BuilderFieldType,
} from "../builderModel";

const wrapStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.9rem",
});

const addRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.5rem",
});

const nodeCardStyles = css({
    padding: "0.9rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const nodeHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const nodeActionsStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.25rem",
});

const gridTwoStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.65rem",
});

const checkRowStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
});

const mutedStyles = css({
    color: "onSurfaceVariant",
});

const FIELD_TYPES: readonly {
    readonly value: BuilderFieldType;
    readonly label: string;
}[] = [
    { value: "text", label: "Text" },
    { value: "number", label: "Number" },
    { value: "boolean", label: "Boolean" },
    { value: "date-time", label: "Date" },
    { value: "choice", label: "Choice" },
    { value: "multi-choice", label: "Multi-choice" },
];

export interface VisualBuilderProps {
    readonly schemaText: string;
    readonly onChangeSchemaText: (nextText: string) => void;
}

export function VisualBuilder(props: VisualBuilderProps): SolidElement {
    const [newType, setNewType] = createSignal<BuilderFieldType>("text");
    const [selectedIndex, setSelectedIndex] = createSignal<number | null>(null);

    const parsed = createMemo(() => parseSchemaForBuilder(props.schemaText));

    const mutate = (
        fn: (
            schema: Record<string, unknown>,
            children: ReturnType<typeof parseSchemaForBuilder> extends infer R
                ? R extends { readonly nodes: readonly (infer N)[] }
                    ? N[]
                    : never
                : never,
        ) => void,
    ) => {
        const next = updateSchemaJsonWithNodes(props.schemaText, fn);
        if (next) props.onChangeSchemaText(next);
    };

    const addField = () => {
        const state = parsed();
        if (!state) return;
        const draft = createNewFieldDraft(
            newType(),
            state.nodes.map((n) => n.id),
        );
        mutate((_schema, children) => {
            children.push(builderDraftToNode(draft));
        });
        setSelectedIndex(state.nodes.length);
    };

    const updateFieldAt = (index: number, nextDraft: BuilderFieldDraft) => {
        mutate((_schema, children) => {
            if (index >= 0 && index < children.length) {
                children[index] = builderDraftToNode(
                    nextDraft,
                    children[index],
                );
            }
        });
    };

    const removeNodeAt = (index: number) => {
        mutate((_schema, children) => {
            children.splice(index, 1);
        });
        const sel = selectedIndex();
        if (sel === index) setSelectedIndex(null);
        else if (sel !== null && sel > index) setSelectedIndex(sel - 1);
    };

    const moveNode = (index: number, delta: -1 | 1) => {
        const target = index + delta;
        mutate((_schema, children) => {
            if (target < 0 || target >= children.length) return;
            const item = children[index]!;
            children[index] = children[target]!;
            children[target] = item;
        });
        setSelectedIndex(target);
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
                        <div class={addRowStyles}>
                            <NativeSelect
                                aria-label="Field type to add"
                                value={newType()}
                                items={FIELD_TYPES}
                                onValueChange={(d) => {
                                    if (d.value) {
                                        setNewType(d.value as BuilderFieldType);
                                    }
                                }}
                            />
                            <Button
                                variant="filled"
                                label="Add field"
                                onClick={addField}
                            />
                        </div>

                        <Separator />

                        <For
                            each={state().nodes.map((item, i) => ({
                                i,
                                item,
                            }))}
                            keyed={(entry) => entry.i}
                        >
                            {(entry, index) => {
                                const node = () => entry().item;
                                const draft = createMemo(() =>
                                    nodeToBuilderDraft(node()),
                                );
                                const isExpanded = createMemo(
                                    () => selectedIndex() === index(),
                                );
                                const [optionsDraft, setOptionsDraft] =
                                    createSignal(
                                        (draft()?.options ?? [])
                                            .map((o) => o.label)
                                            .join(", "),
                                    );

                                createEffect(
                                    () =>
                                        (draft()?.options ?? [])
                                            .map((o) => o.label)
                                            .join(", "),
                                    (serialized) => {
                                        const currentParsed = optionsDraft()
                                            .split(",")
                                            .map((part) => part.trim())
                                            .filter(Boolean)
                                            .join(", ");
                                        if (currentParsed !== serialized) {
                                            setOptionsDraft(serialized);
                                        }
                                    },
                                );

                                return (
                                    <Card.Root variant="outlined">
                                        <div class={nodeCardStyles}>
                                            <div class={nodeHeaderStyles}>
                                                <div>
                                                    <Text
                                                        as="span"
                                                        textStyle="titleSmall"
                                                    >
                                                        {node().id}
                                                    </Text>{" "}
                                                    <Text
                                                        as="span"
                                                        textStyle="bodySmall"
                                                        class={mutedStyles}
                                                    >
                                                        ({node().kind}
                                                        {node().kind === "field"
                                                            ? ` · ${(node() as { fieldType: string }).fieldType}`
                                                            : ""}
                                                        )
                                                    </Text>
                                                </div>
                                                <div class={nodeActionsStyles}>
                                                    <Show
                                                        when={isEditableFieldNode(
                                                            node(),
                                                        )}
                                                    >
                                                        {(_shown) => (
                                                            <Button
                                                                variant="text"
                                                                label={
                                                                    isExpanded()
                                                                        ? "Done"
                                                                        : "Edit"
                                                                }
                                                                onClick={() =>
                                                                    setSelectedIndex(
                                                                        isExpanded()
                                                                            ? null
                                                                            : index(),
                                                                    )
                                                                }
                                                            />
                                                        )}
                                                    </Show>
                                                    <Button
                                                        variant="text"
                                                        label="↑"
                                                        disabled={index() === 0}
                                                        onClick={() =>
                                                            moveNode(
                                                                index(),
                                                                -1,
                                                            )
                                                        }
                                                    />
                                                    <Button
                                                        variant="text"
                                                        label="↓"
                                                        disabled={
                                                            index() >=
                                                            state().nodes
                                                                .length -
                                                                1
                                                        }
                                                        onClick={() =>
                                                            moveNode(index(), 1)
                                                        }
                                                    />
                                                    <Button
                                                        variant="text"
                                                        label="Remove"
                                                        onClick={() =>
                                                            removeNodeAt(
                                                                index(),
                                                            )
                                                        }
                                                    />
                                                </div>
                                            </div>

                                            <Show
                                                when={isExpanded() && draft()}
                                            >
                                                {(d) => (
                                                    <>
                                                        <Separator />
                                                        <div
                                                            class={
                                                                gridTwoStyles
                                                            }
                                                        >
                                                            <TextField
                                                                variant="outlined"
                                                                label="Field ID"
                                                                value={d().id}
                                                                onValueChange={(
                                                                    ev,
                                                                ) =>
                                                                    updateFieldAt(
                                                                        index(),
                                                                        {
                                                                            ...d(),
                                                                            id: ev.value,
                                                                        },
                                                                    )
                                                                }
                                                            />
                                                            <TextField
                                                                variant="outlined"
                                                                label="Label"
                                                                value={
                                                                    d().label
                                                                }
                                                                onValueChange={(
                                                                    ev,
                                                                ) =>
                                                                    updateFieldAt(
                                                                        index(),
                                                                        {
                                                                            ...d(),
                                                                            label: ev.value,
                                                                        },
                                                                    )
                                                                }
                                                            />
                                                        </div>

                                                        <div
                                                            class={
                                                                gridTwoStyles
                                                            }
                                                        >
                                                            <TextField
                                                                variant="outlined"
                                                                label="Visible when path"
                                                                placeholder="/needsShipping"
                                                                value={
                                                                    d()
                                                                        .visibleWhenPath
                                                                }
                                                                onValueChange={(
                                                                    ev,
                                                                ) =>
                                                                    updateFieldAt(
                                                                        index(),
                                                                        {
                                                                            ...d(),
                                                                            visibleWhenPath:
                                                                                ev.value,
                                                                        },
                                                                    )
                                                                }
                                                            />
                                                            <TextField
                                                                variant="outlined"
                                                                label="Equals value"
                                                                placeholder="true"
                                                                value={
                                                                    d()
                                                                        .visibleWhenValue
                                                                }
                                                                onValueChange={(
                                                                    ev,
                                                                ) =>
                                                                    updateFieldAt(
                                                                        index(),
                                                                        {
                                                                            ...d(),
                                                                            visibleWhenValue:
                                                                                ev.value,
                                                                        },
                                                                    )
                                                                }
                                                            />
                                                        </div>

                                                        <div
                                                            class={
                                                                checkRowStyles
                                                            }
                                                        >
                                                            <Checkbox
                                                                checked={
                                                                    d().required
                                                                }
                                                                aria-label="Required field"
                                                                onCheckedChange={(
                                                                    ev,
                                                                ) =>
                                                                    updateFieldAt(
                                                                        index(),
                                                                        {
                                                                            ...d(),
                                                                            required:
                                                                                ev.checked ===
                                                                                true,
                                                                        },
                                                                    )
                                                                }
                                                            />
                                                            <Text
                                                                as="span"
                                                                textStyle="bodyMedium"
                                                            >
                                                                Required
                                                            </Text>
                                                        </div>

                                                        <Show
                                                            when={
                                                                (d()
                                                                    .fieldType ===
                                                                    "choice" ||
                                                                    d()
                                                                        .fieldType ===
                                                                        "multi-choice") &&
                                                                ((
                                                                    node() as {
                                                                        readonly options?: {
                                                                            readonly source?: string;
                                                                        };
                                                                    }
                                                                ).options
                                                                    ?.source ??
                                                                    "static") ===
                                                                    "static"
                                                            }
                                                        >
                                                            {(_shown) => (
                                                                <TextField
                                                                    variant="outlined"
                                                                    label="Options (comma-separated)"
                                                                    value={optionsDraft()}
                                                                    onValueChange={(
                                                                        ev,
                                                                    ) => {
                                                                        setOptionsDraft(
                                                                            ev.value,
                                                                        );
                                                                        const items =
                                                                            ev.value
                                                                                .split(
                                                                                    ",",
                                                                                )
                                                                                .map(
                                                                                    (
                                                                                        part,
                                                                                    ) =>
                                                                                        part.trim(),
                                                                                )
                                                                                .filter(
                                                                                    Boolean,
                                                                                )
                                                                                .map(
                                                                                    (
                                                                                        label,
                                                                                    ) => ({
                                                                                        value: label
                                                                                            .toLowerCase()
                                                                                            .replace(
                                                                                                /\s+/g,
                                                                                                "-",
                                                                                            ),
                                                                                        label,
                                                                                    }),
                                                                                );
                                                                        updateFieldAt(
                                                                            index(),
                                                                            {
                                                                                ...d(),
                                                                                options:
                                                                                    items,
                                                                            },
                                                                        );
                                                                    }}
                                                                />
                                                            )}
                                                        </Show>
                                                    </>
                                                )}
                                            </Show>
                                        </div>
                                    </Card.Root>
                                );
                            }}
                        </For>
                    </>
                )}
            </Show>
        </div>
    );
}
