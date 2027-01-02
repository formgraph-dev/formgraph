import { css, cva } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { Card } from "@pureform/solid-web/card";
import { Chip } from "@pureform/solid-web/chip";
import { CopyButton } from "@pureform/solid-web/copy-button";
import { Tabs } from "@pureform/solid-web/tabs";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import { Play, Send, SlidersHorizontal, Trash2 } from "lucide";
import {
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import type {
    MockSubmitBehavior,
    MockSubmitConfig,
    SubmissionRecord,
} from "../dataSources";
import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";
import {
    arraysShallowEqual,
    buttonGroupFullStyles,
    connectedPosition,
    InspectorSection,
} from "./InspectorSection";

const panelStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.85rem",
});

const cardInnerStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
    padding: "0.75rem",
});

const gridStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.65rem",
});

const headerRowStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const settingGroupStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
});

const chipRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.35rem",
});

const mutedLabelStyles = css({
    color: "onSurfaceVariant",
});

const statusPillStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        paddingBlock: "0.1rem",
        paddingInline: "0.5rem",
        borderRadius: "full",
        textStyle: "labelSmall",
        fontWeight: "600",
        textTransform: "uppercase",
    },
    variants: {
        tone: {
            accepted: {
                backgroundColor: "primaryContainer",
                color: "onPrimaryContainer",
            },
            rejected: {
                backgroundColor: "errorContainer",
                color: "onErrorContainer",
            },
        },
    },
});

const metaRowStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.45rem",
    flexWrap: "wrap",
    minWidth: "0",
});

const metaTextStyles = css({
    color: "onSurfaceVariant",
    fontVariantNumeric: "tabular-nums",
});

const preWrapStyles = css({
    position: "relative",
});

const preStyles = css({
    margin: "0",
    padding: "0.7rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerLowest",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    overflowX: "auto",
    maxHeight: "16rem",
    textStyle: "code",
    fontSize: "0.78rem",
});

const emptyStateStyles = css({
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    gap: "0.6rem",
    padding: "1.75rem 1.25rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
});

const emptyIconWrapStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "2.5rem",
    height: "2.5rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
});

const emptyTextStyles = css({
    color: "onSurfaceVariant",
    maxWidth: "24rem",
});

const listStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const BEHAVIOR_ITEMS: readonly {
    readonly value: MockSubmitBehavior;
    readonly label: string;
    readonly short: string;
}[] = [
    { value: "accept", label: "Accept (200 OK)", short: "200 OK" },
    {
        value: "reject-field",
        label: "Reject with field error (422)",
        short: "422 Field Error",
    },
    { value: "network-error", label: "Network failure (503)", short: "503" },
];

const DELAY_ITEMS: readonly {
    readonly value: number;
    readonly label: string;
}[] = [
    { value: 0, label: "0 ms" },
    { value: 200, label: "200 ms" },
    { value: 800, label: "800 ms" },
];

export interface SubmissionsInspectorProps {
    readonly config: MockSubmitConfig;
    readonly submissions: readonly SubmissionRecord[];
    readonly fieldPaths?: readonly string[];
    readonly isEditMode?: boolean;
    readonly onSwitchToLive?: () => void;
    readonly onChangeConfig: (next: MockSubmitConfig) => void;
    readonly onClear: () => void;
}

export function SubmissionsInspector(
    props: SubmissionsInspectorProps,
): SolidElement {
    const [confirmClearOpen, setConfirmClearOpen] = createSignal(false);

    const configSummary = createMemo(() => {
        const b =
            BEHAVIOR_ITEMS.find((i) => i.value === props.config.behavior)
                ?.short ?? props.config.behavior;
        const parts = [b, `${props.config.delayMs}ms`];
        if (
            props.config.behavior === "reject-field" &&
            props.config.rejectPath
        ) {
            parts.push(props.config.rejectPath);
        }
        return parts.join(" · ");
    });

    const behaviorValue = createMemo(() => [props.config.behavior], {
        equals: arraysShallowEqual,
    });

    const delayValue = createMemo(() => [String(props.config.delayMs)], {
        equals: arraysShallowEqual,
    });

    return (
        <div class={panelStyles}>
            <InspectorSection
                title="Mock Submit Target"
                icon={SlidersHorizontal}
                summary={configSummary()}
                defaultOpen={props.submissions.length === 0}
            >
                <div class={settingGroupStyles}>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={mutedLabelStyles}
                    >
                        Response behavior
                    </Text>
                    <ButtonGroup.Root
                        connected
                        selectable="single"
                        size="xsmall"
                        variant="outlined"
                        color="secondary"
                        aria-label="Response behavior"
                        class={buttonGroupFullStyles}
                        value={behaviorValue()}
                        onValueChange={(d) => {
                            const next = d.value[0];
                            if (next) {
                                props.onChangeConfig({
                                    ...props.config,
                                    behavior: next as MockSubmitBehavior,
                                });
                            }
                        }}
                    >
                        {BEHAVIOR_ITEMS.map((item, idx) => (
                            <ActionTooltip text={item.label} fullWidth>
                                <ButtonGroup.Button
                                    value={item.value}
                                    position={connectedPosition(
                                        idx,
                                        BEHAVIOR_ITEMS.length,
                                    )}
                                    label={item.label}
                                />
                            </ActionTooltip>
                        ))}
                    </ButtonGroup.Root>
                </div>
                <div class={settingGroupStyles}>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={mutedLabelStyles}
                    >
                        Simulated latency
                    </Text>
                    <ButtonGroup.Root
                        connected
                        selectable="single"
                        size="xsmall"
                        variant="outlined"
                        color="secondary"
                        aria-label="Simulated latency"
                        class={buttonGroupFullStyles}
                        value={delayValue()}
                        onValueChange={(d) => {
                            const next = d.value[0];
                            if (next) {
                                props.onChangeConfig({
                                    ...props.config,
                                    delayMs: Number(next),
                                });
                            }
                        }}
                    >
                        {DELAY_ITEMS.map((item, idx) => (
                            <ButtonGroup.Button
                                value={String(item.value)}
                                position={connectedPosition(
                                    idx,
                                    DELAY_ITEMS.length,
                                )}
                                label={item.label}
                            />
                        ))}
                    </ButtonGroup.Root>
                </div>
                <Show when={props.config.behavior === "reject-field"}>
                    {(_shown) => (
                        <>
                            <div class={gridStyles}>
                                <TextField
                                    variant="outlined"
                                    label="Rejected field path"
                                    placeholder="/email"
                                    value={props.config.rejectPath}
                                    onValueChange={(d) =>
                                        props.onChangeConfig({
                                            ...props.config,
                                            rejectPath: d.value,
                                        })
                                    }
                                />
                                <TextField
                                    variant="outlined"
                                    label="Server error message"
                                    value={props.config.rejectMessage}
                                    onValueChange={(d) =>
                                        props.onChangeConfig({
                                            ...props.config,
                                            rejectMessage: d.value,
                                        })
                                    }
                                />
                            </div>
                            <Show
                                when={
                                    props.fieldPaths &&
                                    props.fieldPaths.length > 0
                                }
                            >
                                <div class={settingGroupStyles}>
                                    <Text
                                        as="span"
                                        textStyle="labelSmall"
                                        class={mutedLabelStyles}
                                    >
                                        Schema field paths
                                    </Text>
                                    <div class={chipRowStyles}>
                                        <For
                                            each={props.fieldPaths!.slice(
                                                0,
                                                12,
                                            )}
                                            keyed={(p) => p}
                                        >
                                            {(path) => (
                                                <Chip
                                                    type="button"
                                                    density="-2"
                                                    label={path()}
                                                    selected={
                                                        props.config
                                                            .rejectPath ===
                                                        path()
                                                    }
                                                    onSelectedChange={() =>
                                                        props.onChangeConfig({
                                                            ...props.config,
                                                            rejectPath: path(),
                                                        })
                                                    }
                                                />
                                            )}
                                        </For>
                                    </div>
                                </div>
                            </Show>
                        </>
                    )}
                </Show>
            </InspectorSection>

            <div class={headerRowStyles}>
                <Text as="h3" textStyle="titleSmall">
                    Recorded Submissions ({props.submissions.length})
                </Text>
                <Show when={props.submissions.length > 0}>
                    <Button
                        type="button"
                        variant="text"
                        size="small"
                        color="error"
                        label="Clear log"
                        icon={<LucideIcon icon={Trash2} size={14} />}
                        onClick={() => setConfirmClearOpen(true)}
                    />
                </Show>
            </div>

            <Show
                when={props.submissions.length > 0}
                fallback={
                    <div class={emptyStateStyles}>
                        <div class={emptyIconWrapStyles}>
                            <LucideIcon icon={Send} size={18} />
                        </div>
                        <Text as="h4" textStyle="titleSmall">
                            No submissions yet
                        </Text>
                        <Text
                            as="p"
                            textStyle="bodySmall"
                            class={emptyTextStyles}
                        >
                            {props.isEditMode
                                ? "Switch to Live mode and submit the form to inspect serialized payloads and mock server responses."
                                : "Submit the form on the canvas to inspect serialized payloads and mock server responses here."}
                        </Text>
                        <Show when={props.isEditMode && props.onSwitchToLive}>
                            <Button
                                type="button"
                                variant="filled"
                                size="small"
                                label="Switch to Live mode"
                                icon={<LucideIcon icon={Play} size={15} />}
                                onClick={() => props.onSwitchToLive?.()}
                            />
                        </Show>
                    </div>
                }
            >
                {(_shown) => (
                    <div class={listStyles}>
                        <For each={props.submissions} keyed={(sub) => sub.id}>
                            {(sub) => {
                                const [viewTab, setViewTab] = createSignal<
                                    "payload" | "response"
                                >("payload");
                                const formattedPayload = () =>
                                    JSON.stringify(sub().payload, null, 2);
                                const formattedResponse = () =>
                                    JSON.stringify(sub().response, null, 2);
                                const activeJson = () =>
                                    viewTab() === "payload"
                                        ? formattedPayload()
                                        : formattedResponse();

                                return (
                                    <Card.Root
                                        variant="outlined"
                                        padded={false}
                                    >
                                        <div class={cardInnerStyles}>
                                            <div class={headerRowStyles}>
                                                <div class={metaRowStyles}>
                                                    <span
                                                        class={statusPillStyles(
                                                            {
                                                                tone:
                                                                    sub()
                                                                        .status ===
                                                                    "accepted"
                                                                        ? "accepted"
                                                                        : "rejected",
                                                            },
                                                        )}
                                                    >
                                                        {sub().status}
                                                    </span>
                                                    <Text
                                                        as="span"
                                                        textStyle="bodySmall"
                                                        class={metaTextStyles}
                                                    >
                                                        {sub().targetId} ·{" "}
                                                        {sub().durationMs}ms ·{" "}
                                                        {new Date(
                                                            sub().timestamp,
                                                        ).toLocaleTimeString()}
                                                    </Text>
                                                </div>
                                                <CopyButton
                                                    value={activeJson()}
                                                    aria-label={
                                                        viewTab() === "payload"
                                                            ? "Copy submission payload"
                                                            : "Copy mock response"
                                                    }
                                                />
                                            </div>
                                            <Tabs.Root
                                                value={viewTab()}
                                                onValueChange={(d) => {
                                                    if (d.value) {
                                                        setViewTab(
                                                            d.value as
                                                                | "payload"
                                                                | "response",
                                                        );
                                                    }
                                                }}
                                            >
                                                <Tabs.List aria-label="Submission data">
                                                    <Tabs.Tab
                                                        value="payload"
                                                        controls={false}
                                                    >
                                                        <Tabs.Label>
                                                            Payload
                                                        </Tabs.Label>
                                                        <Tabs.Indicator />
                                                    </Tabs.Tab>
                                                    <Tabs.Tab
                                                        value="response"
                                                        controls={false}
                                                    >
                                                        <Tabs.Label>
                                                            Response
                                                        </Tabs.Label>
                                                        <Tabs.Indicator />
                                                    </Tabs.Tab>
                                                </Tabs.List>
                                            </Tabs.Root>
                                            <div class={preWrapStyles}>
                                                <pre class={preStyles}>
                                                    {activeJson()}
                                                </pre>
                                            </div>
                                        </div>
                                    </Card.Root>
                                );
                            }}
                        </For>
                    </div>
                )}
            </Show>
            <ConfirmDialog
                open={confirmClearOpen()}
                headline="Clear submission log?"
                body="Remove all recorded submissions from this session?"
                confirmLabel="Clear log"
                onCancel={() => setConfirmClearOpen(false)}
                onConfirm={() => {
                    setConfirmClearOpen(false);
                    props.onClear();
                }}
            />
        </div>
    );
}
