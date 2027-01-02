import { css, cva } from "$css";
import type { ContainerDropOptions } from "@formgraph/builder-core";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Badge } from "@pureform/solid-web/badge";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Text } from "@pureform/solid-web/text";
import { Toolbar } from "@pureform/solid-web/toolbar";
import {
    AlertTriangle,
    ArrowDown,
    ArrowUp,
    Bug,
    CircleAlert,
    Copy,
    Database,
    Info,
    LayoutTemplate,
    ListTree,
    Plus,
    Send,
    Share2,
    SlidersHorizontal,
    Trash2,
    Wrench,
    X,
} from "lucide";
import {
    createEffect,
    createSignal,
    Show,
    type Accessor,
    type Element as SolidElement,
} from "solid-js";

import type { NoticeSeverity } from "../notices";
import type { ViewportBreakpointId } from "../viewport";
import {
    ViewportBreakpointControl,
    ViewportZoomControl,
} from "./BuilderToolbar";
import type { BuilderMode } from "./PreviewLinkContext";

export type MobileSheetId = "add" | "outline" | "inspect" | "tools" | null;

const MOBILE_MEDIA_QUERY = "(max-width: 1023px)";
const COARSE_POINTER_MEDIA_QUERY = "(pointer: coarse)";

export function useIsMobileBuilder(): Accessor<boolean> {
    const [isMobile, setIsMobile] = createSignal(false);

    createEffect(
        () => undefined,
        () => {
            if (
                typeof window === "undefined" ||
                typeof window.matchMedia !== "function"
            ) {
                return;
            }
            const mql = window.matchMedia(MOBILE_MEDIA_QUERY);
            setIsMobile(mql.matches);
            const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
            mql.addEventListener("change", onChange);
            return () => mql.removeEventListener("change", onChange);
        },
    );

    return isMobile;
}

export function useIsCoarsePointer(): Accessor<boolean> {
    const [isCoarse, setIsCoarse] = createSignal(false);

    createEffect(
        () => undefined,
        () => {
            if (
                typeof window === "undefined" ||
                typeof window.matchMedia !== "function"
            ) {
                return;
            }
            const mql = window.matchMedia(COARSE_POINTER_MEDIA_QUERY);
            setIsCoarse(mql.matches);
            const onChange = (e: MediaQueryListEvent) => setIsCoarse(e.matches);
            mql.addEventListener("change", onChange);
            return () => mql.removeEventListener("change", onChange);
        },
    );

    return isCoarse;
}

export const mobileFloatingStackStyles = css({
    position: "absolute",
    insetInline: "0.75rem",
    insetBlockEnd: "max(0.75rem, env(safe-area-inset-bottom))",
    display: "flex",
    justifyContent: "center",
    pointerEvents: "none",
    zIndex: 10,
});

const floatingToolbarStyles = css({
    maxWidth: "100%",
    overflow: "hidden",
    paddingBlock: "0.3rem",
    paddingInline: "0.4rem",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    boxShadow: "0 6px 20px rgba(0, 0, 0, 0.18)",
    pointerEvents: "auto",
    transition: "width 220ms cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": {
        transition: "none",
    },
});

const floatingToolbarInnerStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.2rem",
    width: "max-content",
    flexShrink: 0,
});

const selectionLabelChipStyles = css({
    paddingInline: "0.55rem 0.25rem",
    maxWidth: "6.5rem",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontWeight: "600",
    color: "onSurface",
    flexShrink: 1,
    minWidth: 0,
});

const toolbarDividerStyles = css({
    width: "1px",
    height: "1.35rem",
    backgroundColor: "outlineVariant",
    marginInline: "0.1rem",
    flexShrink: 0,
});

export interface MobileSelectionContext {
    readonly label: string;
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
    readonly onMoveUp: () => void;
    readonly onMoveDown: () => void;
    readonly onDuplicate: () => void;
    readonly onInspect: () => void;
    readonly onDelete: () => void;
    readonly onClearSelection: () => void;
}

const dockButtonStyles = cva({
    base: {
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.35rem",
        minHeight: "2.5rem",
        paddingBlock: "0.35rem",
        paddingInline: "0.75rem",
        borderRadius: "full",
        border: "none",
        cursor: "pointer",
        textStyle: "labelMedium",
        whiteSpace: "nowrap",
        transition: "background-color 140ms ease, color 140ms ease",
    },
    variants: {
        active: {
            true: {
                backgroundColor: "secondaryContainer",
                color: "onSecondaryContainer",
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

const dockBadgeStyles = cva({
    base: {
        position: "absolute",
        top: "0.1rem",
        insetInlineEnd: "0.15rem",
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

export interface MobileBuilderDockProps {
    readonly activeSheet: MobileSheetId;
    readonly selection: MobileSelectionContext | null;
    readonly nodeCount: number;
    readonly noticeCount: number;
    readonly highestNoticeSeverity: NoticeSeverity | null;
    readonly onOpenSheet: (sheet: Exclude<MobileSheetId, null>) => void;
}

export function MobileBuilderDock(props: MobileBuilderDockProps): SolidElement {
    const [toolbarEl, setToolbarEl] = createSignal<HTMLElement | null>(null);
    const [innerEl, setInnerEl] = createSignal<HTMLDivElement | null>(null);
    const [toolbarWidth, setToolbarWidth] = createSignal<number | undefined>(
        undefined,
    );

    createEffect(
        () => [toolbarEl(), innerEl()] as const,
        ([toolbar, inner]) => {
            if (!toolbar || !inner) return;
            const measure = () => {
                const cs = getComputedStyle(toolbar);
                const chrome =
                    parseFloat(cs.paddingLeft) +
                    parseFloat(cs.paddingRight) +
                    parseFloat(cs.borderLeftWidth) +
                    parseFloat(cs.borderRightWidth);
                const next = Math.ceil(
                    inner.getBoundingClientRect().width + chrome,
                );
                if (next > 0) setToolbarWidth(next);
            };
            measure();
            if (typeof ResizeObserver === "undefined") return;
            const ro = new ResizeObserver(measure);
            ro.observe(inner);
            return () => ro.disconnect();
        },
    );

    return (
        <Toolbar.Root
            ref={(el) => setToolbarEl(el)}
            placement="floating"
            aria-label={
                props.selection
                    ? `Selected node actions: ${props.selection.label}`
                    : "Mobile builder tools"
            }
            class={floatingToolbarStyles}
            style={
                toolbarWidth() !== undefined
                    ? { width: `${toolbarWidth()}px` }
                    : undefined
            }
        >
            <div ref={setInnerEl} class={floatingToolbarInnerStyles}>
                <Show
                    when={props.selection}
                    fallback={
                        <>
                            <button
                                type="button"
                                class={dockButtonStyles({
                                    active: props.activeSheet === "add",
                                })}
                                aria-pressed={
                                    props.activeSheet === "add"
                                        ? "true"
                                        : "false"
                                }
                                onClick={() => props.onOpenSheet("add")}
                            >
                                <LucideIcon icon={Plus} size={17} />
                                <span>Add</span>
                            </button>

                            <button
                                type="button"
                                class={dockButtonStyles({
                                    active: props.activeSheet === "outline",
                                })}
                                aria-pressed={
                                    props.activeSheet === "outline"
                                        ? "true"
                                        : "false"
                                }
                                aria-label={`Outline (${props.nodeCount})`}
                                onClick={() => props.onOpenSheet("outline")}
                            >
                                <LucideIcon icon={ListTree} size={17} />
                                <span>Outline</span>
                            </button>

                            <button
                                type="button"
                                class={dockButtonStyles({
                                    active: props.activeSheet === "inspect",
                                })}
                                aria-pressed={
                                    props.activeSheet === "inspect"
                                        ? "true"
                                        : "false"
                                }
                                onClick={() => props.onOpenSheet("inspect")}
                            >
                                <LucideIcon
                                    icon={SlidersHorizontal}
                                    size={17}
                                />
                                <span>Inspect</span>
                            </button>

                            <button
                                type="button"
                                class={dockButtonStyles({
                                    active: props.activeSheet === "tools",
                                })}
                                aria-pressed={
                                    props.activeSheet === "tools"
                                        ? "true"
                                        : "false"
                                }
                                onClick={() => props.onOpenSheet("tools")}
                            >
                                <LucideIcon icon={Wrench} size={17} />
                                <span>Tools</span>
                                <Show when={props.noticeCount > 0}>
                                    <Badge
                                        class={dockBadgeStyles({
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
                            </button>
                        </>
                    }
                >
                    {(sel) => (
                        <>
                            <Text
                                as="span"
                                textStyle="labelMedium"
                                class={selectionLabelChipStyles}
                            >
                                {sel().label}
                            </Text>
                            <span
                                class={toolbarDividerStyles}
                                aria-hidden="true"
                            />
                            <IconButton
                                type="button"
                                variant="filled"
                                size="small"
                                aria-label="Inspect node"
                                icon={
                                    <LucideIcon
                                        icon={SlidersHorizontal}
                                        size={16}
                                    />
                                }
                                onClick={() => sel().onInspect()}
                            />
                            <IconButton
                                type="button"
                                size="small"
                                aria-label="Move node up"
                                disabled={!sel().canMoveUp}
                                icon={<LucideIcon icon={ArrowUp} size={16} />}
                                onClick={() => sel().onMoveUp()}
                            />
                            <IconButton
                                type="button"
                                size="small"
                                aria-label="Move node down"
                                disabled={!sel().canMoveDown}
                                icon={<LucideIcon icon={ArrowDown} size={16} />}
                                onClick={() => sel().onMoveDown()}
                            />
                            <IconButton
                                type="button"
                                size="small"
                                aria-label="Duplicate node"
                                icon={<LucideIcon icon={Copy} size={16} />}
                                onClick={() => sel().onDuplicate()}
                            />
                            <IconButton
                                type="button"
                                size="small"
                                color="error"
                                aria-label="Delete node"
                                icon={<LucideIcon icon={Trash2} size={16} />}
                                onClick={() => sel().onDelete()}
                            />
                            <IconButton
                                type="button"
                                size="small"
                                aria-label="Clear selection"
                                icon={<LucideIcon icon={X} size={16} />}
                                onClick={() => sel().onClearSelection()}
                            />
                        </>
                    )}
                </Show>
            </div>
        </Toolbar.Root>
    );
}

const toolsBodyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    padding: "0.75rem",
    overflowY: "auto",
});

const toolsSectionStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
});

const sectionTitleStyles = css({
    color: "onSurfaceVariant",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
});

const toolsGridStyles = css({
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "0.55rem",
});

const toolCardStyles = css({
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "0.3rem",
    padding: "0.75rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surface",
    color: "onSurface",
    textAlign: "start",
    cursor: "pointer",
    transition: "border-color 140ms ease, background-color 140ms ease",
    _hover: {
        borderColor: "primary",
        backgroundColor: "surfaceContainerLow",
    },
    _disabled: {
        opacity: 0.55,
        cursor: "not-allowed",
    },
});

const toolCardTopStyles = css({
    width: "100%",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.4rem",
});

const toolCardIconStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.4rem",
    color: "primary",
});

const toolCardDescStyles = css({
    color: "onSurfaceVariant",
});

const toolPillStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        paddingBlock: "0.1rem",
        paddingInline: "0.45rem",
        borderRadius: "full",
        textStyle: "labelSmall",
        fontWeight: "600",
    },
    variants: {
        tone: {
            neutral: {
                backgroundColor: "surfaceContainerHigh",
                color: "onSurfaceVariant",
            },
            primary: {
                backgroundColor: "primaryContainer",
                color: "onPrimaryContainer",
            },
            warning: {
                backgroundColor: "warning",
                color: "onWarning",
            },
            error: {
                backgroundColor: "errorContainer",
                color: "onErrorContainer",
            },
            info: {
                backgroundColor: "info",
                color: "onInfo",
            },
        },
    },
});

export interface MobileToolsSheetContentProps {
    readonly mode: BuilderMode;
    readonly breakpoint: ViewportBreakpointId;
    readonly isCustomWidth?: boolean;
    readonly zoom: number;
    readonly noticeCount: number;
    readonly highestNoticeSeverity: NoticeSeverity | null;
    readonly dataSourceCount: number;
    readonly submissionCount: number;
    readonly onChangeBreakpoint: (bp: ViewportBreakpointId) => void;
    readonly onZoomChange: (zoom: number) => void;
    readonly onZoomIn: () => void;
    readonly onZoomOut: () => void;
    readonly onResetZoom: () => void;
    readonly onFitZoom: () => void;
    readonly onOpenPresets: () => void;
    readonly onOpenNotices: () => void;
    readonly onOpenDataSources: () => void;
    readonly onOpenSubmissions: () => void;
    readonly onOpenDebugger: () => void;
    readonly onOpenShare: () => void;
}

export function MobileToolsSheetContent(
    props: MobileToolsSheetContentProps,
): SolidElement {
    const noticeIcon = () =>
        props.highestNoticeSeverity === "warning"
            ? AlertTriangle
            : props.highestNoticeSeverity === "info"
              ? Info
              : CircleAlert;

    return (
        <div class={toolsBodyStyles}>
            <div class={toolsSectionStyles}>
                <Text
                    as="span"
                    textStyle="labelSmall"
                    class={sectionTitleStyles}
                >
                    Viewport Breakpoint
                </Text>
                <ViewportBreakpointControl
                    breakpoint={props.breakpoint}
                    isCustomWidth={props.isCustomWidth}
                    onChangeBreakpoint={props.onChangeBreakpoint}
                    fullWidth
                />
            </div>

            <div class={toolsSectionStyles}>
                <Text
                    as="span"
                    textStyle="labelSmall"
                    class={sectionTitleStyles}
                >
                    Canvas Zoom
                </Text>
                <ViewportZoomControl
                    zoom={props.zoom}
                    onZoomChange={props.onZoomChange}
                    onZoomIn={props.onZoomIn}
                    onZoomOut={props.onZoomOut}
                    onResetZoom={props.onResetZoom}
                    onFitZoom={props.onFitZoom}
                    fullWidth
                />
            </div>

            <div class={toolsSectionStyles}>
                <Text
                    as="span"
                    textStyle="labelSmall"
                    class={sectionTitleStyles}
                >
                    Workbench Panels
                </Text>
                <div class={toolsGridStyles}>
                    <button
                        type="button"
                        class={toolCardStyles}
                        onClick={() => props.onOpenPresets()}
                    >
                        <div class={toolCardTopStyles}>
                            <span class={toolCardIconStyles}>
                                <LucideIcon icon={LayoutTemplate} size={16} />
                                <Text as="span" textStyle="labelLarge">
                                    Presets
                                </Text>
                            </span>
                        </div>
                        <Text
                            as="span"
                            textStyle="bodySmall"
                            class={toolCardDescStyles}
                        >
                            Load a built-in form template
                        </Text>
                    </button>

                    <button
                        type="button"
                        class={toolCardStyles}
                        disabled={props.noticeCount === 0}
                        onClick={() => props.onOpenNotices()}
                    >
                        <div class={toolCardTopStyles}>
                            <span class={toolCardIconStyles}>
                                <LucideIcon icon={noticeIcon()} size={16} />
                                <Text as="span" textStyle="labelLarge">
                                    Notices
                                </Text>
                            </span>
                            <span
                                class={toolPillStyles({
                                    tone:
                                        props.noticeCount > 0
                                            ? (props.highestNoticeSeverity ??
                                              "error")
                                            : "neutral",
                                })}
                            >
                                {props.noticeCount}
                            </span>
                        </div>
                        <Text
                            as="span"
                            textStyle="bodySmall"
                            class={toolCardDescStyles}
                        >
                            Schema &amp; layout diagnostics
                        </Text>
                    </button>

                    <button
                        type="button"
                        class={toolCardStyles}
                        onClick={() => props.onOpenDataSources()}
                    >
                        <div class={toolCardTopStyles}>
                            <span class={toolCardIconStyles}>
                                <LucideIcon icon={Database} size={16} />
                                <Text as="span" textStyle="labelLarge">
                                    Data Sources
                                </Text>
                            </span>
                            <span class={toolPillStyles({ tone: "neutral" })}>
                                {props.dataSourceCount}
                            </span>
                        </div>
                        <Text
                            as="span"
                            textStyle="bodySmall"
                            class={toolCardDescStyles}
                        >
                            Providers &amp; async validators
                        </Text>
                    </button>

                    <button
                        type="button"
                        class={toolCardStyles}
                        onClick={() => props.onOpenSubmissions()}
                    >
                        <div class={toolCardTopStyles}>
                            <span class={toolCardIconStyles}>
                                <LucideIcon icon={Send} size={16} />
                                <Text as="span" textStyle="labelLarge">
                                    Submissions
                                </Text>
                            </span>
                            <span
                                class={toolPillStyles({
                                    tone:
                                        props.submissionCount > 0
                                            ? "primary"
                                            : "neutral",
                                })}
                            >
                                {props.submissionCount}
                            </span>
                        </div>
                        <Text
                            as="span"
                            textStyle="bodySmall"
                            class={toolCardDescStyles}
                        >
                            Target config &amp; test payloads
                        </Text>
                    </button>

                    <button
                        type="button"
                        class={toolCardStyles}
                        onClick={() => props.onOpenDebugger()}
                    >
                        <div class={toolCardTopStyles}>
                            <span class={toolCardIconStyles}>
                                <LucideIcon icon={Bug} size={16} />
                                <Text as="span" textStyle="labelLarge">
                                    Debugger
                                </Text>
                            </span>
                            <span
                                class={toolPillStyles({
                                    tone:
                                        props.mode === "live"
                                            ? "primary"
                                            : "neutral",
                                })}
                            >
                                {props.mode === "live" ? "Live" : "Paused"}
                            </span>
                        </div>
                        <Text
                            as="span"
                            textStyle="bodySmall"
                            class={toolCardDescStyles}
                        >
                            Engine DAG state &amp; events
                        </Text>
                    </button>

                    <button
                        type="button"
                        class={toolCardStyles}
                        onClick={() => props.onOpenShare()}
                    >
                        <div class={toolCardTopStyles}>
                            <span class={toolCardIconStyles}>
                                <LucideIcon icon={Share2} size={16} />
                                <Text as="span" textStyle="labelLarge">
                                    Share
                                </Text>
                            </span>
                        </div>
                        <Text
                            as="span"
                            textStyle="bodySmall"
                            class={toolCardDescStyles}
                        >
                            Builder &amp; interactive form links
                        </Text>
                    </button>
                </div>
            </div>
        </div>
    );
}

export type MobileTouchDragTarget =
    | {
          readonly kind: "node";
          readonly parentPath: readonly string[];
          readonly nodeId: string;
          readonly edge: "before" | "after";
          readonly rect: {
              readonly left: number;
              readonly top: number;
              readonly width: number;
              readonly height: number;
          };
      }
    | {
          readonly kind: "container";
          readonly parentPath: readonly string[];
          readonly dropOptions?: ContainerDropOptions;
          readonly rect: {
              readonly left: number;
              readonly top: number;
              readonly width: number;
              readonly height: number;
          };
      };

export interface MobileTouchDragState {
    readonly addKind: string;
    readonly label: string;
    readonly clientX: number;
    readonly clientY: number;
    readonly target: MobileTouchDragTarget | null;
}

const touchDragLayerStyles = css({
    position: "fixed",
    inset: 0,
    zIndex: 1200,
    pointerEvents: "none",
});

const touchDragGhostStyles = css({
    position: "fixed",
    top: 0,
    left: 0,
    display: "inline-flex",
    alignItems: "center",
    gap: "0.4rem",
    paddingBlock: "0.45rem",
    paddingInline: "0.85rem",
    borderRadius: "full",
    backgroundColor: "primary",
    color: "onPrimary",
    boxShadow: "0 10px 26px rgba(0, 0, 0, 0.28)",
    whiteSpace: "nowrap",
    pointerEvents: "none",
    willChange: "transform",
});

const touchDropLineStyles = css({
    position: "fixed",
    height: "3px",
    borderRadius: "full",
    backgroundColor: "primary",
    boxShadow:
        "0 0 0 2px color-mix(in srgb, var(--colors-primary) 28%, transparent)",
    pointerEvents: "none",
});

const touchDropContainerStyles = css({
    position: "fixed",
    borderRadius: "medium",
    borderWidth: "2px",
    borderStyle: "dashed",
    borderColor: "primary",
    backgroundColor:
        "color-mix(in srgb, var(--colors-primary) 10%, transparent)",
    pointerEvents: "none",
});

export function MobileTouchDragOverlay(props: {
    readonly drag: MobileTouchDragState | null;
}): SolidElement {
    return (
        <Show when={props.drag}>
            {(drag) => (
                <div class={touchDragLayerStyles} aria-hidden="true">
                    <Show when={drag().target}>
                        {(target) => (
                            <Show
                                when={target().kind === "node"}
                                fallback={
                                    <div
                                        class={touchDropContainerStyles}
                                        style={{
                                            left: `${target().rect.left}px`,
                                            top: `${target().rect.top}px`,
                                            width: `${target().rect.width}px`,
                                            height: `${target().rect.height}px`,
                                        }}
                                    />
                                }
                            >
                                {(() => {
                                    const nodeTarget = target() as Extract<
                                        MobileTouchDragTarget,
                                        { kind: "node" }
                                    >;
                                    const lineTop =
                                        nodeTarget.edge === "before"
                                            ? nodeTarget.rect.top - 2
                                            : nodeTarget.rect.top +
                                              nodeTarget.rect.height -
                                              1;
                                    return (
                                        <div
                                            class={touchDropLineStyles}
                                            style={{
                                                left: `${nodeTarget.rect.left}px`,
                                                top: `${lineTop}px`,
                                                width: `${nodeTarget.rect.width}px`,
                                            }}
                                        />
                                    );
                                })()}
                            </Show>
                        )}
                    </Show>
                    <div
                        class={touchDragGhostStyles}
                        style={{
                            transform: `translate3d(${drag().clientX}px, ${drag().clientY - 44}px, 0) translate(-50%, -50%)`,
                        }}
                    >
                        <LucideIcon icon={Plus} size={14} />
                        <Text as="span" textStyle="labelMedium">
                            {drag().label}
                        </Text>
                    </div>
                </div>
            )}
        </Show>
    );
}
