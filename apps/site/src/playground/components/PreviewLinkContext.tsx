import { css, cva, cx } from "$css";
import { computeSpanFromPointer } from "@formgraph/layout-web";
import type {
    ContainerColumns,
    LayoutBreakpoint,
    LayoutHints,
} from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { IconButton } from "@pureform/solid-web/icon-button";
import {
    ArrowDown,
    ArrowLeftRight,
    ArrowUp,
    Copy,
    EyeOff,
    GripVertical,
    Pencil,
    Plus,
    Trash2,
    X,
} from "lucide";
import {
    createContext,
    createEffect,
    createMemo,
    createSignal,
    For,
    onCleanup,
    Show,
    untrack,
    useContext,
    type Element as SolidElement,
} from "solid-js";

import {
    computeContainerDropGeometry,
    type BuilderAddKind,
    type CanvasDropPayload,
    type ContainerDropOptions,
    type NodeDropEdge,
} from "../builderModel";
import type { NodeNoticeSummary } from "../notices";
import { ActionTooltip } from "./ActionTooltip";
import {
    ContainerTracksContext,
    ContainerTracksProvider,
    useContainerTracks,
} from "./formLayoutContext";
import { useIsCoarsePointer } from "./MobileBuilderChrome";

export { ContainerTracksProvider, useContainerTracks };

export type BuilderMode = "edit" | "live";

export type PreviewDragState = CanvasDropPayload;

export const PALETTE_DRAG_MIME = "application/x-formgraph-palette";

export interface NodeMoveCapabilities {
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
}

export interface PreviewLinkValue {
    readonly mode: () => BuilderMode;
    readonly compact: () => boolean;
    readonly activeBreakpoint: () => LayoutBreakpoint;
    readonly activePath: () => readonly string[] | null;
    readonly conditionalPaths: () => ReadonlySet<string>;
    readonly nodeNotices: () => ReadonlyMap<string, NodeNoticeSummary>;
    readonly dragging: () => PreviewDragState | null;
    readonly setDragging: (next: PreviewDragState | null) => void;
    readonly registerShell: (key: string, el: HTMLElement) => () => void;
    readonly snapshotRects: () => void;
    readonly suppressNextTransition: () => void;
    readonly animateLayoutChange: () => void;
    readonly onEditNode: (path: readonly string[]) => void;
    readonly onExitEdit?: () => void;
    readonly getNodeMoveCapabilities?: (
        path: readonly string[],
    ) => NodeMoveCapabilities;
    readonly onMoveNode?: (
        path: readonly string[],
        direction: "up" | "down",
    ) => void;
    readonly onDuplicateNode?: (path: readonly string[]) => void;
    readonly onDeleteNode?: (path: readonly string[]) => void;
    readonly onDropOnNode?: (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: NodeDropEdge,
        payload: PreviewDragState,
    ) => void;
    readonly onDropOnContainer?: (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
        options?: ContainerDropOptions,
    ) => void;
    readonly onReorderNode?: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onResizeNode?: (nodePath: readonly string[], span: number) => void;
    readonly onRequestAdd?: (parentPath: readonly string[]) => void;
    readonly trackGuidePath: () => readonly string[] | null;
    readonly setResizingContainer: (path: readonly string[] | null) => void;
    readonly clearResizingContainer: (owner: readonly string[]) => void;
}

const PreviewLinkContext = createContext<PreviewLinkValue | null>(null);
const PreviewNodePathContext = createContext<() => readonly string[]>(() => []);

export function pathsEqual(
    a: readonly string[] | null | undefined,
    b: readonly string[] | null | undefined,
): boolean {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

const FLIP_EASING = "cubic-bezier(0.2, 0, 0, 1)";
const EXIT_EASING = "cubic-bezier(0.3, 0, 0.8, 0.15)";
const FLIP_DURATION_MS = 260;
const EXIT_DURATION_MS = 180;

function prefersReducedMotion(): boolean {
    return (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
}

interface DocRect {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

function getDocRect(el: HTMLElement): DocRect {
    const r = el.getBoundingClientRect();
    const sx = typeof window !== "undefined" ? window.scrollX : 0;
    const sy = typeof window !== "undefined" ? window.scrollY : 0;
    return {
        left: r.left + sx,
        top: r.top + sy,
        width: r.width,
        height: r.height,
    };
}

function spawnExitGhost(el: HTMLElement, rect: DocRect): void {
    if (
        typeof document === "undefined" ||
        prefersReducedMotion() ||
        rect.width <= 0 ||
        rect.height <= 0
    ) {
        return;
    }
    const sx = typeof window !== "undefined" ? window.scrollX : 0;
    const sy = typeof window !== "undefined" ? window.scrollY : 0;
    const clone = el.cloneNode(true) as HTMLElement;
    for (const ctrl of clone.querySelectorAll("[data-preview-controls]")) {
        ctrl.remove();
    }
    clone.setAttribute("aria-hidden", "true");
    clone.style.position = "fixed";
    clone.style.left = `${rect.left - sx}px`;
    clone.style.top = `${rect.top - sy}px`;
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;
    clone.style.margin = "0";
    clone.style.pointerEvents = "none";
    clone.style.zIndex = "10";
    clone.style.transformOrigin = "top center";
    document.body.appendChild(clone);

    if (typeof clone.animate === "function") {
        const anim = clone.animate(
            [
                { opacity: 1, transform: "scale(1)" },
                { opacity: 0, transform: "scale(0.96)" },
            ],
            {
                duration: EXIT_DURATION_MS,
                easing: EXIT_EASING,
                fill: "forwards",
            },
        );
        anim.onfinish = () => clone.remove();
        anim.oncancel = () => clone.remove();
    } else {
        clone.remove();
    }
}

export function PreviewLinkProvider(props: {
    readonly resetKey?: string;
    readonly engineKey?: unknown;
    readonly mode?: () => BuilderMode;
    readonly compact?: () => boolean;
    readonly activeBreakpoint?: () => LayoutBreakpoint;
    readonly conditionalPaths?: () => ReadonlySet<string>;
    readonly dragging?: () => PreviewDragState | null;
    readonly setDragging?: (next: PreviewDragState | null) => void;
    readonly activePath: () => readonly string[] | null;
    readonly onEditNode: (path: readonly string[]) => void;
    readonly onExitEdit?: () => void;
    readonly getNodeMoveCapabilities?: (
        path: readonly string[],
    ) => NodeMoveCapabilities;
    readonly onMoveNode?: (
        path: readonly string[],
        direction: "up" | "down",
    ) => void;
    readonly onDuplicateNode?: (path: readonly string[]) => void;
    readonly onDeleteNode?: (path: readonly string[]) => void;
    readonly onDropOnNode?: (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: NodeDropEdge,
        payload: PreviewDragState,
    ) => void;
    readonly onDropOnContainer?: (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
        options?: ContainerDropOptions,
    ) => void;
    readonly onReorderNode?: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onResizeNode?: (nodePath: readonly string[], span: number) => void;
    readonly onRequestAdd?: (parentPath: readonly string[]) => void;
    readonly trackGuidePath?: () => readonly string[] | null;
    readonly nodeNotices?: () => ReadonlyMap<string, NodeNoticeSummary>;
    readonly children: SolidElement;
}): SolidElement {
    const [localDragging, setLocalDragging] =
        createSignal<PreviewDragState | null>(null);
    const [resizingContainer, setResizingContainer] = createSignal<
        readonly string[] | null
    >(null);
    const dragging = () =>
        props.dragging ? props.dragging() : localDragging();
    const setDragging = (next: PreviewDragState | null) => {
        if (props.setDragging) props.setDragging(next);
        else setLocalDragging(next);
    };
    const emptyConditional = new Set<string>();
    const emptyNotices: ReadonlyMap<string, NodeNoticeSummary> = new Map();
    const elements = new Map<
        string,
        { readonly el: HTMLElement; readonly gen: number }
    >();
    const prevRects = new Map<string, DocRect>();
    const prevHeights = new Map<string, number>();
    const newlyMounted = new Set<string>();
    const unmountedDuringSwap = new Map<
        string,
        { readonly el: HTMLElement; readonly rect: DocRect }
    >();
    const lockedContainers = new Map<HTMLElement, string>();
    let releaseContainersTimer: ReturnType<typeof setTimeout> | undefined;
    let prevFormHeight: number | null = null;
    let armed = false;
    let suppressExitGhosts = false;
    let ghostsThisFrame = 0;
    let preservedScrollY: number | null = null;
    let generation = 0;
    let lastEngineKey: unknown = untrack(() => props.engineKey);
    let rafId = 0;

    const releaseLockedContainers = () => {
        if (releaseContainersTimer !== undefined) {
            clearTimeout(releaseContainersTimer);
            releaseContainersTimer = undefined;
        }
        for (const [el, prevMinHeight] of lockedContainers) {
            el.style.minHeight = prevMinHeight;
        }
        lockedContainers.clear();
    };

    const getFormElement = (): HTMLElement | null => {
        for (const entry of elements.values()) {
            if (entry.el.isConnected) {
                return entry.el.closest("form");
            }
        }
        return null;
    };

    const suppressNextTransition = () => {
        suppressExitGhosts = true;
        releaseLockedContainers();
        prevRects.clear();
        prevHeights.clear();
        newlyMounted.clear();
        unmountedDuringSwap.clear();
        prevFormHeight = null;
    };

    const snapshotRects = () => {
        for (const [key, entry] of elements) {
            if (entry.el.isConnected && entry.el.offsetParent !== null) {
                prevRects.set(key, getDocRect(entry.el));
                prevHeights.set(key, entry.el.offsetHeight);
            }
        }
        const formEl = getFormElement();
        if (formEl) {
            prevFormHeight = formEl.offsetHeight;
        }
    };

    const runFlipBatch = () => {
        rafId = 0;
        if (preservedScrollY !== null && typeof window !== "undefined") {
            const targetY = preservedScrollY;
            preservedScrollY = null;
            if (Math.abs(window.scrollY - targetY) > 1) {
                window.scrollTo({ top: targetY, behavior: "instant" });
            }
        }
        const reduced = prefersReducedMotion();
        const shouldAnimate = armed && !reduced;

        const nextRects = new Map<string, DocRect>();
        const rawDeltas = new Map<string, { dx: number; dy: number }>();

        for (const [key, entry] of elements) {
            if (!entry.el.isConnected || entry.el.offsetParent === null) {
                continue;
            }
            const nextRect = getDocRect(entry.el);
            nextRects.set(key, nextRect);
            const prevRect = prevRects.get(key);
            if (prevRect) {
                rawDeltas.set(key, {
                    dx: prevRect.left - nextRect.left,
                    dy: prevRect.top - nextRect.top,
                });
            }
        }

        const findAncestorKey = (key: string): string | null => {
            let cut = key.lastIndexOf("/");
            while (cut > 0) {
                const candidate = key.slice(0, cut);
                if (rawDeltas.has(candidate)) return candidate;
                cut = candidate.lastIndexOf("/");
            }
            return null;
        };

        const hasNewlyMountedAncestor = (key: string): boolean => {
            let cut = key.lastIndexOf("/");
            while (cut > 0) {
                const candidate = key.slice(0, cut);
                if (newlyMounted.has(candidate)) return true;
                cut = candidate.lastIndexOf("/");
            }
            return false;
        };

        let anyFlipAnimated = false;
        const shrunkContainers: Array<{
            readonly el: HTMLElement;
            readonly prevHeight: number;
        }> = [];

        for (const [key, entry] of elements) {
            const el = entry.el;
            const nextRect = nextRects.get(key);
            if (!nextRect) continue;

            const prevHeight = prevHeights.get(key);
            const nextHeight = el.offsetHeight;
            if (prevHeight !== undefined && prevHeight > nextHeight + 1.5) {
                shrunkContainers.push({ el, prevHeight });
            }

            if (shouldAnimate && typeof el.animate === "function") {
                const raw = rawDeltas.get(key);
                if (raw) {
                    // Subtract any nearest animated ancestor's delta so nested
                    // children don't double-translate when their container moves.
                    const ancestorKey = findAncestorKey(key);
                    const ancestorDelta = ancestorKey
                        ? rawDeltas.get(ancestorKey)
                        : undefined;
                    const dx = raw.dx - (ancestorDelta?.dx ?? 0);
                    const dy = raw.dy - (ancestorDelta?.dy ?? 0);
                    if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) {
                        anyFlipAnimated = true;
                        el.animate(
                            [
                                { transform: `translate(${dx}px, ${dy}px)` },
                                { transform: "translate(0, 0)" },
                            ],
                            {
                                duration: FLIP_DURATION_MS,
                                easing: FLIP_EASING,
                            },
                        );
                    }
                } else if (
                    newlyMounted.has(key) &&
                    !hasNewlyMountedAncestor(key)
                ) {
                    el.animate(
                        [
                            {
                                opacity: 0,
                                transform: "translateY(-8px) scale(0.98)",
                            },
                            { opacity: 1, transform: "translateY(0) scale(1)" },
                        ],
                        {
                            duration: FLIP_DURATION_MS,
                            easing: FLIP_EASING,
                        },
                    );
                }
            }

            prevRects.set(key, nextRect);
            prevHeights.set(key, nextHeight);
        }

        let spawnedExitGhosts = 0;
        if (
            shouldAnimate &&
            !suppressExitGhosts &&
            newlyMounted.size === 0 &&
            unmountedDuringSwap.size > 0
        ) {
            const deletedKeys = new Set<string>();
            for (const key of unmountedDuringSwap.keys()) {
                if (!elements.has(key)) {
                    deletedKeys.add(key);
                }
            }
            for (const key of deletedKeys) {
                if (ghostsThisFrame >= 3) break;
                let hasDeletedAncestor = false;
                let cut = key.lastIndexOf("/");
                while (cut > 0) {
                    if (deletedKeys.has(key.slice(0, cut))) {
                        hasDeletedAncestor = true;
                        break;
                    }
                    cut = key.lastIndexOf("/", cut - 1);
                }
                if (hasDeletedAncestor) continue;
                const info = unmountedDuringSwap.get(key);
                if (info) {
                    ghostsThisFrame += 1;
                    spawnedExitGhosts += 1;
                    spawnExitGhost(info.el, info.rect);
                }
            }
        }

        const formEl = getFormElement();
        if (spawnedExitGhosts > 0) {
            const toLock: Array<{
                readonly el: HTMLElement;
                readonly prevHeight: number;
            }> = [...shrunkContainers];
            if (formEl && prevFormHeight !== null) {
                const nextFormHeight = formEl.offsetHeight;
                if (prevFormHeight > nextFormHeight + 1.5) {
                    toLock.push({ el: formEl, prevHeight: prevFormHeight });
                }
            }
            if (toLock.length > 0) {
                if (releaseContainersTimer !== undefined) {
                    clearTimeout(releaseContainersTimer);
                }
                for (const { el, prevHeight } of toLock) {
                    if (!lockedContainers.has(el)) {
                        lockedContainers.set(el, el.style.minHeight);
                    }
                    el.style.minHeight = `${prevHeight}px`;
                }
                const holdMs = anyFlipAnimated
                    ? FLIP_DURATION_MS
                    : EXIT_DURATION_MS;
                releaseContainersTimer = setTimeout(() => {
                    releaseLockedContainers();
                    const latestForm = getFormElement();
                    if (latestForm) {
                        prevFormHeight = latestForm.offsetHeight;
                    }
                }, holdMs);
            }
        } else if (formEl) {
            prevFormHeight = formEl.offsetHeight;
        }

        // Prune keys no longer mounted
        for (const key of prevRects.keys()) {
            if (!elements.has(key)) {
                prevRects.delete(key);
                prevHeights.delete(key);
            }
        }

        newlyMounted.clear();
        unmountedDuringSwap.clear();
        suppressExitGhosts = false;
        ghostsThisFrame = 0;
        armed = true;
    };

    const scheduleFlip = () => {
        if (rafId || typeof requestAnimationFrame !== "function") return;
        rafId = requestAnimationFrame(runFlipBatch);
    };

    createEffect(
        () => props.resetKey,
        () => {
            armed = false;
            suppressExitGhosts = true;
            prevRects.clear();
            newlyMounted.clear();
            unmountedDuringSwap.clear();
            scheduleFlip();
        },
    );

    createEffect(
        () => props.mode?.(),
        () => {
            suppressExitGhosts = true;
            unmountedDuringSwap.clear();
        },
    );

    createEffect(
        () => props.engineKey,
        (nextEngine) => {
            lastEngineKey = nextEngine;
            generation += 1;
            if (armed) {
                scheduleFlip();
            }
        },
    );

    onCleanup(() => {
        if (rafId) cancelAnimationFrame(rafId);
        releaseLockedContainers();
    });

    const registerShell = (key: string, el: HTMLElement): (() => void) => {
        const existing = elements.get(key);
        if (
            existing &&
            existing.el !== el &&
            existing.gen === generation &&
            existing.el.isConnected
        ) {
            return () => {};
        }
        const entry = { el, gen: generation };
        elements.set(key, entry);
        if (armed && !prevRects.has(key)) {
            newlyMounted.add(key);
        }
        scheduleFlip();

        return () => {
            if (elements.get(key)?.el !== el) return;
            elements.delete(key);
            const isEngineSwap =
                untrack(() => props.engineKey) !== lastEngineKey;
            if (armed && !suppressExitGhosts) {
                const rect = prevRects.get(key);
                if (rect) {
                    if (isEngineSwap) {
                        unmountedDuringSwap.set(key, { el, rect });
                    } else if (ghostsThisFrame < 3) {
                        const parentPreview = el.parentElement?.closest(
                            "[data-preview-node]",
                        );
                        if (!parentPreview || parentPreview.isConnected) {
                            ghostsThisFrame += 1;
                            spawnExitGhost(el, rect);
                        }
                    }
                }
            }
            scheduleFlip();
        };
    };

    return (
        <PreviewLinkContext
            value={{
                mode: () => props.mode?.() ?? "live",
                compact: () => props.compact?.() ?? false,
                activePath: () => props.activePath(),
                conditionalPaths: () =>
                    props.conditionalPaths?.() ?? emptyConditional,
                nodeNotices: () => props.nodeNotices?.() ?? emptyNotices,
                dragging,
                setDragging,
                registerShell,
                snapshotRects,
                suppressNextTransition,
                animateLayoutChange: () => {
                    snapshotRects();
                    scheduleFlip();
                },
                onEditNode: (path) => props.onEditNode(path),
                onExitEdit: () => props.onExitEdit?.(),
                get onRequestAdd() {
                    return props.onRequestAdd;
                },
                getNodeMoveCapabilities: props.getNodeMoveCapabilities
                    ? (path) =>
                          props.getNodeMoveCapabilities?.(path) ?? {
                              canMoveUp: false,
                              canMoveDown: false,
                          }
                    : undefined,
                onMoveNode: props.onMoveNode
                    ? (path, direction) => {
                          suppressExitGhosts = true;
                          snapshotRects();
                          if (typeof window !== "undefined") {
                              preservedScrollY = window.scrollY;
                          }
                          props.onMoveNode?.(path, direction);
                      }
                    : undefined,
                onDuplicateNode: (path) => {
                    suppressExitGhosts = true;
                    snapshotRects();
                    props.onDuplicateNode?.(path);
                },
                onDeleteNode: (path) => {
                    snapshotRects();
                    if (typeof window !== "undefined") {
                        preservedScrollY = window.scrollY;
                    }
                    props.onDeleteNode?.(path);
                },
                onDropOnNode: (
                    targetParentPath,
                    targetNodeId,
                    edge,
                    payload,
                ) => {
                    suppressExitGhosts = true;
                    snapshotRects();
                    if (typeof window !== "undefined") {
                        preservedScrollY = window.scrollY;
                    }
                    props.onDropOnNode?.(
                        targetParentPath,
                        targetNodeId,
                        edge,
                        payload,
                    );
                },
                onDropOnContainer: (targetParentPath, payload, options) => {
                    suppressExitGhosts = true;
                    snapshotRects();
                    if (typeof window !== "undefined") {
                        preservedScrollY = window.scrollY;
                    }
                    props.onDropOnContainer?.(
                        targetParentPath,
                        payload,
                        options,
                    );
                },
                activeBreakpoint: () => props.activeBreakpoint?.() ?? "sm",
                onReorderNode: (parentPath, fromId, toId) => {
                    suppressExitGhosts = true;
                    snapshotRects();
                    if (typeof window !== "undefined") {
                        preservedScrollY = window.scrollY;
                    }
                    props.onReorderNode?.(parentPath, fromId, toId);
                },
                onResizeNode: (nodePath, span) => {
                    suppressExitGhosts = true;
                    snapshotRects();
                    if (typeof window !== "undefined") {
                        preservedScrollY = window.scrollY;
                    }
                    props.onResizeNode?.(nodePath, span);
                },
                trackGuidePath: () =>
                    resizingContainer() ?? props.trackGuidePath?.() ?? null,
                setResizingContainer,
                clearResizingContainer: (owner) => {
                    setResizingContainer((cur) => (cur === owner ? null : cur));
                },
            }}
        >
            {props.children}
        </PreviewLinkContext>
    );
}

export function useBuilderEditMode(): () => boolean {
    const link = useContext(PreviewLinkContext);
    return () => (link ? link.mode() === "edit" : false);
}

export function PreviewNodePathProvider(props: {
    readonly segment: string;
    readonly children: SolidElement;
}): SolidElement {
    const parentPath = useContext(PreviewNodePathContext);
    const nextPath = createMemo(() => [...parentPath(), props.segment]);
    return (
        <PreviewNodePathContext value={nextPath}>
            {props.children}
        </PreviewNodePathContext>
    );
}

const trackGuideOverlayStyles = css({
    position: "absolute",
    inset: 0,
    display: "grid",
    pointerEvents: "none",
    zIndex: 4,
    transition: "opacity 280ms ease",
});

const trackGuideColumnStyles = css({
    height: "100%",
    borderRadius: "small",
    backgroundColor:
        "color-mix(in srgb, var(--colors-primary) 7%, transparent)",
    borderInline:
        "1px dashed color-mix(in srgb, var(--colors-primary) 28%, transparent)",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingTop: "0.2rem",
    overflow: "hidden",
});

const trackGuideLabelStyles = css({
    fontSize: "0.625rem",
    fontWeight: 600,
    lineHeight: 1,
    color: "color-mix(in srgb, var(--colors-primary) 72%, transparent)",
    userSelect: "none",
});

export function TrackGuideOverlay(props: {
    readonly tracks: number;
    readonly gap?: string;
}): SolidElement {
    const link = useContext(PreviewLinkContext);
    const containerPath = useContext(PreviewNodePathContext);

    const visible = createMemo(() => {
        if (!link) return false;
        const active = link.trackGuidePath();
        return active !== null && pathsEqual(active, containerPath());
    });

    const trackList = createMemo(() => {
        const count = Math.max(1, Math.min(32, Math.round(props.tracks)));
        return Array.from({ length: count }, (_, idx) => idx + 1);
    });

    return (
        <div
            aria-hidden="true"
            class={trackGuideOverlayStyles}
            style={{
                "grid-template-columns": `repeat(${trackList().length}, minmax(0, 1fr))`,
                gap: props.gap ?? "0.75rem",
                opacity: visible() ? 1 : 0,
            }}
        >
            <For each={trackList()} keyed={false}>
                {(num) => (
                    <div class={trackGuideColumnStyles}>
                        <span class={trackGuideLabelStyles}>{num()}</span>
                    </div>
                )}
            </For>
        </div>
    );
}

const shellStyles = cva({
    base: {
        position: "relative",
        borderRadius: "medium",
        transition:
            "outline-color 180ms cubic-bezier(0.2, 0, 0, 1), box-shadow 180ms cubic-bezier(0.2, 0, 0, 1), opacity 150ms ease",
        "& > [data-preview-controls], & > [data-preview-resize]": {
            opacity: 0,
            pointerEvents: "none",
            transition:
                "opacity 150ms cubic-bezier(0.2, 0, 0, 1), transform 150ms cubic-bezier(0.2, 0, 0, 1)",
        },
        "& > [data-preview-controls]": {
            transform: "scale(0.92)",
        },
        "&:hover:not(:has([data-preview-node]:hover)) > [data-preview-controls], &:has(:focus-visible):not(:has([data-preview-node]:focus-within)) > [data-preview-controls], &[data-preview-active='true'] > [data-preview-controls]":
            {
                opacity: 1,
                pointerEvents: "auto",
                transform: "scale(1)",
            },
        "&:hover:not(:has([data-preview-node]:hover)) > [data-preview-resize], &[data-preview-active='true'] > [data-preview-resize], &[data-preview-resizing='true'] > [data-preview-resize]":
            {
                opacity: 1,
                pointerEvents: "auto",
            },
        "@media (prefers-reduced-motion: reduce)": {
            transitionDuration: "0ms",
            "& > [data-preview-controls], & > [data-preview-resize]": {
                transitionDuration: "0ms",
            },
        },
    },
    variants: {
        state: {
            idle: {
                outlineWidth: "2px",
                outlineStyle: "solid",
                outlineColor: "transparent",
                outlineOffset: "4px",
            },
            active: {
                outlineWidth: "2px",
                outlineStyle: "solid",
                outlineColor: "primary",
                outlineOffset: "4px",
                boxShadow:
                    "0 0 0 5px color-mix(in srgb, currentColor 10%, transparent)",
            },
            dropTarget: {
                outlineWidth: "2px",
                outlineStyle: "dashed",
                outlineColor: "primary",
                outlineOffset: "4px",
                boxShadow:
                    "0 0 0 5px color-mix(in srgb, currentColor 14%, transparent)",
            },
            dragging: {
                opacity: 0.45,
                outlineWidth: "2px",
                outlineStyle: "dashed",
                outlineColor: "outline",
                outlineOffset: "4px",
            },
        },
        notice: {
            none: {},
            error: {
                outlineWidth: "2px",
                outlineStyle: "solid",
                outlineColor: "error",
                outlineOffset: "4px",
                boxShadow:
                    "0 0 0 5px color-mix(in srgb, var(--colors-error) 14%, transparent)",
            },
            warning: {
                outlineWidth: "2px",
                outlineStyle: "solid",
                outlineColor: "warning",
                outlineOffset: "4px",
                boxShadow:
                    "0 0 0 5px color-mix(in srgb, var(--colors-warning) 14%, transparent)",
            },
        },
    },
});

const floatingControlsStyles = css({
    position: "absolute",
    top: "-0.6rem",
    insetInlineEnd: "-0.35rem",
    zIndex: 4,
    display: "inline-flex",
    alignItems: "center",
    gap: "0.1rem",
    padding: "0.1rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHighest",
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.16)",
});

const dragGripStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1.5rem",
    height: "1.5rem",
    borderRadius: "full",
    color: "onSurfaceVariant",
    cursor: "grab",
    userSelect: "none",
    _hover: {
        backgroundColor: "surfaceContainerHigh",
        color: "onSurface",
    },
    _active: {
        cursor: "grabbing",
    },
});

const resizeHandleStyles = css({
    position: "absolute",
    top: "50%",
    insetInlineEnd: "-0.45rem",
    transform: "translateY(-50%)",
    zIndex: 4,
    width: "0.5rem",
    height: "2rem",
    borderRadius: "full",
    backgroundColor: "primary",
    borderWidth: "2px",
    borderStyle: "solid",
    borderColor: "surface",
    boxShadow: "0 1px 4px rgba(0, 0, 0, 0.22)",
    cursor: "ew-resize",
    touchAction: "none",
    _hover: {
        width: "0.6rem",
    },
});

const resizeBadgeStyles = css({
    position: "absolute",
    top: "-1.6rem",
    insetInlineEnd: "0",
    zIndex: 5,
    padding: "0.1rem 0.45rem",
    borderRadius: "full",
    backgroundColor: "primary",
    color: "onPrimary",
    textStyle: "labelSmall",
    pointerEvents: "none",
    whiteSpace: "nowrap",
});

export function usePreviewSnapshot(): () => void {
    const link = useContext(PreviewLinkContext);
    return () => link?.snapshotRects();
}

export function useSuppressPreviewTransition(): () => void {
    const link = useContext(PreviewLinkContext);
    return () => link?.suppressNextTransition();
}

const rowBreakStyles = css({
    gridColumn: "1 / -1",
    height: "0",
    overflow: "hidden",
    pointerEvents: "none",
});

const conditionalBadgeStyles = css({
    position: "absolute",
    top: "-0.65rem",
    insetInlineStart: "0.35rem",
    zIndex: 4,
    display: "inline-flex",
    alignItems: "center",
    gap: "0.2rem",
    padding: "0.08rem 0.4rem",
    borderRadius: "full",
    backgroundColor: "secondaryContainer",
    color: "onSecondaryContainer",
    textStyle: "labelSmall",
    fontSize: "0.68rem",
    pointerEvents: "none",
    boxShadow: "0 1px 3px rgba(0, 0, 0, 0.12)",
});

const editShellCursorStyles = css({
    cursor: "grab",
    _active: {
        cursor: "grabbing",
    },
});

const inertLeafStyles = css({
    pointerEvents: "none",
    userSelect: "none",
});

const dropIndicatorStyles = cva({
    base: {
        position: "absolute",
        zIndex: 6,
        backgroundColor: "primary",
        borderRadius: "full",
        pointerEvents: "none",
        boxShadow:
            "0 0 0 2px color-mix(in srgb, currentColor 18%, transparent)",
    },
    variants: {
        edge: {
            top: {
                top: "-0.35rem",
                insetInlineStart: "0",
                insetInlineEnd: "0",
                height: "3px",
            },
            bottom: {
                bottom: "-0.35rem",
                insetInlineStart: "0",
                insetInlineEnd: "0",
                height: "3px",
            },
            start: {
                top: "0",
                bottom: "0",
                insetInlineStart: "-0.45rem",
                width: "3px",
            },
            end: {
                top: "0",
                bottom: "0",
                insetInlineEnd: "-0.45rem",
                width: "3px",
            },
        },
    },
});

const swapOverlayStyles = cva({
    base: {
        position: "absolute",
        inset: "0",
        zIndex: 6,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: "medium",
        backgroundColor:
            "color-mix(in srgb, var(--colors-primary) 12%, transparent)",
        pointerEvents: "none",
        transition: "opacity 140ms ease",
    },
    variants: {
        visible: {
            true: { opacity: 1 },
            false: { opacity: 0 },
        },
    },
});

const swapBadgeStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.3rem",
    padding: "0.2rem 0.6rem",
    borderRadius: "full",
    backgroundColor: "primary",
    color: "onPrimary",
    textStyle: "labelSmall",
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.2)",
});

const canvasDropZoneStyles = cva({
    base: {
        position: "relative",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.4rem",
        borderRadius: "medium",
        borderWidth: "1.5px",
        borderStyle: "dashed",
        transition:
            "border-color 150ms ease, background-color 150ms ease, min-height 150ms ease, padding 150ms ease, opacity 150ms ease",
        color: "onSurfaceVariant",
        textStyle: "labelMedium",
    },
    variants: {
        placement: {
            full: {
                gridColumn: "1 / -1",
            },
            inline: {
                alignSelf: "stretch",
            },
        },
        state: {
            idle: {
                minHeight: "2rem",
                padding: "0.35rem 0.75rem",
                borderColor: "outlineVariant",
                backgroundColor: "transparent",
                opacity: 0.65,
            },
            empty: {
                minHeight: "5.5rem",
                padding: "1.25rem",
                borderColor: "outlineVariant",
                backgroundColor: "surfaceContainerLowest",
                opacity: 1,
            },
            dragging: {
                minHeight: "2.75rem",
                padding: "0.55rem 0.75rem",
                borderColor: "primary",
                backgroundColor:
                    "color-mix(in srgb, var(--colors-primary) 6%, transparent)",
                opacity: 1,
            },
            over: {
                minHeight: "3.25rem",
                padding: "0.75rem",
                borderColor: "primary",
                backgroundColor:
                    "color-mix(in srgb, var(--colors-primary) 14%, transparent)",
                color: "primary",
                opacity: 1,
            },
            disabled: {
                minHeight: "2.75rem",
                padding: "0.55rem 0.75rem",
                borderColor: "outlineVariant",
                backgroundColor: "surfaceContainerLowest",
                color: "onSurfaceVariant",
                opacity: 0.55,
                cursor: "not-allowed",
            },
        },
        interactive: {
            true: {
                cursor: "pointer",
                "&:hover": {
                    borderColor: "primary",
                    color: "primary",
                    backgroundColor:
                        "color-mix(in srgb, var(--colors-primary) 6%, transparent)",
                },
                "&:focus-visible": {
                    outline: "2px solid var(--colors-primary)",
                    outlineOffset: "2px",
                },
            },
        },
    },
    defaultVariants: {
        placement: "full",
    },
});

function isDescendantPath(
    candidate: readonly string[],
    ancestor: readonly string[],
): boolean {
    if (candidate.length < ancestor.length) return false;
    for (let i = 0; i < ancestor.length; i += 1) {
        if (candidate[i] !== ancestor[i]) return false;
    }
    return true;
}

function readDragPayload(
    link: PreviewLinkValue | null,
    dt: DataTransfer | null,
): PreviewDragState | null {
    const active = link?.dragging();
    if (active) return active;
    if (!dt) return null;
    const raw = dt.getData(PALETTE_DRAG_MIME);
    if (raw) {
        return { kind: "palette", addKind: raw as BuilderAddKind };
    }
    return null;
}

export interface CanvasDropZoneProps {
    readonly parentPath?: readonly string[];
    readonly label?: string;
    readonly empty?: boolean;
    readonly nodes?: readonly {
        readonly id: string;
        readonly layout?: LayoutHints;
    }[];
    readonly tracks?: number;
    readonly columns?: ContainerColumns;
    readonly defaultSpan?: number;
}

const dropZoneContentStyles = css({
    position: "relative",
    zIndex: 1,
    display: "inline-flex",
    alignItems: "center",
    gap: "0.4rem",
    pointerEvents: "none",
});

const dropZoneSplitDividerStyles = css({
    position: "absolute",
    top: "0.25rem",
    bottom: "0.25rem",
    width: "0",
    borderInlineStartWidth: "1px",
    borderInlineStartStyle: "dashed",
    borderInlineStartColor: "outlineVariant",
    pointerEvents: "none",
});

const dropZoneDefaultHighlightStyles = css({
    position: "absolute",
    top: "0",
    bottom: "0",
    insetInlineStart: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.35rem",
    paddingInline: "0.5rem",
    borderInlineEndWidth: "1.5px",
    borderInlineEndStyle: "dashed",
    borderInlineEndColor: "primary",
    backgroundColor:
        "color-mix(in srgb, var(--colors-primary) 14%, transparent)",
    color: "primary",
    pointerEvents: "none",
    whiteSpace: "nowrap",
    overflow: "hidden",
});

const dropZoneFillHintStyles = css({
    position: "absolute",
    top: "0",
    bottom: "0",
    insetInlineEnd: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    paddingInline: "0.5rem",
    color: "onSurfaceVariant",
    fontSize: "0.75rem",
    opacity: 0.85,
    pointerEvents: "none",
    whiteSpace: "nowrap",
    overflow: "hidden",
});

interface SplitSpanConfig {
    readonly defaultSpan: number;
    readonly remainingTracks: number;
    readonly gridColumns: number;
}

function DropZoneSlot(props: {
    readonly zoneId: string;
    readonly placement: "full" | "inline";
    readonly style?: Record<string, string | number>;
    readonly empty?: boolean;
    readonly label: string;
    readonly hoverLabel: string;
    readonly disabledReason?: string;
    readonly defaultDisabledReason?: string;
    readonly splitSpan?: SplitSpanConfig;
    readonly isDraggingAny: () => boolean;
    readonly canAccept: (payload: PreviewDragState | null) => boolean;
    readonly link: PreviewLinkValue | null;
    readonly targetParentPath: () => readonly string[];
    readonly dropOptions?: ContainerDropOptions;
    readonly onEmptyClick?: () => void;
}): SolidElement {
    const [hoverMode, setHoverMode] = createSignal<"default" | "fill" | null>(
        null,
    );

    const isDisabled = () => Boolean(props.disabledReason);
    const isDefaultDisabled = () =>
        isDisabled() || Boolean(props.defaultDisabledReason);
    const isClickable = () =>
        Boolean(
            props.empty &&
            props.onEmptyClick &&
            !props.isDraggingAny() &&
            !isDisabled(),
        );

    const resolveHoverMode = (
        e: DragEvent & { currentTarget: HTMLDivElement },
    ): "default" | "fill" => {
        const split = props.splitSpan;
        if (
            isDisabled() ||
            !split ||
            split.remainingTracks <= split.defaultSpan
        ) {
            return "default";
        }
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.width <= 0) return "default";
        const ratio = (e.clientX - rect.left) / rect.width;
        return ratio > split.defaultSpan / split.remainingTracks
            ? "fill"
            : "default";
    };

    const defaultPct = createMemo(() => {
        if (isDisabled()) return null;
        const split = props.splitSpan;
        if (!split || split.remainingTracks <= split.defaultSpan) return null;
        return (split.defaultSpan / split.remainingTracks) * 100;
    });

    const visualState = createMemo(() => {
        if (isDisabled()) return "disabled" as const;
        const mode = hoverMode();
        if (mode === "default" && isDefaultDisabled()) {
            return "disabled" as const;
        }
        if (mode === "fill" || (mode === "default" && defaultPct() === null)) {
            return "over" as const;
        }
        if (props.isDraggingAny()) return "dragging" as const;
        if (props.empty) return "empty" as const;
        return "idle" as const;
    });

    return (
        <div
            data-canvas-dropzone={props.zoneId}
            data-canvas-drop-parent={props.targetParentPath().join("/")}
            data-canvas-drop-options={
                props.dropOptions
                    ? JSON.stringify(props.dropOptions)
                    : undefined
            }
            aria-disabled={isDisabled() ? "true" : undefined}
            role={isClickable() ? "button" : undefined}
            tabindex={isClickable() ? 0 : undefined}
            class={canvasDropZoneStyles({
                placement: props.placement,
                state: visualState(),
                interactive: isClickable() ? true : undefined,
            })}
            style={props.style}
            onClick={(e) => {
                if (!isClickable()) return;
                e.stopPropagation();
                props.onEmptyClick?.();
            }}
            onKeyDown={(e) => {
                if (!isClickable()) return;
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    props.onEmptyClick?.();
                }
            }}
            onDragOver={(e) => {
                if (isDisabled()) {
                    e.stopPropagation();
                    if (e.dataTransfer) {
                        e.dataTransfer.dropEffect = "none";
                    }
                    return;
                }
                const payload = readDragPayload(props.link, e.dataTransfer);
                if (!props.canAccept(payload)) return;
                const nextMode = resolveHoverMode(e);
                if (nextMode === "default" && isDefaultDisabled()) {
                    e.stopPropagation();
                    if (e.dataTransfer) {
                        e.dataTransfer.dropEffect = "none";
                    }
                    if (hoverMode() !== nextMode) setHoverMode(nextMode);
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
                if (e.dataTransfer) {
                    e.dataTransfer.dropEffect =
                        payload?.kind === "palette" ? "copy" : "move";
                }
                if (hoverMode() !== nextMode) setHoverMode(nextMode);
            }}
            onDragLeave={() => setHoverMode(null)}
            onDrop={(e) => {
                if (isDisabled()) {
                    e.stopPropagation();
                    return;
                }
                const payload = readDragPayload(props.link, e.dataTransfer);
                const mode = resolveHoverMode(e);
                if (mode === "default" && isDefaultDisabled()) {
                    setHoverMode(null);
                    e.stopPropagation();
                    return;
                }
                setHoverMode(null);
                props.link?.setDragging(null);
                if (!payload || !props.canAccept(payload)) return;
                e.preventDefault();
                e.stopPropagation();
                const split = props.splitSpan;
                const activeBp = props.link?.activeBreakpoint();
                const finalOptions: ContainerDropOptions | undefined =
                    mode === "fill" && split
                        ? {
                              ...props.dropOptions,
                              span: split.remainingTracks,
                              ...(activeBp !== undefined
                                  ? { breakpoint: activeBp }
                                  : {}),
                          }
                        : props.dropOptions;
                props.link?.onDropOnContainer?.(
                    props.targetParentPath(),
                    payload,
                    finalOptions,
                );
            }}
        >
            <Show
                when={
                    defaultPct() !== null &&
                    hoverMode() === "default" &&
                    !isDefaultDisabled()
                }
                fallback={
                    <>
                        <Show
                            when={defaultPct() !== null && hoverMode() === null}
                        >
                            <span
                                aria-hidden="true"
                                class={dropZoneSplitDividerStyles}
                                style={{
                                    "inset-inline-start": `${defaultPct()}%`,
                                }}
                            />
                        </Show>
                        <span class={dropZoneContentStyles}>
                            <Show
                                when={
                                    !isDisabled() &&
                                    !(
                                        hoverMode() === "default" &&
                                        isDefaultDisabled()
                                    )
                                }
                            >
                                <LucideIcon icon={Plus} size={15} />
                            </Show>
                            <span>
                                {props.disabledReason
                                    ? props.disabledReason
                                    : hoverMode() === "default" &&
                                        props.defaultDisabledReason
                                      ? props.defaultDisabledReason
                                      : hoverMode() === "fill" &&
                                          props.splitSpan
                                        ? `Fill row (${props.splitSpan.remainingTracks}/${props.splitSpan.gridColumns})`
                                        : hoverMode() !== null
                                          ? props.hoverLabel
                                          : props.defaultDisabledReason &&
                                              props.splitSpan
                                            ? `Fill row (${props.splitSpan.remainingTracks}/${props.splitSpan.gridColumns})`
                                            : props.label}
                            </span>
                        </span>
                    </>
                }
            >
                <div
                    class={dropZoneDefaultHighlightStyles}
                    style={{ width: `${defaultPct()}%` }}
                >
                    <LucideIcon icon={Plus} size={15} />
                    <span>Default span</span>
                </div>
                <div
                    class={dropZoneFillHintStyles}
                    style={{ "inset-inline-start": `${defaultPct()}%` }}
                >
                    <span>→ Fill row</span>
                </div>
            </Show>
        </div>
    );
}

export function CanvasDropZone(props: CanvasDropZoneProps): SolidElement {
    const link = useContext(PreviewLinkContext);
    const contextParentPath = useContext(PreviewNodePathContext);
    const targetParentPath = createMemo(
        () => props.parentPath ?? contextParentPath(),
    );

    const isEditMode = createMemo(() => link?.mode() === "edit");
    const isDraggingAny = createMemo(() => link?.dragging() !== null);

    const canAccept = (payload: PreviewDragState | null): boolean => {
        if (!payload) return false;
        if (payload.kind === "palette") return true;
        const draggedPath = [...payload.parentPath, payload.nodeId];
        return !isDescendantPath(targetParentPath(), draggedPath);
    };

    const dropGeometry = createMemo(() =>
        computeContainerDropGeometry(props.nodes ?? [], {
            tracks: props.tracks,
            columns: props.columns,
            defaultSpan: props.defaultSpan,
            breakpoint: link?.activeBreakpoint() ?? "sm",
        }),
    );

    const trailingSpaces = createMemo(() =>
        props.empty ? [] : dropGeometry().trailingSpaces,
    );

    const hasLastRowTrailingSpace = createMemo(() =>
        trailingSpaces().some((s) => s.isLastRow),
    );
    const maxOrder = createMemo(() => dropGeometry().maxOrder);
    const fullRowSplitSpan = createMemo<SplitSpanConfig | undefined>(() => {
        if (!isDraggingAny()) return undefined;
        const geo = dropGeometry();
        if (geo.gridColumns <= geo.defaultSpan) return undefined;
        return {
            defaultSpan: geo.defaultSpan,
            remainingTracks: geo.gridColumns,
            gridColumns: geo.gridColumns,
        };
    });
    const draggedSameContainerNodeId = createMemo<string | null>(() => {
        const d = link?.dragging();
        if (!d || d.kind !== "node") return null;
        return pathsEqual(d.parentPath, targetParentPath()) ? d.nodeId : null;
    });
    const draggedSameContainerSpan = createMemo<number | null>(() => {
        const draggedId = draggedSameContainerNodeId();
        if (!draggedId) return null;
        return dropGeometry().itemSpans.get(draggedId) ?? null;
    });

    const bottomDisableState = createMemo<{
        readonly full?: string;
        readonly defaultOnly?: string;
    }>(() => {
        const draggedId = draggedSameContainerNodeId();
        if (!draggedId) return {};
        const geo = dropGeometry();
        if (draggedId !== geo.lastNodeId) return {};
        const canFillRow =
            fullRowSplitSpan() !== undefined &&
            (draggedSameContainerSpan() ?? geo.defaultSpan) < geo.gridColumns;
        if (hasLastRowTrailingSpace()) {
            if (geo.lastRowItemCount !== 1) return {};
            return canFillRow
                ? { defaultOnly: "Already on its own row" }
                : { full: "Already on its own row" };
        }
        return canFillRow
            ? { defaultOnly: "Already at the end" }
            : { full: "Already at the end" };
    });

    const zoneKey = createMemo(() => targetParentPath().join("/") || "root");

    return (
        <Show when={isEditMode() && (props.empty || isDraggingAny())}>
            {(_shown) => (
                <>
                    <For each={trailingSpaces()} keyed={(s) => s.row}>
                        {(space) => {
                            const effectiveSpan = () =>
                                draggedSameContainerSpan() ??
                                space().defaultSpan;
                            const needsAutoSpan = () =>
                                space().remainingTracks < effectiveSpan();
                            const autoSpan = () =>
                                Math.min(
                                    space().defaultSpan,
                                    space().remainingTracks,
                                );
                            const disabledReason = () =>
                                draggedSameContainerNodeId() ===
                                space().afterNodeId
                                    ? "Already at end of this row"
                                    : undefined;
                            const activeBp = () => link?.activeBreakpoint();
                            return (
                                <DropZoneSlot
                                    zoneId={`${zoneKey()}:row-${space().row}`}
                                    placement="inline"
                                    style={{
                                        "grid-row": space().cssRow,
                                        "grid-column": `${space().startCol} / -1`,
                                    }}
                                    label={
                                        needsAutoSpan()
                                            ? `Fill remaining (${autoSpan()}/${space().gridColumns})`
                                            : "Drop on this row"
                                    }
                                    hoverLabel={
                                        needsAutoSpan()
                                            ? `Release to fit (${autoSpan()}/${space().gridColumns})`
                                            : "Release to drop on this row"
                                    }
                                    disabledReason={disabledReason()}
                                    splitSpan={
                                        space().remainingTracks >
                                        space().defaultSpan
                                            ? {
                                                  defaultSpan:
                                                      space().defaultSpan,
                                                  remainingTracks:
                                                      space().remainingTracks,
                                                  gridColumns:
                                                      space().gridColumns,
                                              }
                                            : undefined
                                    }
                                    isDraggingAny={isDraggingAny}
                                    canAccept={canAccept}
                                    link={link}
                                    targetParentPath={targetParentPath}
                                    dropOptions={{
                                        ...(space().isLastRow
                                            ? {}
                                            : {
                                                  afterNodeId:
                                                      space().afterNodeId,
                                              }),
                                        newRow: false,
                                        ...(needsAutoSpan()
                                            ? {
                                                  span: autoSpan(),
                                              }
                                            : {
                                                  maxSpan:
                                                      space().remainingTracks,
                                              }),
                                        ...(activeBp() !== undefined
                                            ? { breakpoint: activeBp() }
                                            : {}),
                                    }}
                                />
                            );
                        }}
                    </For>
                    <DropZoneSlot
                        zoneId={
                            hasLastRowTrailingSpace()
                                ? `${zoneKey()}:next-row`
                                : zoneKey()
                        }
                        placement="full"
                        empty={props.empty}
                        style={
                            maxOrder() > 0
                                ? { order: maxOrder() + 1 }
                                : undefined
                        }
                        label={
                            hasLastRowTrailingSpace()
                                ? "Drop on next row"
                                : (props.label ?? "Drop component here")
                        }
                        hoverLabel={
                            hasLastRowTrailingSpace()
                                ? "Release to start a new row"
                                : "Release to drop here"
                        }
                        disabledReason={bottomDisableState().full}
                        defaultDisabledReason={bottomDisableState().defaultOnly}
                        splitSpan={fullRowSplitSpan()}
                        isDraggingAny={isDraggingAny}
                        canAccept={canAccept}
                        link={link}
                        targetParentPath={targetParentPath}
                        dropOptions={
                            hasLastRowTrailingSpace()
                                ? { newRow: true }
                                : undefined
                        }
                        onEmptyClick={
                            link?.onRequestAdd
                                ? () => link.onRequestAdd?.(targetParentPath())
                                : undefined
                        }
                    />
                </>
            )}
        </Show>
    );
}

export interface PreviewNodeShellProps {
    readonly nodeId: string;
    readonly class?: string;
    readonly style?: Record<string, string | number>;
    readonly newRow?: boolean;
    readonly isContainer?: boolean;
    readonly children: SolidElement;
}

export function PreviewNodeShell(props: PreviewNodeShellProps): SolidElement {
    const link = useContext(PreviewLinkContext);
    const containerTracks = useContext(ContainerTracksContext);
    const parentPath = useContext(PreviewNodePathContext);
    const schemaPath = createMemo(() => [...parentPath(), props.nodeId]);
    const isEditMode = createMemo(() => link?.mode() === "edit");
    const isActive = createMemo(() =>
        link ? pathsEqual(link.activePath(), schemaPath()) : false,
    );
    const isConditional = createMemo(
        () =>
            isEditMode() &&
            Boolean(link?.conditionalPaths().has(schemaPath().join("/"))),
    );
    const [dropEdge, setDropEdge] = createSignal<{
        readonly logical: NodeDropEdge;
        readonly visual: "top" | "bottom" | "start" | "end" | "center";
    } | null>(null);
    const [liveSpan, setLiveSpan] = createSignal<number | null>(null);
    const [controlsEngaged, setControlsEngaged] = createSignal(false);
    let shellEl: HTMLDivElement | undefined;
    let unregisterShell: (() => void) | undefined;
    let cancelActiveResize: (() => void) | undefined;

    onCleanup(() => {
        cancelActiveResize?.();
        cancelActiveResize = undefined;
        unregisterShell?.();
        unregisterShell = undefined;
    });

    const isDraggingSelf = createMemo(() => {
        const d = link?.dragging();
        return Boolean(
            d &&
            d.kind === "node" &&
            d.nodeId === props.nodeId &&
            pathsEqual(d.parentPath, parentPath()),
        );
    });

    const canAcceptDrop = (payload: PreviewDragState | null): boolean => {
        if (!payload || !isEditMode()) return false;
        if (payload.kind === "palette") return true;
        if (
            payload.nodeId === props.nodeId &&
            pathsEqual(payload.parentPath, parentPath())
        ) {
            return false;
        }
        const draggedPath = [...payload.parentPath, payload.nodeId];
        return !isDescendantPath(schemaPath(), draggedPath);
    };

    const computeDropEdge = (
        e: DragEvent,
        payload: PreviewDragState | null,
    ): {
        readonly logical: NodeDropEdge;
        readonly visual: "top" | "bottom" | "start" | "end" | "center";
    } => {
        if (!shellEl) return { logical: "after", visual: "bottom" };
        const rect = shellEl.getBoundingClientRect();
        const parentRect = shellEl.parentElement?.getBoundingClientRect();
        const isInlineColumn =
            parentRect !== undefined &&
            parentRect.width > 0 &&
            rect.width < parentRect.width * 0.78;
        const canSwap = payload?.kind === "node";
        if (isInlineColumn) {
            const ratio =
                rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
            if (canSwap && ratio >= 0.25 && ratio <= 0.75) {
                return { logical: "swap", visual: "center" };
            }
            return ratio < 0.5
                ? { logical: "before", visual: "start" }
                : { logical: "after", visual: "end" };
        }
        const ratio =
            rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
        if (canSwap && ratio >= 0.25 && ratio <= 0.75) {
            return { logical: "swap", visual: "center" };
        }
        return ratio < 0.5
            ? { logical: "before", visual: "top" }
            : { logical: "after", visual: "bottom" };
    };

    const visualState = createMemo(() => {
        if (!isEditMode()) return "idle" as const;
        if (isDraggingSelf()) return "dragging" as const;
        if (dropEdge() !== null) return "dropTarget" as const;
        if (isActive() || liveSpan() !== null) return "active" as const;
        return "idle" as const;
    });

    const noticeState = createMemo<"none" | "error" | "warning">(() => {
        if (isDraggingSelf() || dropEdge() !== null) return "none";
        const sev = link
            ?.nodeNotices()
            .get(schemaPath().join("/"))?.highestSeverity;
        if (sev === "error") return "error";
        if (sev === "warning") return "warning";
        return "none";
    });

    const mergedStyle = createMemo<Record<string, string | number>>(() => {
        const base = props.style ?? {};
        const span = liveSpan();
        if (span === null) return base;
        return {
            ...base,
            "--fg-span-xs": String(span),
            "--fg-span-sm": String(span),
            "--fg-span-md": String(span),
            "--fg-span-lg": String(span),
            "--fg-span-xl": String(span),
        };
    });

    const beginNodeDrag = (e: DragEvent) => {
        if (!link) return;
        e.stopPropagation();
        link.setDragging({
            kind: "node",
            parentPath: parentPath(),
            nodeId: props.nodeId,
        });
        if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", props.nodeId);
            if (shellEl) {
                const rect = shellEl.getBoundingClientRect();
                const offsetX = Math.max(
                    0,
                    Math.min(
                        Math.round(rect.width),
                        Math.round(e.clientX - rect.left),
                    ),
                );
                const offsetY = Math.max(
                    0,
                    Math.min(
                        Math.round(rect.height),
                        Math.round(e.clientY - rect.top),
                    ),
                );
                e.dataTransfer.setDragImage(shellEl, offsetX, offsetY);
            }
        }
    };

    const endNodeDrag = () => {
        link?.setDragging(null);
        setDropEdge(null);
    };

    const startResize = (e: PointerEvent) => {
        if (!shellEl || !link?.onResizeNode) return;
        const gridEl = shellEl.parentElement;
        if (!gridEl) return;
        e.preventDefault();
        e.stopPropagation();

        const handle = e.currentTarget as HTMLElement;
        handle.setPointerCapture(e.pointerId);
        const gridRect = gridEl.getBoundingClientRect();
        const itemRect = shellEl.getBoundingClientRect();
        const startLeft = itemRect.left;
        const gridWidth = Math.max(1, gridRect.width);

        const tracks = containerTracks();

        const computeSpan = (clientX: number): number =>
            computeSpanFromPointer({
                clientX,
                itemLeft: startLeft,
                gridWidth,
                tracks,
            });

        cancelActiveResize?.();
        let latestSpan = computeSpan(e.clientX);
        setLiveSpan(latestSpan);
        const activeOwner = [...parentPath()];
        link.setResizingContainer(activeOwner);

        const onMove = (moveEvent: PointerEvent) => {
            const nextSpan = computeSpan(moveEvent.clientX);
            if (nextSpan !== latestSpan) {
                link.animateLayoutChange();
                latestSpan = nextSpan;
                setLiveSpan(nextSpan);
            }
        };

        let finished = false;
        const finish = (commit: boolean) => {
            if (finished) return;
            finished = true;
            if (cancelActiveResize === onCancel) {
                cancelActiveResize = undefined;
            }
            handle.removeEventListener("pointermove", onMove);
            handle.removeEventListener("pointerup", onUp);
            handle.removeEventListener("pointercancel", onCancel);
            handle.removeEventListener("lostpointercapture", onCancel);
            setLiveSpan(null);
            link.clearResizingContainer(activeOwner);
            if (commit) {
                link.onResizeNode?.(schemaPath(), latestSpan);
            }
        };

        const onUp = () => finish(true);
        const onCancel = () => finish(false);
        cancelActiveResize = onCancel;

        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
        handle.addEventListener("pointercancel", onCancel);
        handle.addEventListener("lostpointercapture", onCancel);
    };

    const rowBreakStyle = createMemo<
        Record<string, string | number> | undefined
    >(() => {
        const order = props.style?.["order"];
        return order !== undefined ? { order } : undefined;
    });

    return (
        <>
            <Show when={props.newRow}>
                <div
                    class={rowBreakStyles}
                    style={rowBreakStyle()}
                    aria-hidden="true"
                    data-fg-row-break=""
                />
            </Show>
            <div
                ref={(el) => {
                    shellEl = el;
                    unregisterShell?.();
                    const key = untrack(schemaPath).join("/");
                    unregisterShell = link?.registerShell(key, el);
                }}
                draggable={
                    isEditMode() && liveSpan() === null ? "true" : "false"
                }
                data-preview-node={props.nodeId}
                data-preview-path={schemaPath().join("/")}
                data-preview-active={
                    isEditMode() && isActive() ? "true" : undefined
                }
                data-preview-resizing={liveSpan() !== null ? "true" : undefined}
                class={cx(
                    shellStyles({
                        state: visualState(),
                        notice: noticeState(),
                    }),
                    isEditMode() ? editShellCursorStyles : undefined,
                    props.class,
                )}
                style={mergedStyle()}
                onPointerEnter={() => {
                    if (isEditMode()) setControlsEngaged(true);
                }}
                onFocusIn={() => {
                    if (isEditMode()) setControlsEngaged(true);
                }}
                onClick={(e) => {
                    if (!isEditMode() || !link) return;
                    e.stopPropagation();
                    link.onEditNode(schemaPath());
                }}
                onDragStart={(e) => {
                    if (!isEditMode()) return;
                    beginNodeDrag(e);
                }}
                onDragEnd={endNodeDrag}
                onDragOver={(e) => {
                    const payload = readDragPayload(link, e.dataTransfer);
                    if (!canAcceptDrop(payload)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer) {
                        e.dataTransfer.dropEffect =
                            payload?.kind === "palette" ? "copy" : "move";
                    }
                    setDropEdge(computeDropEdge(e, payload));
                }}
                onDragLeave={(e) => {
                    if (
                        shellEl &&
                        e.relatedTarget instanceof Node &&
                        shellEl.contains(e.relatedTarget)
                    ) {
                        return;
                    }
                    setDropEdge(null);
                }}
                onDrop={(e) => {
                    const payload = readDragPayload(link, e.dataTransfer);
                    const edge = dropEdge()?.logical ?? "after";
                    setDropEdge(null);
                    link?.setDragging(null);
                    if (!payload || !canAcceptDrop(payload)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (link?.onDropOnNode) {
                        link.onDropOnNode(
                            parentPath(),
                            props.nodeId,
                            edge,
                            payload,
                        );
                    } else if (
                        payload.kind === "node" &&
                        pathsEqual(payload.parentPath, parentPath())
                    ) {
                        link?.onReorderNode?.(
                            payload.parentPath,
                            payload.nodeId,
                            props.nodeId,
                        );
                    }
                }}
            >
                <Show
                    when={isEditMode() && !props.isContainer}
                    fallback={props.children}
                >
                    {(_inert) => (
                        <div class={inertLeafStyles} inert={true}>
                            {props.children}
                        </div>
                    )}
                </Show>
                <Show
                    when={
                        dropEdge() && dropEdge()!.visual !== "center"
                            ? (dropEdge()!.visual as
                                  | "top"
                                  | "bottom"
                                  | "start"
                                  | "end")
                            : null
                    }
                >
                    {(edge) => (
                        <div
                            class={dropIndicatorStyles({ edge: edge() })}
                            aria-hidden="true"
                        />
                    )}
                </Show>
                <Show when={isEditMode() && link?.dragging()?.kind === "node"}>
                    <div
                        class={swapOverlayStyles({
                            visible: dropEdge()?.visual === "center",
                        })}
                        aria-hidden="true"
                    >
                        <span class={swapBadgeStyles}>
                            <LucideIcon icon={ArrowLeftRight} size={12} />
                            <span>Swap</span>
                        </span>
                    </div>
                </Show>
                <Show when={isConditional()}>
                    {(_cond) => (
                        <span
                            class={conditionalBadgeStyles}
                            title="Has a visibility condition (always shown in Edit mode)"
                        >
                            <LucideIcon icon={EyeOff} size={11} />
                            <span>Conditional</span>
                        </span>
                    )}
                </Show>
                <Show when={liveSpan() !== null}>
                    {(_resizing) => (
                        <span class={resizeBadgeStyles}>
                            {liveSpan()} / {containerTracks()}
                        </span>
                    )}
                </Show>
                <Show
                    when={
                        isEditMode() && (controlsEngaged() || isActive())
                            ? link
                            : null
                    }
                >
                    {(ctx) => {
                        const isCoarsePointer = useIsCoarsePointer();
                        const controlSize = () =>
                            isCoarsePointer() ? "small" : "xsmall";
                        const moveCaps = createMemo(
                            () =>
                                ctx().getNodeMoveCapabilities?.(
                                    schemaPath(),
                                ) ?? {
                                    canMoveUp: false,
                                    canMoveDown: false,
                                },
                        );
                        return (
                            <>
                                <Show when={!ctx().compact()}>
                                    <div
                                        class={floatingControlsStyles}
                                        data-preview-controls=""
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <Show
                                            when={
                                                isEditMode() &&
                                                !isCoarsePointer()
                                            }
                                        >
                                            {(_edit) => (
                                                <span
                                                    class={dragGripStyles}
                                                    draggable="true"
                                                    role="button"
                                                    tabindex={-1}
                                                    title={`Drag to move ${props.nodeId}`}
                                                    aria-label={`Drag ${props.nodeId} to move`}
                                                    onDragStart={beginNodeDrag}
                                                    onDragEnd={endNodeDrag}
                                                >
                                                    <LucideIcon
                                                        icon={GripVertical}
                                                        size={13}
                                                    />
                                                </span>
                                            )}
                                        </Show>
                                        <ActionTooltip
                                            text={
                                                isActive()
                                                    ? "Deselect node"
                                                    : `Inspect ${props.nodeId}`
                                            }
                                        >
                                            <IconButton
                                                type="button"
                                                size={controlSize()}
                                                variant={
                                                    isActive()
                                                        ? "filled"
                                                        : "tonal"
                                                }
                                                aria-label={
                                                    isActive()
                                                        ? `Deselect ${props.nodeId}`
                                                        : `Inspect ${props.nodeId}`
                                                }
                                                icon={
                                                    <LucideIcon
                                                        icon={
                                                            isActive()
                                                                ? X
                                                                : Pencil
                                                        }
                                                        size={13}
                                                    />
                                                }
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (isActive()) {
                                                        (
                                                            e.currentTarget as HTMLElement
                                                        ).blur();
                                                        ctx().onExitEdit?.();
                                                    } else {
                                                        ctx().onEditNode(
                                                            schemaPath(),
                                                        );
                                                    }
                                                }}
                                            />
                                        </ActionTooltip>
                                        <Show
                                            when={
                                                isEditMode() && ctx().onMoveNode
                                            }
                                        >
                                            {(_canMove) => (
                                                <>
                                                    <ActionTooltip
                                                        text={
                                                            moveCaps().canMoveUp
                                                                ? "Move up"
                                                                : "Already first"
                                                        }
                                                    >
                                                        <IconButton
                                                            type="button"
                                                            size={controlSize()}
                                                            variant="standard"
                                                            disabled={
                                                                !moveCaps()
                                                                    .canMoveUp
                                                            }
                                                            aria-label={`Move ${props.nodeId} up`}
                                                            icon={
                                                                <LucideIcon
                                                                    icon={
                                                                        ArrowUp
                                                                    }
                                                                    size={13}
                                                                />
                                                            }
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                ctx().onMoveNode?.(
                                                                    schemaPath(),
                                                                    "up",
                                                                );
                                                            }}
                                                        />
                                                    </ActionTooltip>
                                                    <ActionTooltip
                                                        text={
                                                            moveCaps()
                                                                .canMoveDown
                                                                ? "Move down"
                                                                : "Already last"
                                                        }
                                                    >
                                                        <IconButton
                                                            type="button"
                                                            size={controlSize()}
                                                            variant="standard"
                                                            disabled={
                                                                !moveCaps()
                                                                    .canMoveDown
                                                            }
                                                            aria-label={`Move ${props.nodeId} down`}
                                                            icon={
                                                                <LucideIcon
                                                                    icon={
                                                                        ArrowDown
                                                                    }
                                                                    size={13}
                                                                />
                                                            }
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                ctx().onMoveNode?.(
                                                                    schemaPath(),
                                                                    "down",
                                                                );
                                                            }}
                                                        />
                                                    </ActionTooltip>
                                                </>
                                            )}
                                        </Show>
                                        <Show
                                            when={
                                                isEditMode() &&
                                                ctx().onDuplicateNode
                                            }
                                        >
                                            {(_canDup) => (
                                                <ActionTooltip text="Duplicate">
                                                    <IconButton
                                                        type="button"
                                                        size={controlSize()}
                                                        variant="standard"
                                                        aria-label={`Duplicate ${props.nodeId}`}
                                                        icon={
                                                            <LucideIcon
                                                                icon={Copy}
                                                                size={13}
                                                            />
                                                        }
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            ctx().onDuplicateNode?.(
                                                                schemaPath(),
                                                            );
                                                        }}
                                                    />
                                                </ActionTooltip>
                                            )}
                                        </Show>
                                        <Show
                                            when={
                                                isEditMode() &&
                                                ctx().onDeleteNode
                                            }
                                        >
                                            {(_canDel) => (
                                                <ActionTooltip text="Delete">
                                                    <IconButton
                                                        type="button"
                                                        size={controlSize()}
                                                        variant="standard"
                                                        color="error"
                                                        aria-label={`Delete ${props.nodeId}`}
                                                        icon={
                                                            <LucideIcon
                                                                icon={Trash2}
                                                                size={13}
                                                            />
                                                        }
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            ctx().onDeleteNode?.(
                                                                schemaPath(),
                                                            );
                                                        }}
                                                    />
                                                </ActionTooltip>
                                            )}
                                        </Show>
                                    </div>
                                </Show>
                                <Show when={isEditMode()}>
                                    {(_editResize) => {
                                        onCleanup(() => cancelActiveResize?.());
                                        return (
                                            <div
                                                class={resizeHandleStyles}
                                                data-preview-resize=""
                                                role="separator"
                                                aria-orientation="vertical"
                                                aria-label={`Resize ${props.nodeId} width`}
                                                title={`Drag to resize column span (1–${containerTracks()})`}
                                                onPointerDown={startResize}
                                            />
                                        );
                                    }}
                                </Show>
                            </>
                        );
                    }}
                </Show>
            </div>
        </>
    );
}
