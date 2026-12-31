import type {
    ContainerColumns,
    LayoutAlignment,
    LayoutBreakpoint,
    LayoutHints,
} from "@formgraph/schema";

export const DEFAULT_TRACKS = 12;

export const LAYOUT_BREAKPOINTS: readonly LayoutBreakpoint[] = [
    "xs",
    "sm",
    "md",
    "lg",
    "xl",
];

export const LAYOUT_ALIGNMENTS: readonly LayoutAlignment[] = [
    "start",
    "center",
    "end",
    "stretch",
];

const ALIGNMENT_SET = new Set<string>(LAYOUT_ALIGNMENTS);

export type ResponsiveTrackMap = Partial<Record<LayoutBreakpoint, number>>;

export interface NormalizedNodeLayout {
    readonly span?: ResponsiveTrackMap;
    readonly start?: ResponsiveTrackMap;
    readonly newRow: boolean;
    readonly justify?: LayoutAlignment;
    readonly align?: LayoutAlignment;
    readonly order?: number;
}

export interface GridLayoutInputItem {
    readonly id: string;
    readonly layout?: LayoutHints;
}

export interface GridSolveOptions {
    readonly breakpoint?: LayoutBreakpoint;
    readonly columns?: ContainerColumns;
    readonly defaultSpan?: number;
    readonly tracks?: number;
    readonly gridColumns?: number;
}

export interface SolvedGridItem<
    T extends GridLayoutInputItem = GridLayoutInputItem,
> {
    readonly id: string;
    readonly item: T;
    readonly row: number;
    readonly colStart: number;
    readonly colSpan: number;
    readonly colEnd: number;
    readonly justify?: LayoutAlignment;
    readonly align?: LayoutAlignment;
    readonly order: number;
}

export interface SolvedGridLayout<
    T extends GridLayoutInputItem = GridLayoutInputItem,
> {
    readonly gridColumns: number;
    readonly breakpoint: LayoutBreakpoint;
    readonly defaultSpan: number;
    readonly rowCount: number;
    readonly items: readonly SolvedGridItem<T>[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalizes a total grid column count (default `12`, minimum `1`).
 */
export function clampTracks(gridColumns?: unknown): number {
    if (
        typeof gridColumns === "number" &&
        Number.isFinite(gridColumns) &&
        gridColumns >= 1
    ) {
        return Math.max(1, Math.round(gridColumns));
    }
    return DEFAULT_TRACKS;
}

/**
 * Clamps a numeric track value (span or column start) into `1..gridColumns`.
 * Also resolves `"full"` to `gridColumns`.
 */
export function clampTrack(
    value: unknown,
    gridColumns = DEFAULT_TRACKS,
): number | undefined {
    const max = clampTracks(gridColumns);
    if (value === "full") {
        return max;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return undefined;
    }
    return Math.min(max, Math.max(1, Math.round(value)));
}

/**
 * Validates whether a value is a supported `LayoutAlignment`.
 */
export function isLayoutAlignment(value: unknown): value is LayoutAlignment {
    return typeof value === "string" && ALIGNMENT_SET.has(value);
}

/**
 * Converts a container column count (e.g. `2` columns per row) to an equal-width
 * default track span within `gridColumns` (e.g. `6` in a 12-column grid).
 */
export function columnsToDefaultSpan(
    columns: unknown,
    gridColumns = DEFAULT_TRACKS,
): number | undefined {
    if (
        typeof columns !== "number" ||
        !Number.isFinite(columns) ||
        columns < 1
    ) {
        return undefined;
    }
    const total = clampTracks(gridColumns);
    const count = Math.max(1, Math.round(columns));
    return Math.max(1, Math.min(total, Math.floor(total / count)));
}

/**
 * Normalizes a responsive track value (`span` or `start`) — either a scalar
 * number / `"full"` (applies to all breakpoints starting at `xs`) or a
 * breakpoint map — clamping each present value into `1..gridColumns`.
 */
export function normalizeResponsiveTracks(
    map: unknown,
    gridColumns = DEFAULT_TRACKS,
): ResponsiveTrackMap | undefined {
    const total = clampTracks(gridColumns);
    if (typeof map === "number" || map === "full") {
        const clamped = clampTrack(map, total);
        return clamped !== undefined ? { xs: clamped } : undefined;
    }
    if (!isPlainRecord(map)) return undefined;
    const out: ResponsiveTrackMap = {};
    let hasAny = false;
    for (const bp of LAYOUT_BREAKPOINTS) {
        const clamped = clampTrack(map[bp], total);
        if (clamped !== undefined) {
            out[bp] = clamped;
            hasAny = true;
        }
    }
    return hasAny ? out : undefined;
}

/**
 * Normalizes `layout.columns` (numeric shorthand or responsive breakpoint map)
 * into a responsive map of default item spans.
 *
 * Numeric shorthand (e.g. `columns: 2`) applies across all breakpoints (`xs`
 * upwards), matching scalar `layout.span` and `layout.start`.
 */
export function normalizeContainerColumns(
    // oxlint-disable-next-line typescript/no-redundant-type-constituents -- keep ContainerColumns in signature for IDE docs while accepting untrusted runtime input
    columns: ContainerColumns | unknown,
    gridColumns = DEFAULT_TRACKS,
): ResponsiveTrackMap | undefined {
    const total = clampTracks(gridColumns);
    if (typeof columns === "number") {
        const span = columnsToDefaultSpan(columns, total);
        return span !== undefined ? { xs: span } : undefined;
    }
    if (!isPlainRecord(columns)) return undefined;
    const out: ResponsiveTrackMap = {};
    let hasAny = false;
    for (const bp of LAYOUT_BREAKPOINTS) {
        const span = columnsToDefaultSpan(columns[bp], total);
        if (span !== undefined) {
            out[bp] = span;
            hasAny = true;
        }
    }
    return hasAny ? out : undefined;
}

/**
 * Resolves a mobile-first cascading value at `breakpoint` (`xs -> sm -> md -> lg -> xl`).
 */
export function resolveBreakpointValue<T>(
    map: Partial<Record<LayoutBreakpoint, T>> | undefined,
    breakpoint: LayoutBreakpoint,
    fallback: T,
): T {
    if (!map) return fallback;
    let resolved: T = fallback;
    for (const bp of LAYOUT_BREAKPOINTS) {
        const v = map[bp];
        if (v !== undefined) {
            resolved = v;
        }
        if (bp === breakpoint) {
            break;
        }
    }
    return resolved;
}

/**
 * Normalizes raw `LayoutHints` into canonical clamped values.
 */
export function normalizeNodeLayout(
    layout: LayoutHints | undefined,
    gridColumns = DEFAULT_TRACKS,
): NormalizedNodeLayout {
    if (!layout) {
        return { newRow: false };
    }
    const total = clampTracks(gridColumns);
    const span = normalizeResponsiveTracks(layout.span, total);
    const start = normalizeResponsiveTracks(layout.start, total);
    const justify = isLayoutAlignment(layout.justify)
        ? layout.justify
        : undefined;
    const align = isLayoutAlignment(layout.align) ? layout.align : undefined;
    const order =
        typeof layout.order === "number" && Number.isFinite(layout.order)
            ? Math.round(layout.order)
            : undefined;
    return {
        ...(span ? { span } : {}),
        ...(start ? { start } : {}),
        newRow: layout.newRow === true,
        ...(justify ? { justify } : {}),
        ...(align ? { align } : {}),
        ...(order !== undefined ? { order } : {}),
    };
}

/**
 * Returns `true` when CSS Grid renderers need an explicit full-row break
 * element before the item — specifically when `newRow: true` is combined with
 * a `start` column greater than `1` (since `grid-column-start: 1` alone is
 * overridden by the explicit `start`).
 */
export function needsRowBreak(layout: LayoutHints | undefined): boolean {
    if (layout?.newRow !== true) {
        return false;
    }
    if (typeof layout.start === "number") {
        return Number.isFinite(layout.start) && Math.round(layout.start) > 1;
    }
    if (!isPlainRecord(layout.start)) {
        return false;
    }
    for (const bp of LAYOUT_BREAKPOINTS) {
        const v = layout.start[bp];
        if (typeof v === "number" && Number.isFinite(v) && Math.round(v) > 1) {
            return true;
        }
    }
    return false;
}

/**
 * Deterministic 2D grid placement solver for non-CSS-Grid targets (React Native,
 * PDF, TUI, visual-builder geometry) and cross-platform layout verification.
 */
export function solveGridLayout<T extends GridLayoutInputItem>(
    items: readonly T[],
    options: GridSolveOptions = {},
): SolvedGridLayout<T> {
    const gridColumns = clampTracks(options.tracks ?? options.gridColumns);
    const breakpoint = options.breakpoint ?? "sm";
    const containerSpans = normalizeContainerColumns(
        options.columns,
        gridColumns,
    );
    const baseFallback =
        clampTrack(options.defaultSpan, gridColumns) ?? gridColumns;
    const defaultSpan = resolveBreakpointValue(
        containerSpans,
        breakpoint,
        breakpoint === "xs" ? gridColumns : baseFallback,
    );

    const indexed = items.map((item, sourceIndex) => {
        const normalized = normalizeNodeLayout(item.layout, gridColumns);
        return {
            item,
            sourceIndex,
            normalized,
            order: normalized.order ?? 0,
        };
    });

    indexed.sort((a, b) =>
        a.order !== b.order ? a.order - b.order : a.sourceIndex - b.sourceIndex,
    );

    const placed: SolvedGridItem<T>[] = [];
    let row = 1;
    let cursorCol = 1;

    for (const entry of indexed) {
        const { item, normalized, order } = entry;
        const requestedSpan = resolveBreakpointValue(
            normalized.span,
            breakpoint,
            defaultSpan,
        );
        const explicitStart = resolveBreakpointValue<number | undefined>(
            normalized.start,
            breakpoint,
            undefined,
        );

        if (normalized.newRow && cursorCol > 1) {
            row += 1;
            cursorCol = 1;
        }

        let colStart: number;
        if (explicitStart !== undefined) {
            if (explicitStart < cursorCol) {
                row += 1;
            }
            colStart = Math.min(explicitStart, gridColumns);
        } else {
            if (cursorCol > 1 && cursorCol + requestedSpan - 1 > gridColumns) {
                row += 1;
                cursorCol = 1;
            }
            colStart = cursorCol;
        }

        const colSpan = Math.max(
            1,
            Math.min(requestedSpan, gridColumns - colStart + 1),
        );
        const colEnd = colStart + colSpan - 1;

        placed.push({
            id: item.id,
            item,
            row,
            colStart,
            colSpan,
            colEnd,
            ...(normalized.justify ? { justify: normalized.justify } : {}),
            ...(normalized.align ? { align: normalized.align } : {}),
            order,
        });

        cursorCol = colEnd + 1;
    }

    const rowCount = placed.length > 0 ? placed[placed.length - 1]!.row : 0;

    return {
        gridColumns,
        breakpoint,
        defaultSpan,
        rowCount,
        items: placed,
    };
}

export interface StartColumnPositions {
    readonly maxStart: number;
    readonly centerStart: number;
    readonly rightStart: number;
}

/**
 * Computes 1-based start column bounds and alignment anchors for an item of
 * width `span` within a `gridColumns`-track grid.
 */
export function computeStartColumnPositions(
    span: number,
    gridColumns = DEFAULT_TRACKS,
): StartColumnPositions {
    const total = clampTracks(gridColumns);
    const effectiveSpan = clampTrack(span, total) ?? total;
    const maxStart = Math.max(1, total + 1 - effectiveSpan);
    return {
        maxStart,
        centerStart: Math.max(1, Math.floor((total - effectiveSpan) / 2) + 1),
        rightStart: maxStart,
    };
}

export interface TrackFraction {
    readonly numerator: number;
    readonly denominator: number;
    readonly tracks: number;
}

const STANDARD_TRACK_FRACTIONS: readonly (readonly [number, number])[] = [
    [2, 3],
    [1, 2],
    [1, 3],
    [1, 4],
];

/**
 * Returns standard fractional widths (`2/3`, `1/2`, `1/3`, `1/4`) that divide
 * `gridColumns` cleanly into whole track counts (`1 <= tracks < gridColumns`).
 */
export function computeDivisibleTrackFractions(
    gridColumns = DEFAULT_TRACKS,
): readonly TrackFraction[] {
    const total = clampTracks(gridColumns);
    const result: TrackFraction[] = [];
    for (const [numerator, denominator] of STANDARD_TRACK_FRACTIONS) {
        if ((total * numerator) % denominator === 0) {
            const tracks = (total * numerator) / denominator;
            if (tracks >= 1 && tracks < total) {
                result.push({ numerator, denominator, tracks });
            }
        }
    }
    return result;
}
