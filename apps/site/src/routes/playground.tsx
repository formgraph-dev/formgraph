import { css } from "$css";
import type { DebugApi } from "@formgraph/devtools";
import type {
    FormEngine,
    HistoryApi,
    WizardController,
} from "@formgraph/engine";
import { createSolidWebFormEngine } from "@formgraph/solid-web";
import { SearchDialog } from "@pureform-docs/solid-web";
import { Tabs } from "@pureform/solid-web/tabs";
import { Text } from "@pureform/solid-web/text";
import { createFileRoute } from "@tanstack/solid-router";
import {
    createEffect,
    createMemo,
    createSignal,
    Show,
    untrack,
    type Element as SolidElement,
} from "solid-js";

import { SiteAppBar } from "../components/SiteAppBar";
import {
    reorderSchemaNode,
    resizeSchemaNodeSpan,
} from "../playground/builderModel";
import { DataSourcesPanel } from "../playground/components/DataSourcesPanel";
import { DebuggerPanel } from "../playground/components/DebuggerPanel";
import { PreviewPane } from "../playground/components/PreviewPane";
import { SchemaEditor } from "../playground/components/SchemaEditor";
import { SubmissionsInspector } from "../playground/components/SubmissionsInspector";
import {
    VisualBuilder,
    type BuilderFocusRequest,
} from "../playground/components/VisualBuilder";
import {
    buildPlaygroundRegistry,
    DEFAULT_PROVIDERS,
    DEFAULT_SUBMIT_CONFIG,
    DEFAULT_VALIDATION_SOURCES,
    type MockProviderConfig,
    type MockSubmitConfig,
    type MockValidationSourceConfig,
    type SubmissionRecord,
} from "../playground/dataSources";
import {
    formatPresetSchema,
    getPresetById,
    PLAYGROUND_PRESETS,
} from "../playground/presets";
import {
    extractSubmitTargetId,
    validatePlaygroundSchema,
} from "../playground/validateSchema";

const pageStyles = css({
    maxWidth: "90rem",
    marginInline: "auto",
    paddingBlock: "1.5rem 2.5rem",
    paddingInline: { base: "1rem", md: "1.5rem" },
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
});

const headerStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
});

const subtitleStyles = css({
    color: "onSurfaceVariant",
});

const splitGridStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", lg: "minmax(0, 1fr) minmax(0, 1fr)" },
    gap: "1.25rem",
    alignItems: "start",
});

const paneStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    minWidth: "0",
});

const tabBodyStyles = css({
    paddingBlockStart: "0.9rem",
});

type PlaygroundEngine = FormEngine & {
    readonly history: HistoryApi;
    readonly debug: DebugApi;
    wizard(): WizardController;
};

export const Route = createFileRoute("/playground")({
    head: () => ({
        meta: [{ title: "Playground — FormGraph" }],
    }),
    component: PlaygroundPage,
});

const PREVIEW_DEBOUNCE_MS = 250;

function PlaygroundPage(): SolidElement {
    const initialPreset = PLAYGROUND_PRESETS[0]!;
    const initialSchemaText = formatPresetSchema(initialPreset.schema);
    const [presetId, setPresetId] = createSignal(initialPreset.id);
    const [schemaText, setSchemaText] = createSignal(initialSchemaText);
    const [debouncedSchemaText, setDebouncedSchemaText] =
        createSignal(initialSchemaText);
    const [leftTab, setLeftTab] = createSignal("json");
    const [builderMounted, setBuilderMounted] = createSignal(false);
    const [rightTab, setRightTab] = createSignal("preview");
    const [activeBuilderPath, setActiveBuilderPath] = createSignal<
        readonly string[] | null
    >(null);
    const [builderFocusRequest, setBuilderFocusRequest] =
        createSignal<BuilderFocusRequest | null>(null);
    let focusRequestSeq = 0;

    const handleEditNodeFromPreview = (path: readonly string[]) => {
        setBuilderMounted(true);
        setLeftTab("builder");
        setActiveBuilderPath(path);
        focusRequestSeq += 1;
        setBuilderFocusRequest({ path, seq: focusRequestSeq });
    };

    const handleExitEditFromPreview = () => {
        setActiveBuilderPath(null);
        focusRequestSeq += 1;
        setBuilderFocusRequest({ path: [], seq: focusRequestSeq });
    };

    const handleReorderNodeFromPreview = (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => {
        const next = reorderSchemaNode(schemaText(), parentPath, fromId, toId);
        if (next) {
            setSchemaText(next);
            setDebouncedSchemaText(next);
        }
    };

    const handleResizeNodeFromPreview = (
        nodePath: readonly string[],
        span: number,
    ) => {
        const next = resizeSchemaNodeSpan(schemaText(), nodePath, span);
        if (next) {
            setSchemaText(next);
            setDebouncedSchemaText(next);
        }
    };

    createEffect(
        () => undefined,
        () => {
            if (typeof window === "undefined") return;
            const ric = (
                window as unknown as {
                    requestIdleCallback?: (
                        cb: () => void,
                        opts?: { timeout: number },
                    ) => number;
                    cancelIdleCallback?: (id: number) => void;
                }
            ).requestIdleCallback;
            if (typeof ric === "function") {
                const id = ric(() => setBuilderMounted(true), {
                    timeout: 1200,
                });
                return () => {
                    (
                        window as unknown as {
                            cancelIdleCallback?: (id: number) => void;
                        }
                    ).cancelIdleCallback?.(id);
                };
            }
            const timer = setTimeout(() => setBuilderMounted(true), 300);
            return () => clearTimeout(timer);
        },
    );

    createEffect(
        () => schemaText(),
        (nextText) => {
            if (nextText === untrack(debouncedSchemaText)) return;
            const timer = setTimeout(() => {
                setDebouncedSchemaText(nextText);
            }, PREVIEW_DEBOUNCE_MS);
            return () => {
                clearTimeout(timer);
            };
        },
    );

    const [providers, setProviders] =
        createSignal<readonly MockProviderConfig[]>(DEFAULT_PROVIDERS);
    const [validationSources, setValidationSources] = createSignal<
        readonly MockValidationSourceConfig[]
    >(DEFAULT_VALIDATION_SOURCES);
    const [submitConfig, setSubmitConfig] = createSignal<MockSubmitConfig>(
        DEFAULT_SUBMIT_CONFIG,
    );
    const [submissions, setSubmissions] = createSignal<
        readonly SubmissionRecord[]
    >([]);
    const [redactPaths, setRedactPaths] = createSignal<readonly string[]>([
        "/ssn",
        "/payment/card",
    ]);

    const detectedTargetId = createMemo(() => {
        try {
            return (
                extractSubmitTargetId(JSON.parse(debouncedSchemaText())) ??
                "playground-submit"
            );
        } catch {
            return "playground-submit";
        }
    });

    const registry = createMemo(() =>
        buildPlaygroundRegistry({
            providers: providers(),
            validationSources: validationSources(),
            getSubmitConfig: () => submitConfig(),
            onSubmission: (record) => {
                setSubmissions((prev) => [record, ...prev]);
            },
            submitTargetIds: [detectedTargetId()],
        }),
    );

    const validation = createMemo(() =>
        validatePlaygroundSchema(debouncedSchemaText(), registry()),
    );

    const [lastValidSchema, setLastValidSchema] = createSignal(
        initialPreset.schema,
    );

    createEffect(
        () => validation(),
        (res) => {
            if (res.ok && res.schema) {
                setLastValidSchema(res.schema);
            }
        },
    );

    const [activeEngine, setActiveEngine] =
        createSignal<PlaygroundEngine | null>(null);

    createEffect(
        () => [lastValidSchema(), registry(), redactPaths()] as const,
        ([schema, reg, redactions]) => {
            const nextEngine = createSolidWebFormEngine({
                schema,
                registry: reg,
                plugins: {
                    debug: {
                        maxEvents: 500,
                        capture: {
                            values: true,
                            context: false,
                            notices: true,
                            diagnostics: true,
                        },
                        redact: {
                            values: redactions,
                        },
                    },
                },
            }) as unknown as PlaygroundEngine;

            setActiveEngine(nextEngine);

            return () => {
                nextEngine.dispose();
            };
        },
    );

    const handleSelectPreset = (id: string) => {
        const preset = getPresetById(id);
        const formatted = formatPresetSchema(preset.schema);
        setPresetId(preset.id);
        setSchemaText(formatted);
        setDebouncedSchemaText(formatted);
        setActiveBuilderPath(null);
        setBuilderFocusRequest(null);
    };

    const handleFormat = () => {
        try {
            const parsed = JSON.parse(schemaText());
            setSchemaText(`${JSON.stringify(parsed, null, 2)}\n`);
        } catch {
            // Keep invalid text untouched so user can fix syntax error
        }
    };

    const handleReset = () => {
        const preset = getPresetById(presetId());
        const formatted = formatPresetSchema(preset.schema);
        setSchemaText(formatted);
        setDebouncedSchemaText(formatted);
    };

    return (
        <>
            <SiteAppBar showNav />
            <SearchDialog />
            <main class={pageStyles}>
                <div class={headerStyles}>
                    <Text as="h1" textStyle="headlineMedium">
                        FormGraph Playground
                    </Text>
                    <Text as="p" textStyle="bodyMedium" class={subtitleStyles}>
                        Edit FormGraph 1.0 JSON schemas or compose fields
                        visually, test live Solid + Pureform rendering with
                        mocked data sources, inspect submissions, and debug DAG
                        state with @formgraph/devtools.
                    </Text>
                </div>

                <div class={splitGridStyles}>
                    <section class={paneStyles} aria-label="Schema authoring">
                        <Tabs.Root
                            value={leftTab()}
                            onValueChange={(d) => {
                                if (d.value) {
                                    setLeftTab(d.value);
                                    if (d.value === "builder") {
                                        setBuilderMounted(true);
                                    }
                                }
                            }}
                        >
                            <Tabs.List aria-label="Schema authoring mode">
                                <Tabs.Tab value="json" controls>
                                    <Tabs.Label>JSON Schema</Tabs.Label>
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                                <Tabs.Tab value="builder" controls>
                                    <Tabs.Label>Visual Builder</Tabs.Label>
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                            </Tabs.List>
                            <Tabs.Content value="json">
                                <div class={tabBodyStyles}>
                                    <SchemaEditor
                                        presetId={presetId()}
                                        schemaText={schemaText()}
                                        validation={validation()}
                                        onSelectPreset={handleSelectPreset}
                                        onChangeSchemaText={setSchemaText}
                                        onFormat={handleFormat}
                                        onReset={handleReset}
                                    />
                                </div>
                            </Tabs.Content>
                            <Tabs.Content value="builder">
                                <Show when={builderMounted()}>
                                    {(_mounted) => (
                                        <div class={tabBodyStyles}>
                                            <VisualBuilder
                                                schemaText={schemaText()}
                                                active={leftTab() === "builder"}
                                                activePath={activeBuilderPath()}
                                                focusRequest={builderFocusRequest()}
                                                onActivePathChange={
                                                    setActiveBuilderPath
                                                }
                                                onChangeSchemaText={
                                                    setSchemaText
                                                }
                                            />
                                        </div>
                                    )}
                                </Show>
                            </Tabs.Content>
                        </Tabs.Root>
                    </section>

                    <section
                        class={paneStyles}
                        aria-label="Live preview and inspectors"
                    >
                        <Tabs.Root
                            value={rightTab()}
                            onValueChange={(d) => {
                                if (d.value) setRightTab(d.value);
                            }}
                        >
                            <Tabs.List aria-label="Playground output panels">
                                <Tabs.Tab value="preview" controls>
                                    <Tabs.Label>Live Preview</Tabs.Label>
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                                <Tabs.Tab value="submissions" controls>
                                    <Tabs.Label>
                                        Submissions ({submissions().length})
                                    </Tabs.Label>
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                                <Tabs.Tab value="sources" controls>
                                    <Tabs.Label>Data Sources</Tabs.Label>
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                                <Tabs.Tab value="debugger" controls>
                                    <Tabs.Label>Visual Debugger</Tabs.Label>
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                            </Tabs.List>
                            <Tabs.Content value="preview">
                                <div class={tabBodyStyles}>
                                    <PreviewPane
                                        engine={activeEngine()}
                                        targetId={detectedTargetId()}
                                        presetId={presetId()}
                                        activeNodePath={
                                            leftTab() === "builder"
                                                ? activeBuilderPath()
                                                : null
                                        }
                                        onEditNode={handleEditNodeFromPreview}
                                        onExitEdit={handleExitEditFromPreview}
                                        onReorderNode={
                                            handleReorderNodeFromPreview
                                        }
                                        onResizeNode={
                                            handleResizeNodeFromPreview
                                        }
                                    />
                                </div>
                            </Tabs.Content>
                            <Tabs.Content value="submissions">
                                <div class={tabBodyStyles}>
                                    <SubmissionsInspector
                                        config={submitConfig()}
                                        submissions={submissions()}
                                        onChangeConfig={(next) => {
                                            setSubmitConfig(next);
                                            activeEngine()?.setExternalErrors(
                                                [],
                                            );
                                        }}
                                        onClear={() => setSubmissions([])}
                                    />
                                </div>
                            </Tabs.Content>
                            <Tabs.Content value="sources">
                                <div class={tabBodyStyles}>
                                    <DataSourcesPanel
                                        providers={providers()}
                                        validationSources={validationSources()}
                                        onChangeProviders={setProviders}
                                        onChangeValidationSources={
                                            setValidationSources
                                        }
                                        onResetDefaults={() => {
                                            setProviders(DEFAULT_PROVIDERS);
                                            setValidationSources(
                                                DEFAULT_VALIDATION_SOURCES,
                                            );
                                        }}
                                    />
                                </div>
                            </Tabs.Content>
                            <Tabs.Content value="debugger">
                                <div class={tabBodyStyles}>
                                    <DebuggerPanel
                                        debugApi={activeEngine()?.debug ?? null}
                                        redactPaths={redactPaths()}
                                        onChangeRedactPaths={setRedactPaths}
                                    />
                                </div>
                            </Tabs.Content>
                        </Tabs.Root>
                    </section>
                </div>
            </main>
        </>
    );
}
