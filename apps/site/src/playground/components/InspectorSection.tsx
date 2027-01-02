import { css, cva } from "$css";
import {
    clampTracks,
    computeDivisibleTrackFractions,
    computeStartColumnPositions,
    patchLayoutDraftSpan,
    patchLayoutDraftStart,
    resolveLayoutDraftSpan,
    resolveLayoutDraftStart,
} from "@formgraph/builder-core";
import type {
    ContainerColumns,
    LayoutAlignment,
    LayoutBreakpoint,
    SpanValue,
} from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Select } from "@pureform/solid-web/select";
import { Slider } from "@pureform/solid-web/slider";
import { Switch } from "@pureform/solid-web/switch";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
    ChevronDown,
    Eye,
    type IconNode,
    LayoutGrid,
    Minus,
    Plus,
    RotateCcw,
} from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    untrack,
    type Element as SolidElement,
} from "solid-js";

import type { BuilderLayoutDraft } from "../builderModel";
import { ActionTooltip } from "./ActionTooltip";

const sectionRootStyles = cva({
    base: {
        borderRadius: "medium",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: "outlineVariant",
        backgroundColor: "surfaceContainerLowest",
        "--components-autocomplete-labelBackground":
            "token(colors.surfaceContainerLowest)",
        "--components-dockedDatePicker-labelBackground":
            "token(colors.surfaceContainerLowest)",
        "--components-numberField-labelBackground":
            "token(colors.surfaceContainerLowest)",
        "--components-select-labelBackground":
            "token(colors.surfaceContainerLowest)",
        "--components-tagsInput-labelBackground":
            "token(colors.surfaceContainerLowest)",
        "--components-textArea-labelBackground":
            "token(colors.surfaceContainerLowest)",
        "--components-textField-labelBackground":
            "token(colors.surfaceContainerLowest)",
        transition:
            "border-color 180ms ease, box-shadow 180ms ease, background-color 180ms ease",
        "@media (prefers-reduced-motion: reduce)": {
            transition: "none",
        },
    },
    variants: {
        open: {
            true: {
                borderColor:
                    "color-mix(in srgb, var(--colors-outline) 55%, var(--colors-outline-variant))",
                boxShadow: "0 1px 3px rgba(0, 0, 0, 0.08)",
            },
            false: {
                _hover: {
                    borderColor:
                        "color-mix(in srgb, var(--colors-outline) 45%, var(--colors-outline-variant))",
                },
            },
        },
    },
});

const sectionHeaderRowStyles = cva({
    base: {
        display: "flex",
        alignItems: "center",
        gap: "0.3rem",
        paddingInlineEnd: "0.5rem",
        borderStartStartRadius: "calc(var(--radii-medium) - 1px)",
        borderStartEndRadius: "calc(var(--radii-medium) - 1px)",
        transition:
            "background-color 160ms ease, border-color 160ms ease, border-radius 160ms ease",
        _hover: {
            backgroundColor: "surfaceContainerLow",
        },
        "@media (prefers-reduced-motion: reduce)": {
            transition: "none",
        },
    },
    variants: {
        open: {
            true: {
                backgroundColor:
                    "color-mix(in srgb, var(--colors-surface-container-low) 75%, transparent)",
                borderBlockEndWidth: "1px",
                borderBlockEndStyle: "solid",
                borderBlockEndColor:
                    "color-mix(in srgb, var(--colors-outline-variant) 70%, transparent)",
            },
            false: {
                borderEndStartRadius: "calc(var(--radii-medium) - 1px)",
                borderEndEndRadius: "calc(var(--radii-medium) - 1px)",
                borderBlockEndWidth: "1px",
                borderBlockEndStyle: "solid",
                borderBlockEndColor: "transparent",
            },
        },
    },
});

const sectionTriggerStyles = css({
    flex: "1 1 auto",
    minWidth: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    paddingBlock: "0.7rem",
    paddingInline: "0.95rem 0.6rem",
    background: "transparent",
    border: "none",
    cursor: "pointer",
    color: "onSurface",
    textAlign: "start",
    borderRadius: "medium",
    outline: "none",
    _focusVisible: {
        outlineWidth: "2px",
        outlineStyle: "solid",
        outlineColor: "primary",
        outlineOffset: "-2px",
    },
});

const sectionTriggerLeftStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    minWidth: "0",
    flexWrap: "wrap",
});

const sectionTitleStyles = css({
    fontWeight: "600",
    letterSpacing: "0.01em",
});

const sectionIconBadgeStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "1.5rem",
        height: "1.5rem",
        borderRadius: "small",
        flexShrink: 0,
        transition: "background-color 160ms ease, color 160ms ease",
        "@media (prefers-reduced-motion: reduce)": {
            transition: "none",
        },
    },
    variants: {
        open: {
            true: {
                backgroundColor: "secondaryContainer",
                color: "onSecondaryContainer",
            },
            false: {
                backgroundColor: "surfaceContainerHigh",
                color: "onSurfaceVariant",
            },
        },
    },
});

const sectionChevronStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        color: "onSurfaceVariant",
        flexShrink: 0,
        transition:
            "transform 200ms cubic-bezier(0.2, 0, 0, 1), color 160ms ease",
        "@media (prefers-reduced-motion: reduce)": {
            transition: "none",
        },
    },
    variants: {
        open: {
            true: {
                transform: "rotate(180deg)",
                color: "onSurface",
            },
            false: {
                transform: "rotate(0deg)",
            },
        },
    },
});

const sectionHeaderActionsStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.15rem",
    flexShrink: 0,
});

const summaryPillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    paddingBlock: "0.1rem",
    paddingInline: "0.5rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
    textStyle: "labelSmall",
    fontVariantNumeric: "tabular-nums",
    maxWidth: "100%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

const disclosureStyles = cva({
    base: {
        transition:
            "height 220ms cubic-bezier(0.2, 0, 0, 1), opacity 180ms cubic-bezier(0.2, 0, 0, 1), overflow 220ms allow-discrete",
        "@media (prefers-reduced-motion: reduce)": {
            transitionDuration: "0ms",
        },
    },
    variants: {
        open: {
            true: {
                height: "auto",
                opacity: 1,
                overflow: "visible",
            },
            false: {
                height: "0",
                opacity: 0,
                overflow: "hidden",
            },
        },
    },
});

const disclosureBodyStyles = css({
    padding: "0.95rem 1rem 1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.85rem",
});

const rowBetweenStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const visualGridBarStyles = css({
    display: "grid",
    gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
    gap: "0.2rem",
    padding: "0.3rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerLow",
});

const gridCellStyles = cva({
    base: {
        height: "0.6rem",
        borderRadius: "2px",
        transition: "background-color 140ms ease",
    },
    variants: {
        filled: {
            true: {
                backgroundColor: "primary",
            },
            false: {
                backgroundColor: "surfaceContainerHighest",
            },
        },
    },
});

const orderControlStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.25rem",
});

const gridTwoStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.6rem",
});

const mutedLabelStyles = css({
    color: "onSurfaceVariant",
});

export const buttonGroupFullStyles = css({
    width: "100%",
    "& > *": {
        flex: "1 1 0",
        minWidth: "0",
    },
    "& button": {
        width: "100%",
        flex: "1 1 0",
        minWidth: "0",
        paddingInline: "0.35rem",
        overflow: "hidden",
    },
    "& button > span": {
        minWidth: "0",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
    },
});

// Workaround for @pureform/preset menu capping maxWidth at 280px and omitting
// maxHeight/overflowY scrolling when @pureform/binding-web drops fitViewport.
export const selectMenuContentStyles = css({
    maxWidth: "none",
    maxHeight: { base: "min(14rem, 35dvh)", sm: "min(20rem, 55dvh)" },
    overflowY: "auto",
});

const layoutGroupStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.45rem",
});

const valueReadoutStyles = css({
    color: "onSurface",
    fontVariantNumeric: "tabular-nums",
});

const advancedToggleStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    width: "100%",
    paddingBlock: "0.45rem",
    paddingInline: "0.55rem",
    borderRadius: "small",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
    color: "onSurfaceVariant",
    cursor: "pointer",
    textStyle: "labelMedium",
    transition: "background-color 140ms ease, color 140ms ease",
    _hover: {
        backgroundColor: "surfaceContainerHigh",
        color: "onSurface",
    },
});

const advancedBodyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    paddingTop: "0.65rem",
});

const alignGridStyles = css({
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "0.55rem",
});

const DEFAULT_COLLAPSE_MS = 240;

function prefersReducedMotion(): boolean {
    return (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
}

export interface CollapsibleProps {
    readonly open: boolean;
    readonly durationMs?: number;
    readonly children: SolidElement;
}

export function Collapsible(props: CollapsibleProps): SolidElement {
    const initialOpen = untrack(() => props.open);
    const [mounted, setMounted] = createSignal(initialOpen);
    const [visible, setVisible] = createSignal(initialOpen);

    createEffect(
        () => props.open,
        (isOpen) => {
            if (isOpen) {
                setMounted(true);
                if (prefersReducedMotion()) {
                    setVisible(true);
                    return;
                }
                let innerRaf = 0;
                const outerRaf = requestAnimationFrame(() => {
                    innerRaf = requestAnimationFrame(() => {
                        setVisible(true);
                    });
                });
                return () => {
                    cancelAnimationFrame(outerRaf);
                    if (innerRaf) cancelAnimationFrame(innerRaf);
                };
            }

            setVisible(false);
            if (!untrack(mounted)) return;
            const delay = prefersReducedMotion()
                ? 0
                : (props.durationMs ?? DEFAULT_COLLAPSE_MS) + 40;
            const timer = setTimeout(() => {
                setMounted(false);
            }, delay);
            return () => {
                clearTimeout(timer);
            };
        },
    );

    return (
        <div
            class={disclosureStyles({ open: visible() })}
            inert={!visible() || undefined}
            aria-hidden={!visible() ? "true" : undefined}
        >
            <Show when={mounted()}>{(_isMounted) => props.children}</Show>
        </div>
    );
}

export interface InspectorSectionProps {
    readonly title: string;
    readonly icon?: IconNode;
    readonly summary?: string;
    readonly defaultOpen?: boolean;
    readonly onReset?: () => void;
    readonly resetLabel?: string;
    readonly headerActions?: SolidElement;
    readonly children: SolidElement;
}

export function InspectorSection(props: InspectorSectionProps): SolidElement {
    const [open, setOpen] = createSignal(
        untrack(() => props.defaultOpen ?? false),
    );

    return (
        <div class={sectionRootStyles({ open: open() })}>
            <div class={sectionHeaderRowStyles({ open: open() })}>
                <button
                    type="button"
                    class={sectionTriggerStyles}
                    aria-expanded={open() ? "true" : "false"}
                    onClick={() => setOpen((v) => !v)}
                >
                    <span class={sectionTriggerLeftStyles}>
                        <Show when={props.icon}>
                            {(ic) => (
                                <span
                                    class={sectionIconBadgeStyles({
                                        open: open(),
                                    })}
                                >
                                    <LucideIcon icon={ic()} size={14} />
                                </span>
                            )}
                        </Show>
                        <Text
                            as="span"
                            textStyle="labelLarge"
                            class={sectionTitleStyles}
                        >
                            {props.title}
                        </Text>
                        <Show when={props.summary}>
                            {(sum) => (
                                <span class={summaryPillStyles}>{sum()}</span>
                            )}
                        </Show>
                    </span>
                    <span class={sectionChevronStyles({ open: open() })}>
                        <LucideIcon icon={ChevronDown} size={16} />
                    </span>
                </button>
                <Show
                    when={
                        Boolean(props.onReset && props.summary) ||
                        Boolean(props.headerActions)
                    }
                >
                    <div class={sectionHeaderActionsStyles}>
                        <Show when={Boolean(props.onReset && props.summary)}>
                            {(_canReset) => (
                                <ActionTooltip
                                    text={
                                        props.resetLabel ??
                                        `Reset ${props.title.toLowerCase()}`
                                    }
                                >
                                    <IconButton
                                        type="button"
                                        size="xsmall"
                                        aria-label={
                                            props.resetLabel ??
                                            `Reset ${props.title.toLowerCase()}`
                                        }
                                        icon={
                                            <LucideIcon
                                                icon={RotateCcw}
                                                size={14}
                                            />
                                        }
                                        onClick={() => props.onReset?.()}
                                    />
                                </ActionTooltip>
                            )}
                        </Show>
                        <Show when={props.headerActions}>
                            {props.headerActions}
                        </Show>
                    </div>
                </Show>
            </div>
            <Collapsible open={open()}>
                <div class={disclosureBodyStyles}>{props.children}</div>
            </Collapsible>
        </div>
    );
}

type BreakpointKey = "xs" | "sm" | "md" | "lg" | "xl";

type SpanFieldKey = "spanXs" | "spanSm" | "spanMd" | "spanLg" | "spanXl";
type StartFieldKey = "startXs" | "startSm" | "startMd" | "startLg" | "startXl";

const BREAKPOINTS: readonly {
    readonly key: BreakpointKey;
    readonly spanField: SpanFieldKey;
    readonly startField: StartFieldKey;
}[] = [
    { key: "xs", spanField: "spanXs", startField: "startXs" },
    { key: "sm", spanField: "spanSm", startField: "startSm" },
    { key: "md", spanField: "spanMd", startField: "startMd" },
    { key: "lg", spanField: "spanLg", startField: "startLg" },
    { key: "xl", spanField: "spanXl", startField: "startXl" },
];

const TRACK_PRESETS = [undefined, 5, 12, 16, 24] as const;
const MAX_UI_TRACKS = 24;
const MAX_DISCRETE_GRID_BAR_TRACKS = 32;

export function arraysShallowEqual(
    a: readonly string[],
    b: readonly string[],
): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

export function connectedPosition(
    index: number,
    length: number,
): "single" | "first" | "middle" | "last" {
    if (length <= 1) return "single";
    if (index === 0) return "first";
    if (index === length - 1) return "last";
    return "middle";
}

const ALIGNMENT_OPTIONS: readonly {
    readonly value: LayoutAlignment | undefined;
    readonly label: string;
}[] = [
    { value: undefined, label: "Auto" },
    { value: "start", label: "Start" },
    { value: "center", label: "Center" },
    { value: "end", label: "End" },
    { value: "stretch", label: "Stretch" },
];

type ColumnsScope = "all" | BreakpointKey;

const COLUMN_CHOICES = [undefined, 1, 2, 3, 4] as const;

export function formatContainerColumnsSummary(
    columns: ContainerColumns | undefined,
    tracks?: number,
): string | undefined {
    const parts: string[] = [];
    if (typeof tracks === "number" && tracks !== 12) {
        parts.push(`${tracks} tracks`);
    }
    if (typeof columns === "number") {
        parts.push(`${columns} cols`);
    } else if (columns !== undefined) {
        const bpParts: string[] = [];
        for (const bp of BREAKPOINTS) {
            const v = columns[bp.key];
            if (typeof v === "number") bpParts.push(`${bp.key}:${v}`);
        }
        if (bpParts.length > 0) parts.push(`cols ${bpParts.join(" ")}`);
    }
    return parts.length > 0 ? parts.join(" · ") : undefined;
}

export function ContainerColumnsControl(props: {
    readonly label?: string;
    readonly columns: ContainerColumns | undefined;
    readonly onChange: (next: ContainerColumns | undefined) => void;
    readonly tracks?: number | undefined;
    readonly onChangeTracks?: (next: number | undefined) => void;
    readonly onTracksHoldChange?: (holding: boolean) => void;
}): SolidElement {
    const initialScope = (): ColumnsScope => {
        if (props.columns && typeof props.columns === "object") {
            const first = BREAKPOINTS.find(
                (bp) =>
                    typeof (
                        props.columns as Partial<
                            Record<LayoutBreakpoint, number>
                        >
                    )[bp.key] === "number",
            );
            return first ? first.key : "sm";
        }
        return "all";
    };

    const [scope, setScope] = createSignal<ColumnsScope>(untrack(initialScope));

    const activeValue = createMemo<number | undefined>(() => {
        const cols = props.columns;
        const s = scope();
        if (s === "all") {
            return typeof cols === "number" ? cols : undefined;
        }
        if (cols && typeof cols === "object") {
            return cols[s];
        }
        return undefined;
    });

    const selectColumns = (val: number | undefined) => {
        const s = scope();
        if (s === "all") {
            props.onChange(val);
            return;
        }
        const prev = props.columns;
        const nextMap: Partial<Record<LayoutBreakpoint, number>> =
            prev && typeof prev === "object"
                ? { ...prev }
                : typeof prev === "number" && s !== "sm"
                  ? { sm: prev }
                  : {};
        if (val === undefined) {
            delete nextMap[s];
        } else {
            nextMap[s] = val;
        }
        const hasAny = BREAKPOINTS.some(
            (bp) => typeof nextMap[bp.key] === "number",
        );
        props.onChange(hasAny ? nextMap : undefined);
    };

    const activeTracks = createMemo(() =>
        Math.max(1, Math.round(props.tracks ?? 12)),
    );

    const visibleColumnChoices = createMemo(
        () =>
            COLUMN_CHOICES.filter(
                (col) => col === undefined || col <= activeTracks(),
            ),
        {
            equals: (a, b) =>
                a.length === b.length && a.every((v, i) => v === b[i]),
        },
    );

    const trackPresetValue = createMemo(
        () => [props.tracks === undefined ? "auto" : String(props.tracks)],
        { equals: arraysShallowEqual },
    );

    const scopeValue = createMemo(() => [scope()], {
        equals: arraysShallowEqual,
    });

    const columnCountValue = createMemo(
        () => [activeValue() === undefined ? "auto" : String(activeValue())],
        { equals: arraysShallowEqual },
    );

    const [trackSliderEl, setTrackSliderEl] =
        createSignal<HTMLDivElement | null>(null);

    createEffect(trackSliderEl, (el) => {
        if (!el) return;
        let activeRelease: (() => void) | undefined;
        const onDown = () => {
            if (!props.onTracksHoldChange) return;
            activeRelease?.();
            props.onTracksHoldChange(true);
            const release = () => {
                window.removeEventListener("pointerup", release, true);
                window.removeEventListener("pointercancel", release, true);
                window.removeEventListener("blur", release);
                activeRelease = undefined;
                props.onTracksHoldChange?.(false);
            };
            activeRelease = release;
            window.addEventListener("pointerup", release, true);
            window.addEventListener("pointercancel", release, true);
            window.addEventListener("blur", release);
        };
        el.addEventListener("pointerdown", onDown, true);
        return () => {
            el.removeEventListener("pointerdown", onDown, true);
            activeRelease?.();
        };
    });

    const hasScopeOverride = (s: ColumnsScope): boolean => {
        if (s === "all") return typeof props.columns === "number";
        return (
            props.columns !== undefined &&
            typeof props.columns === "object" &&
            props.columns[s] !== undefined
        );
    };

    return (
        <>
            <Show when={props.onChangeTracks}>
                {(onTracks) => (
                    <div class={layoutGroupStyles}>
                        <div class={rowBetweenStyles}>
                            <Text
                                as="span"
                                textStyle="labelSmall"
                                class={mutedLabelStyles}
                            >
                                Tracks
                            </Text>
                            <div class={orderControlStyles}>
                                <IconButton
                                    type="button"
                                    size="xsmall"
                                    disabled={activeTracks() <= 1}
                                    aria-label="Decrease track count"
                                    icon={<LucideIcon icon={Minus} size={14} />}
                                    onClick={() =>
                                        onTracks()(
                                            Math.max(1, activeTracks() - 1),
                                        )
                                    }
                                />
                                <Text
                                    as="span"
                                    textStyle="labelMedium"
                                    class={valueReadoutStyles}
                                >
                                    {String(activeTracks())}
                                </Text>
                                <IconButton
                                    type="button"
                                    size="xsmall"
                                    disabled={activeTracks() >= MAX_UI_TRACKS}
                                    aria-label="Increase track count"
                                    icon={<LucideIcon icon={Plus} size={14} />}
                                    onClick={() =>
                                        onTracks()(
                                            Math.min(
                                                MAX_UI_TRACKS,
                                                activeTracks() + 1,
                                            ),
                                        )
                                    }
                                />
                                <ActionTooltip text="Reset tracks to default">
                                    <IconButton
                                        type="button"
                                        size="xsmall"
                                        disabled={props.tracks === undefined}
                                        aria-label="Reset tracks to default"
                                        icon={
                                            <LucideIcon
                                                icon={RotateCcw}
                                                size={13}
                                            />
                                        }
                                        onClick={() => onTracks()(undefined)}
                                    />
                                </ActionTooltip>
                            </div>
                        </div>
                        <ButtonGroup.Root
                            connected
                            selectable="single"
                            size="xsmall"
                            variant="outlined"
                            color="secondary"
                            aria-label="Track count presets"
                            class={buttonGroupFullStyles}
                            value={trackPresetValue()}
                            onValueChange={(d) => {
                                const next = d.value[0];
                                if (!next) return;
                                onTracks()(
                                    next === "auto" ? undefined : Number(next),
                                );
                            }}
                        >
                            {TRACK_PRESETS.map((preset, idx) => (
                                <ButtonGroup.Button
                                    value={
                                        preset === undefined
                                            ? "auto"
                                            : String(preset)
                                    }
                                    position={connectedPosition(
                                        idx,
                                        TRACK_PRESETS.length,
                                    )}
                                    label={
                                        preset === undefined
                                            ? "Auto"
                                            : String(preset)
                                    }
                                />
                            ))}
                        </ButtonGroup.Root>
                        <div ref={setTrackSliderEl}>
                            <Slider
                                aria-label="Track count"
                                min={1}
                                max={MAX_UI_TRACKS}
                                step={1}
                                value={Math.min(MAX_UI_TRACKS, activeTracks())}
                                onValueChange={(ev) => {
                                    const n = Array.isArray(ev.value)
                                        ? ev.value[0]
                                        : ev.value;
                                    if (
                                        typeof n === "number" &&
                                        Number.isFinite(n)
                                    ) {
                                        onTracks()(
                                            Math.min(
                                                MAX_UI_TRACKS,
                                                Math.max(1, Math.round(n)),
                                            ),
                                        );
                                    }
                                }}
                            />
                        </div>
                    </div>
                )}
            </Show>

            <div class={layoutGroupStyles}>
                <div class={rowBetweenStyles}>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={mutedLabelStyles}
                    >
                        {props.label ?? "Columns"}
                    </Text>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={valueReadoutStyles}
                    >
                        {scope() === "all"
                            ? activeValue() !== undefined
                                ? `${activeValue()} cols`
                                : "Auto"
                            : `${scope().toUpperCase()}: ${activeValue() !== undefined ? `${activeValue()} cols` : "Auto"}`}
                    </Text>
                </div>
                <ButtonGroup.Root
                    connected
                    selectable="single"
                    size="xsmall"
                    variant="outlined"
                    color="secondary"
                    aria-label="Columns breakpoint"
                    class={buttonGroupFullStyles}
                    value={scopeValue()}
                    onValueChange={(d) => {
                        const next = d.value[0];
                        if (next) setScope(next as ColumnsScope);
                    }}
                >
                    <ButtonGroup.Button
                        value="all"
                        position="first"
                        label={hasScopeOverride("all") ? "All•" : "All"}
                    />
                    {BREAKPOINTS.map((bp, idx) => (
                        <ButtonGroup.Button
                            value={bp.key}
                            position={
                                idx === BREAKPOINTS.length - 1
                                    ? "last"
                                    : "middle"
                            }
                            label={
                                hasScopeOverride(bp.key) ? `${bp.key}•` : bp.key
                            }
                        />
                    ))}
                </ButtonGroup.Root>
                <ButtonGroup.Root
                    connected
                    selectable="single"
                    size="xsmall"
                    variant="outlined"
                    color="secondary"
                    aria-label="Column count"
                    class={buttonGroupFullStyles}
                    value={columnCountValue()}
                    onValueChange={(d) => {
                        const next = d.value[0];
                        if (!next) {
                            if (columnCountValue()[0] === "auto") {
                                selectColumns(undefined);
                            }
                            return;
                        }
                        selectColumns(
                            next === "auto" ? undefined : Number(next),
                        );
                    }}
                >
                    <For
                        each={visibleColumnChoices()}
                        keyed={(c) => c ?? "auto"}
                    >
                        {(col, idx) => (
                            <ButtonGroup.Button
                                value={
                                    col() === undefined ? "auto" : String(col())
                                }
                                position={connectedPosition(
                                    idx(),
                                    visibleColumnChoices().length,
                                )}
                                label={
                                    col() === undefined ? "Auto" : String(col())
                                }
                            />
                        )}
                    </For>
                </ButtonGroup.Root>
            </div>
        </>
    );
}

const FRACTION_LABELS: Record<string, string> = {
    "2/3": "⅔",
    "1/2": "½",
    "1/3": "⅓",
    "1/4": "¼",
};

export function LayoutSection(props: {
    readonly layout: BuilderLayoutDraft | undefined;
    readonly onChange: (next: BuilderLayoutDraft) => void;
    readonly containerTracks?: number | undefined;
    readonly tracks?: number | undefined;
    readonly onChangeTracks?: (tracks: number | undefined) => void;
    readonly onTracksHoldChange?: (holding: boolean) => void;
    readonly columns?: ContainerColumns | undefined;
    readonly onChangeColumns?: (cols: ContainerColumns | undefined) => void;
}): SolidElement {
    const totalTracks = createMemo(() => clampTracks(props.containerTracks));

    const spanPresets = createMemo<
        readonly {
            readonly value: SpanValue | undefined;
            readonly label: string;
        }[]
    >(() => {
        const total = totalTracks();
        const presets: {
            readonly value: SpanValue | undefined;
            readonly label: string;
        }[] = [
            { value: undefined, label: "Auto" },
            { value: "full", label: "Full" },
        ];
        for (const frac of computeDivisibleTrackFractions(total)) {
            const key = `${frac.numerator}/${frac.denominator}`;
            presets.push({
                value: frac.tracks,
                label: FRACTION_LABELS[key] ?? key,
            });
        }
        return presets;
    });

    const trackCells = createMemo(() => {
        const total = totalTracks();
        if (total > MAX_DISCRETE_GRID_BAR_TRACKS) return [];
        return Array.from({ length: total }, (_, idx) => idx + 1);
    });

    const initialBp = (): ColumnsScope => {
        const cur = props.layout ?? {};
        if (cur.spanAll !== undefined || cur.startAll !== undefined) {
            return "all";
        }
        const firstSet = BREAKPOINTS.find(
            (b) =>
                cur[b.spanField] !== undefined ||
                cur[b.startField] !== undefined,
        );
        return firstSet ? firstSet.key : "all";
    };

    const [activeBp, setActiveBp] = createSignal<ColumnsScope>(
        untrack(initialBp),
    );
    const current = () => props.layout ?? {};

    const activeBpConfig = () => {
        const scope = activeBp();
        return scope === "all"
            ? undefined
            : BREAKPOINTS.find((b) => b.key === scope);
    };

    const currentSpan = createMemo<SpanValue | undefined>(() => {
        const cfg = activeBpConfig();
        return cfg ? current()[cfg.spanField] : current().spanAll;
    });

    const currentStart = createMemo<number | undefined>(() => {
        const cfg = activeBpConfig();
        return cfg ? current()[cfg.startField] : current().startAll;
    });

    const effectiveSpan = createMemo(() =>
        resolveLayoutDraftSpan(current(), activeBp(), totalTracks()),
    );

    const effectiveStart = createMemo(() =>
        resolveLayoutDraftStart(current(), activeBp(), totalTracks()),
    );

    const startPositions = createMemo(() =>
        computeStartColumnPositions(effectiveSpan(), totalTracks()),
    );
    const maxStart = () => startPositions().maxStart;
    const centerStart = () => startPositions().centerStart;
    const rightStart = () => startPositions().rightStart;

    const setSpan = (val: SpanValue | undefined) => {
        props.onChange(
            patchLayoutDraftSpan(current(), activeBp(), val, totalTracks()),
        );
    };

    const setStart = (val: number | undefined) => {
        props.onChange(patchLayoutDraftStart(current(), activeBp(), val));
    };

    const setNewRow = (val: boolean | undefined) => {
        props.onChange({
            ...current(),
            newRow: val ? true : undefined,
        });
    };

    const setJustify = (val: LayoutAlignment | undefined) => {
        props.onChange({
            ...current(),
            justify: val,
        });
    };

    const setAlign = (val: LayoutAlignment | undefined) => {
        props.onChange({
            ...current(),
            align: val,
        });
    };

    const setOrder = (val: number | undefined) => {
        props.onChange({
            ...current(),
            order: val,
        });
    };

    const formatSpanLabel = (sp: SpanValue): string =>
        sp === "full" ? "full" : `${sp}/${totalTracks()}`;

    const summary = createMemo(() => {
        const parts: string[] = [];
        const colsSummary = formatContainerColumnsSummary(
            props.columns,
            props.tracks,
        );
        if (colsSummary) parts.push(colsSummary);
        const allSp = current().spanAll;
        const allSt = current().startAll;
        if (allSp !== undefined && typeof allSt === "number") {
            parts.push(`${allSt}+${formatSpanLabel(allSp)}`);
        } else if (allSp !== undefined) {
            parts.push(formatSpanLabel(allSp));
        } else if (typeof allSt === "number") {
            parts.push(`@${allSt}`);
        }
        for (const bp of BREAKPOINTS) {
            const sp = current()[bp.spanField];
            const st = current()[bp.startField];
            if (sp !== undefined && typeof st === "number") {
                parts.push(`${bp.key}:${st}+${formatSpanLabel(sp)}`);
            } else if (sp !== undefined) {
                parts.push(`${bp.key}:${formatSpanLabel(sp)}`);
            } else if (typeof st === "number") {
                parts.push(`${bp.key}:@${st}`);
            }
        }
        if (current().newRow) parts.push("new row");
        if (current().justify) parts.push(`justify:${current().justify}`);
        if (current().align) parts.push(`align:${current().align}`);
        if (typeof current().order === "number") {
            parts.push(`#${current().order}`);
        }
        return parts.length > 0 ? parts.join(" · ") : undefined;
    });

    const resetLayout = () => {
        props.onChange({
            spanAll: undefined,
            spanXs: undefined,
            spanSm: undefined,
            spanMd: undefined,
            spanLg: undefined,
            spanXl: undefined,
            startAll: undefined,
            startXs: undefined,
            startSm: undefined,
            startMd: undefined,
            startLg: undefined,
            startXl: undefined,
            newRow: undefined,
            justify: undefined,
            align: undefined,
            order: undefined,
        });
        props.onChangeTracks?.(undefined);
        props.onChangeColumns?.(undefined);
    };

    const advancedCount = createMemo(() => {
        const cur = current();
        let count = 0;
        if (
            cur.startAll !== undefined ||
            BREAKPOINTS.some((b) => cur[b.startField] !== undefined)
        ) {
            count += 1;
        }
        if (cur.justify !== undefined) count += 1;
        if (cur.align !== undefined) count += 1;
        if (cur.order !== undefined) count += 1;
        return count;
    });

    const [advancedOpen, setAdvancedOpen] = createSignal(
        untrack(() => advancedCount() > 0),
    );

    const hasBpOverride = (bp: BreakpointKey | "all"): boolean => {
        const cur = current();
        if (bp === "all") {
            return cur.spanAll !== undefined || cur.startAll !== undefined;
        }
        const cfg = BREAKPOINTS.find((b) => b.key === bp);
        if (!cfg) return false;
        return (
            cur[cfg.spanField] !== undefined ||
            cur[cfg.startField] !== undefined
        );
    };

    const alignSelectItems = ALIGNMENT_OPTIONS.map((opt) => ({
        value: opt.value ?? "__auto__",
        label: opt.label,
    }));

    const activeBpValue = createMemo(() => [activeBp()], {
        equals: arraysShallowEqual,
    });

    const widthPresetValue = createMemo(
        () =>
            currentSpan() === undefined
                ? ["auto"]
                : currentSpan() === "full"
                  ? ["full"]
                  : [String(currentSpan())],
        { equals: arraysShallowEqual },
    );

    const startPresetValue = createMemo(
        () => [
            currentStart() === undefined
                ? "auto"
                : currentStart() === 1
                  ? "left"
                  : currentStart() === centerStart() &&
                      centerStart() !== 1 &&
                      centerStart() !== rightStart()
                    ? "center"
                    : currentStart() === rightStart() && rightStart() !== 1
                      ? "right"
                      : "custom",
        ],
        { equals: arraysShallowEqual },
    );

    return (
        <InspectorSection
            title="Layout"
            icon={LayoutGrid}
            summary={summary()}
            onReset={resetLayout}
            resetLabel="Reset layout"
        >
            <Show when={props.onChangeColumns}>
                {(onCols) => (
                    <ContainerColumnsControl
                        label="Child columns"
                        columns={props.columns}
                        onChange={(next) => onCols()(next)}
                        tracks={props.tracks}
                        onChangeTracks={props.onChangeTracks}
                        onTracksHoldChange={props.onTracksHoldChange}
                    />
                )}
            </Show>

            <div class={layoutGroupStyles}>
                <div class={rowBetweenStyles}>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={mutedLabelStyles}
                    >
                        Breakpoint
                    </Text>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={mutedLabelStyles}
                    >
                        {activeBp() === "all"
                            ? "All sizes"
                            : `${activeBp().toUpperCase()} and up`}
                    </Text>
                </div>
                <ButtonGroup.Root
                    connected
                    selectable="single"
                    size="xsmall"
                    variant="outlined"
                    color="secondary"
                    aria-label="Layout breakpoint"
                    class={buttonGroupFullStyles}
                    value={activeBpValue()}
                    onValueChange={(d) => {
                        const next = d.value[0];
                        if (next) setActiveBp(next as ColumnsScope);
                    }}
                >
                    <ButtonGroup.Button
                        value="all"
                        position="first"
                        label={hasBpOverride("all") ? "All•" : "All"}
                    />
                    {BREAKPOINTS.map((bp, idx) => (
                        <ButtonGroup.Button
                            value={bp.key}
                            position={
                                idx === BREAKPOINTS.length - 1
                                    ? "last"
                                    : "middle"
                            }
                            label={
                                hasBpOverride(bp.key) ? `${bp.key}•` : bp.key
                            }
                        />
                    ))}
                </ButtonGroup.Root>
            </div>

            <div class={layoutGroupStyles}>
                <div class={rowBetweenStyles}>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={mutedLabelStyles}
                    >
                        Width
                    </Text>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={valueReadoutStyles}
                    >
                        {currentSpan() !== undefined
                            ? formatSpanLabel(currentSpan()!)
                            : "Auto"}
                    </Text>
                </div>

                <ButtonGroup.Root
                    connected
                    selectable="single"
                    size="xsmall"
                    variant="outlined"
                    color="secondary"
                    aria-label="Width presets"
                    class={buttonGroupFullStyles}
                    value={widthPresetValue()}
                    onValueChange={(d) => {
                        const next = d.value[0];
                        if (!next) {
                            if (widthPresetValue()[0] === "auto") {
                                setSpan(undefined);
                            }
                            return;
                        }
                        if (next === "auto") setSpan(undefined);
                        else if (next === "full") setSpan("full");
                        else setSpan(Number(next));
                    }}
                >
                    <For
                        each={spanPresets()}
                        keyed={(p) =>
                            p.value === undefined ? "auto" : String(p.value)
                        }
                    >
                        {(preset, idx) => (
                            <ButtonGroup.Button
                                value={
                                    preset().value === undefined
                                        ? "auto"
                                        : String(preset().value)
                                }
                                position={connectedPosition(
                                    idx(),
                                    spanPresets().length,
                                )}
                                label={preset().label}
                            />
                        )}
                    </For>
                </ButtonGroup.Root>

                <Show when={totalTracks() <= MAX_DISCRETE_GRID_BAR_TRACKS}>
                    {(_showGridBar) => (
                        <div
                            class={visualGridBarStyles}
                            style={{
                                "grid-template-columns": `repeat(${totalTracks()}, minmax(0, 1fr))`,
                            }}
                            aria-hidden="true"
                        >
                            <For each={trackCells()} keyed={false}>
                                {(cell) => (
                                    <div
                                        class={gridCellStyles({
                                            filled:
                                                cell() >= effectiveStart() &&
                                                cell() <=
                                                    Math.min(
                                                        totalTracks(),
                                                        effectiveStart() +
                                                            effectiveSpan() -
                                                            1,
                                                    ),
                                        })}
                                    />
                                )}
                            </For>
                        </div>
                    )}
                </Show>

                <Show when={totalTracks() > 1}>
                    {(_canSlideSpan) => (
                        <Slider
                            aria-label={`Column span for ${activeBp()}`}
                            min={1}
                            max={totalTracks()}
                            step={1}
                            value={effectiveSpan()}
                            onValueChange={(ev) => {
                                const n = Array.isArray(ev.value)
                                    ? ev.value[0]
                                    : ev.value;
                                if (
                                    typeof n === "number" &&
                                    Number.isFinite(n)
                                ) {
                                    setSpan(
                                        Math.min(
                                            totalTracks(),
                                            Math.max(1, Math.round(n)),
                                        ),
                                    );
                                }
                            }}
                        />
                    )}
                </Show>
            </div>

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Start on new row
                </Text>
                <Switch
                    aria-label="Start on new row"
                    checked={current().newRow === true}
                    onCheckedChange={(ev) => setNewRow(ev.checked)}
                />
            </div>

            <div>
                <button
                    type="button"
                    class={advancedToggleStyles}
                    aria-expanded={advancedOpen() ? "true" : "false"}
                    onClick={() => setAdvancedOpen((v) => !v)}
                >
                    <span class={sectionTriggerLeftStyles}>
                        <span>Position &amp; alignment</span>
                        <Show when={advancedCount() > 0}>
                            <span class={summaryPillStyles}>
                                {advancedCount()} set
                            </span>
                        </Show>
                    </span>
                    <span
                        class={sectionChevronStyles({ open: advancedOpen() })}
                    >
                        <LucideIcon icon={ChevronDown} size={15} />
                    </span>
                </button>
                <Collapsible open={advancedOpen()}>
                    <div class={advancedBodyStyles}>
                        <div class={layoutGroupStyles}>
                            <div class={rowBetweenStyles}>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={mutedLabelStyles}
                                >
                                    Start column
                                </Text>
                                <Text
                                    as="span"
                                    textStyle="labelSmall"
                                    class={valueReadoutStyles}
                                >
                                    {currentStart() !== undefined
                                        ? `Col ${currentStart()}`
                                        : "Auto"}
                                </Text>
                            </div>
                            <ButtonGroup.Root
                                connected
                                selectable="single"
                                size="xsmall"
                                variant="outlined"
                                color="secondary"
                                aria-label="Start column preset"
                                class={buttonGroupFullStyles}
                                value={startPresetValue()}
                                onValueChange={(d) => {
                                    const next = d.value[0];
                                    if (!next) {
                                        if (startPresetValue()[0] === "auto") {
                                            setStart(undefined);
                                        }
                                        return;
                                    }
                                    if (next === "auto") setStart(undefined);
                                    else if (next === "left") setStart(1);
                                    else if (next === "center") {
                                        setStart(centerStart());
                                    } else if (next === "right") {
                                        setStart(rightStart());
                                    }
                                }}
                            >
                                <ButtonGroup.Button
                                    value="auto"
                                    position="first"
                                    label="Auto"
                                />
                                <ButtonGroup.Button
                                    value="left"
                                    position="middle"
                                    label="Left"
                                />
                                <ButtonGroup.Button
                                    value="center"
                                    position="middle"
                                    label="Center"
                                />
                                <ButtonGroup.Button
                                    value="right"
                                    position="last"
                                    label="Right"
                                />
                            </ButtonGroup.Root>
                            <Show when={maxStart() > 1}>
                                {(_canSlideStart) => (
                                    <Slider
                                        aria-label={`Start column for ${activeBp()}`}
                                        min={1}
                                        max={maxStart()}
                                        step={1}
                                        value={Math.min(
                                            effectiveStart(),
                                            maxStart(),
                                        )}
                                        onValueChange={(ev) => {
                                            const n = Array.isArray(ev.value)
                                                ? ev.value[0]
                                                : ev.value;
                                            if (
                                                typeof n === "number" &&
                                                Number.isFinite(n)
                                            ) {
                                                setStart(
                                                    Math.min(
                                                        maxStart(),
                                                        Math.max(
                                                            1,
                                                            Math.round(n),
                                                        ),
                                                    ),
                                                );
                                            }
                                        }}
                                    />
                                )}
                            </Show>
                        </div>

                        <div class={alignGridStyles}>
                            <Select
                                variant="outlined"
                                label="Horizontal align"
                                value={current().justify ?? "__auto__"}
                                items={alignSelectItems}
                                menuProps={{
                                    class: { root: selectMenuContentStyles },
                                }}
                                onValueChange={(d) => {
                                    if (!d.value) return;
                                    setJustify(
                                        d.value === "__auto__"
                                            ? undefined
                                            : (d.value as LayoutAlignment),
                                    );
                                }}
                            />
                            <Select
                                variant="outlined"
                                label="Vertical align"
                                value={current().align ?? "__auto__"}
                                items={alignSelectItems}
                                menuProps={{
                                    class: { root: selectMenuContentStyles },
                                }}
                                onValueChange={(d) => {
                                    if (!d.value) return;
                                    setAlign(
                                        d.value === "__auto__"
                                            ? undefined
                                            : (d.value as LayoutAlignment),
                                    );
                                }}
                            />
                        </div>

                        <div class={rowBetweenStyles}>
                            <Text
                                as="span"
                                textStyle="labelSmall"
                                class={mutedLabelStyles}
                            >
                                Display order
                            </Text>
                            <div class={orderControlStyles}>
                                <IconButton
                                    type="button"
                                    size="xsmall"
                                    aria-label="Decrease order"
                                    icon={<LucideIcon icon={Minus} size={14} />}
                                    onClick={() =>
                                        setOrder((current().order ?? 0) - 1)
                                    }
                                />
                                <Text
                                    as="span"
                                    textStyle="labelMedium"
                                    class={valueReadoutStyles}
                                >
                                    {current().order !== undefined
                                        ? String(current().order)
                                        : "Auto"}
                                </Text>
                                <IconButton
                                    type="button"
                                    size="xsmall"
                                    aria-label="Increase order"
                                    icon={<LucideIcon icon={Plus} size={14} />}
                                    onClick={() =>
                                        setOrder((current().order ?? 0) + 1)
                                    }
                                />
                                <ActionTooltip text="Reset order to auto">
                                    <IconButton
                                        type="button"
                                        size="xsmall"
                                        disabled={current().order === undefined}
                                        aria-label="Reset order to auto"
                                        icon={
                                            <LucideIcon
                                                icon={RotateCcw}
                                                size={13}
                                            />
                                        }
                                        onClick={() => setOrder(undefined)}
                                    />
                                </ActionTooltip>
                            </div>
                        </div>
                    </div>
                </Collapsible>
            </div>
        </InspectorSection>
    );
}

export function VisibilitySection(props: {
    readonly path: string;
    readonly value: string;
    readonly hasComplexCondition?: boolean;
    readonly onChange: (path: string, value: string) => void;
}): SolidElement {
    const summary = createMemo(() => {
        if (props.hasComplexCondition && !props.path.trim()) {
            return "Complex expr";
        }
        const p = props.path.trim();
        if (!p) return undefined;
        return props.value.trim() ? `${p} == ${props.value.trim()}` : p;
    });

    return (
        <InspectorSection
            title="Conditional visibility"
            icon={Eye}
            summary={summary()}
            onReset={() => props.onChange("", "")}
            resetLabel="Clear condition"
        >
            <Show when={props.hasComplexCondition && !props.path.trim()}>
                <Text as="p" textStyle="bodySmall" class={mutedLabelStyles}>
                    Complex visibility expression is active and preserved on
                    edits. Entering a simple rule below replaces it.
                </Text>
            </Show>
            <div class={gridTwoStyles}>
                <TextField
                    variant="outlined"
                    label="When path"
                    placeholder="/needsShipping"
                    value={props.path}
                    onValueChange={(d) => props.onChange(d.value, props.value)}
                />
                <TextField
                    variant="outlined"
                    label="Equals"
                    placeholder="true"
                    value={props.value}
                    onValueChange={(d) => props.onChange(props.path, d.value)}
                />
            </div>
        </InspectorSection>
    );
}
