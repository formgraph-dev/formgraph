import { css } from "$css";
import type { Node } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { IconButton } from "@pureform/solid-web/icon-button";
import { NumberField } from "@pureform/solid-web/number-field";
import { Select } from "@pureform/solid-web/select";
import { Slider } from "@pureform/solid-web/slider";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import {
    List,
    Minus,
    Plus,
    RotateCcw,
    SlidersHorizontal,
    Trash2,
} from "lucide";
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
    arraysShallowEqual,
    buttonGroupFullStyles,
    connectedPosition,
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

const stackStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
});

const sliderFieldStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
});

const stepperControlsStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.15rem",
});

const stepperReadoutStyles = css({
    width: "3.5rem",
    paddingBlock: "0.15rem",
    paddingInline: "0.3rem",
    borderRadius: "0.35rem",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    color: "onSurface",
    textAlign: "center",
    textStyle: "labelMedium",
    fontVariantNumeric: "tabular-nums",
    "&::-webkit-outer-spin-button, &::-webkit-inner-spin-button": {
        WebkitAppearance: "none",
        margin: 0,
    },
    appearance: "textfield",
});

const fieldGroupStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.4rem",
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

function OptionalNumberSlider(props: {
    readonly label: string;
    readonly value: number | undefined;
    readonly min: number;
    readonly max: number;
    readonly allowAboveMax?: boolean;
    readonly step?: number;
    readonly emptyLabel?: string;
    readonly onChange: (next: number | undefined) => void;
}): SolidElement {
    const step = () => props.step ?? 1;
    const sliderValue = () =>
        props.value !== undefined
            ? Math.min(props.max, Math.max(props.min, props.value))
            : props.min;

    const decrement = () => {
        if (props.value === undefined) return;
        const next = Math.max(props.min, props.value - step());
        props.onChange(next);
    };

    const increment = () => {
        const base = props.value ?? props.min;
        const next = props.allowAboveMax
            ? base + step()
            : Math.min(props.max, base + step());
        props.onChange(next);
    };

    const handleNumericInput = (raw: string) => {
        const trimmed = raw.trim();
        if (trimmed === "") {
            props.onChange(undefined);
            return;
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) return;
        const clamped = props.allowAboveMax
            ? Math.max(props.min, parsed)
            : Math.min(props.max, Math.max(props.min, parsed));
        props.onChange(clamped);
    };

    return (
        <div class={sliderFieldStyles}>
            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    {props.label}
                </Text>
                <div class={stepperControlsStyles}>
                    <IconButton
                        type="button"
                        size="xsmall"
                        disabled={
                            props.value === undefined ||
                            props.value <= props.min
                        }
                        aria-label={`Decrease ${props.label}`}
                        icon={<LucideIcon icon={Minus} size={14} />}
                        onClick={decrement}
                    />
                    <input
                        type="number"
                        class={stepperReadoutStyles}
                        aria-label={`${props.label} value`}
                        min={props.min}
                        max={props.allowAboveMax ? undefined : props.max}
                        step={step()}
                        placeholder={props.emptyLabel ?? "—"}
                        value={
                            props.value !== undefined ? String(props.value) : ""
                        }
                        onInput={(e) =>
                            handleNumericInput(e.currentTarget.value)
                        }
                    />
                    <IconButton
                        type="button"
                        size="xsmall"
                        disabled={
                            !props.allowAboveMax &&
                            props.value !== undefined &&
                            props.value >= props.max
                        }
                        aria-label={`Increase ${props.label}`}
                        icon={<LucideIcon icon={Plus} size={14} />}
                        onClick={increment}
                    />
                    <ActionTooltip text={`Reset ${props.label}`}>
                        <IconButton
                            type="button"
                            size="xsmall"
                            disabled={props.value === undefined}
                            aria-label={`Reset ${props.label}`}
                            icon={<LucideIcon icon={RotateCcw} size={13} />}
                            onClick={() => props.onChange(undefined)}
                        />
                    </ActionTooltip>
                </div>
            </div>
            <Slider
                aria-label={props.label}
                min={props.min}
                max={props.max}
                step={step()}
                value={sliderValue()}
                onValueChange={(ev) => {
                    const n = Array.isArray(ev.value) ? ev.value[0] : ev.value;
                    if (typeof n === "number" && Number.isFinite(n)) {
                        props.onChange(
                            Math.min(props.max, Math.max(props.min, n)),
                        );
                    }
                }}
            />
        </div>
    );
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

    const fieldStateValue = createMemo(
        () => {
            const current = draft();
            if (!current) return [];
            return [
                ...(current.required ? ["required"] : []),
                ...(current.readOnly ? ["readOnly"] : []),
                ...(current.disabled ? ["disabled"] : []),
            ];
        },
        { equals: arraysShallowEqual },
    );

    const textVariantValue = createMemo(
        () => [draft()?.variant === "textarea" ? "textarea" : "single"],
        { equals: arraysShallowEqual },
    );

    const booleanVariantValue = createMemo(
        () => [draft()?.variant === "switch" ? "switch" : "checkbox"],
        { equals: arraysShallowEqual },
    );

    const granularityValue = createMemo(
        () => [draft()?.granularity ?? "date"],
        { equals: arraysShallowEqual },
    );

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

                    <Select
                        variant="outlined"
                        label="Field type"
                        value={d().fieldType}
                        items={FIELD_TYPE_ITEMS.map((item) => ({
                            value: item.value,
                            label: item.label,
                        }))}
                        onValueChange={(ev) => {
                            if (ev.value) {
                                commit({
                                    fieldType: ev.value as BuilderFieldType,
                                });
                            }
                        }}
                    />

                    <div class={fieldGroupStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            State
                        </Text>
                        <ButtonGroup.Root
                            connected
                            selectable="multiple"
                            size="xsmall"
                            variant="outlined"
                            color="secondary"
                            aria-label="Field state flags"
                            class={buttonGroupFullStyles}
                            value={fieldStateValue()}
                            onValueChange={(ev) => {
                                const set = new Set(ev.value);
                                commit({
                                    required: set.has("required"),
                                    readOnly: set.has("readOnly"),
                                    disabled: set.has("disabled"),
                                });
                            }}
                        >
                            <ButtonGroup.Button
                                value="required"
                                position="first"
                                label="Required"
                            />
                            <ButtonGroup.Button
                                value="readOnly"
                                position="middle"
                                label="Read-only"
                            />
                            <ButtonGroup.Button
                                value="disabled"
                                position="last"
                                label="Disabled"
                            />
                        </ButtonGroup.Root>
                    </div>

                    <Show when={d().fieldType === "text"}>
                        {(_shown) => (
                            <div class={fieldGroupStyles}>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={mutedLabelStyles}
                                >
                                    Display
                                </Text>
                                <ButtonGroup.Root
                                    connected
                                    selectable="single"
                                    size="xsmall"
                                    variant="outlined"
                                    color="secondary"
                                    aria-label="Text display variant"
                                    class={buttonGroupFullStyles}
                                    value={textVariantValue()}
                                    onValueChange={(ev) => {
                                        const next = ev.value[0];
                                        if (!next) return;
                                        commit({
                                            variant:
                                                next === "textarea"
                                                    ? "textarea"
                                                    : "",
                                        });
                                    }}
                                >
                                    {TEXT_VARIANTS.map((v, idx) => (
                                        <ButtonGroup.Button
                                            value={v.value || "single"}
                                            position={connectedPosition(
                                                idx,
                                                TEXT_VARIANTS.length,
                                            )}
                                            label={v.label}
                                        />
                                    ))}
                                </ButtonGroup.Root>
                            </div>
                        )}
                    </Show>

                    <Show when={d().fieldType === "boolean"}>
                        {(_shown) => (
                            <div class={fieldGroupStyles}>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={mutedLabelStyles}
                                >
                                    Style
                                </Text>
                                <ButtonGroup.Root
                                    connected
                                    selectable="single"
                                    size="xsmall"
                                    variant="outlined"
                                    color="secondary"
                                    aria-label="Boolean style variant"
                                    class={buttonGroupFullStyles}
                                    value={booleanVariantValue()}
                                    onValueChange={(ev) => {
                                        const next = ev.value[0];
                                        if (!next) return;
                                        commit({
                                            variant:
                                                next === "switch"
                                                    ? "switch"
                                                    : "",
                                        });
                                    }}
                                >
                                    {BOOLEAN_VARIANTS.map((v, idx) => (
                                        <ButtonGroup.Button
                                            value={v.value || "checkbox"}
                                            position={connectedPosition(
                                                idx,
                                                BOOLEAN_VARIANTS.length,
                                            )}
                                            label={v.label}
                                        />
                                    ))}
                                </ButtonGroup.Root>
                            </div>
                        )}
                    </Show>

                    <Show when={d().fieldType === "date-time"}>
                        {(_shown) => (
                            <div class={fieldGroupStyles}>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={mutedLabelStyles}
                                >
                                    Granularity
                                </Text>
                                <ButtonGroup.Root
                                    connected
                                    selectable="single"
                                    size="xsmall"
                                    variant="outlined"
                                    color="secondary"
                                    aria-label="Date and time granularity"
                                    class={buttonGroupFullStyles}
                                    value={granularityValue()}
                                    onValueChange={(ev) => {
                                        const next = ev.value[0];
                                        if (!next) return;
                                        commit({
                                            granularity: next as
                                                | "date"
                                                | "time"
                                                | "date-time",
                                        });
                                    }}
                                >
                                    {GRANULARITY_ITEMS.map((g, idx) => (
                                        <ButtonGroup.Button
                                            value={g.value}
                                            position={connectedPosition(
                                                idx,
                                                GRANULARITY_ITEMS.length,
                                            )}
                                            label={g.label}
                                        />
                                    ))}
                                </ButtonGroup.Root>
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
                                    <OptionalNumberSlider
                                        label="Min length"
                                        value={d().minLength}
                                        min={0}
                                        max={500}
                                        allowAboveMax
                                        onChange={(minLength) =>
                                            commit({ minLength })
                                        }
                                    />
                                    <OptionalNumberSlider
                                        label="Max length"
                                        value={d().maxLength}
                                        min={0}
                                        max={500}
                                        allowAboveMax
                                        onChange={(maxLength) =>
                                            commit({ maxLength })
                                        }
                                    />
                                </>
                            )}
                        </Show>
                        <Show when={d().fieldType === "number"}>
                            {(_isNum) => (
                                <div class={stackStyles}>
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
                                    <OptionalNumberSlider
                                        label="Precision (decimals)"
                                        value={d().precision}
                                        min={0}
                                        max={10}
                                        onChange={(precision) =>
                                            commit({ precision })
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

    const behaviorValue = createMemo(
        () => {
            const current = draft();
            if (!current) return [];
            return [
                ...(current.step ? ["step"] : []),
                ...(current.dataScope ? ["dataScope"] : []),
            ];
        },
        { equals: arraysShallowEqual },
    );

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
                    <div class={fieldGroupStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Behavior
                        </Text>
                        <ButtonGroup.Root
                            connected
                            selectable="multiple"
                            size="xsmall"
                            variant="outlined"
                            color="secondary"
                            aria-label="Group behavior options"
                            class={buttonGroupFullStyles}
                            value={behaviorValue()}
                            onValueChange={(ev) => {
                                const set = new Set(ev.value);
                                commit({
                                    step: set.has("step"),
                                    dataScope: set.has("dataScope"),
                                });
                            }}
                        >
                            <ButtonGroup.Button
                                value="step"
                                position="first"
                                label="Wizard step"
                            />
                            <ButtonGroup.Button
                                value="dataScope"
                                position="last"
                                label="Nested data scope"
                            />
                        </ButtonGroup.Root>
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

    const toneValue = createMemo(() => [draft()?.tone ?? "info"], {
        equals: arraysShallowEqual,
    });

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
                    <div class={fieldGroupStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Tone
                        </Text>
                        <ButtonGroup.Root
                            connected
                            selectable="single"
                            size="xsmall"
                            variant="outlined"
                            color="secondary"
                            aria-label="Callout tone"
                            class={buttonGroupFullStyles}
                            value={toneValue()}
                            onValueChange={(ev) => {
                                const next = ev.value[0];
                                if (!next) return;
                                commit({
                                    tone: next as BuilderContentDraft["tone"],
                                });
                            }}
                        >
                            {TONE_ITEMS.map((t, idx) => (
                                <ButtonGroup.Button
                                    value={t.value}
                                    position={connectedPosition(
                                        idx,
                                        TONE_ITEMS.length,
                                    )}
                                    label={t.label}
                                />
                            ))}
                        </ButtonGroup.Root>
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
                        <OptionalNumberSlider
                            label="Min items"
                            value={d().minItems}
                            min={0}
                            max={50}
                            allowAboveMax
                            onChange={(minItems) => commit({ minItems })}
                        />
                        <OptionalNumberSlider
                            label="Max items"
                            value={d().maxItems}
                            min={0}
                            max={50}
                            allowAboveMax
                            onChange={(maxItems) => commit({ maxItems })}
                        />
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
