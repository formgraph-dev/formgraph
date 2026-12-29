import { css } from "$css";
import type { Node } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Chip } from "@pureform/solid-web/chip";
import { IconButton } from "@pureform/solid-web/icon-button";
import { NumberField } from "@pureform/solid-web/number-field";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { List, Plus, SlidersHorizontal, Trash2 } from "lucide";
import { createMemo, For, Show, type Element as SolidElement } from "solid-js";

import {
    arrayDraftToNode,
    builderDraftToNode,
    contentDraftToNode,
    groupDraftToNode,
    isProviderBackedChoice,
    nodeToArrayDraft,
    nodeToBuilderDraft,
    nodeToContentDraft,
    nodeToGroupDraft,
    type BuilderArrayDraft,
    type BuilderContentDraft,
    type BuilderFieldDraft,
    type BuilderFieldType,
    type BuilderGroupDraft,
    type BuilderOption,
} from "../builderModel";
import { ActionTooltip } from "./ActionTooltip";
import {
    InspectorSection,
    LayoutSection,
    VisibilitySection,
} from "./InspectorSection";

const inspectorWrapStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
});

const sectionTitleStyles = css({
    color: "onSurfaceVariant",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
});

const gridTwoStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.6rem",
});

const chipRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.35rem",
});

const rowBetweenStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const optionsListStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
});

const optionRowStyles = css({
    display: "grid",
    gridTemplateColumns: "1fr 1fr auto",
    alignItems: "center",
    gap: "0.5rem",
});

const mutedInfoStyles = css({
    padding: "0.5rem 0.75rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerLow",
    color: "onSurfaceVariant",
});

const mutedLabelStyles = css({
    color: "onSurfaceVariant",
});

const FIELD_TYPE_ITEMS: readonly {
    readonly value: BuilderFieldType;
    readonly label: string;
}[] = [
    { value: "text", label: "Text" },
    { value: "number", label: "Number" },
    { value: "boolean", label: "Boolean" },
    { value: "date-time", label: "Date / Time" },
    { value: "choice", label: "Choice" },
    { value: "multi-choice", label: "Multi-choice" },
];

const TEXT_VARIANTS = [
    { value: "", label: "Single-line" },
    { value: "textarea", label: "Textarea" },
] as const;

const BOOLEAN_VARIANTS = [
    { value: "", label: "Checkbox" },
    { value: "switch", label: "Switch" },
] as const;

const GRANULARITY_ITEMS = [
    { value: "date", label: "Date" },
    { value: "time", label: "Time" },
    { value: "date-time", label: "Date & Time" },
] as const;

const TONE_ITEMS: readonly {
    readonly value: BuilderContentDraft["tone"];
    readonly label: string;
}[] = [
    { value: "neutral", label: "Neutral" },
    { value: "info", label: "Info" },
    { value: "warning", label: "Warning" },
    { value: "error", label: "Error" },
    { value: "success", label: "Success" },
];

function parseOptionalNumber(d: {
    readonly value: string;
    readonly valueAsNumber: number;
}): number | undefined {
    if (d.value === "" || Number.isNaN(d.valueAsNumber)) return undefined;
    return Number.isFinite(d.valueAsNumber) ? d.valueAsNumber : undefined;
}

export function FieldInspector(props: {
    readonly node: Node;
    readonly idError?: string;
    readonly containerTracks?: number;
    readonly onUpdate: (next: Node) => void;
}): SolidElement {
    const draft = createMemo(() => nodeToBuilderDraft(props.node));
    const providerId = createMemo(() => isProviderBackedChoice(props.node));

    const commit = (patch: Partial<BuilderFieldDraft>) => {
        const current = draft();
        if (!current) return;
        props.onUpdate(
            builderDraftToNode({ ...current, ...patch }, props.node),
        );
    };

    const updateOption = (optIndex: number, patch: Partial<BuilderOption>) => {
        const current = draft();
        if (!current) return;
        const next = current.options.map((opt, i) =>
            i === optIndex ? { ...opt, ...patch } : opt,
        );
        commit({ options: next });
    };

    const addOption = () => {
        const current = draft();
        if (!current) return;
        const n = current.options.length + 1;
        commit({
            options: [
                ...current.options,
                { value: `option-${n}`, label: `Option ${n}` },
            ],
        });
    };

    const removeOption = (optIndex: number) => {
        const current = draft();
        if (!current) return;
        commit({
            options: current.options.filter((_, i) => i !== optIndex),
        });
    };

    const detailsSummary = createMemo(() => {
        const current = draft();
        if (!current) return undefined;
        const parts: string[] = [];
        if (current.description) parts.push("help text");
        if (current.placeholder) parts.push("placeholder");
        if (
            current.minLength !== undefined ||
            current.maxLength !== undefined
        ) {
            parts.push("length");
        }
        if (current.min !== undefined || current.max !== undefined) {
            parts.push("range");
        }
        if (current.step !== undefined) parts.push(`step ${current.step}`);
        if (current.precision !== undefined) {
            parts.push(`${current.precision}dp`);
        }
        return parts.length > 0 ? parts.join(" · ") : undefined;
    });

    return (
        <Show when={draft()}>
            {(d) => (
                <div class={inspectorWrapStyles}>
                    <TextField
                        variant="outlined"
                        label="Field ID"
                        value={d().id}
                        error={props.idError}
                        onValueChange={(ev) => commit({ id: ev.value })}
                    />
                    <TextField
                        variant="outlined"
                        label="Label"
                        value={d().label}
                        onValueChange={(ev) => commit({ label: ev.value })}
                    />

                    <div class={rowBetweenStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Type
                        </Text>
                        <div class={chipRowStyles}>
                            <For
                                each={FIELD_TYPE_ITEMS}
                                keyed={(item) => item.value}
                            >
                                {(item) => (
                                    <Chip
                                        type="button"
                                        density="-2"
                                        label={item().label}
                                        selected={
                                            d().fieldType === item().value
                                        }
                                        onSelectedChange={() =>
                                            commit({
                                                fieldType: item().value,
                                            })
                                        }
                                    />
                                )}
                            </For>
                        </div>
                    </div>

                    <div class={chipRowStyles}>
                        <Chip
                            type="button"
                            density="-1"
                            label="Required"
                            selected={d().required}
                            onSelectedChange={(ev) =>
                                commit({ required: ev.selected })
                            }
                        />
                        <Chip
                            type="button"
                            density="-1"
                            label="Read-only"
                            selected={Boolean(d().readOnly)}
                            onSelectedChange={(ev) =>
                                commit({ readOnly: ev.selected })
                            }
                        />
                        <Chip
                            type="button"
                            density="-1"
                            label="Disabled"
                            selected={Boolean(d().disabled)}
                            onSelectedChange={(ev) =>
                                commit({ disabled: ev.selected })
                            }
                        />
                    </div>

                    <Show when={d().fieldType === "text"}>
                        {(_shown) => (
                            <div class={rowBetweenStyles}>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={mutedLabelStyles}
                                >
                                    Display
                                </Text>
                                <div class={chipRowStyles}>
                                    <For
                                        each={TEXT_VARIANTS}
                                        keyed={(v) => v.label}
                                    >
                                        {(v) => (
                                            <Chip
                                                type="button"
                                                density="-2"
                                                label={v().label}
                                                selected={
                                                    (d().variant === "textarea"
                                                        ? "textarea"
                                                        : "") === v().value
                                                }
                                                onSelectedChange={() =>
                                                    commit({
                                                        variant: v().value,
                                                    })
                                                }
                                            />
                                        )}
                                    </For>
                                </div>
                            </div>
                        )}
                    </Show>

                    <Show when={d().fieldType === "boolean"}>
                        {(_shown) => (
                            <div class={rowBetweenStyles}>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={mutedLabelStyles}
                                >
                                    Style
                                </Text>
                                <div class={chipRowStyles}>
                                    <For
                                        each={BOOLEAN_VARIANTS}
                                        keyed={(v) => v.label}
                                    >
                                        {(v) => (
                                            <Chip
                                                type="button"
                                                density="-2"
                                                label={v().label}
                                                selected={
                                                    (d().variant === "switch"
                                                        ? "switch"
                                                        : "") === v().value
                                                }
                                                onSelectedChange={() =>
                                                    commit({
                                                        variant: v().value,
                                                    })
                                                }
                                            />
                                        )}
                                    </For>
                                </div>
                            </div>
                        )}
                    </Show>

                    <Show when={d().fieldType === "date-time"}>
                        {(_shown) => (
                            <div class={rowBetweenStyles}>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={mutedLabelStyles}
                                >
                                    Granularity
                                </Text>
                                <div class={chipRowStyles}>
                                    <For
                                        each={GRANULARITY_ITEMS}
                                        keyed={(g) => g.value}
                                    >
                                        {(g) => (
                                            <Chip
                                                type="button"
                                                density="-2"
                                                label={g().label}
                                                selected={
                                                    (d().granularity ??
                                                        "date") === g().value
                                                }
                                                onSelectedChange={() =>
                                                    commit({
                                                        granularity: g().value,
                                                    })
                                                }
                                            />
                                        )}
                                    </For>
                                </div>
                            </div>
                        )}
                    </Show>

                    <Show
                        when={
                            d().fieldType === "choice" ||
                            d().fieldType === "multi-choice"
                        }
                    >
                        {(_shown) => (
                            <InspectorSection
                                title="Options"
                                icon={List}
                                summary={
                                    providerId()
                                        ? `provider: ${providerId()}`
                                        : `${d().options.length} items`
                                }
                            >
                                <Show
                                    when={!providerId()}
                                    fallback={
                                        <div class={mutedInfoStyles}>
                                            <Text as="p" textStyle="bodySmall">
                                                Options loaded from async
                                                provider:{" "}
                                                <strong>{providerId()}</strong>{" "}
                                                (edit in the Data Sources tab).
                                            </Text>
                                        </div>
                                    }
                                >
                                    {(_isStatic) => (
                                        <div class={optionsListStyles}>
                                            <For
                                                each={d().options}
                                                keyed={false}
                                            >
                                                {(opt, optIdx) => (
                                                    <div
                                                        class={optionRowStyles}
                                                    >
                                                        <TextField
                                                            variant="outlined"
                                                            label="Label"
                                                            value={opt().label}
                                                            onValueChange={(
                                                                ev,
                                                            ) =>
                                                                updateOption(
                                                                    optIdx,
                                                                    {
                                                                        label: ev.value,
                                                                    },
                                                                )
                                                            }
                                                        />
                                                        <TextField
                                                            variant="outlined"
                                                            label="Value"
                                                            value={opt().value}
                                                            onValueChange={(
                                                                ev,
                                                            ) =>
                                                                updateOption(
                                                                    optIdx,
                                                                    {
                                                                        value: ev.value,
                                                                    },
                                                                )
                                                            }
                                                        />
                                                        <ActionTooltip
                                                            text={
                                                                d().options
                                                                    .length <= 1
                                                                    ? "At least one option required"
                                                                    : "Remove option"
                                                            }
                                                        >
                                                            <IconButton
                                                                type="button"
                                                                size="small"
                                                                color="error"
                                                                aria-label={`Remove option ${opt().label || optIdx + 1}`}
                                                                disabled={
                                                                    d().options
                                                                        .length <=
                                                                    1
                                                                }
                                                                icon={
                                                                    <LucideIcon
                                                                        icon={
                                                                            Trash2
                                                                        }
                                                                        size={
                                                                            16
                                                                        }
                                                                    />
                                                                }
                                                                onClick={() =>
                                                                    removeOption(
                                                                        optIdx,
                                                                    )
                                                                }
                                                            />
                                                        </ActionTooltip>
                                                    </div>
                                                )}
                                            </For>
                                            <div>
                                                <Button
                                                    type="button"
                                                    variant="tonal"
                                                    size="small"
                                                    label="Add option"
                                                    icon={
                                                        <LucideIcon
                                                            icon={Plus}
                                                            size={16}
                                                        />
                                                    }
                                                    onClick={addOption}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </Show>
                            </InspectorSection>
                        )}
                    </Show>

                    <InspectorSection
                        title="Details & limits"
                        icon={SlidersHorizontal}
                        summary={detailsSummary()}
                    >
                        <TextField
                            variant="outlined"
                            label="Description"
                            placeholder="Helper text shown under the field"
                            value={d().description}
                            onValueChange={(ev) =>
                                commit({ description: ev.value })
                            }
                        />
                        <Show when={d().fieldType === "text"}>
                            {(_isText) => (
                                <>
                                    <TextField
                                        variant="outlined"
                                        label="Placeholder"
                                        value={d().placeholder}
                                        onValueChange={(ev) =>
                                            commit({ placeholder: ev.value })
                                        }
                                    />
                                    <div class={gridTwoStyles}>
                                        <NumberField
                                            variant="outlined"
                                            label="Min length"
                                            min={0}
                                            step={1}
                                            value={
                                                d().minLength !== undefined
                                                    ? String(d().minLength)
                                                    : ""
                                            }
                                            onValueChange={(ev) =>
                                                commit({
                                                    minLength:
                                                        parseOptionalNumber(ev),
                                                })
                                            }
                                        />
                                        <NumberField
                                            variant="outlined"
                                            label="Max length"
                                            min={0}
                                            step={1}
                                            value={
                                                d().maxLength !== undefined
                                                    ? String(d().maxLength)
                                                    : ""
                                            }
                                            onValueChange={(ev) =>
                                                commit({
                                                    maxLength:
                                                        parseOptionalNumber(ev),
                                                })
                                            }
                                        />
                                    </div>
                                </>
                            )}
                        </Show>
                        <Show when={d().fieldType === "number"}>
                            {(_isNum) => (
                                <div class={gridTwoStyles}>
                                    <NumberField
                                        variant="outlined"
                                        label="Min"
                                        value={
                                            d().min !== undefined
                                                ? String(d().min)
                                                : ""
                                        }
                                        onValueChange={(ev) =>
                                            commit({
                                                min: parseOptionalNumber(ev),
                                            })
                                        }
                                    />
                                    <NumberField
                                        variant="outlined"
                                        label="Max"
                                        value={
                                            d().max !== undefined
                                                ? String(d().max)
                                                : ""
                                        }
                                        onValueChange={(ev) =>
                                            commit({
                                                max: parseOptionalNumber(ev),
                                            })
                                        }
                                    />
                                    <NumberField
                                        variant="outlined"
                                        label="Step"
                                        min={0}
                                        value={
                                            d().step !== undefined
                                                ? String(d().step)
                                                : ""
                                        }
                                        onValueChange={(ev) =>
                                            commit({
                                                step: parseOptionalNumber(ev),
                                            })
                                        }
                                    />
                                    <NumberField
                                        variant="outlined"
                                        label="Precision"
                                        min={0}
                                        max={10}
                                        step={1}
                                        value={
                                            d().precision !== undefined
                                                ? String(d().precision)
                                                : ""
                                        }
                                        onValueChange={(ev) =>
                                            commit({
                                                precision:
                                                    parseOptionalNumber(ev),
                                            })
                                        }
                                    />
                                </div>
                            )}
                        </Show>
                    </InspectorSection>

                    <LayoutSection
                        layout={d().layout}
                        containerTracks={props.containerTracks}
                        onChange={(layout) => commit({ layout })}
                    />

                    <VisibilitySection
                        path={d().visibleWhenPath}
                        value={d().visibleWhenValue}
                        onChange={(path, value) =>
                            commit({
                                visibleWhenPath: path,
                                visibleWhenValue: value,
                            })
                        }
                    />
                </div>
            )}
        </Show>
    );
}

export function GroupInspector(props: {
    readonly node: Node;
    readonly idError?: string;
    readonly containerTracks?: number;
    readonly onTracksChange?: () => void;
    readonly onTracksHoldChange?: (holding: boolean) => void;
    readonly onUpdate: (next: Node) => void;
    readonly childrenEditor?: SolidElement;
}): SolidElement {
    const draft = createMemo(() => nodeToGroupDraft(props.node));

    const commit = (patch: Partial<BuilderGroupDraft>) => {
        const current = draft();
        if (!current) return;
        props.onUpdate(groupDraftToNode({ ...current, ...patch }, props.node));
    };

    return (
        <Show when={draft()}>
            {(d) => (
                <div class={inspectorWrapStyles}>
                    <TextField
                        variant="outlined"
                        label="Group ID"
                        value={d().id}
                        error={props.idError}
                        onValueChange={(ev) => commit({ id: ev.value })}
                    />
                    <TextField
                        variant="outlined"
                        label="Label"
                        value={d().label}
                        onValueChange={(ev) => commit({ label: ev.value })}
                    />
                    <div class={chipRowStyles}>
                        <Chip
                            type="button"
                            density="-1"
                            label="Wizard step"
                            selected={d().step}
                            onSelectedChange={(ev) =>
                                commit({ step: ev.selected })
                            }
                        />
                        <Chip
                            type="button"
                            density="-1"
                            label="Nested data scope"
                            selected={d().dataScope}
                            onSelectedChange={(ev) =>
                                commit({ dataScope: ev.selected })
                            }
                        />
                    </div>
                    <LayoutSection
                        layout={d().layout}
                        containerTracks={props.containerTracks}
                        onChange={(layout) => commit({ layout })}
                        tracks={d().tracks}
                        onChangeTracks={(tracks) => {
                            commit({ tracks });
                            props.onTracksChange?.();
                        }}
                        onTracksHoldChange={props.onTracksHoldChange}
                        columns={d().columns}
                        onChangeColumns={(columns) => commit({ columns })}
                    />
                    <VisibilitySection
                        path={d().visibleWhenPath}
                        value={d().visibleWhenValue}
                        onChange={(path, value) =>
                            commit({
                                visibleWhenPath: path,
                                visibleWhenValue: value,
                            })
                        }
                    />
                    <Show when={props.childrenEditor}>
                        {(editor) => (
                            <>
                                <Text
                                    as="p"
                                    textStyle="labelSmall"
                                    class={sectionTitleStyles}
                                >
                                    Group fields
                                </Text>
                                {editor()}
                            </>
                        )}
                    </Show>
                </div>
            )}
        </Show>
    );
}

export function ContentInspector(props: {
    readonly node: Node;
    readonly idError?: string;
    readonly containerTracks?: number;
    readonly onUpdate: (next: Node) => void;
}): SolidElement {
    const draft = createMemo(() => nodeToContentDraft(props.node));

    const commit = (patch: Partial<BuilderContentDraft>) => {
        const current = draft();
        if (!current) return;
        props.onUpdate(
            contentDraftToNode({ ...current, ...patch }, props.node),
        );
    };

    return (
        <Show when={draft()}>
            {(d) => (
                <div class={inspectorWrapStyles}>
                    <TextField
                        variant="outlined"
                        label="Callout ID"
                        value={d().id}
                        error={props.idError}
                        onValueChange={(ev) => commit({ id: ev.value })}
                    />
                    <TextField
                        variant="outlined"
                        label="Title"
                        value={d().label}
                        onValueChange={(ev) => commit({ label: ev.value })}
                    />
                    <div class={rowBetweenStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Tone
                        </Text>
                        <div class={chipRowStyles}>
                            <For each={TONE_ITEMS} keyed={(t) => t.value}>
                                {(t) => (
                                    <Chip
                                        type="button"
                                        density="-2"
                                        label={t().label}
                                        selected={d().tone === t().value}
                                        onSelectedChange={() =>
                                            commit({ tone: t().value })
                                        }
                                    />
                                )}
                            </For>
                        </div>
                    </div>
                    <TextArea
                        variant="outlined"
                        rows={2}
                        label="Message"
                        value={d().description}
                        onValueChange={(ev) =>
                            commit({ description: ev.value })
                        }
                    />
                    <LayoutSection
                        layout={d().layout}
                        containerTracks={props.containerTracks}
                        onChange={(layout) => commit({ layout })}
                    />
                    <VisibilitySection
                        path={d().visibleWhenPath}
                        value={d().visibleWhenValue}
                        onChange={(path, value) =>
                            commit({
                                visibleWhenPath: path,
                                visibleWhenValue: value,
                            })
                        }
                    />
                </div>
            )}
        </Show>
    );
}

export function ArrayInspector(props: {
    readonly node: Node;
    readonly idError?: string;
    readonly containerTracks?: number;
    readonly onTracksChange?: () => void;
    readonly onTracksHoldChange?: (holding: boolean) => void;
    readonly onUpdate: (next: Node) => void;
    readonly itemChildrenEditor?: SolidElement;
}): SolidElement {
    const draft = createMemo(() => nodeToArrayDraft(props.node));

    const commit = (patch: Partial<BuilderArrayDraft>) => {
        const current = draft();
        if (!current) return;
        props.onUpdate(arrayDraftToNode({ ...current, ...patch }, props.node));
    };

    const boundsSummary = createMemo(() => {
        const current = draft();
        if (!current) return undefined;
        const parts: string[] = [];
        if (current.minItems !== undefined) {
            parts.push(`min ${current.minItems}`);
        }
        if (current.maxItems !== undefined) {
            parts.push(`max ${current.maxItems}`);
        }
        return parts.length > 0 ? parts.join(" · ") : undefined;
    });

    return (
        <Show when={draft()}>
            {(d) => (
                <div class={inspectorWrapStyles}>
                    <TextField
                        variant="outlined"
                        label="Array ID"
                        value={d().id}
                        error={props.idError}
                        onValueChange={(ev) => commit({ id: ev.value })}
                    />
                    <TextField
                        variant="outlined"
                        label="Label"
                        value={d().label}
                        onValueChange={(ev) => commit({ label: ev.value })}
                    />
                    <InspectorSection
                        title="Item limits"
                        icon={SlidersHorizontal}
                        summary={boundsSummary()}
                    >
                        <div class={gridTwoStyles}>
                            <NumberField
                                variant="outlined"
                                label="Min items"
                                min={0}
                                step={1}
                                value={
                                    d().minItems !== undefined
                                        ? String(d().minItems)
                                        : ""
                                }
                                onValueChange={(ev) =>
                                    commit({
                                        minItems: parseOptionalNumber(ev),
                                    })
                                }
                            />
                            <NumberField
                                variant="outlined"
                                label="Max items"
                                min={0}
                                step={1}
                                value={
                                    d().maxItems !== undefined
                                        ? String(d().maxItems)
                                        : ""
                                }
                                onValueChange={(ev) =>
                                    commit({
                                        maxItems: parseOptionalNumber(ev),
                                    })
                                }
                            />
                        </div>
                    </InspectorSection>
                    <LayoutSection
                        layout={d().layout}
                        containerTracks={props.containerTracks}
                        onChange={(layout) => commit({ layout })}
                        tracks={d().itemIsGroup ? d().itemTracks : undefined}
                        onChangeTracks={
                            d().itemIsGroup
                                ? (itemTracks) => {
                                      commit({ itemTracks });
                                      props.onTracksChange?.();
                                  }
                                : undefined
                        }
                        onTracksHoldChange={
                            d().itemIsGroup
                                ? props.onTracksHoldChange
                                : undefined
                        }
                        columns={d().itemIsGroup ? d().itemColumns : undefined}
                        onChangeColumns={
                            d().itemIsGroup
                                ? (itemColumns) => commit({ itemColumns })
                                : undefined
                        }
                    />
                    <VisibilitySection
                        path={d().visibleWhenPath}
                        value={d().visibleWhenValue}
                        onChange={(path, value) =>
                            commit({
                                visibleWhenPath: path,
                                visibleWhenValue: value,
                            })
                        }
                    />
                    <Show when={props.itemChildrenEditor}>
                        {(editor) => (
                            <>
                                <Text
                                    as="p"
                                    textStyle="labelSmall"
                                    class={sectionTitleStyles}
                                >
                                    Row item fields
                                </Text>
                                {editor()}
                            </>
                        )}
                    </Show>
                </div>
            )}
        </Show>
    );
}
