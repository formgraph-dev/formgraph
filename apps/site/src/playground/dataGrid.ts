import type { ArrayNode, Field } from "@formgraph/schema";

export interface GridNavigationTarget {
    readonly row: number;
    readonly col: number;
    readonly shouldAddRow: boolean;
}

export type GridMoveDirection = "up" | "down" | "prev" | "next";

export interface GridCellValidatorColumn<Row> {
    readonly id: string;
    readonly hidden?: boolean;
    readonly validate?: (
        row: Row,
        index: number,
        rows: readonly Row[],
    ) => string | undefined;
}

export interface GridValidationResult {
    readonly errors: Readonly<Record<string, string>>;
    readonly errorCount: number;
}

export function gridCellKey(rowIndex: number, colId: string): string {
    return `${rowIndex}:${colId}`;
}

export function computeNextGridCell(
    row: number,
    col: number,
    rowCount: number,
    colCount: number,
    direction: GridMoveDirection,
    canAddRow = false,
): GridNavigationTarget | null {
    if (rowCount <= 0 || colCount <= 0) return null;

    switch (direction) {
        case "up": {
            if (row <= 0) return null;
            return { row: row - 1, col, shouldAddRow: false };
        }
        case "down": {
            if (row < rowCount - 1) {
                return { row: row + 1, col, shouldAddRow: false };
            }
            if (canAddRow) {
                return { row: rowCount, col: 0, shouldAddRow: true };
            }
            return null;
        }
        case "prev": {
            if (col > 0) return { row, col: col - 1, shouldAddRow: false };
            if (row > 0) {
                return { row: row - 1, col: colCount - 1, shouldAddRow: false };
            }
            return null;
        }
        case "next": {
            if (col < colCount - 1) {
                return { row, col: col + 1, shouldAddRow: false };
            }
            if (row < rowCount - 1) {
                return { row: row + 1, col: 0, shouldAddRow: false };
            }
            if (canAddRow) {
                return { row: rowCount, col: 0, shouldAddRow: true };
            }
            return null;
        }
    }
}

export function parseDelimitedGridPaste(text: string): string[][] {
    const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const trimmed = normalized.endsWith("\n")
        ? normalized.slice(0, -1)
        : normalized;
    if (trimmed === "") return [];

    return trimmed.split("\n").map((line) => line.split("\t"));
}

export function validateGridRows<Row>(
    rows: readonly Row[],
    columns: readonly GridCellValidatorColumn<Row>[],
): GridValidationResult {
    const errors: Record<string, string> = {};
    let errorCount = 0;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex];
        if (row === undefined) continue;
        for (const col of columns) {
            if (col.hidden || !col.validate) continue;
            const message = col.validate(row, rowIndex, rows);
            if (message) {
                errors[gridCellKey(rowIndex, col.id)] = message;
                errorCount += 1;
            }
        }
    }

    return { errors, errorCount };
}

export function moveArrayItem<T>(
    items: readonly T[],
    fromIndex: number,
    toIndex: number,
): T[] {
    if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= items.length ||
        toIndex >= items.length
    ) {
        return [...items];
    }
    const next = [...items];
    const [moved] = next.splice(fromIndex, 1);
    if (moved !== undefined) {
        next.splice(toIndex, 0, moved);
    }
    return next;
}

export interface ArrayDataGridFieldColumn {
    readonly field: Field;
    readonly pathSuffix: string;
}

/**
 * Extracts flat field columns from an ArrayNode when its item template is a
 * single field or a group of direct scalar fields. Returns `null` when the item
 * contains nested containers or non-field nodes that cannot be flattened cleanly.
 */
export function extractArrayDataGridFields(
    arrayNode: ArrayNode,
): readonly ArrayDataGridFieldColumn[] | null {
    const item = arrayNode.item;
    if (item.kind === "field") {
        return [{ field: item, pathSuffix: "" }];
    }

    if (item.kind !== "group") {
        return null;
    }

    if (item.nodes.length === 0) {
        return [];
    }

    const columns: ArrayDataGridFieldColumn[] = [];
    const itemPrefix = item.dataScope === true ? `.${item.id}` : "";

    for (const child of item.nodes) {
        if (child.kind !== "field") {
            return null;
        }
        columns.push({
            field: child,
            pathSuffix: `${itemPrefix}.${child.id}`,
        });
    }

    return columns;
}
