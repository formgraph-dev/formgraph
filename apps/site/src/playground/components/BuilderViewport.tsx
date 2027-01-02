import { css, cva, cx } from "$css";
import type { FormEngine, HistoryApi } from "@formgraph/engine";
import type { WizardController } from "@formgraph/plugins/wizard";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { AlertTriangle, Hand, PencilRuler, Play } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    Show,
    untrack,
    type Element as SolidElement,
} from "solid-js";

import type { ContainerDropOptions, NodeDropEdge } from "../builderModel";
import type { NodeNoticeSummary } from "../notices";
import {
    clampViewportWidth,
    clampZoom,
    MAX_VIEWPORT_WIDTH,
    MIN_VIEWPORT_WIDTH,
    resolveActiveLayoutBreakpoint,
    resolveLogicalWidth,
    type ViewportBreakpointId,
} from "../viewport";
import type {
    BuilderMode,
    NodeMoveCapabilities,
    PreviewDragState,
} from "./PreviewLinkContext";
import { PreviewPane } from "./PreviewPane";

export interface ViewportMetrics {
    readonly viewportWidth: number;
    readonly viewportHeight: number;
    readonly contentHeight: number;
}

export interface ViewportFocusRequest {
    readonly path: readonly string[];
    readonly seq: number;
}

type BuilderEngine = FormEngine & {
    readonly history: HistoryApi;
    wizard(): WizardController;
};

const viewportShellStyles = css({
    flex: "1 1 0",
    minWidth: "0",
    minHeight: "0",
    display: "flex",
    flexDirection: "column",
    position: "relative",
    overflow: "hidden",
    backgroundColor: "surfaceContainerLowest",
    backgroundImage:
        "radial-gradient(color-mix(in srgb, var(--colors-outline-variant) 55%, transparent) 1px, transparent 1px)",
    backgroundSize: "18px 18px",
});

const statusStripStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    paddingBlock: "0.35rem",
    paddingInline: "0.85rem",
    borderBlockEndWidth: "1px",
    borderBlockEndStyle: "solid",
    borderBlockEndColor: "outlineVariant",
    backgroundColor:
        "color-mix(in srgb, var(--colors-surface-container-low) 90%, transparent)",
    backdropFilter: "blur(6px)",
    flexShrink: 0,
    zIndex: 2,
});

const stripGroupStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.45rem",
    flexWrap: "wrap",
});

const modePillStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        gap: "0.3rem",
        paddingBlock: "0.15rem",
        paddingInline: "0.55rem",
        borderRadius: "full",
        textStyle: "labelSmall",
        fontWeight: "600",
    },
    variants: {
        mode: {
            edit: {
                backgroundColor: "secondaryContainer",
                color: "onSecondaryContainer",
            },
            live: {
                backgroundColor: "primaryContainer",
                color: "onPrimaryContainer",
            },
        },
    },
});

const metaPillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.25rem",
    paddingBlock: "0.15rem",
    paddingInline: "0.5rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
    textStyle: "labelSmall",
    fontVariantNumeric: "tabular-nums",
});

const errorPillBtnStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.3rem",
    paddingBlock: "0.15rem",
    paddingInline: "0.55rem",
    borderRadius: "full",
    border: "none",
    cursor: "pointer",
    backgroundColor: "errorContainer",
    color: "onErrorContainer",
    textStyle: "labelSmall",
    fontWeight: "600",
});

const scrollStageStyles = cva({
    base: {
        flex: "1 1 0",
        minWidth: "0",
        minHeight: "0",
        overflow: "auto",
        padding: "1.5rem",
    },
    variants: {
        compact: {
            true: {
                padding: "0.75rem",
                paddingBlockEnd: "5.5rem",
            },
            false: {},
        },
        panState: {
            idle: {
                cursor: "grab",
            },
            spaceReady: {
                cursor: "grab",
                userSelect: "none",
            },
            panning: {
                cursor: "grabbing",
                userSelect: "none",
            },
        },
    },
});

const scaledStageBoxStyles = css({
    position: "relative",
    marginInline: "auto",
    flexShrink: 0,
    transition:
        "width 260ms cubic-bezier(0.2, 0, 0, 1), height 260ms cubic-bezier(0.2, 0, 0, 1), left 260ms cubic-bezier(0.2, 0, 0, 1), top 260ms cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": {
        transition: "none",
    },
});

const noTransitionStyles = css({
    transition: "none !important",
});

const logicalFrameStyles = css({
    position: "absolute",
    top: "0",
    left: "0",
    cursor: "default",
    transformOrigin: "top left",
    containerName: "fg-form",
    containerType: "inline-size",
    transition:
        "width 260ms cubic-bezier(0.2, 0, 0, 1), transform 220ms cubic-bezier(0.2, 0, 0, 1)",
    // Counter-zoom fixed positioners so viewport coordinates from
    // getBoundingClientRect() land directly under their trigger, then re-apply
    // the builder zoom to the popover content so its size scales with the form.
    "& [data-part='positioner'], & [style*='position: fixed'], & [style*='position:fixed']":
        {
            zoom: "calc(1 / var(--builder-zoom, 1))",
            "& > *": {
                zoom: "var(--builder-zoom, 1)",
            },
        },
    "@media (prefers-reduced-motion: reduce)": {
        transition: "none",
    },
});

const panOverlayStyles = css({
    position: "absolute",
    inset: "0",
    zIndex: 20,
    cursor: "grab",
});

const panOverlayActiveStyles = css({
    cursor: "grabbing",
});

const resetPanBtnStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.25rem",
    paddingBlock: "0.15rem",
    paddingInline: "0.5rem",
    borderRadius: "full",
    border: "none",
    cursor: "pointer",
    backgroundColor: "surfaceContainerHigh",
    color: "primary",
    textStyle: "labelSmall",
    fontWeight: "600",
    _hover: {
        backgroundColor: "surfaceContainerHighest",
    },
});

const viewportResizeHandleStyles = cva({
    base: {
        position: "absolute",
        top: "0",
        bottom: "0",
        width: "14px",
        zIndex: 15,
        cursor: "ew-resize",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        touchAction: "none",
        userSelect: "none",
        "& > span": {
            width: "4px",
            height: "2.5rem",
            borderRadius: "full",
            backgroundColor: "outlineVariant",
            transition:
                "background-color 140ms ease, height 140ms ease, width 140ms ease",
        },
        "&:hover > span, &[data-resizing='true'] > span": {
            backgroundColor: "primary",
            height: "3.5rem",
            width: "5px",
        },
    },
    variants: {
        side: {
            start: {
                insetInlineStart: "-16px",
            },
            end: {
                insetInlineEnd: "-16px",
            },
        },
    },
});

export interface BuilderViewportProps {
    readonly compact?: boolean;
    readonly engine: BuilderEngine | null;
    readonly targetId: string;
    readonly presetId: string;
    readonly mode: BuilderMode;
    readonly breakpoint: ViewportBreakpointId;
    readonly customWidth?: number | null;
    readonly onCustomWidthChange?: (width: number | null) => void;
    readonly zoom: number;
    readonly resetViewSeq?: number;
    readonly focusNodeRequest?: ViewportFocusRequest | null;
    readonly hasSchemaErrors: boolean;
    readonly conditionalPaths: ReadonlySet<string>;
    readonly dragging: () => PreviewDragState | null;
    readonly setDragging: (next: PreviewDragState | null) => void;
    readonly activeNodePath: readonly string[] | null;
    readonly onViewportMetricsChange?: (metrics: ViewportMetrics) => void;
    readonly onZoomChange?: (zoom: number) => void;
    readonly onSelectNode: (path: readonly string[]) => void;
    readonly onClearSelection: () => void;
    readonly getNodeMoveCapabilities?: (
        path: readonly string[],
    ) => NodeMoveCapabilities;
    readonly onMoveNode?: (
        path: readonly string[],
        direction: "up" | "down",
    ) => void;
    readonly onDuplicateNode: (path: readonly string[]) => void;
    readonly onDeleteNode: (path: readonly string[]) => void;
    readonly onDropOnNode: (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: NodeDropEdge,
        payload: PreviewDragState,
    ) => void;
    readonly onDropOnContainer: (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
        options?: ContainerDropOptions,
    ) => void;
    readonly onReorderNode: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onResizeNode: (nodePath: readonly string[], span: number) => void;
    readonly onRequestAdd?: (parentPath: readonly string[]) => void;
    readonly trackGuidePath?: () => readonly string[] | null;
    readonly nodeNotices?: ReadonlyMap<string, NodeNoticeSummary>;
    readonly onOpenNotices: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
    );
}

export function BuilderViewport(props: BuilderViewportProps): SolidElement {
    const [viewportWidth, setViewportWidth] = createSignal(960);
    const [contentHeight, setContentHeight] = createSignal(480);
    const [settledZoom, setSettledZoom] = createSignal(
        untrack(() => props.zoom),
    );
    const [isSettlingZoom, setIsSettlingZoom] = createSignal(false);
    const [panOffset, setPanOffset] = createSignal<{
        readonly x: number;
        readonly y: number;
    }>({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = createSignal(false);
    const [resizingSide, setResizingSide] = createSignal<
        "start" | "end" | null
    >(null);
    const [spaceHeld, setSpaceHeld] = createSignal(false);
    let didPanDrag = false;
    let cancelPointerPan: (() => void) | undefined;
    let scrollEl: HTMLDivElement | undefined;
    let frameEl: HTMLDivElement | undefined;

    createEffect(
        () => [props.zoom, props.mode, isPanning()] as const,
        ([targetZoom, mode, panning]) => {
            // In edit mode, form controls are inert (no fixed popovers open),
            // so keep zooming purely on the GPU transform layer with zero layout
            // reflow or repaint. In live mode, settle to CSS zoom once idle so
            // position: fixed popovers remain anchored to their triggers.
            if (mode === "edit") {
                if (Math.abs(untrack(settledZoom) - 1) > 0.0005) {
                    setIsSettlingZoom(true);
                    setSettledZoom(1);
                    if (typeof requestAnimationFrame === "function") {
                        const rafId = requestAnimationFrame(() => {
                            setIsSettlingZoom(false);
                        });
                        return () => cancelAnimationFrame(rafId);
                    }
                    setIsSettlingZoom(false);
                }
                return;
            }
            if (panning) return;
            if (Math.abs(targetZoom - untrack(settledZoom)) < 0.0005) return;
            let rafId = 0;
            const timer = setTimeout(() => {
                setIsSettlingZoom(true);
                setSettledZoom(targetZoom);
                if (typeof requestAnimationFrame === "function") {
                    rafId = requestAnimationFrame(() => {
                        setIsSettlingZoom(false);
                    });
                } else {
                    setIsSettlingZoom(false);
                }
            }, 250);
            return () => {
                clearTimeout(timer);
                if (rafId) cancelAnimationFrame(rafId);
            };
        },
    );

    const relativeScale = createMemo(() => {
        const base = settledZoom();
        return base > 0 ? props.zoom / base : 1;
    });

    const isZoomAnimating = createMemo(
        () => Math.abs(relativeScale() - 1) > 0.0005,
    );

    const emitMetrics = (w: number, h: number, ch: number) => {
        props.onViewportMetricsChange?.({
            viewportWidth: w,
            viewportHeight: h,
            contentHeight: ch,
        });
    };

    createEffect(
        () => props.resetViewSeq,
        (seq) => {
            if (seq === undefined || seq === 0) return;
            setPanOffset({ x: 0, y: 0 });
            if (scrollEl) {
                scrollEl.scrollTo({ top: 0, left: 0, behavior: "smooth" });
            }
        },
    );

    createEffect(
        () => props.focusNodeRequest,
        (req) => {
            if (!req || req.path.length === 0) return;
            if (typeof requestAnimationFrame !== "function") return;
            const pathKey = req.path.join("/");
            let raf2 = 0;
            const raf1 = requestAnimationFrame(() => {
                raf2 = requestAnimationFrame(() => {
                    if (!scrollEl || !frameEl) return;
                    const escaped =
                        typeof CSS !== "undefined" &&
                        typeof CSS.escape === "function"
                            ? CSS.escape(pathKey)
                            : pathKey.replace(/"/g, '\\"');
                    const nodeEl = frameEl.querySelector<HTMLElement>(
                        `[data-preview-path="${escaped}"]`,
                    );
                    if (!nodeEl) return;

                    const vpRect = scrollEl.getBoundingClientRect();
                    const nodeRect = nodeEl.getBoundingClientRect();
                    const vpLeft = vpRect.left - 2;
                    const vpTop = vpRect.top - 2;
                    const vpRight = vpRect.left + scrollEl.clientWidth + 2;
                    const vpBottom = vpRect.top + scrollEl.clientHeight + 2;
                    const isVerticallyInView =
                        (nodeRect.top >= vpTop &&
                            nodeRect.bottom <= vpBottom) ||
                        (nodeRect.top <= vpTop && nodeRect.bottom >= vpBottom);
                    const isHorizontallyInView =
                        (nodeRect.left >= vpLeft &&
                            nodeRect.right <= vpRight) ||
                        (nodeRect.left <= vpLeft && nodeRect.right >= vpRight);
                    if (isVerticallyInView && isHorizontallyInView) return;

                    const dx =
                        vpRect.left +
                        scrollEl.clientWidth / 2 -
                        (nodeRect.left + nodeRect.width / 2);
                    const dy =
                        vpRect.top +
                        scrollEl.clientHeight / 2 -
                        (nodeRect.top + nodeRect.height / 2);

                    const maxScrollX = Math.max(
                        0,
                        scrollEl.scrollWidth - scrollEl.clientWidth,
                    );
                    const maxScrollY = Math.max(
                        0,
                        scrollEl.scrollHeight - scrollEl.clientHeight,
                    );

                    const targetScrollLeft = Math.max(
                        0,
                        Math.min(maxScrollX, scrollEl.scrollLeft - dx),
                    );
                    const targetScrollTop = Math.max(
                        0,
                        Math.min(maxScrollY, scrollEl.scrollTop - dy),
                    );

                    const appliedDx = scrollEl.scrollLeft - targetScrollLeft;
                    const appliedDy = scrollEl.scrollTop - targetScrollTop;
                    const remainingDx = dx - appliedDx;
                    const remainingDy = dy - appliedDy;

                    if (
                        Math.abs(targetScrollLeft - scrollEl.scrollLeft) > 1 ||
                        Math.abs(targetScrollTop - scrollEl.scrollTop) > 1
                    ) {
                        scrollEl.scrollTo({
                            left: targetScrollLeft,
                            top: targetScrollTop,
                            behavior: "smooth",
                        });
                    }

                    if (
                        Math.abs(remainingDx) > 1 ||
                        Math.abs(remainingDy) > 1
                    ) {
                        setPanOffset((prev) => ({
                            x: Math.round(prev.x + remainingDx),
                            y: Math.round(prev.y + remainingDy),
                        }));
                    }
                });
            });
            return () => {
                cancelAnimationFrame(raf1);
                if (raf2) cancelAnimationFrame(raf2);
            };
        },
    );

    createEffect(
        () => undefined,
        () => {
            if (typeof window === "undefined") return;
            const onKeyDown = (e: KeyboardEvent) => {
                if (e.code === "Space" && !isEditableElement(e.target)) {
                    setSpaceHeld(true);
                }
            };
            const onKeyUp = (e: KeyboardEvent) => {
                if (e.code === "Space") {
                    setSpaceHeld(false);
                }
            };
            const onBlur = () => setSpaceHeld(false);

            window.addEventListener("keydown", onKeyDown);
            window.addEventListener("keyup", onKeyUp);
            window.addEventListener("blur", onBlur);
            return () => {
                window.removeEventListener("keydown", onKeyDown);
                window.removeEventListener("keyup", onKeyUp);
                window.removeEventListener("blur", onBlur);
            };
        },
    );

    createEffect(
        () => undefined,
        () => {
            if (typeof ResizeObserver === "undefined") return;
            const observers: ResizeObserver[] = [];
            let rafId = 0;
            let lastW = 960;
            let lastH = 640;
            let lastCh = 480;

            const flushMetrics = () => {
                rafId = 0;
                if (scrollEl) {
                    const w = Math.max(
                        320,
                        Math.floor(
                            scrollEl.offsetWidth || scrollEl.clientWidth,
                        ),
                    );
                    const h = Math.max(
                        240,
                        Math.floor(
                            scrollEl.offsetHeight || scrollEl.clientHeight,
                        ),
                    );
                    if (Math.abs(w - lastW) > 1) {
                        lastW = w;
                        setViewportWidth(w);
                    }
                    if (Math.abs(h - lastH) > 1) {
                        lastH = h;
                    }
                }
                if (frameEl) {
                    const ch = Math.max(48, Math.round(frameEl.offsetHeight));
                    if (Math.abs(ch - lastCh) > 1) {
                        lastCh = ch;
                        setContentHeight(ch);
                    }
                }
                emitMetrics(lastW, lastH, lastCh);
            };

            const scheduleFlush = () => {
                if (rafId || typeof requestAnimationFrame !== "function")
                    return;
                rafId = requestAnimationFrame(flushMetrics);
            };

            flushMetrics();

            if (scrollEl) {
                const ro = new ResizeObserver(scheduleFlush);
                ro.observe(scrollEl);
                observers.push(ro);
            }

            if (frameEl) {
                const ro = new ResizeObserver(scheduleFlush);
                ro.observe(frameEl);
                observers.push(ro);
            }

            return () => {
                if (rafId) cancelAnimationFrame(rafId);
                for (const ro of observers) ro.disconnect();
            };
        },
    );

    createEffect(
        () => undefined,
        () => {
            const el = scrollEl;
            if (!el || typeof window === "undefined") return;

            type TouchGestureMode = "none" | "pending-pan" | "pan" | "pinch";
            let mode: TouchGestureMode = "none";
            let startX = 0;
            let startY = 0;
            let startDist = 0;
            let startMidX = 0;
            let startMidY = 0;
            let startZoom = 1;
            let originPan = { x: 0, y: 0 };

            const isExcludedTouchTarget = (target: EventTarget | null) => {
                if (!(target instanceof Element)) return false;
                if (target.closest("[data-preview-resize]")) return true;
                if (target.closest("[data-preview-controls]")) return true;
                if (
                    untrack(() => props.mode) === "live" &&
                    target.closest(
                        "input, textarea, select, [contenteditable='true'], [role='slider']",
                    )
                ) {
                    return true;
                }
                return false;
            };

            const beginSinglePan = (touch: Touch, immediate: boolean) => {
                cancelPointerPan?.();
                startX = touch.clientX;
                startY = touch.clientY;
                originPan = untrack(panOffset);
                mode = immediate ? "pan" : "pending-pan";
                if (immediate) {
                    didPanDrag = true;
                    setIsPanning(true);
                }
            };

            const beginPinch = (touches: TouchList) => {
                const t0 = touches[0];
                const t1 = touches[1];
                if (!t0 || !t1) return;
                cancelPointerPan?.();
                mode = "pinch";
                startDist = Math.max(
                    1,
                    Math.hypot(
                        t1.clientX - t0.clientX,
                        t1.clientY - t0.clientY,
                    ),
                );
                startMidX = (t0.clientX + t1.clientX) / 2;
                startMidY = (t0.clientY + t1.clientY) / 2;
                startZoom = untrack(() => props.zoom);
                originPan = untrack(panOffset);
                didPanDrag = true;
                setIsPanning(true);
            };

            const onTouchStart = (e: TouchEvent) => {
                didPanDrag = false;
                if (e.touches.length === 2) {
                    e.preventDefault();
                    beginPinch(e.touches);
                    return;
                }
                if (e.touches.length === 1) {
                    const touch = e.touches[0];
                    if (!touch) return;
                    const isBackdrop = e.target === el;
                    if (
                        !isBackdrop &&
                        (!untrack(() => props.compact) ||
                            isExcludedTouchTarget(e.target))
                    ) {
                        mode = "none";
                        return;
                    }
                    beginSinglePan(touch, false);
                }
            };

            const onTouchMove = (e: TouchEvent) => {
                if (mode === "pinch" && e.touches.length === 2) {
                    const t0 = e.touches[0];
                    const t1 = e.touches[1];
                    if (!t0 || !t1) return;
                    e.preventDefault();

                    const dist = Math.hypot(
                        t1.clientX - t0.clientX,
                        t1.clientY - t0.clientY,
                    );
                    const midX = (t0.clientX + t1.clientX) / 2;
                    const midY = (t0.clientY + t1.clientY) / 2;

                    const nextZoom = clampZoom(startZoom * (dist / startDist));
                    props.onZoomChange?.(nextZoom);

                    setPanOffset({
                        x: Math.round(originPan.x + (midX - startMidX)),
                        y: Math.round(originPan.y + (midY - startMidY)),
                    });
                    return;
                }

                if (
                    (mode === "pending-pan" || mode === "pan") &&
                    e.touches.length === 1
                ) {
                    const touch = e.touches[0];
                    if (!touch) return;
                    const dx = touch.clientX - startX;
                    const dy = touch.clientY - startY;
                    if (mode === "pending-pan") {
                        if (Math.hypot(dx, dy) < 6) return;
                        mode = "pan";
                        didPanDrag = true;
                        setIsPanning(true);
                    }
                    e.preventDefault();
                    setPanOffset({
                        x: Math.round(originPan.x + dx),
                        y: Math.round(originPan.y + dy),
                    });
                }
            };

            const onTouchEnd = (e: TouchEvent) => {
                if (mode === "none") return;
                if (mode === "pinch" && e.touches.length === 1) {
                    const remaining = e.touches[0];
                    if (remaining) {
                        beginSinglePan(remaining, true);
                        return;
                    }
                }
                if (e.touches.length === 0) {
                    mode = "none";
                    setIsPanning(false);
                }
            };

            el.addEventListener("touchstart", onTouchStart, { passive: false });
            el.addEventListener("touchmove", onTouchMove, { passive: false });
            el.addEventListener("touchend", onTouchEnd);
            el.addEventListener("touchcancel", onTouchEnd);

            return () => {
                el.removeEventListener("touchstart", onTouchStart);
                el.removeEventListener("touchmove", onTouchMove);
                el.removeEventListener("touchend", onTouchEnd);
                el.removeEventListener("touchcancel", onTouchEnd);
            };
        },
    );

    const startPan = (e: PointerEvent) => {
        if (!scrollEl || e.pointerType === "touch") return;
        const isMiddle = e.button === 1;
        const isBackdropLeft =
            e.button === 0 &&
            (spaceHeld() ||
                e.target === scrollEl ||
                e.target === e.currentTarget);
        if (!isMiddle && !isBackdropLeft) return;

        e.preventDefault();
        cancelPointerPan?.();
        const startX = e.clientX;
        const startY = e.clientY;
        const originPan = panOffset();
        didPanDrag = false;
        setIsPanning(true);

        const targetEl = e.currentTarget as HTMLElement;
        try {
            targetEl.setPointerCapture(e.pointerId);
        } catch {
            // Ignore capture errors on synthetic events
        }

        const onMove = (moveEvent: PointerEvent) => {
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                didPanDrag = true;
            }
            setPanOffset({
                x: Math.round(originPan.x + dx),
                y: Math.round(originPan.y + dy),
            });
        };

        const finish = () => {
            if (cancelPointerPan === finish) {
                cancelPointerPan = undefined;
            }
            targetEl.removeEventListener("pointermove", onMove);
            targetEl.removeEventListener("pointerup", finish);
            targetEl.removeEventListener("pointercancel", finish);
            try {
                if (targetEl.hasPointerCapture?.(e.pointerId)) {
                    targetEl.releasePointerCapture(e.pointerId);
                }
            } catch {
                // Ignore capture release errors
            }
            setIsPanning(false);
        };

        cancelPointerPan = finish;
        targetEl.addEventListener("pointermove", onMove);
        targetEl.addEventListener("pointerup", finish);
        targetEl.addEventListener("pointercancel", finish);
    };

    const handleWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const nextZoom = clampZoom(props.zoom - e.deltaY * 0.0015);
        props.onZoomChange?.(nextZoom);
    };

    const logicalWidth = createMemo(
        () =>
            props.customWidth ??
            resolveLogicalWidth(
                props.breakpoint,
                viewportWidth(),
                props.compact ? 24 : 48,
            ),
    );

    const getUsableScrollWidth = (): number => {
        if (!scrollEl) return viewportWidth();
        const cs =
            typeof getComputedStyle === "function"
                ? getComputedStyle(scrollEl)
                : null;
        const padX = cs
            ? (parseFloat(cs.paddingLeft) || 0) +
              (parseFloat(cs.paddingRight) || 0)
            : 0;
        return Math.max(0, scrollEl.clientWidth - padX);
    };

    const startWidthResize = (side: "start" | "end", e: PointerEvent) => {
        if (e.button !== 0 || !props.onCustomWidthChange) return;
        e.preventDefault();
        e.stopPropagation();

        const handleEl = e.currentTarget as HTMLElement;
        handleEl.setPointerCapture?.(e.pointerId);

        const startX = e.clientX;
        const startW = logicalWidth();
        const currentZoom = Math.max(0.1, props.zoom);
        const startScaledW = startW * currentZoom;
        const usableWidth = getUsableScrollWidth();
        const dir = side === "end" ? 1 : -1;
        setResizingSide(side);

        const onMove = (ev: PointerEvent) => {
            const dx = (ev.clientX - startX) * dir;
            // While the scaled frame fits inside the scroll area's usable
            // width, margin-inline: auto centers it so moving one edge by dx
            // changes total scaled width by 2 * dx. Once it overflows, its
            // left edge is pinned and pointer movement maps 1:1 to width.
            let nextScaledW: number;
            if (startScaledW <= usableWidth) {
                const dxToOverflow = (usableWidth - startScaledW) / 2;
                nextScaledW =
                    dx <= dxToOverflow
                        ? startScaledW + dx * 2
                        : usableWidth + (dx - dxToOverflow);
            } else {
                const dxToCentered = usableWidth - startScaledW;
                nextScaledW =
                    dx >= dxToCentered
                        ? startScaledW + dx
                        : usableWidth + (dx - dxToCentered) * 2;
            }
            const nextW = clampViewportWidth(nextScaledW / currentZoom);
            props.onCustomWidthChange?.(nextW);
        };

        const cleanup = () => {
            setResizingSide(null);
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", cleanup);
            window.removeEventListener("pointercancel", cleanup);
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", cleanup);
        window.addEventListener("pointercancel", cleanup);
    };

    const handleResizeKeyDown = (side: "start" | "end", e: KeyboardEvent) => {
        if (!props.onCustomWidthChange) return;
        const step = e.shiftKey ? 40 : 10;
        const dir = side === "end" ? 1 : -1;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            const delta = (e.key === "ArrowRight" ? step : -step) * dir;
            props.onCustomWidthChange(
                clampViewportWidth(logicalWidth() + delta),
            );
        } else if (e.key === "Home") {
            e.preventDefault();
            e.stopPropagation();
            props.onCustomWidthChange(MIN_VIEWPORT_WIDTH);
        } else if (e.key === "End") {
            e.preventDefault();
            e.stopPropagation();
            props.onCustomWidthChange(MAX_VIEWPORT_WIDTH);
        }
    };

    const activeBp = createMemo(() =>
        resolveActiveLayoutBreakpoint(logicalWidth()).toUpperCase(),
    );

    const scaledWidth = createMemo(() =>
        Math.round(logicalWidth() * props.zoom),
    );
    const scaledHeight = createMemo(() =>
        Math.round(contentHeight() * props.zoom),
    );

    const isPanned = createMemo(
        () => Math.abs(panOffset().x) > 1 || Math.abs(panOffset().y) > 1,
    );

    const panState = createMemo(() => {
        if (isPanning()) return "panning" as const;
        if (spaceHeld()) return "spaceReady" as const;
        return "idle" as const;
    });

    return (
        <section
            class={viewportShellStyles}
            aria-label="Form Builder canvas viewport"
        >
            <div class={statusStripStyles}>
                <div class={stripGroupStyles}>
                    <span class={modePillStyles({ mode: props.mode })}>
                        <LucideIcon
                            icon={props.mode === "edit" ? PencilRuler : Play}
                            size={12}
                        />
                        <span>
                            {props.compact
                                ? props.mode === "edit"
                                    ? "Edit"
                                    : "Live"
                                : props.mode === "edit"
                                  ? "Edit Mode · Logic Paused"
                                  : "Live Mode · FormGraph Running"}
                        </span>
                    </span>
                    <Show when={props.hasSchemaErrors}>
                        <button
                            type="button"
                            class={errorPillBtnStyles}
                            onClick={() => props.onOpenNotices()}
                        >
                            <LucideIcon icon={AlertTriangle} size={12} />
                            <span>
                                {props.compact
                                    ? "Schema error"
                                    : "Schema error — view notices"}
                            </span>
                        </button>
                    </Show>
                </div>

                <div class={stripGroupStyles}>
                    <Show when={isPanned()}>
                        <button
                            type="button"
                            class={resetPanBtnStyles}
                            title="Re-center canvas"
                            onClick={() => setPanOffset({ x: 0, y: 0 })}
                        >
                            <LucideIcon icon={Hand} size={12} />
                            <span>Center canvas</span>
                        </button>
                    </Show>
                    <Show when={props.customWidth != null}>
                        <button
                            type="button"
                            class={resetPanBtnStyles}
                            title="Reset custom width to active breakpoint"
                            onClick={() => props.onCustomWidthChange?.(null)}
                        >
                            <span>Reset width</span>
                        </button>
                    </Show>
                    <span class={metaPillStyles}>
                        {logicalWidth()}px · {activeBp()}
                    </span>
                    <Show when={Math.abs(props.zoom - 1) > 0.001}>
                        <span class={metaPillStyles}>
                            Zoom {Math.round(props.zoom * 100)}%
                        </span>
                    </Show>
                </div>
            </div>

            <div
                ref={(el) => {
                    scrollEl = el;
                }}
                data-builder-canvas=""
                class={scrollStageStyles({
                    compact: Boolean(props.compact),
                    panState: panState(),
                })}
                style={{ "touch-action": "pan-x pan-y" }}
                onPointerDown={startPan}
                onWheel={handleWheel}
                onClick={() => {
                    if (didPanDrag) {
                        didPanDrag = false;
                        return;
                    }
                    if (props.mode === "edit") props.onClearSelection();
                }}
            >
                <div
                    class={cx(
                        scaledStageBoxStyles,
                        isPanning() || resizingSide() !== null
                            ? noTransitionStyles
                            : undefined,
                    )}
                    style={{
                        width: `${scaledWidth()}px`,
                        height: `${scaledHeight()}px`,
                        left: `${panOffset().x}px`,
                        top: `${panOffset().y}px`,
                    }}
                >
                    <Show when={props.onCustomWidthChange && !props.compact}>
                        <div
                            class={viewportResizeHandleStyles({
                                side: "start",
                            })}
                            role="separator"
                            tabindex={0}
                            aria-orientation="vertical"
                            aria-label="Resize viewport width (left edge)"
                            aria-valuemin={MIN_VIEWPORT_WIDTH}
                            aria-valuemax={MAX_VIEWPORT_WIDTH}
                            aria-valuenow={logicalWidth()}
                            data-resizing={
                                resizingSide() === "start" ? "true" : undefined
                            }
                            title="Drag or use arrow keys to resize form width (double-click to reset)"
                            onPointerDown={(e) => startWidthResize("start", e)}
                            onKeyDown={(e) => handleResizeKeyDown("start", e)}
                            onDblClick={(e) => {
                                e.stopPropagation();
                                props.onCustomWidthChange?.(null);
                            }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <span aria-hidden="true" />
                        </div>
                        <div
                            class={viewportResizeHandleStyles({ side: "end" })}
                            role="separator"
                            tabindex={0}
                            aria-orientation="vertical"
                            aria-label="Resize viewport width (right edge)"
                            aria-valuemin={MIN_VIEWPORT_WIDTH}
                            aria-valuemax={MAX_VIEWPORT_WIDTH}
                            aria-valuenow={logicalWidth()}
                            data-resizing={
                                resizingSide() === "end" ? "true" : undefined
                            }
                            title="Drag or use arrow keys to resize form width (double-click to reset)"
                            onPointerDown={(e) => startWidthResize("end", e)}
                            onKeyDown={(e) => handleResizeKeyDown("end", e)}
                            onDblClick={(e) => {
                                e.stopPropagation();
                                props.onCustomWidthChange?.(null);
                            }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <span aria-hidden="true" />
                        </div>
                    </Show>
                    <div
                        ref={(el) => {
                            frameEl = el;
                        }}
                        class={cx(
                            logicalFrameStyles,
                            isPanning() ||
                                isSettlingZoom() ||
                                resizingSide() !== null
                                ? noTransitionStyles
                                : undefined,
                        )}
                        style={{
                            width: `${logicalWidth()}px`,
                            zoom: settledZoom(),
                            "--builder-zoom": String(settledZoom()),
                            transform: isZoomAnimating()
                                ? `scale(${relativeScale()})`
                                : undefined,
                            "will-change": isZoomAnimating()
                                ? "transform"
                                : undefined,
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <PreviewPane
                            engine={props.engine}
                            targetId={props.targetId}
                            presetId={props.presetId}
                            mode={props.mode}
                            compact={props.compact}
                            activeBreakpoint={() =>
                                resolveActiveLayoutBreakpoint(logicalWidth())
                            }
                            conditionalPaths={props.conditionalPaths}
                            dragging={props.dragging}
                            setDragging={props.setDragging}
                            activeNodePath={props.activeNodePath}
                            onEditNode={props.onSelectNode}
                            onExitEdit={props.onClearSelection}
                            getNodeMoveCapabilities={
                                props.getNodeMoveCapabilities
                            }
                            onMoveNode={props.onMoveNode}
                            onDuplicateNode={props.onDuplicateNode}
                            onDeleteNode={props.onDeleteNode}
                            onDropOnNode={props.onDropOnNode}
                            onDropOnContainer={props.onDropOnContainer}
                            onReorderNode={props.onReorderNode}
                            onResizeNode={props.onResizeNode}
                            onRequestAdd={props.onRequestAdd}
                            trackGuidePath={props.trackGuidePath}
                            nodeNotices={props.nodeNotices}
                        />
                        <Show when={spaceHeld() || isPanning()}>
                            <div
                                class={cx(
                                    panOverlayStyles,
                                    isPanning()
                                        ? panOverlayActiveStyles
                                        : undefined,
                                )}
                                onPointerDown={startPan}
                            />
                        </Show>
                    </div>
                </div>
            </div>
        </section>
    );
}
