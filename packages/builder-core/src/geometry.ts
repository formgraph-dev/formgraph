import { needsRowBreak, solveGridLayout } from "@formgraph/layout-core";
import type {
    ContainerColumns,
    LayoutBreakpoint,
    LayoutHints,
} from "@formgraph/schema";

import type { ContainerDropGeometry, RowTrailingSpace } from "./types";

export function computeContainerDropGeometry(
    nodes: readonly { readonly id: string; readonly layout?: LayoutHints }[],
    options: {
        readonly tracks?: number;
        readonly columns?: ContainerColumns;
        readonly defaultSpan?: number;
        readonly breakpoint: LayoutBreakpoint;
    },
): ContainerDropGeometry {
    const solved = solveGridLayout(nodes, {
        ...(options.tracks !== undefined ? { tracks: options.tracks } : {}),
        ...(options.columns !== undefined ? { columns: options.columns } : {}),
        ...(options.defaultSpan !== undefined
            ? { defaultSpan: options.defaultSpan }
            : {}),
        breakpoint: options.breakpoint,
    });
    const itemSpans = new Map<string, number>();
    for (const placed of solved.items) {
        itemSpans.set(placed.id, placed.colSpan);
    }
    if (solved.gridColumns <= 1 || solved.items.length === 0) {
        const lastItem = solved.items[solved.items.length - 1] ?? null;
        return {
            gridColumns: solved.gridColumns,
            defaultSpan: solved.defaultSpan,
            maxOrder: lastItem?.order ?? 0,
            lastNodeId: lastItem?.id ?? null,
            lastRowItemCount: lastItem ? 1 : 0,
            itemSpans,
            trailingSpaces: [],
        };
    }

    const lastPlaced = solved.items[solved.items.length - 1]!;
    const maxOrder = lastPlaced.order;
    let lastRowItemCount = 0;
    const rowLastItem = new Map<
        number,
        {
            readonly cssRow: number;
            readonly colEnd: number;
            readonly id: string;
        }
    >();

    let extraBreakRows = 0;
    for (const placed of solved.items) {
        if (placed.row === solved.rowCount) {
            lastRowItemCount += 1;
        }
        if (needsRowBreak(placed.item.layout)) {
            extraBreakRows += 1;
        }
        const cssRow = placed.row + extraBreakRows;
        const existing = rowLastItem.get(placed.row);
        if (!existing || placed.colEnd >= existing.colEnd) {
            rowLastItem.set(placed.row, {
                cssRow,
                colEnd: placed.colEnd,
                id: placed.id,
            });
        }
    }

    const trailingSpaces: RowTrailingSpace[] = [];
    for (const [row, info] of rowLastItem) {
        const remainingTracks = solved.gridColumns - info.colEnd;
        if (remainingTracks > 0) {
            trailingSpaces.push({
                row,
                cssRow: info.cssRow,
                startCol: info.colEnd + 1,
                remainingTracks,
                defaultSpan: solved.defaultSpan,
                gridColumns: solved.gridColumns,
                afterNodeId: info.id,
                isLastRow: row === solved.rowCount,
                maxOrder,
            });
        }
    }
    return {
        gridColumns: solved.gridColumns,
        defaultSpan: solved.defaultSpan,
        maxOrder,
        lastNodeId: lastPlaced.id,
        lastRowItemCount,
        itemSpans,
        trailingSpaces,
    };
}

export function computeRowTrailingSpaces(
    nodes: readonly { readonly id: string; readonly layout?: LayoutHints }[],
    options: {
        readonly tracks?: number;
        readonly columns?: ContainerColumns;
        readonly defaultSpan?: number;
        readonly breakpoint: LayoutBreakpoint;
    },
): readonly RowTrailingSpace[] {
    return computeContainerDropGeometry(nodes, options).trailingSpaces;
}
