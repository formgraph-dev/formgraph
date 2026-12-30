import { css } from "$css";
import {
    createBuilderStore,
    createSchemaTextBridge,
    findNodeAtPath,
    isWizardStepNode,
    type BuilderAddKind,
    type BuilderStore,
    type ContainerDropOptions,
    type FormMetadataPatch,
    type NodeDropEdge,
    type SchemaTextBridge,
} from "@formgraph/builder-core";
import type { DebugApi } from "@formgraph/devtools";
import {
    createRegistry,
    type FormEngine,
    type HistoryApi,
} from "@formgraph/engine";
import { wizard, type WizardController } from "@formgraph/plugins/wizard";
import type { FormSchema, Node } from "@formgraph/schema";
import { useReadable } from "@formgraph/solid";
import { createSolidWebFormEngine } from "@formgraph/solid-web";
import { SearchDialog } from "@pureform-docs/solid-web";
import { Button } from "@pureform/solid-web/button";
import { SideSheet } from "@pureform/solid-web/side-sheet";
import { Text } from "@pureform/solid-web/text";
import { createFileRoute } from "@tanstack/solid-router";
import {
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    Show,
    untrack,
    type Element as SolidElement,
} from "solid-js";

import { SiteAppBar } from "../components/SiteAppBar";
import { parseSchemaForBuilder } from "../playground/builderModel";
import {
    BuilderInspector,
    type InspectorTabId,
} from "../playground/components/BuilderInspector";
import {
    BuilderPalette,
    type PaletteTabId,
} from "../playground/components/BuilderPalette";
import { BuilderToolbar } from "../playground/components/BuilderToolbar";
import {
    BuilderViewport,
    type ViewportFocusRequest,
    type ViewportMetrics,
} from "../playground/components/BuilderViewport";
import { DataSourcesPanel } from "../playground/components/DataSourcesPanel";
import { DebuggerPanel } from "../playground/components/DebuggerPanel";
import { NoticesPanel } from "../playground/components/NoticesPanel";
import type {
    BuilderMode,
    PreviewDragState,
} from "../playground/components/PreviewLinkContext";
import { SubmissionsInspector } from "../playground/components/SubmissionsInspector";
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
    buildSchemaNotices,
    getHighestSeverity,
    summarizeNoticesByNode,
} from "../playground/notices";
import { getPresetById, PLAYGROUND_PRESETS } from "../playground/presets";
import {
    extractSubmitTargetId,
    validatePlaygroundSchema,
} from "../playground/validateSchema";
import {
    clampZoom,
    computeFitToScreenZoom,
    computeFitZoom,
    resolveActiveLayoutBreakpoint,
    resolveLogicalWidth,
    type ViewportBreakpointId,
} from "../playground/viewport";

const studioShellStyles = css({
    display: "flex",
    flexDirection: "column",
    height: { base: "auto", lg: "calc(100dvh - 3.5rem)" },
    minHeight: "calc(100dvh - 3.5rem)",
    overflow: { base: "visible", lg: "hidden" },
});

const workspaceStyles = css({
    flex: "1 1 0",
    minHeight: "0",
    display: "flex",
    flexDirection: { base: "column", lg: "row" },
    overflow: { base: "visible", lg: "hidden" },
});

const sideSheetContentStyles = css({
    width: "min(750px, 100vw)",
    maxWidth: "min(750px, 100vw)",
});

const debugPausedBannerStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    padding: "0.75rem 1rem",
    marginBlockEnd: "0.75rem",
    borderRadius: "medium",
    backgroundColor: "secondaryContainer",
    color: "onSecondaryContainer",
});

const editModeRegistry = createRegistry({ plugins: [wizard] });

type BuilderEngine = FormEngine & {
    readonly history: HistoryApi;
    readonly debug: DebugApi;
    wizard(): WizardController;
};

interface StepEntry {
    readonly nodePathKey: string;
    readonly stepId: string;
}

function collectStepEntries(
    nodes: readonly Node[],
    prefix: readonly string[] = [],
    pointerPrefix = "/nodes",
    dataScope = "",
    out: StepEntry[] = [],
): StepEntry[] {
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]!;
        const path = [...prefix, node.id];
        const pointer = `${pointerPrefix}/${i}`;
        if (node.kind === "group") {
            const createsScope = node.dataScope === true;
            const groupPath = createsScope
                ? dataScope
                    ? `${dataScope}.${node.id}`
                    : node.id
                : `__group__:${pointer}`;
            if (isWizardStepNode(node)) {
                out.push({ nodePathKey: path.join("/"), stepId: groupPath });
            }
            const nextScope = createsScope ? groupPath : dataScope;
            collectStepEntries(
                node.nodes,
                path,
                `${pointer}/nodes`,
                nextScope,
                out,
            );
        } else if (node.kind === "array" && node.item.kind === "group") {
            const arrScope = dataScope
                ? `${dataScope}.${node.id}[*]`
                : `${node.id}[*]`;
            collectStepEntries(
                node.item.nodes,
                path,
                `${pointer}/item/nodes`,
                arrScope,
                out,
            );
        }
    }
    return out;
}

export const Route = createFileRoute("/builder")({
    head: () => ({
        meta: [{ title: "Form Builder — FormGraph" }],
    }),
    component: FormBuilderPage,
});

const PREVIEW_DEBOUNCE_MS = 220;
const MAX_SCHEMA_HISTORY = 50;

interface BuilderSession {
    readonly store: BuilderStore;
    readonly textBridge: SchemaTextBridge;
}

function createBuilderSession(schema: FormSchema): BuilderSession {
    const store = createBuilderStore({
        initialSchema: schema,
        historyLimit: MAX_SCHEMA_HISTORY,
        historyCoalesceMs: 500,
    });
    const textBridge = createSchemaTextBridge(store, {
        trailingNewline: true,
    });
    return { store, textBridge };
}

function FormBuilderPage(): SolidElement {
    const initialPreset = PLAYGROUND_PRESETS[0]!;
    const initialSession = createBuilderSession(initialPreset.schema);

    const [presetId, setPresetId] = createSignal(initialPreset.id);
    const [session, setSession] = createSignal<BuilderSession>(initialSession);
    onCleanup(() => {
        const current = untrack(session);
        current.textBridge.dispose();
        current.store.dispose();
    });

    const schemaText = useReadable(() => session().textBridge.text);
    const textParseError = useReadable(() => session().textBridge.parseError);
    const storeSchema = useReadable(() => session().store.schema);
    const storeState = useReadable(() => session().store.state);
    const activeNodePath = useReadable(() => session().store.selectedPath);
    const canUndoSchema = useReadable(() => session().store.canUndo);
    const canRedoSchema = useReadable(() => session().store.canRedo);
    const storeDesignSchema = useReadable(() => session().store.designSchema);
    const [designSchemaResult, setDesignSchemaResult] = createSignal(
        untrack(storeDesignSchema),
    );
    let immediateCanvasUpdate = true;

    createEffect(
        () => storeDesignSchema(),
        (nextDesign) => {
            if (immediateCanvasUpdate) {
                setDesignSchemaResult(nextDesign);
                return;
            }
            const timer = setTimeout(() => {
                setDesignSchemaResult(nextDesign);
            }, PREVIEW_DEBOUNCE_MS);
            return () => {
                clearTimeout(timer);
            };
        },
    );

    const [debouncedSchemaText, setDebouncedSchemaText] = createSignal(
        untrack(schemaText),
    );

    const [mode, setMode] = createSignal<BuilderMode>("edit");
    const [breakpoint, setBreakpoint] =
        createSignal<ViewportBreakpointId>("auto");
    const [customWidth, setCustomWidth] = createSignal<number | null>(null);
    const [zoom, setZoom] = createSignal(1);
    const [resetViewSeq, setResetViewSeq] = createSignal(0);
    let viewportMetrics: ViewportMetrics = {
        viewportWidth: 960,
        viewportHeight: 640,
        contentHeight: 480,
    };

    const [leftPanelOpen, setLeftPanelOpen] = createSignal(true);
    const [rightPanelOpen, setRightPanelOpen] = createSignal(true);
    const [paletteTab, setPaletteTab] =
        createSignal<PaletteTabId>("components");
    const [inspectorTab, setInspectorTab] =
        createSignal<InspectorTabId>("inspector");
    const [dataSourcesDialogOpen, setDataSourcesDialogOpen] =
        createSignal(false);
    const [debuggerDialogOpen, setDebuggerDialogOpen] = createSignal(false);
    const [noticesDialogOpen, setNoticesDialogOpen] = createSignal(false);
    const [submissionsDialogOpen, setSubmissionsDialogOpen] =
        createSignal(false);
    const [noticesFilterNodeKey, setNoticesFilterNodeKey] = createSignal<
        string | null
    >(null);

    const [focusNodeRequest, setFocusNodeRequest] =
        createSignal<ViewportFocusRequest | null>(null);
    let focusSeq = 0;
    const activateOwningWizardStep = (path: readonly string[]) => {
        const engine = activeEngine();
        if (!engine?.wizard || path.length === 0) return;
        const targetKey = path.join("/");
        const entries = activeStepEntries();
        let best: StepEntry | undefined;
        for (const entry of entries) {
            if (
                targetKey === entry.nodePathKey ||
                targetKey.startsWith(`${entry.nodePathKey}/`)
            ) {
                if (
                    !best ||
                    entry.nodePathKey.length > best.nodePathKey.length
                ) {
                    best = entry;
                }
            }
        }
        if (!best) return;
        const wiz = engine.wizard();
        const stepIdx = wiz.steps.get().findIndex((s) => s.id === best.stepId);
        if (stepIdx >= 0 && wiz.current.get() !== stepIdx) {
            wiz.goTo(stepIdx);
        }
    };
    const requestFocusNode = (path: readonly string[]) => {
        activateOwningWizardStep(path);
        focusSeq += 1;
        setFocusNodeRequest({ path, seq: focusSeq });
    };
    const [flashTrackGuidePath, setFlashTrackGuidePath] = createSignal<
        readonly string[] | null
    >(null);
    const [pinnedTrackGuidePath, setPinnedTrackGuidePath] = createSignal<
        readonly string[] | null
    >(null);
    let isTracksHeld = false;
    let lastHeldTrackGuidePath: readonly string[] | null = null;
    let trackGuideTimer: ReturnType<typeof setTimeout> | undefined;
    const triggerTrackGuide = (containerPath: readonly string[]) => {
        if (trackGuideTimer !== undefined) {
            clearTimeout(trackGuideTimer);
            trackGuideTimer = undefined;
        }
        if (isTracksHeld) {
            lastHeldTrackGuidePath = [...containerPath];
            setPinnedTrackGuidePath(lastHeldTrackGuidePath);
            return;
        }
        setFlashTrackGuidePath([...containerPath]);
        trackGuideTimer = setTimeout(() => {
            setFlashTrackGuidePath(null);
            trackGuideTimer = undefined;
        }, 1000);
    };
    const handleTracksHoldChange = (
        containerPath: readonly string[] | null,
    ) => {
        if (containerPath !== null) {
            isTracksHeld = true;
            lastHeldTrackGuidePath = [...containerPath];
            if (trackGuideTimer !== undefined) {
                clearTimeout(trackGuideTimer);
                trackGuideTimer = undefined;
            }
            setFlashTrackGuidePath(null);
            setPinnedTrackGuidePath(lastHeldTrackGuidePath);
        } else {
            isTracksHeld = false;
            const prev = lastHeldTrackGuidePath;
            lastHeldTrackGuidePath = null;
            setPinnedTrackGuidePath(null);
            if (prev !== null) {
                triggerTrackGuide(prev);
            }
        }
    };
    const activeTrackGuidePath = () =>
        pinnedTrackGuidePath() ?? flashTrackGuidePath();
    onCleanup(() => {
        if (trackGuideTimer !== undefined) {
            clearTimeout(trackGuideTimer);
        }
    });
    const [dragging, setDragging] = createSignal<PreviewDragState | null>(null);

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

    const handleUndoSchema = () => {
        if (textParseError()) {
            session().textBridge.sync();
            return;
        }
        immediateCanvasUpdate = true;
        session().store.undo();
    };

    const handleRedoSchema = () => {
        immediateCanvasUpdate = true;
        session().store.redo();
    };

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

    const parsedBuilderState = createMemo(() =>
        textParseError() ? null : storeState(),
    );

    const detectedTargetId = createMemo(
        () => extractSubmitTargetId(storeSchema()) ?? "playground-submit",
    );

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

    const debouncedParsedBuilderState = createMemo(() =>
        parseSchemaForBuilder(debouncedSchemaText()),
    );

    const schemaNotices = createMemo(() =>
        buildSchemaNotices(
            validation(),
            debouncedParsedBuilderState()?.nodes ?? [],
        ),
    );
    const nodeNoticeMap = createMemo(() =>
        summarizeNoticesByNode(schemaNotices()),
    );
    const highestNoticeSeverity = createMemo(() =>
        getHighestSeverity(schemaNotices()),
    );

    const openNoticesDialog = (nodePathKey: string | null = null) => {
        setNoticesFilterNodeKey(nodePathKey);
        setNoticesDialogOpen(true);
    };

    let prevValidSchema = initialPreset.schema;
    const lastValidSchema = createMemo(() => {
        const res = validation();
        if (res.ok && res.schema) {
            prevValidSchema = res.schema;
        }
        return prevValidSchema;
    });

    const activeStepEntries = createMemo(() => {
        const schema =
            mode() === "edit" ? designSchemaResult().schema : lastValidSchema();
        return collectStepEntries(schema.nodes);
    });

    let prevEngine: BuilderEngine | null = null;
    let prevEnginePresetId = initialPreset.id;
    let prevEngineStepEntries: readonly StepEntry[] = [];
    const activeEngine = createMemo<BuilderEngine | null>(() => {
        const currentMode = mode();
        const currentPresetId = untrack(presetId);
        const samePreset = prevEnginePresetId === currentPresetId;
        const nextSchema =
            currentMode === "edit"
                ? designSchemaResult().schema
                : lastValidSchema();
        const nextStepEntries = collectStepEntries(nextSchema.nodes);
        let prevStepId: string | undefined;
        let prevStepNodePathKey: string | undefined;
        let prevStepIdx = 0;
        if (samePreset && prevEngine?.wizard) {
            const prevWiz = prevEngine.wizard();
            prevStepIdx = prevWiz.current.get();
            prevStepId = prevWiz.steps.get()[prevStepIdx]?.id;
            if (prevStepId) {
                prevStepNodePathKey = prevEngineStepEntries.find(
                    (e) => e.stepId === prevStepId,
                )?.nodePathKey;
            }
        }
        try {
            const next = (currentMode === "edit"
                ? createSolidWebFormEngine({
                      schema: nextSchema,
                      registry: editModeRegistry,
                      onMissingPlugin: "warning",
                  })
                : createSolidWebFormEngine({
                      schema: nextSchema,
                      registry: registry(),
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
                                  values: redactPaths(),
                              },
                          },
                      },
                  })) as unknown as BuilderEngine;
            if (
                samePreset &&
                next.wizard &&
                (prevStepNodePathKey || prevStepId || prevStepIdx > 0)
            ) {
                const nextWiz = next.wizard();
                const nextSteps = nextWiz.steps.get();
                if (nextSteps.length > 0) {
                    const resolvedNextStepId = prevStepNodePathKey
                        ? nextStepEntries.find(
                              (e) => e.nodePathKey === prevStepNodePathKey,
                          )?.stepId
                        : prevStepId && !prevStepId.startsWith("__group__:")
                          ? prevStepId
                          : undefined;
                    const matchedIdx = resolvedNextStepId
                        ? nextSteps.findIndex(
                              (s) => s.id === resolvedNextStepId,
                          )
                        : -1;
                    const targetIdx =
                        matchedIdx >= 0
                            ? matchedIdx
                            : Math.min(prevStepIdx, nextSteps.length - 1);
                    if (targetIdx > 0) {
                        nextWiz.goTo(targetIdx);
                    }
                }
            }
            prevEngine = next;
            prevEnginePresetId = currentPresetId;
            prevEngineStepEntries = nextStepEntries;
            return next;
        } catch {
            return prevEngine;
        }
    });

    createEffect(
        () => activeEngine(),
        (engine) => {
            if (!engine) return;
            return () => {
                engine.dispose();
            };
        },
    );

    const handleSelectPreset = (id: string) => {
        const preset = getPresetById(id);
        const prev = untrack(session);
        const next = createBuilderSession(preset.schema);
        immediateCanvasUpdate = true;
        setPresetId(preset.id);
        setSession(next);
        setDesignSchemaResult(next.store.designSchema.get());
        setDebouncedSchemaText(next.textBridge.text.get());
        prev.textBridge.dispose();
        prev.store.dispose();
    };

    const handleFormat = () => {
        session().textBridge.format();
    };

    const handleReset = () => {
        const preset = getPresetById(presetId());
        immediateCanvasUpdate = true;
        session().store.replaceSchema(preset.schema, {
            recordHistory: true,
            resetSelection: true,
            coalesce: false,
        });
        session().textBridge.sync();
    };

    const handleSelectNode = (path: readonly string[]) => {
        session().store.select(path);
        setRightPanelOpen(true);
        setInspectorTab("inspector");
    };

    const handleClearSelection = () => {
        session().store.select(null);
    };

    const handleAddKind = (kind: BuilderAddKind) => {
        if (textParseError()) return;
        let parentPath: readonly string[] = [];
        const current = activeNodePath();
        const state = parsedBuilderState();
        if (current && current.length > 0 && state) {
            const found = findNodeAtPath(state.nodes, current);
            if (
                found &&
                (found.node.kind === "group" || found.node.kind === "array")
            ) {
                parentPath = current;
            }
        }
        immediateCanvasUpdate = true;
        const res = session().store.insertNode(parentPath, kind);
        if (res.ok && res.activePath) {
            setRightPanelOpen(true);
            setInspectorTab("inspector");
            requestFocusNode(res.activePath);
            if (mode() !== "edit") setMode("edit");
        }
    };

    const handleDropOnNode = (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: NodeDropEdge,
        payload: PreviewDragState,
    ) => {
        if (textParseError()) return;
        immediateCanvasUpdate = true;
        const res = session().store.dropOnNode(
            targetParentPath,
            targetNodeId,
            edge,
            payload,
        );
        if (res.ok && res.activePath) {
            setRightPanelOpen(true);
            setInspectorTab("inspector");
            if (payload.kind === "palette") {
                requestFocusNode(res.activePath);
            }
        }
    };

    const handleDropOnContainer = (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
        options?: ContainerDropOptions,
    ) => {
        if (textParseError()) return;
        const cw = customWidth();
        const currentBp = breakpoint();
        const bp =
            cw !== null
                ? resolveActiveLayoutBreakpoint(cw)
                : currentBp === "auto"
                  ? resolveActiveLayoutBreakpoint(
                        resolveLogicalWidth(
                            "auto",
                            viewportMetrics.viewportWidth,
                        ),
                    )
                  : currentBp;
        const resolvedOptions: ContainerDropOptions | undefined =
            (options?.span !== undefined || options?.maxSpan !== undefined) &&
            options.breakpoint === undefined
                ? {
                      ...options,
                      breakpoint: bp,
                  }
                : options;
        immediateCanvasUpdate = true;
        const res = session().store.dropOnContainer(
            targetParentPath,
            payload,
            resolvedOptions,
        );
        if (res.ok && res.activePath) {
            setRightPanelOpen(true);
            setInspectorTab("inspector");
            if (payload.kind === "palette") {
                requestFocusNode(res.activePath);
            }
        }
    };

    const handleReorderNode = (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => {
        if (textParseError() || fromId === toId) return;
        const nodes = session().store.state.get().nodes;
        const fromInfo = findNodeAtPath(nodes, [...parentPath, fromId]);
        const toInfo = findNodeAtPath(nodes, [...parentPath, toId]);
        if (!fromInfo || !toInfo) return;
        const targetIndex =
            toInfo.index > fromInfo.index ? toInfo.index + 1 : toInfo.index;
        immediateCanvasUpdate = true;
        session().store.moveNode(parentPath, fromId, parentPath, targetIndex);
    };

    const handleResizeNode = (nodePath: readonly string[], span: number) => {
        if (textParseError()) return;
        const cw = customWidth();
        const bp =
            cw !== null ? resolveActiveLayoutBreakpoint(cw) : breakpoint();
        immediateCanvasUpdate = true;
        session().store.resizeNodeSpan(
            nodePath,
            span,
            bp === "auto" ? undefined : bp,
        );
    };

    const handleUpdateFormMetadata = (patch: FormMetadataPatch) => {
        if (textParseError()) return;
        immediateCanvasUpdate = false;
        session().store.updateFormMetadata(patch);
    };

    const handleUpdateNode = (path: readonly string[], nextNode: Node) => {
        if (textParseError()) return;
        immediateCanvasUpdate = false;
        session().store.updateNode(path, nextNode);
    };

    const handleDuplicateNode = (path: readonly string[]) => {
        if (textParseError()) return;
        immediateCanvasUpdate = true;
        const res = session().store.duplicateNode(path);
        if (res.ok && res.activePath) {
            setRightPanelOpen(true);
            setInspectorTab("inspector");
            requestFocusNode(res.activePath);
        }
    };

    const handleDeleteNode = (path: readonly string[]) => {
        if (textParseError()) return;
        immediateCanvasUpdate = true;
        session().store.deleteNode(path);
    };

    const handleChangeBreakpoint = (bp: ViewportBreakpointId) => {
        setCustomWidth(null);
        setBreakpoint(bp);
        setResetViewSeq((s) => s + 1);
        if (bp === "auto") {
            setZoom(1);
            return;
        }
        const logicalW = resolveLogicalWidth(bp, viewportMetrics.viewportWidth);
        const fit = computeFitZoom(viewportMetrics.viewportWidth, logicalW);
        setZoom(fit);
    };

    const handleFitZoom = () => {
        const logicalW =
            customWidth() ??
            resolveLogicalWidth(breakpoint(), viewportMetrics.viewportWidth);
        setZoom(
            computeFitToScreenZoom(
                viewportMetrics.viewportWidth,
                viewportMetrics.viewportHeight,
                logicalW,
                viewportMetrics.contentHeight,
            ),
        );
        setResetViewSeq((s) => s + 1);
    };

    const handleResetZoom = () => {
        setZoom(1);
        setResetViewSeq((s) => s + 1);
    };

    return (
        <>
            <SiteAppBar showNav />
            <SearchDialog />
            <main class={studioShellStyles}>
                <BuilderToolbar
                    presetId={presetId()}
                    mode={mode()}
                    breakpoint={breakpoint()}
                    isCustomWidth={customWidth() !== null}
                    zoom={zoom()}
                    leftPanelOpen={leftPanelOpen()}
                    rightPanelOpen={rightPanelOpen()}
                    canUndoSchema={canUndoSchema() || textParseError() !== null}
                    canRedoSchema={canRedoSchema()}
                    noticeCount={schemaNotices().length}
                    highestNoticeSeverity={highestNoticeSeverity()}
                    submissionCount={submissions().length}
                    onSelectPreset={handleSelectPreset}
                    onChangeMode={setMode}
                    onChangeBreakpoint={handleChangeBreakpoint}
                    onZoomChange={(z) => setZoom(clampZoom(z))}
                    onZoomIn={() => setZoom((z) => clampZoom(z + 0.1))}
                    onZoomOut={() => setZoom((z) => clampZoom(z - 0.1))}
                    onResetZoom={handleResetZoom}
                    onFitZoom={handleFitZoom}
                    onUndoSchema={handleUndoSchema}
                    onRedoSchema={handleRedoSchema}
                    onOpenNotices={() => openNoticesDialog(null)}
                    onOpenSubmissions={() => setSubmissionsDialogOpen(true)}
                    onOpenDataSources={() => setDataSourcesDialogOpen(true)}
                    onOpenDebugger={() => setDebuggerDialogOpen(true)}
                    onToggleLeftPanel={() => setLeftPanelOpen((o) => !o)}
                    onToggleRightPanel={() => setRightPanelOpen((o) => !o)}
                />

                <div class={workspaceStyles}>
                    <Show when={leftPanelOpen()}>
                        <BuilderPalette
                            tab={paletteTab()}
                            onChangeTab={setPaletteTab}
                            nodes={parsedBuilderState()?.nodes ?? []}
                            activePath={activeNodePath()}
                            dragging={dragging}
                            onAddKind={handleAddKind}
                            onAddKindInto={(parentPath, kind) => {
                                if (textParseError()) return;
                                immediateCanvasUpdate = true;
                                const res = session().store.insertNode(
                                    parentPath,
                                    kind,
                                );
                                if (res.ok && res.activePath) {
                                    setRightPanelOpen(true);
                                    setInspectorTab("inspector");
                                    requestFocusNode(res.activePath);
                                    if (mode() !== "edit") setMode("edit");
                                }
                            }}
                            onDragStateChange={setDragging}
                            onDropOnNode={handleDropOnNode}
                            onDropOnContainer={handleDropOnContainer}
                            onReorderNode={handleReorderNode}
                            onSelectNode={handleSelectNode}
                            onDuplicateNode={handleDuplicateNode}
                            onDeleteNode={handleDeleteNode}
                            nodeNotices={nodeNoticeMap()}
                            onOpenNodeNotices={(nodePathKey) =>
                                openNoticesDialog(nodePathKey)
                            }
                        />
                    </Show>

                    <BuilderViewport
                        engine={activeEngine()}
                        targetId={detectedTargetId()}
                        presetId={presetId()}
                        mode={mode()}
                        breakpoint={breakpoint()}
                        customWidth={customWidth()}
                        onCustomWidthChange={setCustomWidth}
                        zoom={zoom()}
                        resetViewSeq={resetViewSeq()}
                        focusNodeRequest={focusNodeRequest()}
                        hasSchemaErrors={!validation().ok}
                        conditionalPaths={designSchemaResult().conditionalPaths}
                        dragging={dragging}
                        setDragging={setDragging}
                        activeNodePath={activeNodePath()}
                        onViewportMetricsChange={(next) => {
                            viewportMetrics = next;
                        }}
                        onZoomChange={setZoom}
                        onSelectNode={handleSelectNode}
                        onClearSelection={handleClearSelection}
                        onDuplicateNode={handleDuplicateNode}
                        onDeleteNode={handleDeleteNode}
                        onDropOnNode={handleDropOnNode}
                        onDropOnContainer={handleDropOnContainer}
                        onReorderNode={handleReorderNode}
                        onResizeNode={handleResizeNode}
                        trackGuidePath={activeTrackGuidePath}
                        nodeNotices={nodeNoticeMap()}
                        onOpenNotices={() => openNoticesDialog(null)}
                    />

                    <Show when={rightPanelOpen()}>
                        <BuilderInspector
                            tab={inspectorTab()}
                            onChangeTab={setInspectorTab}
                            presetId={presetId()}
                            schemaText={schemaText()}
                            parsedState={parsedBuilderState()}
                            validation={validation()}
                            activePath={activeNodePath()}
                            onChangeSchemaText={(text) => {
                                immediateCanvasUpdate = false;
                                session().textBridge.setText(text);
                            }}
                            onFormatSchema={handleFormat}
                            onResetSchema={handleReset}
                            onUpdateFormMetadata={handleUpdateFormMetadata}
                            onUpdateNode={handleUpdateNode}
                            onDuplicateNode={handleDuplicateNode}
                            onDeleteNode={handleDeleteNode}
                            onClearSelection={handleClearSelection}
                            onTracksChange={triggerTrackGuide}
                            onTracksHoldChange={handleTracksHoldChange}
                        />
                    </Show>
                </div>
            </main>

            <SideSheet
                open={dataSourcesDialogOpen()}
                onOpenChange={(d) => {
                    if (!d.open) setDataSourcesDialogOpen(false);
                }}
                modal
                headline="Data Sources"
                class={{ content: sideSheetContentStyles }}
                body={
                    <Show when={dataSourcesDialogOpen()}>
                        <DataSourcesPanel
                            providers={providers()}
                            validationSources={validationSources()}
                            onChangeProviders={setProviders}
                            onChangeValidationSources={setValidationSources}
                            onResetDefaults={() => {
                                setProviders(DEFAULT_PROVIDERS);
                                setValidationSources(
                                    DEFAULT_VALIDATION_SOURCES,
                                );
                            }}
                        />
                    </Show>
                }
                actions={
                    <Button
                        type="button"
                        variant="filled"
                        label="Close"
                        onClick={() => setDataSourcesDialogOpen(false)}
                    />
                }
            />

            <SideSheet
                open={debuggerDialogOpen()}
                onOpenChange={(d) => {
                    if (!d.open) setDebuggerDialogOpen(false);
                }}
                modal
                headline="Visual Debugger"
                class={{ content: sideSheetContentStyles }}
                body={
                    <Show when={debuggerDialogOpen()}>
                        <Show when={mode() === "edit"}>
                            <div class={debugPausedBannerStyles}>
                                <Text as="p" textStyle="bodySmall">
                                    FormGraph logic is paused in Edit mode.
                                    Switch to Live mode to inspect live DAG
                                    state and events.
                                </Text>
                                <Button
                                    type="button"
                                    variant="filled"
                                    size="small"
                                    label="Switch to Live mode"
                                    onClick={() => setMode("live")}
                                />
                            </div>
                        </Show>
                        <DebuggerPanel
                            debugApi={
                                mode() === "live"
                                    ? (activeEngine()?.debug ?? null)
                                    : null
                            }
                            redactPaths={redactPaths()}
                            onChangeRedactPaths={setRedactPaths}
                        />
                    </Show>
                }
                actions={
                    <Button
                        type="button"
                        variant="filled"
                        label="Close"
                        onClick={() => setDebuggerDialogOpen(false)}
                    />
                }
            />

            <SideSheet
                open={noticesDialogOpen()}
                onOpenChange={(d) => {
                    if (!d.open) setNoticesDialogOpen(false);
                }}
                modal
                headline={`Schema Notices (${schemaNotices().length})`}
                class={{ content: sideSheetContentStyles }}
                body={
                    <Show when={noticesDialogOpen()}>
                        <NoticesPanel
                            notices={schemaNotices()}
                            initialNodePathKey={noticesFilterNodeKey()}
                            onSelectNode={(path) => {
                                setNoticesDialogOpen(false);
                                setLeftPanelOpen(true);
                                setPaletteTab("outline");
                                handleSelectNode(path);
                                requestFocusNode(path);
                            }}
                        />
                    </Show>
                }
                actions={
                    <Button
                        type="button"
                        variant="filled"
                        label="Close"
                        onClick={() => setNoticesDialogOpen(false)}
                    />
                }
            />

            <SideSheet
                open={submissionsDialogOpen()}
                onOpenChange={(d) => {
                    if (!d.open) setSubmissionsDialogOpen(false);
                }}
                modal
                headline={`Submissions (${submissions().length})`}
                class={{ content: sideSheetContentStyles }}
                body={
                    <Show when={submissionsDialogOpen()}>
                        <SubmissionsInspector
                            config={submitConfig()}
                            submissions={submissions()}
                            onChangeConfig={(next) => {
                                setSubmitConfig(next);
                                activeEngine()?.setExternalErrors([]);
                            }}
                            onClear={() => setSubmissions([])}
                        />
                    </Show>
                }
                actions={
                    <Button
                        type="button"
                        variant="filled"
                        label="Close"
                        onClick={() => setSubmissionsDialogOpen(false)}
                    />
                }
            />
        </>
    );
}
