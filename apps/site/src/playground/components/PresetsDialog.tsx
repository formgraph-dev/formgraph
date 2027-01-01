import { css, cva } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Dialog } from "@pureform/solid-web/dialog";
import { Text } from "@pureform/solid-web/text";
import { Check, LayoutTemplate } from "lucide";
import {
    createEffect,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import { PLAYGROUND_PRESETS } from "../presets";

const bodyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    width: "100%",
    minWidth: "0",
    maxWidth: "100%",
});

const introStyles = css({
    color: "onSurfaceVariant",
});

const listStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    maxHeight: "min(24rem, 55dvh)",
    overflowY: "auto",
    paddingInlineEnd: "0.15rem",
});

const presetItemStyles = cva({
    base: {
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: "0.75rem",
        width: "100%",
        padding: "0.75rem 0.85rem",
        borderRadius: "medium",
        borderWidth: "1px",
        borderStyle: "solid",
        textAlign: "start",
        cursor: "pointer",
        transition:
            "background-color 120ms ease, border-color 120ms ease, color 120ms ease",
    },
    variants: {
        selected: {
            true: {
                borderColor: "primary",
                backgroundColor: "secondaryContainer",
                color: "onSecondaryContainer",
            },
            false: {
                borderColor: "outlineVariant",
                backgroundColor: "surfaceContainerLow",
                color: "onSurface",
                _hover: {
                    backgroundColor: "surfaceContainerHigh",
                },
            },
        },
    },
});

const itemCopyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.2rem",
    minWidth: "0",
});

const itemSummaryStyles = css({
    color: "onSurfaceVariant",
});

const checkBadgeStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: "1.25rem",
    height: "1.25rem",
    borderRadius: "full",
    backgroundColor: "primary",
    color: "onPrimary",
    marginBlockStart: "0.1rem",
});

export interface PresetsDialogProps {
    readonly open: boolean;
    readonly currentPresetId: string;
    readonly onLoadPreset: (presetId: string) => void;
    readonly onClose: () => void;
}

export function PresetsDialog(props: PresetsDialogProps): SolidElement {
    const [selectedId, setSelectedId] = createSignal(
        PLAYGROUND_PRESETS[0]?.id ?? "empty",
    );

    createEffect(
        () => ({ open: props.open, current: props.currentPresetId }),
        ({ open, current }) => {
            if (!open) return;
            const exists = PLAYGROUND_PRESETS.some((p) => p.id === current);
            setSelectedId(
                exists ? current : (PLAYGROUND_PRESETS[0]?.id ?? "empty"),
            );
        },
    );

    const handleConfirm = () => {
        props.onLoadPreset(selectedId());
        props.onClose();
    };

    return (
        <Dialog
            open={props.open}
            onOpenChange={(d) => {
                if (!d.open) props.onClose();
            }}
            headline="Load preset"
            body={
                <div class={bodyStyles}>
                    <Text as="p" textStyle="bodySmall" class={introStyles}>
                        Choose a built-in form template to load into the
                        builder. This replaces the current schema.
                    </Text>

                    <div
                        class={listStyles}
                        role="radiogroup"
                        aria-label="Form presets"
                    >
                        <For each={PLAYGROUND_PRESETS}>
                            {(preset) => {
                                const isSelected = () =>
                                    selectedId() === preset.id;
                                return (
                                    <button
                                        type="button"
                                        role="radio"
                                        aria-checked={
                                            isSelected() ? "true" : "false"
                                        }
                                        class={presetItemStyles({
                                            selected: isSelected(),
                                        })}
                                        onClick={() => setSelectedId(preset.id)}
                                        onDblClick={() => {
                                            setSelectedId(preset.id);
                                            handleConfirm();
                                        }}
                                    >
                                        <div class={itemCopyStyles}>
                                            <Text
                                                as="span"
                                                textStyle="titleSmall"
                                            >
                                                {preset.title}
                                            </Text>
                                            <Text
                                                as="span"
                                                textStyle="bodySmall"
                                                class={itemSummaryStyles}
                                            >
                                                {preset.summary}
                                            </Text>
                                        </div>
                                        <Show when={isSelected()}>
                                            <span
                                                class={checkBadgeStyles}
                                                aria-hidden="true"
                                            >
                                                <LucideIcon
                                                    icon={Check}
                                                    size={13}
                                                />
                                            </span>
                                        </Show>
                                    </button>
                                );
                            }}
                        </For>
                    </div>
                </div>
            }
            actions={
                <>
                    <Button
                        type="button"
                        variant="text"
                        color="error"
                        label="Cancel"
                        onClick={() => props.onClose()}
                    />
                    <Button
                        type="button"
                        variant="filled"
                        label="Load preset"
                        icon={<LucideIcon icon={LayoutTemplate} size={16} />}
                        onClick={handleConfirm}
                    />
                </>
            }
        />
    );
}
