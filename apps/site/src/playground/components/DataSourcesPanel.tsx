import { css } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { IconButton } from "@pureform/solid-web/icon-button";
import { NumberField } from "@pureform/solid-web/number-field";
import { Tabs } from "@pureform/solid-web/tabs";
import { TagsInput } from "@pureform/solid-web/tags-input";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import { Database, Plus, RotateCcw, ShieldCheck, Trash2 } from "lucide";
import {
    createSignal,
    For,
    Match,
    Show,
    Switch,
    type Element as SolidElement,
} from "solid-js";

import type {
    MockOptionItem,
    MockProviderConfig,
    MockValidationSourceConfig,
} from "../dataSources";
import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";
import { InspectorSection } from "./InspectorSection";

const panelStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.85rem",
});

const topBarStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const helperTextStyles = css({
    color: "onSurfaceVariant",
});

const addRowStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
});

const addInputWrapStyles = css({
    flex: "1 1 0",
    minWidth: "0",
});

const gridStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.65rem",
});

const listStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const optionsListStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.45rem",
});

const optionRowStyles = css({
    display: "grid",
    gridTemplateColumns: "1fr 1fr auto",
    alignItems: "center",
    gap: "0.45rem",
});

const optionRowWithParentStyles = css({
    display: "grid",
    gridTemplateColumns: "1fr 1fr 0.85fr auto",
    alignItems: "center",
    gap: "0.45rem",
});

const sectionLabelStyles = css({
    color: "onSurfaceVariant",
});

const emptyStateStyles = css({
    padding: "1.25rem 1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "outlineVariant",
    textAlign: "center",
    color: "onSurfaceVariant",
});

const errorStyles = css({
    color: "error",
});

type DataSourcesTab = "providers" | "validators";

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
    const [activeTab, setActiveTab] = createSignal<DataSourcesTab>("providers");
    const [newProviderId, setNewProviderId] = createSignal("");
    const [newSourceId, setNewSourceId] = createSignal("");
    const [formError, setFormError] = createSignal<string | null>(null);
    const [pendingAction, setPendingAction] = createSignal<{
        readonly headline: string;
        readonly body: string;
        readonly confirmLabel: string;
        readonly run: () => void;
    } | null>(null);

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

    const updateProvider = (
        providerIndex: number,
        updater: (prev: MockProviderConfig) => MockProviderConfig,
    ) => {
        const next = [...props.providers];
        const current = next[providerIndex];
        if (!current) return;
        next[providerIndex] = updater(current);
        props.onChangeProviders(next);
    };

    const updateValidator = (
        sourceIndex: number,
        updater: (
            prev: MockValidationSourceConfig,
        ) => MockValidationSourceConfig,
    ) => {
        const next = [...props.validationSources];
        const current = next[sourceIndex];
        if (!current) return;
        next[sourceIndex] = updater(current);
        props.onChangeValidationSources(next);
    };

    return (
        <div class={panelStyles}>
            <div class={topBarStyles}>
                <Text as="p" textStyle="bodySmall" class={helperTextStyles}>
                    Configure mock async option providers and server-side
                    validators used in Live mode.
                </Text>
                <Button
                    type="button"
                    variant="text"
                    size="small"
                    label="Reset defaults"
                    icon={<LucideIcon icon={RotateCcw} size={14} />}
                    onClick={() =>
                        setPendingAction({
                            headline: "Reset data sources?",
                            body: "Restore all mock option providers and async validators to their default settings?",
                            confirmLabel: "Reset",
                            run: () => props.onResetDefaults(),
                        })
                    }
                />
            </div>

            <Tabs.Root
                value={activeTab()}
                onValueChange={(d) => {
                    if (d.value) {
                        setFormError(null);
                        setActiveTab(d.value as DataSourcesTab);
                    }
                }}
            >
                <Tabs.List aria-label="Data source categories">
                    <Tabs.Tab value="providers" controls={false}>
                        <Tabs.Label>
                            Options Providers ({props.providers.length})
                        </Tabs.Label>
                        <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab value="validators" controls={false}>
                        <Tabs.Label>
                            Async Validators ({props.validationSources.length})
                        </Tabs.Label>
                        <Tabs.Indicator />
                    </Tabs.Tab>
                </Tabs.List>
            </Tabs.Root>

            <Show when={formError()}>
                {(err) => (
                    <Text as="p" textStyle="bodySmall" class={errorStyles}>
                        {err()}
                    </Text>
                )}
            </Show>

            <Switch>
                <Match when={activeTab() === "providers"}>
                    <div class={addRowStyles}>
                        <div class={addInputWrapStyles}>
                            <TextField
                                variant="outlined"
                                label="New provider ID"
                                placeholder="departments"
                                value={newProviderId()}
                                onValueChange={(d) => setNewProviderId(d.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.preventDefault();
                                        addProvider();
                                    }
                                }}
                            />
                        </div>
                        <Button
                            type="button"
                            variant="tonal"
                            label="Add provider"
                            icon={<LucideIcon icon={Plus} size={16} />}
                            onClick={addProvider}
                        />
                    </div>

                    <Show
                        when={props.providers.length > 0}
                        fallback={
                            <div class={emptyStateStyles}>
                                <Text as="p" textStyle="bodySmall">
                                    No option providers configured. Add one
                                    above to bind choice fields to async
                                    options.
                                </Text>
                            </div>
                        }
                    >
                        <div class={listStyles}>
                            <For each={props.providers} keyed={(p) => p.id}>
                                {(provider, idx) => {
                                    const hasParent = () =>
                                        Boolean(provider().parentParam?.trim());
                                    const summary = () => {
                                        const parts = [
                                            `${provider().options.length} options`,
                                            `${provider().delayMs}ms`,
                                        ];
                                        if (provider().parentParam) {
                                            parts.push(
                                                `depends on ${provider().parentParam}`,
                                            );
                                        }
                                        return parts.join(" · ");
                                    };

                                    const updateOption = (
                                        optIdx: number,
                                        patch: Partial<MockOptionItem>,
                                    ) => {
                                        updateProvider(idx(), (cur) => ({
                                            ...cur,
                                            options: cur.options.map((o, i) =>
                                                i === optIdx
                                                    ? { ...o, ...patch }
                                                    : o,
                                            ),
                                        }));
                                    };

                                    const addOption = () => {
                                        updateProvider(idx(), (cur) => {
                                            const used = new Set(
                                                cur.options.map((o) => o.value),
                                            );
                                            let n = 1;
                                            while (used.has(`option-${n}`)) {
                                                n += 1;
                                            }
                                            return {
                                                ...cur,
                                                options: [
                                                    ...cur.options,
                                                    {
                                                        value: `option-${n}`,
                                                        label: `Option ${n}`,
                                                    },
                                                ],
                                            };
                                        });
                                    };

                                    const removeOption = (optIdx: number) => {
                                        updateProvider(idx(), (cur) => ({
                                            ...cur,
                                            options: cur.options.filter(
                                                (_, i) => i !== optIdx,
                                            ),
                                        }));
                                    };

                                    return (
                                        <InspectorSection
                                            title={provider().id}
                                            icon={Database}
                                            summary={summary()}
                                            defaultOpen={idx() === 0}
                                            headerActions={
                                                <ActionTooltip text="Remove provider">
                                                    <IconButton
                                                        type="button"
                                                        size="xsmall"
                                                        color="error"
                                                        aria-label={`Remove provider ${provider().id}`}
                                                        icon={
                                                            <LucideIcon
                                                                icon={Trash2}
                                                                size={15}
                                                            />
                                                        }
                                                        onClick={() => {
                                                            const id =
                                                                provider().id;
                                                            const targetIdx =
                                                                idx();
                                                            setPendingAction({
                                                                headline:
                                                                    "Remove provider?",
                                                                body: `Remove option provider "${id}"?`,
                                                                confirmLabel:
                                                                    "Remove",
                                                                run: () =>
                                                                    props.onChangeProviders(
                                                                        props.providers.filter(
                                                                            (
                                                                                _,
                                                                                i,
                                                                            ) =>
                                                                                i !==
                                                                                targetIdx,
                                                                        ),
                                                                    ),
                                                            });
                                                        }}
                                                    />
                                                </ActionTooltip>
                                            }
                                        >
                                            <div class={gridStyles}>
                                                <TextField
                                                    variant="outlined"
                                                    label="Parent param path (optional)"
                                                    placeholder="/country"
                                                    value={
                                                        provider()
                                                            .parentParam ?? ""
                                                    }
                                                    onValueChange={(d) =>
                                                        updateProvider(
                                                            idx(),
                                                            (cur) => ({
                                                                ...cur,
                                                                parentParam:
                                                                    d.value.trim() ||
                                                                    undefined,
                                                            }),
                                                        )
                                                    }
                                                />
                                                <NumberField
                                                    variant="outlined"
                                                    label="Simulated latency (ms)"
                                                    min={0}
                                                    step={50}
                                                    value={String(
                                                        provider().delayMs,
                                                    )}
                                                    onValueChange={(d) =>
                                                        updateProvider(
                                                            idx(),
                                                            (cur) => ({
                                                                ...cur,
                                                                delayMs:
                                                                    Math.max(
                                                                        0,
                                                                        Number.isFinite(
                                                                            d.valueAsNumber,
                                                                        )
                                                                            ? d.valueAsNumber
                                                                            : 0,
                                                                    ),
                                                            }),
                                                        )
                                                    }
                                                />
                                            </div>

                                            <Text
                                                as="span"
                                                textStyle="labelSmall"
                                                class={sectionLabelStyles}
                                            >
                                                Options
                                            </Text>
                                            <div class={optionsListStyles}>
                                                <For
                                                    each={provider().options}
                                                    keyed={false}
                                                >
                                                    {(opt, optIdx) => (
                                                        <div
                                                            class={
                                                                hasParent()
                                                                    ? optionRowWithParentStyles
                                                                    : optionRowStyles
                                                            }
                                                        >
                                                            <TextField
                                                                variant="outlined"
                                                                label="Label"
                                                                value={
                                                                    opt().label
                                                                }
                                                                onValueChange={(
                                                                    d,
                                                                ) =>
                                                                    updateOption(
                                                                        optIdx,
                                                                        {
                                                                            label: d.value,
                                                                        },
                                                                    )
                                                                }
                                                            />
                                                            <TextField
                                                                variant="outlined"
                                                                label="Value"
                                                                value={
                                                                    opt().value
                                                                }
                                                                onValueChange={(
                                                                    d,
                                                                ) =>
                                                                    updateOption(
                                                                        optIdx,
                                                                        {
                                                                            value: d.value,
                                                                        },
                                                                    )
                                                                }
                                                            />
                                                            <Show
                                                                when={hasParent()}
                                                            >
                                                                <TextField
                                                                    variant="outlined"
                                                                    label="Parent"
                                                                    placeholder="us"
                                                                    value={
                                                                        opt()
                                                                            .parent ??
                                                                        ""
                                                                    }
                                                                    onValueChange={(
                                                                        d,
                                                                    ) =>
                                                                        updateOption(
                                                                            optIdx,
                                                                            {
                                                                                parent:
                                                                                    d.value.trim() ||
                                                                                    undefined,
                                                                            },
                                                                        )
                                                                    }
                                                                />
                                                            </Show>
                                                            <ActionTooltip text="Remove option">
                                                                <IconButton
                                                                    type="button"
                                                                    size="xsmall"
                                                                    color="error"
                                                                    aria-label={`Remove option ${opt().label || optIdx + 1}`}
                                                                    icon={
                                                                        <LucideIcon
                                                                            icon={
                                                                                Trash2
                                                                            }
                                                                            size={
                                                                                15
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
                                                                size={15}
                                                            />
                                                        }
                                                        onClick={addOption}
                                                    />
                                                </div>
                                            </div>
                                        </InspectorSection>
                                    );
                                }}
                            </For>
                        </div>
                    </Show>
                </Match>

                <Match when={activeTab() === "validators"}>
                    <div class={addRowStyles}>
                        <div class={addInputWrapStyles}>
                            <TextField
                                variant="outlined"
                                label="New validation source ID"
                                placeholder="check-sku"
                                value={newSourceId()}
                                onValueChange={(d) => setNewSourceId(d.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.preventDefault();
                                        addValidationSource();
                                    }
                                }}
                            />
                        </div>
                        <Button
                            type="button"
                            variant="tonal"
                            label="Add validator"
                            icon={<LucideIcon icon={Plus} size={16} />}
                            onClick={addValidationSource}
                        />
                    </div>

                    <Show
                        when={props.validationSources.length > 0}
                        fallback={
                            <div class={emptyStateStyles}>
                                <Text as="p" textStyle="bodySmall">
                                    No async validation sources configured. Add
                                    one above to simulate server-side field
                                    checks.
                                </Text>
                            </div>
                        }
                    >
                        <div class={listStyles}>
                            <For
                                each={props.validationSources}
                                keyed={(s) => s.id}
                            >
                                {(source, idx) => (
                                    <InspectorSection
                                        title={source().id}
                                        icon={ShieldCheck}
                                        summary={`${source().takenValues.length} rejected · ${source().delayMs}ms`}
                                        defaultOpen={idx() === 0}
                                        headerActions={
                                            <ActionTooltip text="Remove validator">
                                                <IconButton
                                                    type="button"
                                                    size="xsmall"
                                                    color="error"
                                                    aria-label={`Remove validator ${source().id}`}
                                                    icon={
                                                        <LucideIcon
                                                            icon={Trash2}
                                                            size={15}
                                                        />
                                                    }
                                                    onClick={() => {
                                                        const id = source().id;
                                                        const targetIdx = idx();
                                                        setPendingAction({
                                                            headline:
                                                                "Remove validator?",
                                                            body: `Remove async validator "${id}"?`,
                                                            confirmLabel:
                                                                "Remove",
                                                            run: () =>
                                                                props.onChangeValidationSources(
                                                                    props.validationSources.filter(
                                                                        (
                                                                            _,
                                                                            i,
                                                                        ) =>
                                                                            i !==
                                                                            targetIdx,
                                                                    ),
                                                                ),
                                                        });
                                                    }}
                                                />
                                            </ActionTooltip>
                                        }
                                    >
                                        <div class={gridStyles}>
                                            <TextField
                                                variant="outlined"
                                                label="Error message"
                                                value={source().errorMessage}
                                                onValueChange={(d) =>
                                                    updateValidator(
                                                        idx(),
                                                        (cur) => ({
                                                            ...cur,
                                                            errorMessage:
                                                                d.value,
                                                        }),
                                                    )
                                                }
                                            />
                                            <NumberField
                                                variant="outlined"
                                                label="Simulated latency (ms)"
                                                min={0}
                                                step={50}
                                                value={String(source().delayMs)}
                                                onValueChange={(d) =>
                                                    updateValidator(
                                                        idx(),
                                                        (cur) => ({
                                                            ...cur,
                                                            delayMs: Math.max(
                                                                0,
                                                                Number.isFinite(
                                                                    d.valueAsNumber,
                                                                )
                                                                    ? d.valueAsNumber
                                                                    : 0,
                                                            ),
                                                        }),
                                                    )
                                                }
                                            />
                                        </div>

                                        <TagsInput
                                            variant="outlined"
                                            label="Rejected values"
                                            placeholder="Type a value and press Enter"
                                            value={[...source().takenValues]}
                                            onValueChange={(d) =>
                                                updateValidator(
                                                    idx(),
                                                    (cur) => ({
                                                        ...cur,
                                                        takenValues: d.value
                                                            .map((v) =>
                                                                v.trim(),
                                                            )
                                                            .filter(Boolean),
                                                    }),
                                                )
                                            }
                                        />
                                    </InspectorSection>
                                )}
                            </For>
                        </div>
                    </Show>
                </Match>
            </Switch>

            <ConfirmDialog
                open={pendingAction() !== null}
                headline={pendingAction()?.headline ?? ""}
                body={pendingAction()?.body ?? ""}
                confirmLabel={pendingAction()?.confirmLabel}
                onCancel={() => setPendingAction(null)}
                onConfirm={() => {
                    const action = pendingAction();
                    setPendingAction(null);
                    action?.run();
                }}
            />
        </div>
    );
}
