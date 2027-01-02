import { css } from "$css";
import type {
    CascadeOnChange,
    CascadeWhenEmpty,
    OptionSourceKind,
    ProviderTrigger,
} from "@formgraph/schema";
import { Button } from "@pureform/solid-web/button";
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { NumberField } from "@pureform/solid-web/number-field";
import { Select } from "@pureform/solid-web/select";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { Database, Paperclip } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

import type {
    InspectorContext,
    InspectorSectionRegistration,
} from "../inspectorRegistry";
import {
    isAssetFieldNode,
    isChoiceFieldNode,
    parseMapKey,
    readAssetConfig,
    readCascadeConfig,
    readMapOptions,
    readOptionsSourceKind,
    readProviderOptions,
    withAssetConfig,
    withCascadeConfig,
    withOptionsSource,
} from "../optionsAndAssetHelpers";
import {
    arraysShallowEqual,
    buttonGroupFullStyles,
    connectedPosition,
    InspectorSection,
    selectMenuContentStyles,
} from "./InspectorSection";

const stackStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.55rem",
});

const mutedTextStyles = css({
    color: "onSurfaceVariant",
});

const errorTextStyles = css({
    color: "error",
});

const monoTextareaStyles = css({
    fontFamily: "mono",
    fontSize: "0.75rem",
});

const PROVIDER_TRIGGER_ITEMS = [
    { value: "mount", label: "On mount" },
    { value: "open", label: "On open" },
    { value: "query", label: "On search query" },
];

const CASCADE_EMPTY_ITEMS = [
    { value: "disable", label: "Disable field" },
    { value: "hide", label: "Hide field" },
    { value: "show-empty", label: "Show empty" },
    { value: "load", label: "Load anyway" },
];

const CASCADE_CHANGE_ITEMS = [
    { value: "keep-if-valid", label: "Keep if still valid" },
    { value: "clear", label: "Clear value" },
    { value: "reset", label: "Reset to default" },
    { value: "keep", label: "Keep current value" },
];

function CommaListField(props: {
    readonly label: string;
    readonly placeholder?: string;
    readonly savedValue: string;
    readonly onCommit: (raw: string) => void;
}): SolidElement {
    const [draft, setDraft] = createSignal(props.savedValue);

    createEffect(
        () => props.savedValue,
        (next) => {
            setDraft(next);
        },
    );

    return (
        <TextField
            variant="outlined"
            label={props.label}
            placeholder={props.placeholder}
            value={draft()}
            onValueChange={(d) => setDraft(d.value)}
            onBlur={() => {
                if (draft() !== props.savedValue) {
                    props.onCommit(draft());
                }
            }}
        />
    );
}

function OptionsSourceSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const sourceKind = createMemo(() =>
        readOptionsSourceKind(props.ctx.node()),
    );
    const mapInfo = createMemo(() => readMapOptions(props.ctx.node()));
    const savedMapSignature = createMemo(
        () => `${mapInfo().key}\0${mapInfo().mapJson}`,
    );
    const providerInfo = createMemo(() =>
        readProviderOptions(props.ctx.node()),
    );
    const cascade = createMemo(() => readCascadeConfig(props.ctx.node()));

    const [mapKey, setMapKey] = createSignal("");
    const [mapJson, setMapJson] = createSignal("");
    const [mapErr, setMapErr] = createSignal<string | null>(null);
    const [mapDirty, setMapDirty] = createSignal(false);

    createEffect(
        () => [props.ctx.node().id, savedMapSignature()] as const,
        () => {
            const info = mapInfo();
            setMapKey(info.key);
            setMapJson(info.mapJson);
            setMapErr(null);
            setMapDirty(false);
        },
    );

    const switchSourceKind = (next: OptionSourceKind) => {
        if (next === sourceKind()) return;
        if (next === "static") {
            props.ctx.onUpdate(
                withOptionsSource(props.ctx.node(), {
                    source: "static",
                    items: [
                        { value: "a", label: "Option A" },
                        { value: "b", label: "Option B" },
                    ],
                }),
            );
        } else if (next === "map") {
            const firstPath = props.ctx.fieldPaths()[0] ?? "/parentField";
            props.ctx.onUpdate(
                withOptionsSource(props.ctx.node(), {
                    source: "map",
                    key: firstPath,
                    map: {
                        a: [{ value: "a1", label: "Option A1" }],
                    },
                }),
            );
        } else {
            props.ctx.onUpdate(
                withOptionsSource(props.ctx.node(), {
                    source: "provider",
                    providerId: "searchOptions",
                    trigger: "open",
                    queryDebounceMs: 250,
                }),
            );
        }
    };

    const applyMapSource = () => {
        try {
            const parsedMap: unknown = JSON.parse(mapJson());
            if (
                !parsedMap ||
                typeof parsedMap !== "object" ||
                Array.isArray(parsedMap)
            ) {
                setMapErr("Map must be a JSON object of key -> options[].");
                return;
            }
            const key = parseMapKey(mapKey());
            props.ctx.onUpdate(
                withOptionsSource(props.ctx.node(), {
                    source: "map",
                    key,
                    map: parsedMap,
                }),
            );
            setMapErr(null);
            setMapDirty(false);
        } catch (err) {
            setMapErr(
                err instanceof Error ? err.message : "Invalid JSON syntax.",
            );
        }
    };

    const updateProvider = (
        patch: Partial<{
            providerId: string;
            trigger: ProviderTrigger;
            dependsOn: string;
            queryDebounceMs: number | undefined;
        }>,
    ) => {
        const cur = providerInfo();
        const merged = { ...cur, ...patch };
        const deps = merged.dependsOn
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        props.ctx.onUpdate(
            withOptionsSource(props.ctx.node(), {
                source: "provider",
                providerId: merged.providerId.trim() || "searchOptions",
                trigger: merged.trigger ?? undefined,
                dependsOn: deps.length > 0 ? deps : undefined,
                queryDebounceMs:
                    merged.queryDebounceMs !== undefined &&
                    Number.isFinite(merged.queryDebounceMs)
                        ? merged.queryDebounceMs
                        : undefined,
            }),
        );
    };

    const updateCascade = (
        patch: Partial<{
            dependsOn: readonly string[];
            whenEmpty: CascadeWhenEmpty | undefined;
            onChange: CascadeOnChange | undefined;
        }>,
    ) => {
        const cur = cascade() ?? { dependsOn: [] };
        props.ctx.onUpdate(
            withCascadeConfig(props.ctx.node(), { ...cur, ...patch }),
        );
    };

    const sourceValue = createMemo(() => [sourceKind()], {
        equals: arraysShallowEqual,
    });

    return (
        <InspectorSection
            title="Options Source & Cascade"
            icon={Database}
            summary={sourceKind()}
        >
            <div class={stackStyles}>
                <ButtonGroup.Root
                    connected
                    selectable="single"
                    size="xsmall"
                    variant="outlined"
                    color="secondary"
                    aria-label="Options source type"
                    class={buttonGroupFullStyles}
                    value={sourceValue()}
                    onValueChange={(ev) => {
                        const next = ev.value[0] as
                            | OptionSourceKind
                            | undefined;
                        if (next) switchSourceKind(next);
                    }}
                >
                    {(
                        [
                            { value: "static", label: "Static" },
                            { value: "map", label: "Map" },
                            { value: "provider", label: "Provider" },
                        ] as const
                    ).map((opt, idx) => (
                        <ButtonGroup.Button
                            value={opt.value}
                            position={connectedPosition(idx, 3)}
                            label={opt.label}
                        />
                    ))}
                </ButtonGroup.Root>

                <Show when={sourceKind() === "static"}>
                    <Text as="p" textStyle="bodySmall" class={mutedTextStyles}>
                        Edit static option items in the Options section above,
                        or switch to Map / Provider for dynamic options.
                    </Text>
                </Show>

                <Show when={sourceKind() === "map"}>
                    <TextField
                        variant="outlined"
                        label="Key field path"
                        placeholder="/country"
                        value={mapKey()}
                        onValueChange={(d) => {
                            setMapKey(d.value);
                            setMapDirty(true);
                        }}
                    />
                    <TextArea
                        variant="outlined"
                        label="Key -> options map (JSON)"
                        rows={5}
                        class={{ input: monoTextareaStyles }}
                        value={mapJson()}
                        onValueChange={(d) => {
                            setMapJson(d.value);
                            setMapDirty(true);
                            setMapErr(null);
                        }}
                    />
                    <Show when={mapErr()}>
                        {(err) => (
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={errorTextStyles}
                            >
                                {err()}
                            </Text>
                        )}
                    </Show>
                    <Button
                        type="button"
                        size="small"
                        variant="filled"
                        label="Apply map source"
                        disabled={!mapDirty()}
                        onClick={applyMapSource}
                    />
                </Show>

                <Show when={sourceKind() === "provider"}>
                    <TextField
                        variant="outlined"
                        label="Provider ID"
                        value={providerInfo().providerId}
                        onValueChange={(d) =>
                            updateProvider({ providerId: d.value })
                        }
                    />
                    <Select
                        variant="outlined"
                        label="Load trigger"
                        items={PROVIDER_TRIGGER_ITEMS}
                        value={providerInfo().trigger ?? "open"}
                        menuProps={{
                            class: { root: selectMenuContentStyles },
                        }}
                        onValueChange={(d) => {
                            if (d.value) {
                                updateProvider({
                                    trigger: d.value as ProviderTrigger,
                                });
                            }
                        }}
                    />
                    <CommaListField
                        label="Depends on (comma-separated paths)"
                        placeholder="/country, /region"
                        savedValue={providerInfo().dependsOn}
                        onCommit={(raw) => updateProvider({ dependsOn: raw })}
                    />
                    <NumberField
                        variant="outlined"
                        label="Query debounce (ms)"
                        min={0}
                        value={
                            providerInfo().queryDebounceMs !== undefined
                                ? String(providerInfo().queryDebounceMs)
                                : ""
                        }
                        onValueChange={(d) =>
                            updateProvider({
                                queryDebounceMs: Number.isFinite(
                                    d.valueAsNumber,
                                )
                                    ? d.valueAsNumber
                                    : undefined,
                            })
                        }
                    />
                </Show>

                <CommaListField
                    label="Cascade dependsOn (comma-separated)"
                    placeholder="/country"
                    savedValue={(cascade()?.dependsOn ?? []).join(", ")}
                    onCommit={(raw) => {
                        const deps = raw
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean);
                        updateCascade({ dependsOn: deps });
                    }}
                />
                <Select
                    variant="outlined"
                    label="Cascade when empty"
                    items={CASCADE_EMPTY_ITEMS}
                    value={cascade()?.whenEmpty ?? null}
                    menuProps={{ class: { root: selectMenuContentStyles } }}
                    onValueChange={(d) =>
                        updateCascade({
                            whenEmpty:
                                (d.value as CascadeWhenEmpty | null) ??
                                undefined,
                        })
                    }
                />
                <Select
                    variant="outlined"
                    label="Cascade on parent change"
                    items={CASCADE_CHANGE_ITEMS}
                    value={cascade()?.onChange ?? null}
                    menuProps={{ class: { root: selectMenuContentStyles } }}
                    onValueChange={(d) =>
                        updateCascade({
                            onChange:
                                (d.value as CascadeOnChange | null) ??
                                undefined,
                        })
                    }
                />
            </div>
        </InspectorSection>
    );
}

function AssetFieldSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const cfg = createMemo(() => readAssetConfig(props.ctx.node()));

    return (
        <InspectorSection
            title="File Upload Settings"
            icon={Paperclip}
            summary={cfg().storeId}
        >
            <div class={stackStyles}>
                <TextField
                    variant="outlined"
                    label="Asset store ID"
                    value={cfg().storeId}
                    onValueChange={(d) =>
                        props.ctx.onUpdate(
                            withAssetConfig(props.ctx.node(), {
                                storeId: d.value,
                            }),
                        )
                    }
                />
                <CommaListField
                    label="Accepted types (comma-separated)"
                    placeholder="image/*, .pdf"
                    savedValue={cfg().accept}
                    onCommit={(raw) =>
                        props.ctx.onUpdate(
                            withAssetConfig(props.ctx.node(), {
                                accept: raw,
                            }),
                        )
                    }
                />
                <NumberField
                    variant="outlined"
                    label="Max file size (bytes)"
                    min={0}
                    value={
                        cfg().maxBytes !== undefined
                            ? String(cfg().maxBytes)
                            : ""
                    }
                    onValueChange={(d) =>
                        props.ctx.onUpdate(
                            withAssetConfig(props.ctx.node(), {
                                maxBytes: Number.isFinite(d.valueAsNumber)
                                    ? d.valueAsNumber
                                    : undefined,
                            }),
                        )
                    }
                />
                <Show when={cfg().isMulti}>
                    <NumberField
                        variant="outlined"
                        label="Max files"
                        min={1}
                        value={
                            cfg().maxFiles !== undefined
                                ? String(cfg().maxFiles)
                                : ""
                        }
                        onValueChange={(d) =>
                            props.ctx.onUpdate(
                                withAssetConfig(props.ctx.node(), {
                                    maxFiles: Number.isFinite(d.valueAsNumber)
                                        ? d.valueAsNumber
                                        : undefined,
                                }),
                            )
                        }
                    />
                </Show>
                <NumberField
                    variant="outlined"
                    label="Upload concurrency"
                    min={1}
                    value={
                        cfg().concurrency !== undefined
                            ? String(cfg().concurrency)
                            : ""
                    }
                    onValueChange={(d) =>
                        props.ctx.onUpdate(
                            withAssetConfig(props.ctx.node(), {
                                concurrency: Number.isFinite(d.valueAsNumber)
                                    ? d.valueAsNumber
                                    : undefined,
                            }),
                        )
                    }
                />
            </div>
        </InspectorSection>
    );
}

export const OPTIONS_AND_ASSET_SECTIONS: readonly InspectorSectionRegistration[] =
    [
        {
            id: "builtin-options-source",
            match: isChoiceFieldNode,
            order: 28,
            render: (ctx) => <OptionsSourceSectionBody ctx={ctx} />,
        },
        {
            id: "builtin-asset-config",
            match: isAssetFieldNode,
            order: 28,
            render: (ctx) => <AssetFieldSectionBody ctx={ctx} />,
        },
    ];
