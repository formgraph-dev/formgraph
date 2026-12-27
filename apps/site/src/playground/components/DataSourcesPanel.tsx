import { css } from "$css";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Separator } from "@pureform/solid-web/separator";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import {
    createEffect,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import type {
    MockOptionItem,
    MockProviderConfig,
    MockValidationSourceConfig,
} from "../dataSources";

const panelStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
});

const cardInnerStyles = css({
    padding: "1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
});

const rowStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const gridStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.75rem",
});

const errorStyles = css({
    color: "error",
});

function serializeOptions(options: readonly MockOptionItem[]): string {
    return options
        .map((o) =>
            o.parent
                ? `${o.value}|${o.label}|${o.parent}`
                : `${o.value}|${o.label}`,
        )
        .join("\n");
}

function parseOptions(text: string): MockOptionItem[] {
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const parts = line.split("|").map((p) => p.trim());
            const value = parts[0] || "value";
            const label = parts[1] || value;
            const parent = parts[2] || undefined;
            return parent ? { value, label, parent } : { value, label };
        });
}

export interface DataSourcesPanelProps {
    readonly providers: readonly MockProviderConfig[];
    readonly validationSources: readonly MockValidationSourceConfig[];
    readonly onChangeProviders: (next: readonly MockProviderConfig[]) => void;
    readonly onChangeValidationSources: (
        next: readonly MockValidationSourceConfig[],
    ) => void;
    readonly onResetDefaults: () => void;
}

export function DataSourcesPanel(props: DataSourcesPanelProps): SolidElement {
    const [newProviderId, setNewProviderId] = createSignal("");
    const [newSourceId, setNewSourceId] = createSignal("");
    const [formError, setFormError] = createSignal<string | null>(null);

    const addProvider = () => {
        const id = newProviderId().trim();
        if (!id) {
            setFormError("Enter a provider ID (e.g. departments).");
            return;
        }
        if (props.providers.some((p) => p.id === id)) {
            setFormError(`Provider "${id}" already exists.`);
            return;
        }
        setFormError(null);
        props.onChangeProviders([
            ...props.providers,
            {
                id,
                label: id,
                delayMs: 100,
                options: [
                    { value: "one", label: "Option One" },
                    { value: "two", label: "Option Two" },
                ],
            },
        ]);
        setNewProviderId("");
    };

    const addValidationSource = () => {
        const id = newSourceId().trim();
        if (!id) {
            setFormError("Enter a validation source ID (e.g. check-sku).");
            return;
        }
        if (props.validationSources.some((s) => s.id === id)) {
            setFormError(`Validation source "${id}" already exists.`);
            return;
        }
        setFormError(null);
        props.onChangeValidationSources([
            ...props.validationSources,
            {
                id,
                label: id,
                delayMs: 150,
                takenValues: ["blocked"],
                errorMessage: "Value rejected by custom validation source.",
            },
        ]);
        setNewSourceId("");
    };

    return (
        <div class={panelStyles}>
            <div class={rowStyles}>
                <Text as="h3" textStyle="titleSmall">
                    Custom Options Providers
                </Text>
                <Button
                    variant="text"
                    label="Reset defaults"
                    onClick={() => props.onResetDefaults()}
                />
            </div>

            <Show when={formError()}>
                {(err) => (
                    <Text as="p" textStyle="bodySmall" class={errorStyles}>
                        {err()}
                    </Text>
                )}
            </Show>

            <div class={rowStyles}>
                <TextField
                    variant="outlined"
                    label="New provider ID"
                    placeholder="departments"
                    value={newProviderId()}
                    onValueChange={(d) => setNewProviderId(d.value)}
                />
                <Button
                    variant="tonal"
                    label="Add provider"
                    onClick={addProvider}
                />
            </div>

            <For each={props.providers} keyed={(p) => p.id}>
                {(provider, idx) => {
                    const [optionsDraft, setOptionsDraft] = createSignal(
                        serializeOptions(provider().options),
                    );

                    createEffect(
                        () => serializeOptions(provider().options),
                        (serialized) => {
                            if (
                                serializeOptions(
                                    parseOptions(optionsDraft()),
                                ) !== serialized
                            ) {
                                setOptionsDraft(serialized);
                            }
                        },
                    );

                    return (
                        <Card.Root variant="outlined">
                            <div class={cardInnerStyles}>
                                <div class={rowStyles}>
                                    <Text as="span" textStyle="titleSmall">
                                        provider: {provider().id}
                                    </Text>
                                    <Button
                                        variant="text"
                                        label="Remove"
                                        onClick={() =>
                                            props.onChangeProviders(
                                                props.providers.filter(
                                                    (_, i) => i !== idx(),
                                                ),
                                            )
                                        }
                                    />
                                </div>
                                <div class={gridStyles}>
                                    <TextField
                                        variant="outlined"
                                        label="Parent param path (optional)"
                                        placeholder="/country"
                                        value={provider().parentParam ?? ""}
                                        onValueChange={(d) => {
                                            const next = [...props.providers];
                                            next[idx()] = {
                                                ...provider(),
                                                parentParam:
                                                    d.value.trim() || undefined,
                                            };
                                            props.onChangeProviders(next);
                                        }}
                                    />
                                    <TextField
                                        variant="outlined"
                                        type="number"
                                        label="Latency (ms)"
                                        value={String(provider().delayMs)}
                                        onValueChange={(d) => {
                                            const next = [...props.providers];
                                            next[idx()] = {
                                                ...provider(),
                                                delayMs: Math.max(
                                                    0,
                                                    Number(d.value) || 0,
                                                ),
                                            };
                                            props.onChangeProviders(next);
                                        }}
                                    />
                                </div>
                                <TextArea
                                    variant="outlined"
                                    rows={4}
                                    label="Options (one per line: value|label or value|label|parent)"
                                    value={optionsDraft()}
                                    onValueChange={(d) => {
                                        setOptionsDraft(d.value);
                                        const next = [...props.providers];
                                        next[idx()] = {
                                            ...provider(),
                                            options: parseOptions(d.value),
                                        };
                                        props.onChangeProviders(next);
                                    }}
                                />
                            </div>
                        </Card.Root>
                    );
                }}
            </For>

            <Separator />

            <Text as="h3" textStyle="titleSmall">
                Custom Async Validation Sources
            </Text>

            <div class={rowStyles}>
                <TextField
                    variant="outlined"
                    label="New validation source ID"
                    placeholder="check-sku"
                    value={newSourceId()}
                    onValueChange={(d) => setNewSourceId(d.value)}
                />
                <Button
                    variant="tonal"
                    label="Add validator"
                    onClick={addValidationSource}
                />
            </div>

            <For each={props.validationSources} keyed={(s) => s.id}>
                {(source, idx) => {
                    const [takenDraft, setTakenDraft] = createSignal(
                        source().takenValues.join(", "),
                    );

                    createEffect(
                        () => source().takenValues.join(", "),
                        (serialized) => {
                            const currentParsed = takenDraft()
                                .split(",")
                                .map((v) => v.trim())
                                .filter(Boolean)
                                .join(", ");
                            if (currentParsed !== serialized) {
                                setTakenDraft(serialized);
                            }
                        },
                    );

                    return (
                        <Card.Root variant="outlined">
                            <div class={cardInnerStyles}>
                                <div class={rowStyles}>
                                    <Text as="span" textStyle="titleSmall">
                                        validationSource: {source().id}
                                    </Text>
                                    <Button
                                        variant="text"
                                        label="Remove"
                                        onClick={() =>
                                            props.onChangeValidationSources(
                                                props.validationSources.filter(
                                                    (_, i) => i !== idx(),
                                                ),
                                            )
                                        }
                                    />
                                </div>
                                <div class={gridStyles}>
                                    <TextField
                                        variant="outlined"
                                        label="Rejected values (comma-separated)"
                                        value={takenDraft()}
                                        onValueChange={(d) => {
                                            setTakenDraft(d.value);
                                            const next = [
                                                ...props.validationSources,
                                            ];
                                            next[idx()] = {
                                                ...source(),
                                                takenValues: d.value
                                                    .split(",")
                                                    .map((v) => v.trim())
                                                    .filter(Boolean),
                                            };
                                            props.onChangeValidationSources(
                                                next,
                                            );
                                        }}
                                    />
                                    <TextField
                                        variant="outlined"
                                        type="number"
                                        label="Latency (ms)"
                                        value={String(source().delayMs)}
                                        onValueChange={(d) => {
                                            const next = [
                                                ...props.validationSources,
                                            ];
                                            next[idx()] = {
                                                ...source(),
                                                delayMs: Math.max(
                                                    0,
                                                    Number(d.value) || 0,
                                                ),
                                            };
                                            props.onChangeValidationSources(
                                                next,
                                            );
                                        }}
                                    />
                                </div>
                                <TextField
                                    variant="outlined"
                                    label="Error message"
                                    value={source().errorMessage}
                                    onValueChange={(d) => {
                                        const next = [
                                            ...props.validationSources,
                                        ];
                                        next[idx()] = {
                                            ...source(),
                                            errorMessage: d.value,
                                        };
                                        props.onChangeValidationSources(next);
                                    }}
                                />
                            </div>
                        </Card.Root>
                    );
                }}
            </For>
        </div>
    );
}
