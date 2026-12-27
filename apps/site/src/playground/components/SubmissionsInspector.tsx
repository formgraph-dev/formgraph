import { css } from "$css";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Chip } from "@pureform/solid-web/chip";
import { CopyButton } from "@pureform/solid-web/copy-button";
import { Separator } from "@pureform/solid-web/separator";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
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
import { ConfirmDialog } from "./ConfirmDialog";

const panelStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
});

const cardInnerStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
});

const gridStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.75rem",
});

const headerRowStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const settingGroupStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.4rem",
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

const preStyles = css({
    margin: "0",
    padding: "0.75rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerLowest",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    overflowX: "auto",
    textStyle: "code",
    fontSize: "0.8rem",
});

const statusAcceptedStyles = css({
    color: "primary",
    fontWeight: "600",
});

const statusRejectedStyles = css({
    color: "error",
    fontWeight: "600",
});

const BEHAVIOR_ITEMS: readonly {
    readonly value: MockSubmitBehavior;
    readonly label: string;
}[] = [
    { value: "accept", label: "Accept (200 OK)" },
    { value: "reject-field", label: "Reject with field error (422)" },
    { value: "network-error", label: "Network failure (503)" },
];

const DELAY_ITEMS: readonly {
    readonly value: number;
    readonly label: string;
}[] = [
    { value: 0, label: "0 ms (instant)" },
    { value: 200, label: "200 ms" },
    { value: 800, label: "800 ms" },
];

export interface SubmissionsInspectorProps {
    readonly config: MockSubmitConfig;
    readonly submissions: readonly SubmissionRecord[];
    readonly onChangeConfig: (next: MockSubmitConfig) => void;
    readonly onClear: () => void;
}

export function SubmissionsInspector(
    props: SubmissionsInspectorProps,
): SolidElement {
    const [confirmClearOpen, setConfirmClearOpen] = createSignal(false);

    return (
        <div class={panelStyles}>
            <Card.Root variant="outlined">
                <div class={cardInnerStyles}>
                    <Text as="h3" textStyle="titleSmall">
                        Mock Submit Target Configuration
                    </Text>
                    <div class={settingGroupStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Submit behavior
                        </Text>
                        <div class={chipRowStyles}>
                            <For
                                each={BEHAVIOR_ITEMS}
                                keyed={(item) => item.value}
                            >
                                {(item) => (
                                    <Chip
                                        type="button"
                                        density="-1"
                                        label={item().label}
                                        selected={
                                            props.config.behavior ===
                                            item().value
                                        }
                                        onSelectedChange={() =>
                                            props.onChangeConfig({
                                                ...props.config,
                                                behavior: item().value,
                                            })
                                        }
                                    />
                                )}
                            </For>
                        </div>
                    </div>
                    <div class={settingGroupStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Simulated latency
                        </Text>
                        <div class={chipRowStyles}>
                            <For
                                each={DELAY_ITEMS}
                                keyed={(item) => item.value}
                            >
                                {(item) => (
                                    <Chip
                                        type="button"
                                        density="-1"
                                        label={item().label}
                                        selected={
                                            props.config.delayMs ===
                                            item().value
                                        }
                                        onSelectedChange={() =>
                                            props.onChangeConfig({
                                                ...props.config,
                                                delayMs: item().value,
                                            })
                                        }
                                    />
                                )}
                            </For>
                        </div>
                    </div>
                    <Show when={props.config.behavior === "reject-field"}>
                        {(_shown) => (
                            <div class={gridStyles}>
                                <TextField
                                    variant="outlined"
                                    label="Rejected field path"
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
                        )}
                    </Show>
                </div>
            </Card.Root>

            <div class={headerRowStyles}>
                <Text as="h3" textStyle="titleSmall">
                    Recorded Submissions ({props.submissions.length})
                </Text>
                <Button
                    variant="text"
                    color="error"
                    label="Clear log"
                    disabled={props.submissions.length === 0}
                    onClick={() => setConfirmClearOpen(true)}
                />
            </div>

            <Show
                when={props.submissions.length > 0}
                fallback={
                    <Card.Root variant="outlined">
                        <div class={cardInnerStyles}>
                            <Text as="p" textStyle="bodyMedium">
                                No submissions recorded yet. Submit the form in
                                the Live Preview tab to inspect serialized
                                payloads and mock server responses.
                            </Text>
                        </div>
                    </Card.Root>
                }
            >
                {(_shown) => (
                    <For each={props.submissions} keyed={(sub) => sub.id}>
                        {(sub) => {
                            const formattedPayload = () =>
                                JSON.stringify(sub().payload, null, 2);
                            const formattedResponse = () =>
                                JSON.stringify(sub().response, null, 2);

                            return (
                                <Card.Root variant="outlined">
                                    <div class={cardInnerStyles}>
                                        <div class={headerRowStyles}>
                                            <div>
                                                <Text
                                                    as="span"
                                                    textStyle="labelLarge"
                                                    class={
                                                        sub().status ===
                                                        "accepted"
                                                            ? statusAcceptedStyles
                                                            : statusRejectedStyles
                                                    }
                                                >
                                                    {sub().status.toUpperCase()}
                                                </Text>{" "}
                                                <Text
                                                    as="span"
                                                    textStyle="bodySmall"
                                                >
                                                    {sub().targetId} ·{" "}
                                                    {sub().mode} ·{" "}
                                                    {sub().durationMs} ms ·{" "}
                                                    {new Date(
                                                        sub().timestamp,
                                                    ).toLocaleTimeString()}
                                                </Text>
                                            </div>
                                            <CopyButton
                                                value={formattedPayload()}
                                                aria-label="Copy submission payload"
                                            />
                                        </div>
                                        <Separator />
                                        <Text as="p" textStyle="labelMedium">
                                            Payload
                                        </Text>
                                        <pre class={preStyles}>
                                            {formattedPayload()}
                                        </pre>
                                        <Text as="p" textStyle="labelMedium">
                                            Response
                                        </Text>
                                        <pre class={preStyles}>
                                            {formattedResponse()}
                                        </pre>
                                    </div>
                                </Card.Root>
                            );
                        }}
                    </For>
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
