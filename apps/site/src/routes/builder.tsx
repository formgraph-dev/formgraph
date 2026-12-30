import { css } from "$css";
import type { DebugApi } from "@formgraph/devtools";
import {
    createRegistry,
    type FormEngine,
    type HistoryApi,
} from "@formgraph/engine";
import { wizard, type WizardController } from "@formgraph/plugins/wizard";
import type { Node } from "@formgraph/schema";
import { createSolidWebFormEngine } from "@formgraph/solid-web";
import { SearchDialog } from "@pureform-docs/solid-web";
import { Button } from "@pureform/solid-web/button";
import { Dialog } from "@pureform/solid-web/dialog";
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
import {
    applyDropOnContainer,
    applyDropOnNode,
    createDesignSchema,
    deleteSchemaNode,
    duplicateSchemaNode,
    findNodeAtPath,
    insertSchemaNode,
    parseSchemaForBuilder,
    reorderSchemaNode,
    resizeSchemaNodeSpan,
    isWizardStepNode,
    updateSchemaNodeAtPath,
    type BuilderAddKind,
} from "../playground/builderModel";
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
import {
    formatPresetSchema,
    getPresetById,
    PLAYGROUND_PRESETS,
} from "../playground/presets";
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

const wideDialogContentStyles = css({
    width: "min(56rem, calc(100vw - 2rem))",
    maxWidth: "none",
});

const wideDialogBodyStyles = css({
    maxHeight: "72dvh",
    overflowY: "auto",
    paddingBlockStart: "0.25rem",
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

function FormBuilderPage(): SolidElement {
    const initialPreset = PLAYGROUND_PRESETS[0]!;
    const initialSchemaText = formatPresetSchema(initialPreset.schema);

    const [presetId, setPresetId] = createSignal(initialPreset.id);
    const [schemaText, setSchemaText] = createSignal(initialSchemaText);
    const [canvasSchemaText, setCanvasSchemaText] =
        createSignal(initialSchemaText);
    const [debouncedSchemaText, setDebouncedSchemaText] =
        createSignal(initialSchemaText);
    const [undoStack, setUndoStack] = createSignal<readonly string[]>([]);
    const [redoStack, setRedoStack] = createSignal<readonly string[]>([]);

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

    const [activeNodePath, setActiveNodePath] = createSignal<
        readonly string[] | null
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

    let lastUndoPushAt = 0;

    const commitSchemaEdit = (nextText: string, immediate = true) => {
        const prev = untrack(schemaText);
        if (nextText === prev) return;
        const now = Date.now();
        if (immediate || now - lastUndoPushAt > 500) {
            setUndoStack((stack) => [
                ...stack.slice(-(MAX_SCHEMA_HISTORY - 1)),
                prev,
            ]);
            lastUndoPushAt = now;
        }
        setRedoStack([]);
        setSchemaText(nextText);
        if (immediate) {
            setCanvasSchemaText(nextText);
        }
    };

    const handleUndoSchema = () => {
        const stack = undoStack();
        if (stack.length === 0) return;
        const previous = stack[stack.length - 1]!;
        lastUndoPushAt = 0;
        setUndoStack(stack.slice(0, -1));
        setRedoStack((redo) => [...redo, schemaText()]);
        setSchemaText(previous);
        setCanvasSchemaText(previous);
    };

    const handleRedoSchema = () => {
        const stack = redoStack();
        if (stack.length === 0) return;
        const next = stack[stack.length - 1]!;
        lastUndoPushAt = 0;
        setRedoStack(stack.slice(0, -1));
        setUndoStack((undo) => [...undo, schemaText()]);
        setSchemaText(next);
        setCanvasSchemaText(next);
    };

    createEffect(
        () => schemaText(),
        (nextText) => {
            const needCanvas = nextText !== untrack(canvasSchemaText);
            const needValidation = nextText !== untrack(debouncedSchemaText);
            if (!needCanvas && !needValidation) return;
            const timer = setTimeout(() => {
                if (needCanvas) setCanvasSchemaText(nextText);
                if (needValidation) setDebouncedSchemaText(nextText);
            }, PREVIEW_DEBOUNCE_MS);
            return () => {
                clearTimeout(timer);
            };
        },
    );

    const parsedBuilderState = createMemo(() =>
        parseSchemaForBuilder(schemaText()),
    );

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

    const designSchemaResult = createMemo(() => {
        try {
            const parsed = JSON.parse(canvasSchemaText()) as Record<
                string,
                unknown
            >;
            if (
                parsed &&
                typeof parsed === "object" &&
                Array.isArray(parsed["nodes"])
            ) {
                return createDesignSchema(
                    parsed as unknown as typeof initialPreset.schema,
                );
            }
        } catch {
            // Fall back to last valid schema while editing invalid JSON
        }
        return createDesignSchema(lastValidSchema());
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
        const formatted = formatPresetSchema(preset.schema);
        lastUndoPushAt = 0;
        setPresetId(preset.id);
        setUndoStack([]);
        setRedoStack([]);
        setSchemaText(formatted);
        setCanvasSchemaText(formatted);
        setDebouncedSchemaText(formatted);
        setActiveNodePath(null);
    };

    const handleFormat = () => {
        try {
            const parsed = JSON.parse(schemaText());
            commitSchemaEdit(`${JSON.stringify(parsed, null, 2)}\n`);
        } catch {
            // Keep invalid text untouched so user can fix syntax error
        }
    };

    const handleReset = () => {
        const preset = getPresetById(presetId());
        const formatted = formatPresetSchema(preset.schema);
        commitSchemaEdit(formatted);
        setActiveNodePath(null);
    };

    const handleSelectNode = (path: readonly string[]) => {
        setActiveNodePath(path);
        setRightPanelOpen(true);
        setInspectorTab("inspector");
    };

    const handleClearSelection = () => {
        setActiveNodePath(null);
    };

    const handleAddKind = (kind: BuilderAddKind) => {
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
        const res = insertSchemaNode(schemaText(), parentPath, null, kind);
        if (res) {
            commitSchemaEdit(res.schemaText);
            handleSelectNode(res.insertedPath);
            requestFocusNode(res.insertedPath);
            if (mode() !== "edit") setMode("edit");
        }
    };

    const handleDropOnNode = (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: "before" | "after",
        payload: PreviewDragState,
    ) => {
        const res = applyDropOnNode(
            schemaText(),
            targetParentPath,
            targetNodeId,
            edge,
            payload,
        );
        if (res) {
            commitSchemaEdit(res.schemaText);
            handleSelectNode(res.activePath);
            if (payload.kind === "palette") {
                requestFocusNode(res.activePath);
            }
        }
    };

    const handleDropOnContainer = (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
    ) => {
        const res = applyDropOnContainer(
            schemaText(),
            targetParentPath,
            payload,
        );
        if (res) {
            commitSchemaEdit(res.schemaText);
            handleSelectNode(res.activePath);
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
        const next = reorderSchemaNode(schemaText(), parentPath, fromId, toId);
        if (next) {
            commitSchemaEdit(next);
        }
    };

    const handleResizeNode = (nodePath: readonly string[], span: number) => {
        const cw = customWidth();
        const bp =
            cw !== null ? resolveActiveLayoutBreakpoint(cw) : breakpoint();
        const next = resizeSchemaNodeSpan(
            schemaText(),
            nodePath,
            span,
            bp === "auto" ? undefined : bp,
        );
        if (next) {
            commitSchemaEdit(next);
        }
    };

    const handleUpdateNode = (path: readonly string[], nextNode: Node) => {
        const res = updateSchemaNodeAtPath(schemaText(), path, () => nextNode);
        if (res) {
            commitSchemaEdit(res.schemaText, false);
            setActiveNodePath(res.nextPath);
        }
    };

    const handleDuplicateNode = (path: readonly string[]) => {
        const res = duplicateSchemaNode(schemaText(), path);
        if (res) {
            commitSchemaEdit(res.schemaText);
            handleSelectNode(res.duplicatedPath);
            requestFocusNode(res.duplicatedPath);
        }
    };

    const handleDeleteNode = (path: readonly string[]) => {
        const next = deleteSchemaNode(schemaText(), path);
        if (next) {
            commitSchemaEdit(next);
            setActiveNodePath(null);
        }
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
                    canUndoSchema={undoStack().length > 0}
                    canRedoSchema={redoStack().length > 0}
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
                                const res = insertSchemaNode(
                                    schemaText(),
                                    parentPath,
                                    null,
                                    kind,
                                );
                                if (res) {
                                    commitSchemaEdit(res.schemaText);
                                    handleSelectNode(res.insertedPath);
                                    requestFocusNode(res.insertedPath);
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
                            onChangeSchemaText={(text) =>
                                commitSchemaEdit(text, false)
                            }
                            onFormatSchema={handleFormat}
                            onResetSchema={handleReset}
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

            <Show when={dataSourcesDialogOpen()}>
                {(_open) => (
                    <Dialog.Root
                        defaultOpen
                        onOpenChange={(d) => {
                            if (!d.open) setDataSourcesDialogOpen(false);
                        }}
                    >
                        <Dialog.Backdrop />
                        <Dialog.Positioner>
                            <Dialog.Content class={wideDialogContentStyles}>
                                <Dialog.Headline>Data Sources</Dialog.Headline>
                                <Dialog.Body class={wideDialogBodyStyles}>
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
                                </Dialog.Body>
                                <Dialog.Actions>
                                    <Button
                                        type="button"
                                        variant="filled"
                                        label="Close"
                                        onClick={() =>
                                            setDataSourcesDialogOpen(false)
                                        }
                                    />
                                </Dialog.Actions>
                            </Dialog.Content>
                        </Dialog.Positioner>
                    </Dialog.Root>
                )}
            </Show>

            <Show when={debuggerDialogOpen()}>
                {(_open) => (
                    <Dialog.Root
                        defaultOpen
                        onOpenChange={(d) => {
                            if (!d.open) setDebuggerDialogOpen(false);
                        }}
                    >
                        <Dialog.Backdrop />
                        <Dialog.Positioner>
                            <Dialog.Content class={wideDialogContentStyles}>
                                <Dialog.Headline>
                                    Visual Debugger
                                </Dialog.Headline>
                                <Dialog.Body class={wideDialogBodyStyles}>
                                    <Show when={mode() === "edit"}>
                                        <div class={debugPausedBannerStyles}>
                                            <Text as="p" textStyle="bodySmall">
                                                FormGraph logic is paused in
                                                Edit mode. Switch to Live mode
                                                to inspect live DAG state and
                                                events.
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
                                                ? (activeEngine()?.debug ??
                                                  null)
                                                : null
                                        }
                                        redactPaths={redactPaths()}
                                        onChangeRedactPaths={setRedactPaths}
                                    />
                                </Dialog.Body>
                                <Dialog.Actions>
                                    <Button
                                        type="button"
                                        variant="filled"
                                        label="Close"
                                        onClick={() =>
                                            setDebuggerDialogOpen(false)
                                        }
                                    />
                                </Dialog.Actions>
                            </Dialog.Content>
                        </Dialog.Positioner>
                    </Dialog.Root>
                )}
            </Show>

            <Show when={noticesDialogOpen()}>
                {(_open) => (
                    <Dialog.Root
                        defaultOpen
                        onOpenChange={(d) => {
                            if (!d.open) setNoticesDialogOpen(false);
                        }}
                    >
                        <Dialog.Backdrop />
                        <Dialog.Positioner>
                            <Dialog.Content class={wideDialogContentStyles}>
                                <Dialog.Headline>
                                    Schema Notices ({schemaNotices().length})
                                </Dialog.Headline>
                                <Dialog.Body class={wideDialogBodyStyles}>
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
                                </Dialog.Body>
                                <Dialog.Actions>
                                    <Button
                                        type="button"
                                        variant="filled"
                                        label="Close"
                                        onClick={() =>
                                            setNoticesDialogOpen(false)
                                        }
                                    />
                                </Dialog.Actions>
                            </Dialog.Content>
                        </Dialog.Positioner>
                    </Dialog.Root>
                )}
            </Show>

            <Show when={submissionsDialogOpen()}>
                {(_open) => (
                    <Dialog.Root
                        defaultOpen
                        onOpenChange={(d) => {
                            if (!d.open) setSubmissionsDialogOpen(false);
                        }}
                    >
                        <Dialog.Backdrop />
                        <Dialog.Positioner>
                            <Dialog.Content class={wideDialogContentStyles}>
                                <Dialog.Headline>
                                    Submissions ({submissions().length})
                                </Dialog.Headline>
                                <Dialog.Body class={wideDialogBodyStyles}>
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
                                </Dialog.Body>
                                <Dialog.Actions>
                                    <Button
                                        type="button"
                                        variant="filled"
                                        label="Close"
                                        onClick={() =>
                                            setSubmissionsDialogOpen(false)
                                        }
                                    />
                                </Dialog.Actions>
                            </Dialog.Content>
                        </Dialog.Positioner>
                    </Dialog.Root>
                )}
            </Show>
        </>
    );
}
