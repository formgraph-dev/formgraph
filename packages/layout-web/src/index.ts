import {
    clampGridColumns,
    clampTrack,
    DEFAULT_GRID_COLUMNS,
    LAYOUT_BREAKPOINTS,
    needsRowBreak,
    normalizeContainerColumns,
    normalizeNodeLayout,
} from "@formgraph/layout-core";
import type { ContainerColumns, LayoutHints } from "@formgraph/schema";

export {
    clampGridColumns,
    clampTrack,
    columnsToDefaultSpan,
    DEFAULT_GRID_COLUMNS,
    isLayoutAlignment,
    LAYOUT_ALIGNMENTS,
    LAYOUT_BREAKPOINTS,
    needsRowBreak,
    normalizeContainerColumns,
    normalizeNodeLayout,
    normalizeResponsiveTracks,
    resolveBreakpointValue,
    solveGridLayout,
    type GridLayoutInputItem,
    type GridSolveOptions,
    type NormalizedNodeLayout,
    type ResponsiveTrackMap,
    type SolvedGridItem,
    type SolvedGridLayout,
} from "@formgraph/layout-core";

export const ROW_BREAK_ATTR = "data-fg-row-break";

export interface NodeLayoutStyleOptions {
    readonly tracks?: number;
    readonly gridColumns?: number;
}

export interface ContainerColumnsStyleOptions {
    readonly fallbackDefaultSpan?: number;
    readonly tracks?: number;
    readonly gridColumns?: number;
}

export interface PointerSpanInput {
    readonly clientX: number;
    readonly itemLeft: number;
    readonly gridWidth: number;
    readonly tracks?: number;
    readonly gridColumns?: number;
}

/**
 * Maps `LayoutHints` to CSS custom properties and inline style declarations
 * for a CSS Grid container:
 * - `span.{xs..xl}` -> `--fg-span-{xs..xl}` (`1..gridColumns`)
 * - `start.{xs..xl}` -> `--fg-start-{xs..xl}` (`1..gridColumns`)
 * - `newRow: true` -> `--fg-start-base: "1"` (fallback start column when no breakpoint `start` is set;
 *   pair with `needsRowBreak(layout)` for a zero-height break element when `start > 1`)
 * - `justify` -> `justifySelf`
 * - `align` -> `alignSelf`
 * - `order` -> `order`
 */
export function resolveNodeLayoutStyle(
    layout: LayoutHints | undefined,
    options?: NodeLayoutStyleOptions,
): Record<string, string | number> | undefined {
    if (!layout) return undefined;
    const gridColumns = clampGridColumns(
        options?.tracks ?? options?.gridColumns,
    );
    const normalized = normalizeNodeLayout(layout, gridColumns);
    const style: Record<string, string | number> = {};

    if (normalized.start) {
        for (const bp of LAYOUT_BREAKPOINTS) {
            const v = normalized.start[bp];
            if (v !== undefined) {
                style[`--fg-start-${bp}`] = String(v);
                style[`--fg-max-span-${bp}`] = String(
                    Math.max(1, gridColumns - v + 1),
                );
            }
        }
    }

    if (normalized.span) {
        let inheritedStart: number | undefined;
        let inheritedSpan: number | undefined;
        let lastEmittedSpan: number | undefined;
        for (const bp of LAYOUT_BREAKPOINTS) {
            const startAtBp = normalized.start?.[bp];
            if (startAtBp !== undefined) {
                inheritedStart = startAtBp;
            }
            const spanAtBp = normalized.span[bp];
            if (spanAtBp !== undefined) {
                inheritedSpan = spanAtBp;
            }
            if (inheritedSpan !== undefined) {
                const maxSpan =
                    inheritedStart !== undefined
                        ? Math.max(1, gridColumns - inheritedStart + 1)
                        : gridColumns;
                const clampedSpan = Math.min(inheritedSpan, maxSpan);
                if (
                    spanAtBp !== undefined ||
                    (startAtBp !== undefined && clampedSpan !== lastEmittedSpan)
                ) {
                    style[`--fg-span-${bp}`] = String(clampedSpan);
                    lastEmittedSpan = clampedSpan;
                }
            }
        }
    }

    if (normalized.newRow) {
        style["--fg-start-base"] = "1";
    }
    if (normalized.justify) {
        style["justifySelf"] = normalized.justify;
    }
    if (normalized.align) {
        style["alignSelf"] = normalized.align;
    }
    if (normalized.order !== undefined) {
        style["order"] = normalized.order;
    }

    return Object.keys(style).length > 0 ? style : undefined;
}

/**
 * Maps `layout.columns` (numeric shorthand or responsive `{ xs..xl }` map)
 * to `--fg-default-span-{xs..xl}` / `--fg-default-span` (and `--fg-grid-columns`
 * when `gridColumns !== 12`) on a CSS Grid container.
 */
export function resolveContainerColumnsStyle(
    // oxlint-disable-next-line typescript/no-redundant-type-constituents -- keep ContainerColumns in signature for IDE docs while accepting untrusted runtime input
    columns: ContainerColumns | unknown,
    optionsOrFallback?: number | ContainerColumnsStyleOptions,
): Record<string, string> | undefined {
    const options: ContainerColumnsStyleOptions =
        typeof optionsOrFallback === "number"
            ? { fallbackDefaultSpan: optionsOrFallback }
            : (optionsOrFallback ?? {});

    const gridColumns = clampGridColumns(options.tracks ?? options.gridColumns);
    const normalized = normalizeContainerColumns(columns, gridColumns);
    const style: Record<string, string> = {};

    if (gridColumns !== DEFAULT_GRID_COLUMNS) {
        style["--fg-grid-columns"] = String(gridColumns);
    }

    if (normalized) {
        for (const bp of LAYOUT_BREAKPOINTS) {
            const v = normalized[bp];
            if (v !== undefined) {
                style[`--fg-default-span-${bp}`] = String(v);
            }
        }
        if (normalized.sm !== undefined) {
            style["--fg-default-span"] = String(normalized.sm);
        }
    } else if (options.fallbackDefaultSpan !== undefined) {
        const clamped = clampTrack(options.fallbackDefaultSpan, gridColumns);
        if (clamped !== undefined) {
            style["--fg-default-span"] = String(clamped);
        }
    }

    return Object.keys(style).length > 0 ? style : undefined;
}

/**
 * Computes a clamped column span (`1..gridColumns`) from pointer coordinates
 * during drag-resize interactions in visual form builders.
 */
export function computeSpanFromPointer(input: PointerSpanInput): number {
    const gridColumns = clampGridColumns(input.tracks ?? input.gridColumns);
    const safeWidth = Math.max(1, input.gridWidth);
    const widthPx = Math.max(1, input.clientX - input.itemLeft);
    return Math.min(
        gridColumns,
        Math.max(1, Math.round((widthPx / safeWidth) * gridColumns)),
    );
}

/**
 * Convenience helper returning whether a node needs a row-break element before
 * it in CSS Grid containers (`newRow: true` combined with `start > 1`).
 */
export function shouldRenderRowBreak(layout: LayoutHints | undefined): boolean {
    return needsRowBreak(layout);
}

/**
 * Returns inline style declarations for a row-break element so it stays
 * immediately before its associated node when CSS `order` is used.
 */
export function resolveRowBreakStyle(
    layout: LayoutHints | undefined,
): Record<string, number> | undefined {
    const normalized = normalizeNodeLayout(layout);
    return normalized.order !== undefined
        ? { order: normalized.order }
        : undefined;
}
