import { css, cva, cx } from "$css";
import { computeSpanFromPointer } from "@formgraph/layout-web";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { IconButton } from "@pureform/solid-web/icon-button";
import { GripVertical, Pencil, X } from "lucide";
import {
    createContext,
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    Show,
    untrack,
    useContext,
    type Element as SolidElement,
} from "solid-js";

import { ActionTooltip } from "./ActionTooltip";

export interface PreviewDragState {
    readonly parentPath: readonly string[];
    readonly nodeId: string;
}

export interface PreviewLinkValue {
    readonly activePath: () => readonly string[] | null;
    readonly dragging: () => PreviewDragState | null;
    readonly setDragging: (next: PreviewDragState | null) => void;
    readonly registerShell: (key: string, el: HTMLElement) => () => void;
    readonly snapshotRects: () => void;
    readonly onEditNode: (path: readonly string[]) => void;
    readonly onExitEdit?: () => void;
    readonly onReorderNode?: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onResizeNode?: (nodePath: readonly string[], span: number) => void;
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
    readonly activePath: () => readonly string[] | null;
    readonly onEditNode: (path: readonly string[]) => void;
    readonly onExitEdit?: () => void;
    readonly onReorderNode?: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onResizeNode?: (nodePath: readonly string[], span: number) => void;
    readonly children: SolidElement;
}): SolidElement {
    const [dragging, setDragging] = createSignal<PreviewDragState | null>(null);
    const elements = new Map<
        string,
        { readonly el: HTMLElement; readonly gen: number }
    >();
    const prevRects = new Map<string, DocRect>();
    const newlyMounted = new Set<string>();
    let armed = false;
    let suppressExitGhosts = false;
    let preservedScrollY: number | null = null;
    let generation = 0;
    let rafId = 0;

    const snapshotRects = () => {
        for (const [key, entry] of elements) {
            if (entry.el.isConnected) {
                prevRects.set(key, getDocRect(entry.el));
            }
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
            if (!entry.el.isConnected) continue;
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

        for (const [key, entry] of elements) {
            const el = entry.el;
            const nextRect = nextRects.get(key);
            if (!nextRect) continue;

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
        }

        // Prune keys no longer mounted
        for (const key of prevRects.keys()) {
            if (!elements.has(key)) {
                prevRects.delete(key);
            }
        }

        newlyMounted.clear();
        suppressExitGhosts = false;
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
            scheduleFlip();
        },
    );

    createEffect(
        () => props.engineKey,
        () => {
            generation += 1;
            if (armed) {
                suppressExitGhosts = true;
                scheduleFlip();
            }
        },
    );

    onCleanup(() => {
        if (rafId) cancelAnimationFrame(rafId);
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
            const rect = el.isConnected ? getDocRect(el) : prevRects.get(key);
            elements.delete(key);
            if (armed && !suppressExitGhosts && rect) {
                const parentPreview = el.parentElement?.closest(
                    "[data-preview-node]",
                );
                if (!parentPreview || parentPreview.isConnected) {
                    spawnExitGhost(el, rect);
                }
            }
            scheduleFlip();
        };
    };

    return (
        <PreviewLinkContext
            value={{
                activePath: () => props.activePath(),
                dragging,
                setDragging,
                registerShell,
                snapshotRects,
                onEditNode: (path) => props.onEditNode(path),
                onExitEdit: () => props.onExitEdit?.(),
                onReorderNode: (parentPath, fromId, toId) => {
                    snapshotRects();
                    if (typeof window !== "undefined") {
                        preservedScrollY = window.scrollY;
                    }
                    props.onReorderNode?.(parentPath, fromId, toId);
                },
                onResizeNode: (nodePath, span) => {
                    snapshotRects();
                    if (typeof window !== "undefined") {
                        preservedScrollY = window.scrollY;
                    }
                    props.onResizeNode?.(nodePath, span);
                },
            }}
        >
            {props.children}
        </PreviewLinkContext>
    );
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
        "&:hover:not(:has([data-preview-node]:hover)) > [data-preview-controls], &:focus-within:not(:has([data-preview-node]:focus-within)) > [data-preview-controls], &[data-preview-active='true'] > [data-preview-controls]":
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

const rowBreakStyles = css({
    gridColumn: "1 / -1",
    height: "0",
    overflow: "hidden",
    pointerEvents: "none",
});

export interface PreviewNodeShellProps {
    readonly nodeId: string;
    readonly class?: string;
    readonly style?: Record<string, string | number>;
    readonly newRow?: boolean;
    readonly children: SolidElement;
}

export function PreviewNodeShell(props: PreviewNodeShellProps): SolidElement {
    const link = useContext(PreviewLinkContext);
    const parentPath = useContext(PreviewNodePathContext);
    const schemaPath = createMemo(() => [...parentPath(), props.nodeId]);
    const isActive = createMemo(() =>
        link ? pathsEqual(link.activePath(), schemaPath()) : false,
    );
    const [isDropOver, setIsDropOver] = createSignal(false);
    const [liveSpan, setLiveSpan] = createSignal<number | null>(null);
    let shellEl: HTMLDivElement | undefined;
    let unregisterShell: (() => void) | undefined;

    onCleanup(() => {
        unregisterShell?.();
        unregisterShell = undefined;
    });

    const isDraggingSelf = createMemo(() => {
        const d = link?.dragging();
        return Boolean(
            d &&
            d.nodeId === props.nodeId &&
            pathsEqual(d.parentPath, parentPath()),
        );
    });

    const canAcceptDrop = (): boolean => {
        const d = link?.dragging();
        return Boolean(
            d &&
            d.nodeId !== props.nodeId &&
            pathsEqual(d.parentPath, parentPath()),
        );
    };

    const visualState = createMemo(() => {
        if (isDraggingSelf()) return "dragging" as const;
        if (isDropOver()) return "dropTarget" as const;
        if (isActive() || liveSpan() !== null) return "active" as const;
        return "idle" as const;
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

        const computeSpan = (clientX: number): number =>
            computeSpanFromPointer({
                clientX,
                itemLeft: startLeft,
                gridWidth,
            });

        let latestSpan = computeSpan(e.clientX);
        setLiveSpan(latestSpan);

        const onMove = (moveEvent: PointerEvent) => {
            latestSpan = computeSpan(moveEvent.clientX);
            setLiveSpan(latestSpan);
        };

        const finish = (commit: boolean) => {
            handle.removeEventListener("pointermove", onMove);
            handle.removeEventListener("pointerup", onUp);
            handle.removeEventListener("pointercancel", onCancel);
            setLiveSpan(null);
            if (commit) {
                link.onResizeNode?.(schemaPath(), latestSpan);
            }
        };

        const onUp = () => finish(true);
        const onCancel = () => finish(false);

        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
        handle.addEventListener("pointercancel", onCancel);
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
                data-preview-node={props.nodeId}
                data-preview-active={isActive() ? "true" : undefined}
                data-preview-resizing={liveSpan() !== null ? "true" : undefined}
                class={cx(shellStyles({ state: visualState() }), props.class)}
                style={mergedStyle()}
                onDragOver={(e) => {
                    if (!canAcceptDrop()) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    if (!isDropOver()) setIsDropOver(true);
                }}
                onDragLeave={(e) => {
                    if (
                        shellEl &&
                        e.relatedTarget instanceof Node &&
                        shellEl.contains(e.relatedTarget)
                    ) {
                        return;
                    }
                    setIsDropOver(false);
                }}
                onDrop={(e) => {
                    if (!canAcceptDrop()) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const d = link?.dragging();
                    setIsDropOver(false);
                    link?.setDragging(null);
                    if (d) {
                        link?.onReorderNode?.(
                            d.parentPath,
                            d.nodeId,
                            props.nodeId,
                        );
                    }
                }}
            >
                {props.children}
                <Show when={liveSpan() !== null}>
                    {(_resizing) => (
                        <span class={resizeBadgeStyles}>{liveSpan()} / 12</span>
                    )}
                </Show>
                <Show when={link}>
                    {(ctx) => (
                        <>
                            <div
                                class={floatingControlsStyles}
                                data-preview-controls=""
                            >
                                <span
                                    class={dragGripStyles}
                                    draggable="true"
                                    role="button"
                                    tabindex={-1}
                                    title={`Drag to reorder ${props.nodeId}`}
                                    aria-label={`Drag ${props.nodeId} to reorder`}
                                    onDragStart={(e) => {
                                        e.stopPropagation();
                                        ctx().setDragging({
                                            parentPath: parentPath(),
                                            nodeId: props.nodeId,
                                        });
                                        if (e.dataTransfer) {
                                            e.dataTransfer.effectAllowed =
                                                "move";
                                            e.dataTransfer.setData(
                                                "text/plain",
                                                props.nodeId,
                                            );
                                            if (shellEl) {
                                                e.dataTransfer.setDragImage(
                                                    shellEl,
                                                    24,
                                                    24,
                                                );
                                            }
                                        }
                                    }}
                                    onDragEnd={() => {
                                        ctx().setDragging(null);
                                        setIsDropOver(false);
                                    }}
                                >
                                    <LucideIcon icon={GripVertical} size={13} />
                                </span>
                                <ActionTooltip
                                    text={
                                        isActive()
                                            ? "Exit edit mode"
                                            : `Edit ${props.nodeId} in Visual Builder`
                                    }
                                >
                                    <IconButton
                                        type="button"
                                        size="xsmall"
                                        variant={
                                            isActive() ? "filled" : "tonal"
                                        }
                                        color={isActive() ? "error" : undefined}
                                        aria-label={
                                            isActive()
                                                ? `Exit editing ${props.nodeId}`
                                                : `Edit ${props.nodeId} in Visual Builder`
                                        }
                                        icon={
                                            <LucideIcon
                                                icon={isActive() ? X : Pencil}
                                                size={13}
                                            />
                                        }
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            if (isActive()) {
                                                ctx().onExitEdit?.();
                                            } else {
                                                ctx().onEditNode(schemaPath());
                                            }
                                        }}
                                    />
                                </ActionTooltip>
                            </div>
                            <div
                                class={resizeHandleStyles}
                                data-preview-resize=""
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={`Resize ${props.nodeId} width`}
                                title="Drag to resize column span (1–12)"
                                onPointerDown={startResize}
                            />
                        </>
                    )}
                </Show>
            </div>
        </>
    );
}
