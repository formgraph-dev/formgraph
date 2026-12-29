import { css, cva } from "$css";
import type {
    ContainerColumns,
    LayoutAlignment,
    LayoutBreakpoint,
    SpanValue,
} from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Chip } from "@pureform/solid-web/chip";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Slider } from "@pureform/solid-web/slider";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
    ChevronDown,
    ChevronUp,
    Eye,
    type IconNode,
    LayoutGrid,
    Minus,
    Plus,
    RotateCcw,
    X,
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

const sectionRootStyles = css({
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
});

const sectionHeaderRowStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.25rem",
    paddingInlineEnd: "0.25rem",
});

const sectionTriggerStyles = css({
    flex: "1 1 auto",
    minWidth: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    padding: "0.5rem 0.75rem",
    background: "transparent",
    border: "none",
    cursor: "pointer",
    color: "onSurface",
    textAlign: "start",
    borderRadius: "medium",
    _hover: {
        backgroundColor: "surfaceContainerLow",
    },
});

const sectionTriggerLeftStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.45rem",
    minWidth: "0",
    flexWrap: "wrap",
});

const sectionIconStyles = css({
    display: "inline-flex",
    color: "onSurfaceVariant",
    flexShrink: 0,
});

const summaryPillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    padding: "0.08rem 0.45rem",
    borderRadius: "full",
    backgroundColor: "secondaryContainer",
    color: "onSecondaryContainer",
    textStyle: "labelSmall",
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
    padding: "0.25rem 0.75rem 0.75rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const chipRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.35rem",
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
    readonly children: SolidElement;
}

export function InspectorSection(props: InspectorSectionProps): SolidElement {
    const [open, setOpen] = createSignal(props.defaultOpen ?? false);

    return (
        <div class={sectionRootStyles}>
            <div class={sectionHeaderRowStyles}>
                <button
                    type="button"
                    class={sectionTriggerStyles}
                    aria-expanded={open() ? "true" : "false"}
                    onClick={() => setOpen((v) => !v)}
                >
                    <span class={sectionTriggerLeftStyles}>
                        <Show when={props.icon}>
                            {(ic) => (
                                <span class={sectionIconStyles}>
                                    <LucideIcon icon={ic()} size={14} />
                                </span>
                            )}
                        </Show>
                        <Text as="span" textStyle="labelMedium">
                            {props.title}
                        </Text>
                        <Show when={props.summary}>
                            {(sum) => (
                                <span class={summaryPillStyles}>{sum()}</span>
                            )}
                        </Show>
                    </span>
                    <span class={sectionIconStyles}>
                        <LucideIcon
                            icon={open() ? ChevronUp : ChevronDown}
                            size={15}
                        />
                    </span>
                </button>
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
                                color="error"
                                aria-label={
                                    props.resetLabel ??
                                    `Reset ${props.title.toLowerCase()}`
                                }
                                icon={<LucideIcon icon={RotateCcw} size={14} />}
                                onClick={() => props.onReset?.()}
                            />
                        </ActionTooltip>
                    )}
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

    const visibleColumnChoices = createMemo(() =>
        COLUMN_CHOICES.filter(
            (col) => col === undefined || col <= activeTracks(),
        ),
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

    return (
        <>
            <Show when={props.onChangeTracks}>
                {(onTracks) => (
                    <>
                        <div class={rowBetweenStyles}>
                            <Text
                                as="span"
                                textStyle="labelSmall"
                                class={mutedLabelStyles}
                            >
                                Tracks ({props.tracks ?? "12 · default"})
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
                                <Text as="span" textStyle="labelMedium">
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
                            </div>
                        </div>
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
                        <div class={rowBetweenStyles}>
                            <Text
                                as="span"
                                textStyle="labelSmall"
                                class={mutedLabelStyles}
                            >
                                Track presets
                            </Text>
                            <div class={chipRowStyles}>
                                <For each={TRACK_PRESETS} keyed={false}>
                                    {(preset) => (
                                        <Chip
                                            type="button"
                                            density="-2"
                                            label={
                                                preset() === undefined
                                                    ? "Auto"
                                                    : `${preset()}`
                                            }
                                            selected={props.tracks === preset()}
                                            onSelectedChange={() =>
                                                onTracks()(preset())
                                            }
                                        />
                                    )}
                                </For>
                            </div>
                        </div>
                    </>
                )}
            </Show>
            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    {props.label ?? "Columns"}
                </Text>
                <div class={chipRowStyles}>
                    <Chip
                        type="button"
                        density="-2"
                        label={
                            typeof props.columns === "number"
                                ? `All · ${props.columns}`
                                : "All"
                        }
                        selected={scope() === "all"}
                        onSelectedChange={() => setScope("all")}
                    />
                    <For each={BREAKPOINTS} keyed={(b) => b.key}>
                        {(bp) => {
                            const bpVal = () =>
                                props.columns &&
                                typeof props.columns === "object"
                                    ? props.columns[bp().key]
                                    : undefined;
                            return (
                                <Chip
                                    type="button"
                                    density="-2"
                                    label={
                                        bpVal() !== undefined
                                            ? `${bp().key} · ${bpVal()}`
                                            : bp().key
                                    }
                                    selected={scope() === bp().key}
                                    onSelectedChange={() => setScope(bp().key)}
                                />
                            );
                        }}
                    </For>
                </div>
            </div>
            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    {scope() === "all"
                        ? "Default columns"
                        : `Columns (${scope()})`}
                </Text>
                <div class={chipRowStyles}>
                    <For each={visibleColumnChoices()} keyed={false}>
                        {(col) => (
                            <Chip
                                type="button"
                                density="-2"
                                label={
                                    col() === undefined ? "Auto" : `${col()}`
                                }
                                selected={activeValue() === col()}
                                onSelectedChange={() => selectColumns(col())}
                            />
                        )}
                    </For>
                </div>
            </div>
        </>
    );
}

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
    const totalTracks = createMemo(() =>
        Math.max(1, Math.round(props.containerTracks ?? 12)),
    );

    const resolveSpanCount = (
        val: SpanValue | undefined,
        fallback: number,
    ): number => {
        const total = totalTracks();
        if (val === "full") return total;
        if (typeof val === "number" && Number.isFinite(val)) {
            return Math.min(total, Math.max(1, Math.round(val)));
        }
        return fallback;
    };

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
        const fractions: readonly [number, number, string][] = [
            [2, 3, "⅔"],
            [1, 2, "½"],
            [1, 3, "⅓"],
            [1, 4, "¼"],
        ];
        for (const [num, den, label] of fractions) {
            if ((total * num) % den === 0) {
                const count = (total * num) / den;
                if (count >= 1 && count < total) {
                    presets.push({ value: count, label });
                }
            }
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

    const effectiveSpan = createMemo(() => {
        const cur = current();
        const cfg = activeBpConfig();
        const total = totalTracks();
        if (!cfg) return resolveSpanCount(cur.spanAll, total);
        let resolved: SpanValue | undefined = cur.spanAll;
        for (const bp of BREAKPOINTS) {
            const v = cur[bp.spanField];
            if (v !== undefined) resolved = v;
            if (bp.key === cfg.key) break;
        }
        return resolveSpanCount(resolved, total);
    });

    const effectiveStart = createMemo(() => {
        const cur = current();
        const cfg = activeBpConfig();
        const total = totalTracks();
        if (!cfg) {
            return Math.min(total, Math.max(1, cur.startAll ?? 1));
        }
        let resolved: number | undefined = cur.startAll;
        for (const bp of BREAKPOINTS) {
            const v = cur[bp.startField];
            if (v !== undefined) resolved = v;
            if (bp.key === cfg.key) break;
        }
        return Math.min(total, Math.max(1, resolved ?? 1));
    });

    const maxStart = createMemo(() =>
        Math.max(1, totalTracks() + 1 - effectiveSpan()),
    );

    const setSpan = (val: SpanValue | undefined) => {
        const nextSpan = val;
        const cur = current();
        const cfg = activeBpConfig();
        const total = totalTracks();
        const nextSpanCount =
            nextSpan !== undefined
                ? resolveSpanCount(nextSpan, total)
                : undefined;
        if (!cfg) {
            const curStart = cur.startAll;
            const clampedStart =
                nextSpanCount !== undefined && curStart !== undefined
                    ? Math.min(curStart, Math.max(1, total + 1 - nextSpanCount))
                    : curStart;
            props.onChange({
                ...cur,
                spanAll: nextSpan,
                spanXs: undefined,
                spanSm: undefined,
                spanMd: undefined,
                spanLg: undefined,
                spanXl: undefined,
                startAll: clampedStart,
            });
            return;
        }
        const startField = cfg.startField;
        const explicitStart = cur[startField];
        const inheritedStart = effectiveStart();
        const maxAllowedStart =
            nextSpanCount !== undefined
                ? Math.max(1, total + 1 - nextSpanCount)
                : total;
        const nextStart =
            nextSpanCount !== undefined && inheritedStart > maxAllowedStart
                ? maxAllowedStart
                : explicitStart;
        const preserveSpanBaseline =
            cur.spanAll !== undefined && cfg.key !== "xs"
                ? { spanXs: cur.spanXs ?? cur.spanAll }
                : {};
        const preserveStartBaseline =
            nextStart !== explicitStart &&
            cur.startAll !== undefined &&
            cfg.key !== "xs"
                ? { startAll: undefined, startXs: cur.startXs ?? cur.startAll }
                : {};
        props.onChange({
            ...cur,
            ...preserveSpanBaseline,
            ...preserveStartBaseline,
            spanAll: undefined,
            [cfg.spanField]: nextSpan,
            [startField]: nextStart,
        });
    };

    const setStart = (val: number | undefined) => {
        const cur = current();
        const cfg = activeBpConfig();
        if (!cfg) {
            props.onChange({
                ...cur,
                startAll: val,
                startXs: undefined,
                startSm: undefined,
                startMd: undefined,
                startLg: undefined,
                startXl: undefined,
            });
            return;
        }
        const preserveStartBaseline =
            cur.startAll !== undefined && cfg.key !== "xs"
                ? { startXs: cur.startXs ?? cur.startAll }
                : {};
        props.onChange({
            ...cur,
            ...preserveStartBaseline,
            startAll: undefined,
            [cfg.startField]: val,
        });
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

    const centerStart = createMemo(() =>
        Math.max(1, Math.floor((totalTracks() - effectiveSpan()) / 2) + 1),
    );
    const rightStart = createMemo(() =>
        Math.max(1, totalTracks() + 1 - effectiveSpan()),
    );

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

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Breakpoint
                </Text>
                <div class={chipRowStyles}>
                    <Chip
                        type="button"
                        density="-2"
                        label={(() => {
                            const sp = current().spanAll;
                            const st = current().startAll;
                            if (sp !== undefined && st !== undefined) {
                                return `All · @${st}/${sp}`;
                            }
                            if (sp !== undefined) return `All · ${sp}`;
                            if (st !== undefined) return `All · @${st}`;
                            return "All";
                        })()}
                        selected={activeBp() === "all"}
                        onSelectedChange={() => setActiveBp("all")}
                    />
                    <For each={BREAKPOINTS} keyed={(b) => b.key}>
                        {(bp) => {
                            const badge = () => {
                                const sp = current()[bp().spanField];
                                const st = current()[bp().startField];
                                if (sp !== undefined && st !== undefined) {
                                    return `${bp().key} · @${st}/${sp}`;
                                }
                                if (sp !== undefined) {
                                    return `${bp().key} · ${sp}`;
                                }
                                if (st !== undefined) {
                                    return `${bp().key} · @${st}`;
                                }
                                return bp().key;
                            };
                            return (
                                <Chip
                                    type="button"
                                    density="-2"
                                    label={badge()}
                                    selected={activeBp() === bp().key}
                                    onSelectedChange={() =>
                                        setActiveBp(bp().key)
                                    }
                                />
                            );
                        }}
                    </For>
                </div>
            </div>

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Width ({activeBp()}:{" "}
                    {currentSpan() !== undefined
                        ? formatSpanLabel(currentSpan()!)
                        : "auto"}
                    )
                </Text>
                <div class={chipRowStyles}>
                    <For each={spanPresets()} keyed={(p) => p.label}>
                        {(preset) => (
                            <Chip
                                type="button"
                                density="-2"
                                label={preset().label}
                                selected={currentSpan() === preset().value}
                                onSelectedChange={() => setSpan(preset().value)}
                            />
                        )}
                    </For>
                </div>
            </div>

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
                            if (typeof n === "number" && Number.isFinite(n)) {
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

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Start column ({activeBp()}:{" "}
                    {currentStart() !== undefined
                        ? `col ${currentStart()}`
                        : "auto"}
                    )
                </Text>
                <div class={chipRowStyles}>
                    <Chip
                        type="button"
                        density="-2"
                        label="Auto"
                        selected={currentStart() === undefined}
                        onSelectedChange={() => setStart(undefined)}
                    />
                    <Chip
                        type="button"
                        density="-2"
                        label="Left"
                        selected={currentStart() === 1}
                        onSelectedChange={() => setStart(1)}
                    />
                    <Chip
                        type="button"
                        density="-2"
                        label="Center"
                        selected={
                            currentStart() !== undefined &&
                            currentStart() === centerStart() &&
                            centerStart() !== 1 &&
                            centerStart() !== rightStart()
                        }
                        onSelectedChange={() => setStart(centerStart())}
                    />
                    <Chip
                        type="button"
                        density="-2"
                        label="Right"
                        selected={
                            currentStart() !== undefined &&
                            currentStart() === rightStart() &&
                            rightStart() !== 1
                        }
                        onSelectedChange={() => setStart(rightStart())}
                    />
                </div>
            </div>

            <Show when={maxStart() > 1}>
                {(_canSlideStart) => (
                    <Slider
                        aria-label={`Start column for ${activeBp()}`}
                        min={1}
                        max={maxStart()}
                        step={1}
                        value={Math.min(effectiveStart(), maxStart())}
                        onValueChange={(ev) => {
                            const n = Array.isArray(ev.value)
                                ? ev.value[0]
                                : ev.value;
                            if (typeof n === "number" && Number.isFinite(n)) {
                                setStart(
                                    Math.min(
                                        maxStart(),
                                        Math.max(1, Math.round(n)),
                                    ),
                                );
                            }
                        }}
                    />
                )}
            </Show>

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Row flow
                </Text>
                <div class={chipRowStyles}>
                    <Chip
                        type="button"
                        density="-2"
                        label="Auto"
                        selected={!current().newRow}
                        onSelectedChange={() => setNewRow(undefined)}
                    />
                    <Chip
                        type="button"
                        density="-2"
                        label="New row"
                        selected={current().newRow === true}
                        onSelectedChange={() => setNewRow(true)}
                    />
                </div>
            </div>

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Horizontal align
                </Text>
                <div class={chipRowStyles}>
                    <For each={ALIGNMENT_OPTIONS} keyed={(o) => o.label}>
                        {(opt) => (
                            <Chip
                                type="button"
                                density="-2"
                                label={opt().label}
                                selected={current().justify === opt().value}
                                onSelectedChange={() => setJustify(opt().value)}
                            />
                        )}
                    </For>
                </div>
            </div>

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Vertical align
                </Text>
                <div class={chipRowStyles}>
                    <For each={ALIGNMENT_OPTIONS} keyed={(o) => o.label}>
                        {(opt) => (
                            <Chip
                                type="button"
                                density="-2"
                                label={opt().label}
                                selected={current().align === opt().value}
                                onSelectedChange={() => setAlign(opt().value)}
                            />
                        )}
                    </For>
                </div>
            </div>

            <div class={rowBetweenStyles}>
                <Text as="span" textStyle="labelSmall" class={mutedLabelStyles}>
                    Order
                </Text>
                <div class={orderControlStyles}>
                    <IconButton
                        type="button"
                        size="xsmall"
                        aria-label="Decrease order"
                        icon={<LucideIcon icon={Minus} size={14} />}
                        onClick={() => setOrder((current().order ?? 0) - 1)}
                    />
                    <Text as="span" textStyle="labelMedium">
                        {current().order !== undefined
                            ? String(current().order)
                            : "Auto"}
                    </Text>
                    <IconButton
                        type="button"
                        size="xsmall"
                        aria-label="Increase order"
                        icon={<LucideIcon icon={Plus} size={14} />}
                        onClick={() => setOrder((current().order ?? 0) + 1)}
                    />
                    <Show when={current().order !== undefined}>
                        {(_hasOrder) => (
                            <IconButton
                                type="button"
                                size="xsmall"
                                aria-label="Reset order to auto"
                                icon={<LucideIcon icon={X} size={14} />}
                                onClick={() => setOrder(undefined)}
                            />
                        )}
                    </Show>
                </div>
            </div>
        </InspectorSection>
    );
}

export function VisibilitySection(props: {
    readonly path: string;
    readonly value: string;
    readonly onChange: (path: string, value: string) => void;
}): SolidElement {
    const summary = createMemo(() => {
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
