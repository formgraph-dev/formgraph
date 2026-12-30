import { css, cva } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Badge } from "@pureform/solid-web/badge";
import { Button } from "@pureform/solid-web/button";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Select } from "@pureform/solid-web/select";
import { Slider } from "@pureform/solid-web/slider";
import {
    AlertTriangle,
    Bug,
    CircleAlert,
    Database,
    Info,
    Maximize2,
    Monitor,
    PanelLeft,
    PanelRight,
    PencilRuler,
    Play,
    Redo2,
    Scan,
    Send,
    Smartphone,
    Tablet,
    Undo2,
    ZoomIn,
    ZoomOut,
} from "lucide";
import { createMemo, For, Show, type Element as SolidElement } from "solid-js";

import type { NoticeSeverity } from "../notices";
import { PLAYGROUND_PRESETS } from "../presets";
import {
    clampZoom,
    MAX_ZOOM,
    MIN_ZOOM,
    VIEWPORT_BREAKPOINTS,
    type ViewportBreakpointId,
} from "../viewport";
import { ActionTooltip } from "./ActionTooltip";
import type { BuilderMode } from "./PreviewLinkContext";

const toolbarStyles = cva({
    base: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.5rem 0.75rem",
        paddingBlock: "0.45rem",
        paddingInline: "0.75rem",
        borderBlockEndWidth: "1px",
        borderBlockEndStyle: "solid",
        borderBlockEndColor: "outlineVariant",
        backgroundColor: "surfaceContainerLow",
        flexShrink: 0,
        zIndex: 3,
    },
    variants: {
        compact: {
            true: {
                flexWrap: "nowrap",
                gap: "0.4rem",
                paddingBlock: "0.4rem",
                paddingInline: "0.55rem",
            },
            false: {},
        },
    },
});

const sectionStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.4rem",
});

const compactSectionStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.3rem",
    flexShrink: 0,
});

const presetWrapStyles = cva({
    base: {
        width: "12.5rem",
    },
    variants: {
        compact: {
            true: {
                width: "auto",
                flex: "1 1 0",
                minWidth: "6.75rem",
                maxWidth: "12rem",
            },
            false: {},
        },
    },
});

const segmentedGroupStyles = css({
    display: "inline-flex",
    alignItems: "center",
    padding: "0.15rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    gap: "0.15rem",
});

const segmentBtnStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.3rem",
        height: "1.85rem",
        paddingInline: "0.6rem",
        borderRadius: "small",
        border: "none",
        cursor: "pointer",
        textStyle: "labelMedium",
        transition: "background-color 140ms ease, color 140ms ease",
        whiteSpace: "nowrap",
    },
    variants: {
        active: {
            true: {
                backgroundColor: "primary",
                color: "onPrimary",
            },
            false: {
                backgroundColor: "transparent",
                color: "onSurfaceVariant",
                _hover: {
                    backgroundColor: "surfaceContainerHigh",
                    color: "onSurface",
                },
            },
        },
    },
});

const zoomSliderWrapStyles = css({
    width: "8.75rem",
    display: "inline-flex",
    alignItems: "center",
    paddingInline: "0.25rem",
});

const zoomReadoutBtnStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: "3.1rem",
    height: "1.85rem",
    paddingInline: "0.35rem",
    borderRadius: "small",
    border: "none",
    backgroundColor: "transparent",
    color: "onSurface",
    cursor: "pointer",
    textStyle: "labelMedium",
    fontVariantNumeric: "tabular-nums",
    _hover: {
        backgroundColor: "surfaceContainerHigh",
    },
});

const dividerStyles = css({
    width: "1px",
    height: "1.4rem",
    backgroundColor: "outlineVariant",
    marginInline: "0.1rem",
});

const noticeBtnWarningStyles = css({
    color: "warning",
});

const noticeBtnInfoStyles = css({
    color: "info",
});

const badgedBtnWrapStyles = css({
    position: "relative",
    display: "inline-flex",
});

const badgeOverlayStyles = cva({
    base: {
        position: "absolute",
        top: "0",
        insetInlineEnd: "0",
        pointerEvents: "none",
    },
    variants: {
        tone: {
            error: {},
            warning: {
                backgroundColor: "warning",
                color: "onWarning",
            },
            info: {
                backgroundColor: "info",
                color: "onInfo",
            },
            primary: {
                backgroundColor: "primary",
                color: "onPrimary",
            },
        },
    },
});

function breakpointIcon(id: ViewportBreakpointId) {
    if (id === "auto") return Maximize2;
    if (id === "xs" || id === "sm") return Smartphone;
    if (id === "md") return Tablet;
    return Monitor;
}

export interface ViewportBreakpointControlProps {
    readonly breakpoint: ViewportBreakpointId;
    readonly isCustomWidth?: boolean;
    readonly onChangeBreakpoint: (bp: ViewportBreakpointId) => void;
    readonly fullWidth?: boolean;
}

const breakpointWrapStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        padding: "0.15rem",
        borderRadius: "medium",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: "outlineVariant",
        backgroundColor: "surfaceContainerLowest",
        gap: "0.15rem",
    },
    variants: {
        fullWidth: {
            true: {
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                width: "100%",
            },
            false: {},
        },
    },
});

export function ViewportBreakpointControl(
    props: ViewportBreakpointControlProps,
): SolidElement {
    return (
        <div
            class={breakpointWrapStyles({
                fullWidth: Boolean(props.fullWidth),
            })}
            role="group"
            aria-label="Viewport breakpoint"
        >
            <For each={VIEWPORT_BREAKPOINTS}>
                {(bp) => (
                    <ActionTooltip text={bp.label}>
                        <button
                            type="button"
                            class={segmentBtnStyles({
                                active:
                                    !props.isCustomWidth &&
                                    props.breakpoint === bp.id,
                            })}
                            aria-pressed={
                                !props.isCustomWidth &&
                                props.breakpoint === bp.id
                                    ? "true"
                                    : "false"
                            }
                            onClick={() => props.onChangeBreakpoint(bp.id)}
                        >
                            <LucideIcon
                                icon={breakpointIcon(bp.id)}
                                size={13}
                            />
                            <span>{bp.shortLabel}</span>
                        </button>
                    </ActionTooltip>
                )}
            </For>
        </div>
    );
}

export interface ViewportZoomControlProps {
    readonly zoom: number;
    readonly onZoomChange: (zoom: number) => void;
    readonly onZoomIn: () => void;
    readonly onZoomOut: () => void;
    readonly onResetZoom: () => void;
    readonly onFitZoom: () => void;
    readonly fullWidth?: boolean;
}

const zoomWrapStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        padding: "0.15rem",
        borderRadius: "medium",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: "outlineVariant",
        backgroundColor: "surfaceContainerLowest",
        gap: "0.15rem",
    },
    variants: {
        fullWidth: {
            true: {
                display: "flex",
                width: "100%",
            },
            false: {},
        },
    },
});

const zoomSliderFlexStyles = css({
    flex: "1 1 0",
    minWidth: "4rem",
    display: "inline-flex",
    alignItems: "center",
    paddingInline: "0.25rem",
});

export function ViewportZoomControl(
    props: ViewportZoomControlProps,
): SolidElement {
    const zoomPercent = createMemo(() => `${Math.round(props.zoom * 100)}%`);

    return (
        <div
            class={zoomWrapStyles({ fullWidth: Boolean(props.fullWidth) })}
            role="group"
            aria-label="Viewport zoom"
        >
            <ActionTooltip text="Zoom out">
                <IconButton
                    type="button"
                    size="xsmall"
                    aria-label="Zoom out"
                    disabled={props.zoom <= MIN_ZOOM}
                    icon={<LucideIcon icon={ZoomOut} size={15} />}
                    onClick={() => props.onZoomOut()}
                />
            </ActionTooltip>
            <div
                class={
                    props.fullWidth
                        ? zoomSliderFlexStyles
                        : zoomSliderWrapStyles
                }
            >
                <Slider
                    size="xsmall"
                    tokens={{
                        height: "1.5rem",
                        barTrackHeight: "0.4rem",
                        barHandleHeight: "1.1rem",
                        barHandleWidth: "0.2rem",
                        barHandlePressedWidth: "0.15rem",
                        handleClearance: "0.2rem",
                        trackHeight: "0.25rem",
                        handleSize: "0.75rem",
                        stateLayerSize: "1.5rem",
                    }}
                    aria-label="Viewport zoom percentage"
                    min={Math.round(MIN_ZOOM * 100)}
                    max={Math.round(MAX_ZOOM * 100)}
                    step={5}
                    value={Math.round(props.zoom * 100)}
                    onValueChange={(ev) => {
                        const raw = Array.isArray(ev.value)
                            ? ev.value[0]
                            : ev.value;
                        if (typeof raw === "number" && Number.isFinite(raw)) {
                            props.onZoomChange(clampZoom(raw / 100));
                        }
                    }}
                />
            </div>
            <ActionTooltip text="Zoom in">
                <IconButton
                    type="button"
                    size="xsmall"
                    aria-label="Zoom in"
                    disabled={props.zoom >= MAX_ZOOM}
                    icon={<LucideIcon icon={ZoomIn} size={15} />}
                    onClick={() => props.onZoomIn()}
                />
            </ActionTooltip>
            <ActionTooltip text="Reset zoom to 100%">
                <button
                    type="button"
                    class={zoomReadoutBtnStyles}
                    aria-label={`Zoom ${zoomPercent()}, click to reset to 100%`}
                    onClick={() => props.onResetZoom()}
                >
                    {zoomPercent()}
                </button>
            </ActionTooltip>
            <ActionTooltip text="Fit entire form to screen">
                <Button
                    type="button"
                    variant="text"
                    size="small"
                    label="Fit"
                    icon={<LucideIcon icon={Scan} size={13} />}
                    onClick={() => props.onFitZoom()}
                />
            </ActionTooltip>
        </div>
    );
}

export interface BuilderToolbarProps {
    readonly compact?: boolean;
    readonly presetId: string;
    readonly mode: BuilderMode;
    readonly breakpoint: ViewportBreakpointId;
    readonly isCustomWidth?: boolean;
    readonly zoom: number;
    readonly leftPanelOpen: boolean;
    readonly rightPanelOpen: boolean;
    readonly canUndoSchema: boolean;
    readonly canRedoSchema: boolean;
    readonly noticeCount: number;
    readonly highestNoticeSeverity: NoticeSeverity | null;
    readonly submissionCount: number;
    readonly onSelectPreset: (id: string) => void;
    readonly onChangeMode: (mode: BuilderMode) => void;
    readonly onChangeBreakpoint: (bp: ViewportBreakpointId) => void;
    readonly onZoomChange: (zoom: number) => void;
    readonly onZoomIn: () => void;
    readonly onZoomOut: () => void;
    readonly onResetZoom: () => void;
    readonly onFitZoom: () => void;
    readonly onUndoSchema: () => void;
    readonly onRedoSchema: () => void;
    readonly onOpenNotices: () => void;
    readonly onOpenSubmissions: () => void;
    readonly onOpenDataSources: () => void;
    readonly onOpenDebugger: () => void;
    readonly onToggleLeftPanel: () => void;
    readonly onToggleRightPanel: () => void;
}

export function BuilderToolbar(props: BuilderToolbarProps): SolidElement {
    const presetItems = createMemo(() =>
        PLAYGROUND_PRESETS.map((p) => ({ value: p.id, label: p.title })),
    );

    const renderModeToggle = () => (
        <div
            class={segmentedGroupStyles}
            role="group"
            aria-label="Builder mode"
        >
            <ActionTooltip text="Edit mode — design layout with FormGraph logic paused">
                <button
                    type="button"
                    class={segmentBtnStyles({
                        active: props.mode === "edit",
                    })}
                    aria-pressed={props.mode === "edit" ? "true" : "false"}
                    onClick={() => props.onChangeMode("edit")}
                >
                    <LucideIcon icon={PencilRuler} size={14} />
                    <span>Edit</span>
                </button>
            </ActionTooltip>
            <ActionTooltip text="Live mode — run FormGraph validation, rules, and submission">
                <button
                    type="button"
                    class={segmentBtnStyles({
                        active: props.mode === "live",
                    })}
                    aria-pressed={props.mode === "live" ? "true" : "false"}
                    onClick={() => props.onChangeMode("live")}
                >
                    <LucideIcon icon={Play} size={14} />
                    <span>Live</span>
                </button>
            </ActionTooltip>
        </div>
    );

    const renderHistoryButtons = () => (
        <>
            <ActionTooltip
                text={
                    props.canUndoSchema ? "Undo schema edit" : "Nothing to undo"
                }
            >
                <IconButton
                    type="button"
                    size="small"
                    aria-label="Undo schema edit"
                    disabled={!props.canUndoSchema}
                    icon={<LucideIcon icon={Undo2} size={17} />}
                    onClick={() => props.onUndoSchema()}
                />
            </ActionTooltip>
            <ActionTooltip
                text={
                    props.canRedoSchema ? "Redo schema edit" : "Nothing to redo"
                }
            >
                <IconButton
                    type="button"
                    size="small"
                    aria-label="Redo schema edit"
                    disabled={!props.canRedoSchema}
                    icon={<LucideIcon icon={Redo2} size={17} />}
                    onClick={() => props.onRedoSchema()}
                />
            </ActionTooltip>
        </>
    );

    return (
        <div
            class={toolbarStyles({ compact: Boolean(props.compact) })}
            role="toolbar"
            aria-label="Form Builder toolbar"
        >
            <Show
                when={!props.compact}
                fallback={
                    <>
                        <div class={presetWrapStyles({ compact: true })}>
                            <Select
                                variant="outlined"
                                aria-label="Form preset"
                                value={props.presetId}
                                items={presetItems()}
                                onValueChange={(d) => {
                                    if (d.value) props.onSelectPreset(d.value);
                                }}
                            />
                        </div>
                        <div class={compactSectionStyles}>
                            {renderModeToggle()}
                            {renderHistoryButtons()}
                        </div>
                    </>
                }
            >
                <div class={sectionStyles}>
                    <ActionTooltip
                        text={
                            props.leftPanelOpen
                                ? "Hide palette & outline"
                                : "Show palette & outline"
                        }
                    >
                        <IconButton
                            type="button"
                            size="small"
                            variant={props.leftPanelOpen ? "tonal" : "standard"}
                            aria-label="Toggle palette panel"
                            aria-pressed={
                                props.leftPanelOpen ? "true" : "false"
                            }
                            icon={<LucideIcon icon={PanelLeft} size={18} />}
                            onClick={() => props.onToggleLeftPanel()}
                        />
                    </ActionTooltip>

                    <div class={presetWrapStyles({ compact: false })}>
                        <Select
                            variant="outlined"
                            aria-label="Form preset"
                            value={props.presetId}
                            items={presetItems()}
                            onValueChange={(d) => {
                                if (d.value) props.onSelectPreset(d.value);
                            }}
                        />
                    </div>

                    <div class={dividerStyles} aria-hidden="true" />

                    {renderModeToggle()}
                </div>

                <div class={sectionStyles}>
                    <ViewportBreakpointControl
                        breakpoint={props.breakpoint}
                        isCustomWidth={props.isCustomWidth}
                        onChangeBreakpoint={props.onChangeBreakpoint}
                    />
                    <ViewportZoomControl
                        zoom={props.zoom}
                        onZoomChange={props.onZoomChange}
                        onZoomIn={props.onZoomIn}
                        onZoomOut={props.onZoomOut}
                        onResetZoom={props.onResetZoom}
                        onFitZoom={props.onFitZoom}
                    />
                </div>

                <div class={sectionStyles}>
                    {renderHistoryButtons()}

                    <div class={dividerStyles} aria-hidden="true" />

                    <ActionTooltip
                        text={
                            props.noticeCount > 0
                                ? `Notices (${props.noticeCount}) — view schema diagnostics`
                                : "No schema notices"
                        }
                    >
                        <span class={badgedBtnWrapStyles}>
                            <IconButton
                                type="button"
                                size="small"
                                color={
                                    props.highestNoticeSeverity === "error"
                                        ? "error"
                                        : undefined
                                }
                                class={
                                    props.highestNoticeSeverity === "warning"
                                        ? { icon: noticeBtnWarningStyles }
                                        : props.highestNoticeSeverity === "info"
                                          ? { icon: noticeBtnInfoStyles }
                                          : undefined
                                }
                                disabled={props.noticeCount === 0}
                                aria-label={
                                    props.noticeCount > 0
                                        ? `Schema notices (${props.noticeCount})`
                                        : "Schema notices"
                                }
                                icon={
                                    <LucideIcon
                                        icon={
                                            props.highestNoticeSeverity ===
                                            "warning"
                                                ? AlertTriangle
                                                : props.highestNoticeSeverity ===
                                                    "info"
                                                  ? Info
                                                  : CircleAlert
                                        }
                                        size={17}
                                    />
                                }
                                onClick={() => props.onOpenNotices()}
                            />
                            <Show when={props.noticeCount > 0}>
                                <Badge
                                    class={badgeOverlayStyles({
                                        tone:
                                            props.highestNoticeSeverity ??
                                            "error",
                                    })}
                                >
                                    {props.noticeCount > 99
                                        ? "99+"
                                        : props.noticeCount}
                                </Badge>
                            </Show>
                        </span>
                    </ActionTooltip>

                    <ActionTooltip
                        text={
                            props.submissionCount > 0
                                ? `Submits (${props.submissionCount}) — configure target & view payloads`
                                : "Submits — configure submission target & view payloads"
                        }
                    >
                        <span class={badgedBtnWrapStyles}>
                            <IconButton
                                type="button"
                                size="small"
                                aria-label={
                                    props.submissionCount > 0
                                        ? `Submissions (${props.submissionCount})`
                                        : "Submissions"
                                }
                                icon={<LucideIcon icon={Send} size={17} />}
                                onClick={() => props.onOpenSubmissions()}
                            />
                            <Show when={props.submissionCount > 0}>
                                <Badge
                                    class={badgeOverlayStyles({
                                        tone: "primary",
                                    })}
                                >
                                    {props.submissionCount > 99
                                        ? "99+"
                                        : props.submissionCount}
                                </Badge>
                            </Show>
                        </span>
                    </ActionTooltip>

                    <ActionTooltip text="Data Sources — configure mocked providers & validators">
                        <IconButton
                            type="button"
                            size="small"
                            aria-label="Data Sources"
                            icon={<LucideIcon icon={Database} size={17} />}
                            onClick={() => props.onOpenDataSources()}
                        />
                    </ActionTooltip>

                    <ActionTooltip text="Visual Debugger (@formgraph/devtools)">
                        <IconButton
                            type="button"
                            size="small"
                            aria-label="Visual Debugger"
                            icon={<LucideIcon icon={Bug} size={17} />}
                            onClick={() => props.onOpenDebugger()}
                        />
                    </ActionTooltip>

                    <div class={dividerStyles} aria-hidden="true" />

                    <ActionTooltip
                        text={
                            props.rightPanelOpen
                                ? "Hide inspector panel"
                                : "Show inspector panel"
                        }
                    >
                        <IconButton
                            type="button"
                            size="small"
                            variant={
                                props.rightPanelOpen ? "tonal" : "standard"
                            }
                            aria-label="Toggle inspector panel"
                            aria-pressed={
                                props.rightPanelOpen ? "true" : "false"
                            }
                            icon={<LucideIcon icon={PanelRight} size={18} />}
                            onClick={() => props.onToggleRightPanel()}
                        />
                    </ActionTooltip>
                </div>
            </Show>
        </div>
    );
}
