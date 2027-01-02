import { css } from "$css";
import {
    collectFieldDataPaths,
    createBuilderStore,
    createSchemaTextBridge,
    findNodeAtPath,
    getNodeMoveCapabilities as getBuilderNodeMoveCapabilities,
    isWizardStepNode,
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
    type Registry,
} from "@formgraph/engine";
import { draftRows } from "@formgraph/plugins/draft-rows";
import { wizard, type WizardController } from "@formgraph/plugins/wizard";
import type { FormSchema, LayoutBreakpoint, Node } from "@formgraph/schema";
import { useReadable } from "@formgraph/solid";
import { createSolidWebFormEngine } from "@formgraph/solid-web";
import { SearchDialog } from "@pureform-docs/solid-web";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { BottomSheet } from "@pureform/solid-web/bottom-sheet";
import { Button } from "@pureform/solid-web/button";
import { IconButton } from "@pureform/solid-web/icon-button";
import { SideSheet } from "@pureform/solid-web/side-sheet";
import { Splitter } from "@pureform/solid-web/splitter";
import { Text } from "@pureform/solid-web/text";
import { createFileRoute } from "@tanstack/solid-router";
import { X } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    Match,
    onCleanup,
    Show,
    Switch,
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
import {
    MobileBuilderDock,
    mobileFloatingStackStyles,
    MobileToolsSheetContent,
    MobileTouchDragOverlay,
    useIsMobileBuilder,
    type MobileSelectionContext,
    type MobileSheetId,
    type MobileTouchDragState,
    type MobileTouchDragTarget,
} from "../playground/components/MobileBuilderChrome";
import { NoticesPanel } from "../playground/components/NoticesPanel";
import { PresetsDialog } from "../playground/components/PresetsDialog";
import type {
    BuilderMode,
    PreviewDragState,
} from "../playground/components/PreviewLinkContext";
import { ShareDialog } from "../playground/components/ShareDialog";
import { SubmissionsInspector } from "../playground/components/SubmissionsInspector";
import {
    buildPlaygroundRegistry,
    createPlaygroundAssetStore,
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
    clearShareQueryParam,
    decodeShareState,
    readShareQueryParam,
} from "../playground/shareState";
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

const pageShellStyles = css({
    display: "flex",
    flexDirection: "column",
    height: "100dvh",
    overflow: "hidden",
});

const studioShellStyles = css({
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: "1 1 0",
    minHeight: "0",
    overflow: "hidden",
});

const workspaceStyles = css({
    flex: "1 1 0",
    minHeight: "0",
    display: "flex",
    flexDirection: { base: "column", lg: "row" },
    overflow: "hidden",
});

const splitterRootStyles = css({
    flex: "1 1 0",
    width: "100%",
    height: "100%",
    minWidth: "0",
    minHeight: "0",
});

const splitterPanelStyles = css({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    minHeight: "0",
    height: "100%",
    overflow: "hidden",
});

const splitterTriggerStyles = css({
    position: "relative",
    width: "12px",
    minWidth: "12px",
    padding: "0",
    margin: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
    cursor: "col-resize",
    flexShrink: 0,
    "&::before": {
        content: '""',
        position: "absolute",
        insetBlock: "0",
        left: "50%",
        width: "1px",
        transform: "translateX(-50%)",
        backgroundColor: "outlineVariant",
        transition: "background-color 120ms ease, width 120ms ease",
    },
    "&:hover::before, &[data-dragging]::before, &:focus-visible::before": {
        backgroundColor: "primary",
        width: "2px",
    },
});

const splitterIndicatorStyles = css({
    position: "relative",
    zIndex: 1,
    width: "4px",
    height: "36px",
    borderRadius: "9999px",
    backgroundColor: "outlineVariant",
    transition: "background-color 120ms ease, height 120ms ease",
    "[data-part='resize-trigger']:hover &, [data-part='resize-trigger'][data-dragging] &":
        {
            backgroundColor: "primary",
            height: "44px",
        },
});

const sideSheetContentStyles = css({
    width: "min(750px, 100vw)",
    maxWidth: "min(750px, 100vw)",
});

const mobileBottomSheetContentStyles = css({
    width: "100%",
    height: "82dvh",
    maxHeight: "82dvh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
});

const mobileBottomSheetBodyStyles = css({
    display: "flex",
    flexDirection: "column",
    flex: "1 1 0",
    minHeight: "0",
    padding: "0",
    overflow: "hidden",
});

const mobileSheetHeaderStyles = css({
    display: "grid",
    gridTemplateColumns: "1fr auto 1fr",
    alignItems: "center",
    gap: "0.5rem",
    paddingBlock: "0.15rem",
    paddingInline: "0.85rem 0.45rem",
    borderBlockEndWidth: "1px",
    borderBlockEndStyle: "solid",
    borderBlockEndColor: "outlineVariant",
    flexShrink: 0,
});

const mobileSheetTitleStyles = css({
    justifySelf: "start",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minWidth: "0",
    maxWidth: "100%",
});

const mobileSheetCloseStyles = css({
    justifySelf: "end",
});

function countAllNodes(nodes: readonly Node[]): number {
    let total = 0;
    for (const node of nodes) {
        total += 1;
        if (node.kind === "group") {
            total += countAllNodes(node.nodes);
        } else if (node.kind === "array" && node.item.kind === "group") {
            total += countAllNodes(node.item.nodes);
        }
    }
    return total;
}

function getNodeDisplayLabel(node: Node): string {
    const raw = node as unknown as Record<string, unknown>;
    if (typeof raw["label"] === "string" && raw["label"].trim()) {
        return raw["label"];
    }
    return node.id;
}

const baseBuilderRegistry = createRegistry({
    plugins: [wizard, draftRows],
    assetStores: { default: createPlaygroundAssetStore() },
});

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

function createBuilderSession(
    schema: FormSchema,
    registry: Registry<any> = baseBuilderRegistry,
): BuilderSession {
    const store = createBuilderStore({
        initialSchema: schema,
        registry,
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
    const [debouncedDesignSchema, setDebouncedDesignSchema] = createSignal(
        untrack(storeDesignSchema),
    );
    let immediateCanvasUpdate = true;
    let prevDesignSchema = untrack(storeDesignSchema);

    const designSchemaResult = createMemo(() => {
        const live = storeDesignSchema();
        const debounced = debouncedDesignSchema();
        if (immediateCanvasUpdate || debounced === live) {
            prevDesignSchema = live;
        }
        return prevDesignSchema;
    });

    createEffect(
        () => storeDesignSchema(),
        (nextDesign) => {
            if (immediateCanvasUpdate) {
                return;
            }
            const timer = setTimeout(() => {
                setDebouncedDesignSchema(nextDesign);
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

    const isMobile = useIsMobileBuilder();
    const [mobileSheet, setMobileSheet] = createSignal<MobileSheetId>(null);
    const [leftPanelOpen, setLeftPanelOpen] = createSignal(true);
    const [rightPanelOpen, setRightPanelOpen] = createSignal(true);
    const [leftPaneSize, setLeftPaneSize] = createSignal(15);
    const [rightPaneSize, setRightPaneSize] = createSignal(25);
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
    const [presetsDialogOpen, setPresetsDialogOpen] = createSignal(false);
    const [shareDialogOpen, setShareDialogOpen] = createSignal(false);
    const [shareLoadError, setShareLoadError] = createSignal<string | null>(
        null,
    );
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

    const totalNodeCount = createMemo(() =>
        countAllNodes(parsedBuilderState()?.nodes ?? []),
    );

    const availableFieldPaths = createMemo(() =>
        collectFieldDataPaths(parsedBuilderState()?.nodes ?? []),
    );

    const selectedNodeInfo = createMemo(() => {
        const state = parsedBuilderState();
        const path = activeNodePath();
        if (!state || !path || path.length === 0) return null;
        return findNodeAtPath(state.nodes, path);
    });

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
                      registry: registry(),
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
        const next = createBuilderSession(preset.schema, untrack(registry));
        immediateCanvasUpdate = true;
        setPresetId(preset.id);
        setSession(next);
        setDebouncedSchemaText(next.textBridge.text.get());
        prev.textBridge.dispose();
        prev.store.dispose();
    };

    createEffect(
        () => undefined,
        () => {
            const encoded = readShareQueryParam();
            if (!encoded) return;
            let cancelled = false;
            const loadShared = async () => {
                try {
                    const restored = await decodeShareState(encoded);
                    if (cancelled) return;
                    clearShareQueryParam();
                    setShareLoadError(null);
                    setProviders(restored.providers);
                    setValidationSources(restored.validationSources);
                    setSubmitConfig(restored.submitConfig);
                    setSubmissions([]);
                    const prev = untrack(session);
                    const next = createBuilderSession(
                        restored.schema,
                        untrack(registry),
                    );
                    immediateCanvasUpdate = true;
                    prevValidSchema = restored.schema;
                    setSession(next);
                    setDebouncedSchemaText(next.textBridge.text.get());
                    prev.textBridge.dispose();
                    prev.store.dispose();
                } catch (err) {
                    if (cancelled) return;
                    clearShareQueryParam();
                    setShareLoadError(
                        err instanceof Error
                            ? err.message
                            : "Unable to decode shared link.",
                    );
                }
            };
            void loadShared();
            return () => {
                cancelled = true;
            };
        },
    );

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
        if (!isMobile()) {
            setRightPanelOpen(true);
            setInspectorTab("inspector");
        }
    };

    const handleClearSelection = () => {
        session().store.select(null);
    };

    const handleAddKind = (kind: string) => {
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
            if (isMobile()) {
                setMobileSheet(null);
            } else {
                setRightPanelOpen(true);
                setInspectorTab("inspector");
            }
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
                            isMobile() ? 24 : 48,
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

    const [touchDrag, setTouchDrag] = createSignal<MobileTouchDragState | null>(
        null,
    );

    const resolveTouchDropTarget = (
        clientX: number,
        clientY: number,
    ): MobileTouchDragTarget | null => {
        if (typeof document === "undefined") return null;
        const elements = document.elementsFromPoint(clientX, clientY);
        for (const el of elements) {
            if (!(el instanceof HTMLElement)) continue;
            const dropParentAttr = el.getAttribute("data-canvas-drop-parent");
            if (dropParentAttr !== null) {
                if (el.getAttribute("aria-disabled") === "true") continue;
                const rect = el.getBoundingClientRect();
                const dropOptionsAttr = el.getAttribute(
                    "data-canvas-drop-options",
                );
                let dropOptions: ContainerDropOptions | undefined;
                if (dropOptionsAttr) {
                    try {
                        dropOptions = JSON.parse(
                            dropOptionsAttr,
                        ) as ContainerDropOptions;
                    } catch {
                        dropOptions = undefined;
                    }
                }
                return {
                    kind: "container",
                    parentPath: dropParentAttr
                        ? dropParentAttr.split("/").filter(Boolean)
                        : [],
                    ...(dropOptions ? { dropOptions } : {}),
                    rect: {
                        left: rect.left,
                        top: rect.top,
                        width: rect.width,
                        height: rect.height,
                    },
                };
            }
            const nodePathAttr = el.getAttribute("data-preview-path");
            if (nodePathAttr) {
                const segments = nodePathAttr.split("/").filter(Boolean);
                const nodeId = segments[segments.length - 1];
                if (nodeId) {
                    const rect = el.getBoundingClientRect();
                    const edge: NodeDropEdge =
                        clientY < rect.top + rect.height / 2
                            ? "before"
                            : "after";
                    return {
                        kind: "node",
                        parentPath: segments.slice(0, -1),
                        nodeId,
                        edge,
                        rect: {
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                        },
                    };
                }
            }
            if (el.hasAttribute("data-builder-canvas")) {
                const rect = el.getBoundingClientRect();
                return {
                    kind: "container",
                    parentPath: [],
                    rect: {
                        left: rect.left,
                        top: rect.top,
                        width: rect.width,
                        height: rect.height,
                    },
                };
            }
        }
        return null;
    };

    const handleTouchDragStart = (
        item: { readonly kind: string; readonly label: string },
        clientX: number,
        clientY: number,
    ) => {
        if (mode() !== "edit") setMode("edit");
        setDragging({ kind: "palette", addKind: item.kind });
        setTouchDrag({
            addKind: item.kind,
            label: item.label,
            clientX,
            clientY,
            target: null,
        });
        requestAnimationFrame(() => {
            const current = touchDrag();
            if (!current) return;
            setTouchDrag({
                ...current,
                target: resolveTouchDropTarget(
                    current.clientX,
                    current.clientY,
                ),
            });
        });
    };

    const handleTouchDragMove = (clientX: number, clientY: number) => {
        const current = touchDrag();
        if (!current) return;
        setTouchDrag({
            ...current,
            clientX,
            clientY,
            target: resolveTouchDropTarget(clientX, clientY),
        });
    };

    const handleTouchDragEnd = (
        commit: boolean,
        clientX: number,
        clientY: number,
    ) => {
        const current = touchDrag();
        const target =
            commit && current ? resolveTouchDropTarget(clientX, clientY) : null;
        setTouchDrag(null);
        setDragging(null);
        if (current && target) {
            const payload: PreviewDragState = {
                kind: "palette",
                addKind: current.addKind,
            };
            setMobileSheet(null);
            if (target.kind === "node") {
                handleDropOnNode(
                    target.parentPath,
                    target.nodeId,
                    target.edge,
                    payload,
                );
            } else {
                handleDropOnContainer(
                    target.parentPath,
                    payload,
                    target.dropOptions,
                );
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

    const getNodeMoveCapabilities = (path: readonly string[]) => {
        const state = parsedBuilderState();
        if (!state) return { canMoveUp: false, canMoveDown: false };
        return getBuilderNodeMoveCapabilities(state.nodes, path);
    };

    const handleMoveNode = (
        path: readonly string[],
        direction: "up" | "down",
    ) => {
        if (textParseError() || path.length === 0) return;
        const parentPath = path.slice(0, -1);
        const nodeId = path[path.length - 1]!;
        immediateCanvasUpdate = true;
        session().store.reorderNode(parentPath, nodeId, direction);
    };

    const handleResizeNode = (nodePath: readonly string[], span: number) => {
        if (textParseError()) return;
        const cw = customWidth();
        const currentBp = breakpoint();
        let targetBp: LayoutBreakpoint | undefined;
        if (cw !== null) {
            targetBp = resolveActiveLayoutBreakpoint(cw);
        } else if (currentBp !== "auto") {
            targetBp = currentBp;
        } else {
            const activeBp = resolveActiveLayoutBreakpoint(
                resolveLogicalWidth(
                    "auto",
                    viewportMetrics.viewportWidth,
                    isMobile() ? 24 : 48,
                ),
            );
            targetBp = activeBp === "xs" ? "xs" : undefined;
        }
        immediateCanvasUpdate = true;
        session().store.resizeNodeSpan(nodePath, span, targetBp);
    };

    const handleUpdateFormMetadata = (patch: FormMetadataPatch) => {
        if (textParseError()) return;
        immediateCanvasUpdate = false;
        session().store.updateFormMetadata(patch);
    };

    const handleUpdateNode = (
        path: readonly string[],
        nextNode: Node,
    ): boolean => {
        if (textParseError()) return false;
        immediateCanvasUpdate = false;
        return session().store.updateNode(path, nextNode).ok;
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

    const handleAddKindInto = (parentPath: readonly string[], kind: string) => {
        if (textParseError()) return;
        immediateCanvasUpdate = true;
        const res = session().store.insertNode(parentPath, kind);
        if (res.ok && res.activePath) {
            if (isMobile()) {
                setMobileSheet(null);
            } else {
                setRightPanelOpen(true);
                setInspectorTab("inspector");
            }
            requestFocusNode(res.activePath);
            if (mode() !== "edit") setMode("edit");
        }
    };

    const mobileSheetTitle = createMemo(() => {
        switch (mobileSheet()) {
            case "add":
                return "Add Block";
            case "outline":
                return `Outline (${totalNodeCount()})`;
            case "inspect":
                return selectedNodeInfo()
                    ? getNodeDisplayLabel(selectedNodeInfo()!.node)
                    : "Form Settings";
            case "tools":
                return "Viewport & Tools";
            default:
                return "";
        }
    });

    return (
        <>
            <div class={pageShellStyles}>
                <SiteAppBar showNav />
                <SearchDialog />
                <main class={studioShellStyles}>
                    <BuilderToolbar
                        compact={isMobile()}
                        mode={mode()}
                        breakpoint={breakpoint()}
                        isCustomWidth={customWidth() !== null}
                        zoom={zoom()}
                        leftPanelOpen={leftPanelOpen()}
                        rightPanelOpen={rightPanelOpen()}
                        canUndoSchema={
                            canUndoSchema() || textParseError() !== null
                        }
                        canRedoSchema={canRedoSchema()}
                        noticeCount={schemaNotices().length}
                        highestNoticeSeverity={highestNoticeSeverity()}
                        submissionCount={submissions().length}
                        onChangeMode={setMode}
                        onChangeBreakpoint={handleChangeBreakpoint}
                        onZoomChange={(z) => setZoom(clampZoom(z))}
                        onZoomIn={() => setZoom((z) => clampZoom(z + 0.1))}
                        onZoomOut={() => setZoom((z) => clampZoom(z - 0.1))}
                        onResetZoom={handleResetZoom}
                        onFitZoom={handleFitZoom}
                        onUndoSchema={handleUndoSchema}
                        onRedoSchema={handleRedoSchema}
                        onOpenPresets={() => setPresetsDialogOpen(true)}
                        onOpenNotices={() => openNoticesDialog(null)}
                        onOpenSubmissions={() => setSubmissionsDialogOpen(true)}
                        onOpenDataSources={() => setDataSourcesDialogOpen(true)}
                        onOpenDebugger={() => setDebuggerDialogOpen(true)}
                        onOpenShare={() => setShareDialogOpen(true)}
                        onToggleLeftPanel={() => setLeftPanelOpen((o) => !o)}
                        onToggleRightPanel={() => setRightPanelOpen((o) => !o)}
                    />

                    <Show when={shareLoadError()}>
                        {(err) => (
                            <div
                                role="alert"
                                class={css({
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "0.75rem",
                                    paddingBlock: "0.5rem",
                                    paddingInline: "0.85rem",
                                    backgroundColor: "errorContainer",
                                    color: "onErrorContainer",
                                    borderBlockEndWidth: "1px",
                                    borderBlockEndStyle: "solid",
                                    borderBlockEndColor: "outlineVariant",
                                })}
                            >
                                <Text as="p" textStyle="bodySmall">
                                    Could not load shared link: {err()}
                                </Text>
                                <IconButton
                                    type="button"
                                    size="xsmall"
                                    aria-label="Dismiss share link error"
                                    icon={<LucideIcon icon={X} size={15} />}
                                    onClick={() => setShareLoadError(null)}
                                />
                            </div>
                        )}
                    </Show>

                    <div class={workspaceStyles}>
                        <Show
                            when={
                                !isMobile() &&
                                (leftPanelOpen() || rightPanelOpen())
                                    ? `${leftPanelOpen() ? "L" : ""}:V:${rightPanelOpen() ? "R" : ""}`
                                    : null
                            }
                            fallback={
                                <BuilderViewport
                                    compact={isMobile()}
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
                                    conditionalPaths={
                                        designSchemaResult().conditionalPaths
                                    }
                                    dragging={dragging}
                                    setDragging={setDragging}
                                    activeNodePath={activeNodePath()}
                                    onViewportMetricsChange={(next) => {
                                        viewportMetrics = next;
                                    }}
                                    onZoomChange={setZoom}
                                    onSelectNode={handleSelectNode}
                                    onClearSelection={handleClearSelection}
                                    getNodeMoveCapabilities={
                                        getNodeMoveCapabilities
                                    }
                                    onMoveNode={handleMoveNode}
                                    onDuplicateNode={handleDuplicateNode}
                                    onDeleteNode={handleDeleteNode}
                                    onDropOnNode={handleDropOnNode}
                                    onDropOnContainer={handleDropOnContainer}
                                    onReorderNode={handleReorderNode}
                                    onResizeNode={handleResizeNode}
                                    onRequestAdd={
                                        isMobile()
                                            ? (parentPath) => {
                                                  session().store.select(
                                                      parentPath.length > 0
                                                          ? parentPath
                                                          : null,
                                                  );
                                                  setMobileSheet("add");
                                              }
                                            : undefined
                                    }
                                    trackGuidePath={activeTrackGuidePath}
                                    nodeNotices={nodeNoticeMap()}
                                    onOpenNotices={() =>
                                        openNoticesDialog(null)
                                    }
                                />
                            }
                        >
                            {(layoutKey) => {
                                const hasLeft = () =>
                                    layoutKey().startsWith("L:");
                                const hasRight = () =>
                                    layoutKey().endsWith(":R");
                                const paneSizes = createMemo<readonly number[]>(
                                    () => {
                                        if (hasLeft() && hasRight()) {
                                            const minL = 15;
                                            const minC = 20;
                                            const minR = 20;
                                            const maxSides = 100 - minC;
                                            const rawL = Math.max(
                                                minL,
                                                leftPaneSize(),
                                            );
                                            const rawR = Math.max(
                                                minR,
                                                rightPaneSize(),
                                            );
                                            if (rawL + rawR <= maxSides) {
                                                return [
                                                    rawL,
                                                    100 - rawL - rawR,
                                                    rawR,
                                                ];
                                            }
                                            const excessL = rawL - minL;
                                            const excessR = rawR - minR;
                                            const availableExcess =
                                                maxSides - minL - minR;
                                            const totalExcess =
                                                excessL + excessR;
                                            const scale =
                                                totalExcess > 0
                                                    ? availableExcess /
                                                      totalExcess
                                                    : 0;
                                            const l = minL + excessL * scale;
                                            const r = minR + excessR * scale;
                                            return [l, 100 - l - r, r];
                                        }
                                        if (hasLeft()) {
                                            const l = Math.min(
                                                80,
                                                Math.max(15, leftPaneSize()),
                                            );
                                            return [l, 100 - l];
                                        }
                                        const r = Math.min(
                                            80,
                                            Math.max(20, rightPaneSize()),
                                        );
                                        return [100 - r, r];
                                    },
                                );
                                // Splitter reads `props.panes` twice (panels + orderedPanes),
                                // so wrap each pane in a lazy fragment to avoid double
                                // instantiation and SSR hydration key drift.
                                const lazyPane = (
                                    render: () => SolidElement,
                                ): SolidElement => <>{render}</>;
                                const panes = createMemo(() => [
                                    ...(hasLeft()
                                        ? [
                                              {
                                                  id: "palette",
                                                  minSize: 15,
                                                  content: lazyPane(() => (
                                                      <BuilderPalette
                                                          tab={paletteTab()}
                                                          onChangeTab={
                                                              setPaletteTab
                                                          }
                                                          templates={
                                                              session().store
                                                                  .catalog
                                                                  .templates
                                                          }
                                                          nodes={
                                                              parsedBuilderState()
                                                                  ?.nodes ?? []
                                                          }
                                                          activePath={activeNodePath()}
                                                          dragging={dragging}
                                                          onAddKind={
                                                              handleAddKind
                                                          }
                                                          onAddKindInto={
                                                              handleAddKindInto
                                                          }
                                                          onDragStateChange={
                                                              setDragging
                                                          }
                                                          onDropOnNode={
                                                              handleDropOnNode
                                                          }
                                                          onDropOnContainer={
                                                              handleDropOnContainer
                                                          }
                                                          onReorderNode={
                                                              handleReorderNode
                                                          }
                                                          onSelectNode={
                                                              handleSelectNode
                                                          }
                                                          onDuplicateNode={
                                                              handleDuplicateNode
                                                          }
                                                          onDeleteNode={
                                                              handleDeleteNode
                                                          }
                                                          nodeNotices={nodeNoticeMap()}
                                                          onOpenNodeNotices={(
                                                              nodePathKey,
                                                          ) =>
                                                              openNoticesDialog(
                                                                  nodePathKey,
                                                              )
                                                          }
                                                      />
                                                  )),
                                              },
                                          ]
                                        : []),
                                    {
                                        id: "viewport",
                                        minSize: 20,
                                        content: lazyPane(() => (
                                            <BuilderViewport
                                                compact={false}
                                                engine={activeEngine()}
                                                targetId={detectedTargetId()}
                                                presetId={presetId()}
                                                mode={mode()}
                                                breakpoint={breakpoint()}
                                                customWidth={customWidth()}
                                                onCustomWidthChange={
                                                    setCustomWidth
                                                }
                                                zoom={zoom()}
                                                resetViewSeq={resetViewSeq()}
                                                focusNodeRequest={focusNodeRequest()}
                                                hasSchemaErrors={
                                                    !validation().ok
                                                }
                                                conditionalPaths={
                                                    designSchemaResult()
                                                        .conditionalPaths
                                                }
                                                dragging={dragging}
                                                setDragging={setDragging}
                                                activeNodePath={activeNodePath()}
                                                onViewportMetricsChange={(
                                                    next,
                                                ) => {
                                                    viewportMetrics = next;
                                                }}
                                                onZoomChange={setZoom}
                                                onSelectNode={handleSelectNode}
                                                onClearSelection={
                                                    handleClearSelection
                                                }
                                                getNodeMoveCapabilities={
                                                    getNodeMoveCapabilities
                                                }
                                                onMoveNode={handleMoveNode}
                                                onDuplicateNode={
                                                    handleDuplicateNode
                                                }
                                                onDeleteNode={handleDeleteNode}
                                                onDropOnNode={handleDropOnNode}
                                                onDropOnContainer={
                                                    handleDropOnContainer
                                                }
                                                onReorderNode={
                                                    handleReorderNode
                                                }
                                                onResizeNode={handleResizeNode}
                                                trackGuidePath={
                                                    activeTrackGuidePath
                                                }
                                                nodeNotices={nodeNoticeMap()}
                                                onOpenNotices={() =>
                                                    openNoticesDialog(null)
                                                }
                                            />
                                        )),
                                    },
                                    ...(hasRight()
                                        ? [
                                              {
                                                  id: "inspector",
                                                  minSize: 20,
                                                  content: lazyPane(() => (
                                                      <BuilderInspector
                                                          tab={inspectorTab()}
                                                          onChangeTab={
                                                              setInspectorTab
                                                          }
                                                          presetId={presetId()}
                                                          schema={storeSchema()}
                                                          schemaText={schemaText()}
                                                          parsedState={parsedBuilderState()}
                                                          validation={validation()}
                                                          activePath={activeNodePath()}
                                                          onChangeSchemaText={(
                                                              text,
                                                          ) => {
                                                              immediateCanvasUpdate = false;
                                                              session().textBridge.setText(
                                                                  text,
                                                              );
                                                          }}
                                                          onFormatSchema={
                                                              handleFormat
                                                          }
                                                          onResetSchema={
                                                              handleReset
                                                          }
                                                          onUpdateFormMetadata={
                                                              handleUpdateFormMetadata
                                                          }
                                                          onUpdateNode={
                                                              handleUpdateNode
                                                          }
                                                          onDuplicateNode={
                                                              handleDuplicateNode
                                                          }
                                                          onDeleteNode={
                                                              handleDeleteNode
                                                          }
                                                          onClearSelection={
                                                              handleClearSelection
                                                          }
                                                          onTracksChange={
                                                              triggerTrackGuide
                                                          }
                                                          onTracksHoldChange={
                                                              handleTracksHoldChange
                                                          }
                                                      />
                                                  )),
                                              },
                                          ]
                                        : []),
                                ]);
                                return (
                                    <Splitter
                                        orientation="horizontal"
                                        anchors={[]}
                                        size={paneSizes()}
                                        onSizeChange={(d) => {
                                            if (
                                                hasLeft() &&
                                                hasRight() &&
                                                d.size.length === 3
                                            ) {
                                                setLeftPaneSize(d.size[0]!);
                                                setRightPaneSize(d.size[2]!);
                                            } else if (
                                                hasLeft() &&
                                                !hasRight() &&
                                                d.size.length === 2
                                            ) {
                                                setLeftPaneSize(d.size[0]!);
                                            } else if (
                                                !hasLeft() &&
                                                hasRight() &&
                                                d.size.length === 2
                                            ) {
                                                setRightPaneSize(d.size[1]!);
                                            }
                                        }}
                                        unstyled={{
                                            resizeTrigger: true,
                                            resizeTriggerIndicator: true,
                                        }}
                                        class={{
                                            root: splitterRootStyles,
                                            panel: splitterPanelStyles,
                                            resizeTrigger:
                                                splitterTriggerStyles,
                                            resizeTriggerIndicator:
                                                splitterIndicatorStyles,
                                        }}
                                        panes={panes()}
                                    />
                                );
                            }}
                        </Show>
                    </div>

                    <Show when={isMobile()}>
                        <div class={mobileFloatingStackStyles}>
                            <MobileBuilderDock
                                activeSheet={mobileSheet()}
                                selection={(() => {
                                    if (mode() !== "edit") return null;
                                    const info = selectedNodeInfo();
                                    const path = activeNodePath();
                                    if (!info || !path) return null;
                                    const ctx: MobileSelectionContext = {
                                        label: getNodeDisplayLabel(info.node),
                                        canMoveUp: info.index > 0,
                                        canMoveDown:
                                            info.index <
                                            info.siblings.length - 1,
                                        onMoveUp: () =>
                                            handleMoveNode(path, "up"),
                                        onMoveDown: () =>
                                            handleMoveNode(path, "down"),
                                        onDuplicate: () =>
                                            handleDuplicateNode(path),
                                        onInspect: () => {
                                            setInspectorTab("inspector");
                                            setMobileSheet("inspect");
                                        },
                                        onDelete: () => handleDeleteNode(path),
                                        onClearSelection: handleClearSelection,
                                    };
                                    return ctx;
                                })()}
                                nodeCount={totalNodeCount()}
                                noticeCount={schemaNotices().length}
                                highestNoticeSeverity={highestNoticeSeverity()}
                                onOpenSheet={(sheet) =>
                                    setMobileSheet((prev) =>
                                        prev === sheet ? null : sheet,
                                    )
                                }
                            />
                        </div>
                    </Show>
                </main>
            </div>

            <Show when={isMobile()}>
                <BottomSheet.Root
                    open={mobileSheet() !== null}
                    onOpenChange={(d) => {
                        if (!d.open && !touchDrag()) setMobileSheet(null);
                    }}
                    modal
                    partiallyExpandable={false}
                >
                    <BottomSheet.Backdrop
                        style={
                            touchDrag()
                                ? {
                                      opacity: 0,
                                      "pointer-events": "none",
                                  }
                                : undefined
                        }
                    />
                    <BottomSheet.Positioner
                        style={
                            touchDrag()
                                ? {
                                      opacity: 0,
                                      "pointer-events": "none",
                                  }
                                : undefined
                        }
                    >
                        <BottomSheet.Content
                            class={mobileBottomSheetContentStyles}
                            style={
                                touchDrag()
                                    ? {
                                          opacity: 0,
                                          "pointer-events": "none",
                                      }
                                    : undefined
                            }
                        >
                            <div class={mobileSheetHeaderStyles}>
                                <Text
                                    as="h2"
                                    textStyle="titleSmall"
                                    class={mobileSheetTitleStyles}
                                >
                                    {mobileSheetTitle()}
                                </Text>
                                <BottomSheet.DragHandle />
                                <IconButton
                                    type="button"
                                    size="small"
                                    aria-label="Close sheet"
                                    class={{ root: mobileSheetCloseStyles }}
                                    icon={<LucideIcon icon={X} size={16} />}
                                    onClick={() => setMobileSheet(null)}
                                />
                            </div>
                            <BottomSheet.Body
                                class={mobileBottomSheetBodyStyles}
                            >
                                <Show when={mobileSheet()}>
                                    {(sheet) => (
                                        <Switch>
                                            <Match when={sheet() === "add"}>
                                                <BuilderPalette
                                                    surface="sheet"
                                                    hideTabs
                                                    tab="components"
                                                    templates={
                                                        session().store.catalog
                                                            .templates
                                                    }
                                                    nodes={
                                                        parsedBuilderState()
                                                            ?.nodes ?? []
                                                    }
                                                    activePath={activeNodePath()}
                                                    dragging={dragging}
                                                    onAddKind={handleAddKind}
                                                    onAddKindInto={
                                                        handleAddKindInto
                                                    }
                                                    onDragStateChange={
                                                        setDragging
                                                    }
                                                    onDropOnNode={
                                                        handleDropOnNode
                                                    }
                                                    onDropOnContainer={
                                                        handleDropOnContainer
                                                    }
                                                    onReorderNode={
                                                        handleReorderNode
                                                    }
                                                    onSelectNode={
                                                        handleSelectNode
                                                    }
                                                    onDuplicateNode={
                                                        handleDuplicateNode
                                                    }
                                                    onDeleteNode={
                                                        handleDeleteNode
                                                    }
                                                    onTouchDragStart={
                                                        handleTouchDragStart
                                                    }
                                                    onTouchDragMove={
                                                        handleTouchDragMove
                                                    }
                                                    onTouchDragEnd={
                                                        handleTouchDragEnd
                                                    }
                                                    nodeNotices={nodeNoticeMap()}
                                                    onOpenNodeNotices={(
                                                        nodePathKey,
                                                    ) => {
                                                        setMobileSheet(null);
                                                        openNoticesDialog(
                                                            nodePathKey,
                                                        );
                                                    }}
                                                />
                                            </Match>
                                            <Match when={sheet() === "outline"}>
                                                <BuilderPalette
                                                    surface="sheet"
                                                    hideTabs
                                                    tab="outline"
                                                    templates={
                                                        session().store.catalog
                                                            .templates
                                                    }
                                                    nodes={
                                                        parsedBuilderState()
                                                            ?.nodes ?? []
                                                    }
                                                    activePath={activeNodePath()}
                                                    dragging={dragging}
                                                    onAddKind={handleAddKind}
                                                    onAddKindInto={
                                                        handleAddKindInto
                                                    }
                                                    onDragStateChange={
                                                        setDragging
                                                    }
                                                    onDropOnNode={
                                                        handleDropOnNode
                                                    }
                                                    onDropOnContainer={
                                                        handleDropOnContainer
                                                    }
                                                    onReorderNode={
                                                        handleReorderNode
                                                    }
                                                    onSelectNode={(path) => {
                                                        handleSelectNode(path);
                                                        setMobileSheet(null);
                                                        requestFocusNode(path);
                                                    }}
                                                    onDuplicateNode={
                                                        handleDuplicateNode
                                                    }
                                                    onDeleteNode={
                                                        handleDeleteNode
                                                    }
                                                    nodeNotices={nodeNoticeMap()}
                                                    onOpenNodeNotices={(
                                                        nodePathKey,
                                                    ) => {
                                                        setMobileSheet(null);
                                                        openNoticesDialog(
                                                            nodePathKey,
                                                        );
                                                    }}
                                                />
                                            </Match>
                                            <Match when={sheet() === "inspect"}>
                                                <BuilderInspector
                                                    surface="sheet"
                                                    tab={inspectorTab()}
                                                    onChangeTab={
                                                        setInspectorTab
                                                    }
                                                    presetId={presetId()}
                                                    schema={storeSchema()}
                                                    schemaText={schemaText()}
                                                    parsedState={parsedBuilderState()}
                                                    validation={validation()}
                                                    activePath={activeNodePath()}
                                                    onChangeSchemaText={(
                                                        text,
                                                    ) => {
                                                        immediateCanvasUpdate = false;
                                                        session().textBridge.setText(
                                                            text,
                                                        );
                                                    }}
                                                    onFormatSchema={
                                                        handleFormat
                                                    }
                                                    onResetSchema={handleReset}
                                                    onUpdateFormMetadata={
                                                        handleUpdateFormMetadata
                                                    }
                                                    onUpdateNode={
                                                        handleUpdateNode
                                                    }
                                                    onDuplicateNode={
                                                        handleDuplicateNode
                                                    }
                                                    onDeleteNode={
                                                        handleDeleteNode
                                                    }
                                                    onClearSelection={
                                                        handleClearSelection
                                                    }
                                                    onTracksChange={
                                                        triggerTrackGuide
                                                    }
                                                    onTracksHoldChange={
                                                        handleTracksHoldChange
                                                    }
                                                />
                                            </Match>
                                            <Match when={sheet() === "tools"}>
                                                <MobileToolsSheetContent
                                                    mode={mode()}
                                                    breakpoint={breakpoint()}
                                                    isCustomWidth={
                                                        customWidth() !== null
                                                    }
                                                    zoom={zoom()}
                                                    noticeCount={
                                                        schemaNotices().length
                                                    }
                                                    highestNoticeSeverity={highestNoticeSeverity()}
                                                    dataSourceCount={
                                                        providers().length +
                                                        validationSources()
                                                            .length
                                                    }
                                                    submissionCount={
                                                        submissions().length
                                                    }
                                                    onChangeBreakpoint={
                                                        handleChangeBreakpoint
                                                    }
                                                    onZoomChange={(z) =>
                                                        setZoom(clampZoom(z))
                                                    }
                                                    onZoomIn={() =>
                                                        setZoom((z) =>
                                                            clampZoom(z + 0.1),
                                                        )
                                                    }
                                                    onZoomOut={() =>
                                                        setZoom((z) =>
                                                            clampZoom(z - 0.1),
                                                        )
                                                    }
                                                    onResetZoom={
                                                        handleResetZoom
                                                    }
                                                    onFitZoom={handleFitZoom}
                                                    onOpenPresets={() => {
                                                        setMobileSheet(null);
                                                        setPresetsDialogOpen(
                                                            true,
                                                        );
                                                    }}
                                                    onOpenNotices={() => {
                                                        setMobileSheet(null);
                                                        openNoticesDialog(null);
                                                    }}
                                                    onOpenDataSources={() => {
                                                        setMobileSheet(null);
                                                        setDataSourcesDialogOpen(
                                                            true,
                                                        );
                                                    }}
                                                    onOpenSubmissions={() => {
                                                        setMobileSheet(null);
                                                        setSubmissionsDialogOpen(
                                                            true,
                                                        );
                                                    }}
                                                    onOpenDebugger={() => {
                                                        setMobileSheet(null);
                                                        setDebuggerDialogOpen(
                                                            true,
                                                        );
                                                    }}
                                                    onOpenShare={() => {
                                                        setMobileSheet(null);
                                                        setShareDialogOpen(
                                                            true,
                                                        );
                                                    }}
                                                />
                                            </Match>
                                        </Switch>
                                    )}
                                </Show>
                            </BottomSheet.Body>
                        </BottomSheet.Content>
                    </BottomSheet.Positioner>
                </BottomSheet.Root>
                <MobileTouchDragOverlay drag={touchDrag()} />
            </Show>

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
                        <DebuggerPanel
                            debugApi={
                                mode() === "live"
                                    ? (activeEngine()?.debug ?? null)
                                    : null
                            }
                            redactPaths={redactPaths()}
                            onChangeRedactPaths={setRedactPaths}
                            onSwitchToLive={() => setMode("live")}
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
                                if (isMobile()) {
                                    handleSelectNode(path);
                                    setInspectorTab("inspector");
                                    setMobileSheet("inspect");
                                } else {
                                    setLeftPanelOpen(true);
                                    setPaletteTab("outline");
                                    handleSelectNode(path);
                                }
                                requestFocusNode(path);
                            }}
                            onOpenJson={() => {
                                setNoticesDialogOpen(false);
                                setInspectorTab("json");
                                if (isMobile()) {
                                    setMobileSheet("inspect");
                                } else {
                                    setRightPanelOpen(true);
                                }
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
                            fieldPaths={availableFieldPaths()}
                            isEditMode={mode() === "edit"}
                            onSwitchToLive={() => setMode("live")}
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

            <PresetsDialog
                open={presetsDialogOpen()}
                currentPresetId={presetId()}
                onLoadPreset={handleSelectPreset}
                onClose={() => setPresetsDialogOpen(false)}
            />

            <ShareDialog
                open={shareDialogOpen()}
                schema={storeSchema()}
                providers={providers()}
                validationSources={validationSources()}
                submitConfig={submitConfig()}
                onClose={() => setShareDialogOpen(false)}
            />
        </>
    );
}
