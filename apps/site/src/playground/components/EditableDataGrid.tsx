import { css, cva } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Checkbox } from "@pureform/solid-web/checkbox";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Table } from "@pureform/solid-web/table";
import { Text } from "@pureform/solid-web/text";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide";
import {
    createMemo,
    For,
    Match,
    Show,
    Switch,
    type Element as SolidElement,
} from "solid-js";

import {
    computeNextGridCell,
    gridCellKey,
    parseDelimitedGridPaste,
    validateGridRows,
    type GridMoveDirection,
} from "../dataGrid";
import { ActionTooltip } from "./ActionTooltip";

export interface DataGridSelectOption {
    readonly value: string;
    readonly label: string;
    readonly disabled?: boolean;
}

export interface DataGridCustomCellContext<Row> {
    readonly row: () => Row;
    readonly index: () => number;
    readonly update: (patch: Partial<Row>) => void;
    readonly disabled: boolean;
    readonly registerCell: (el: HTMLElement | null) => void;
    readonly onKeyDown: (event: KeyboardEvent) => void;
}

interface DataGridColumnBase<Row> {
    readonly id: string;
    readonly header: string;
    readonly width?: string;
    readonly minWidth?: string;
    readonly align?: "start" | "center" | "end";
    readonly hidden?: boolean;
    readonly readOnly?: boolean;
    readonly validate?: (
        row: Row,
        index: number,
        rows: readonly Row[],
    ) => string | undefined;
}

export type DataGridColumn<Row> =
    | (DataGridColumnBase<Row> & {
          readonly kind: "text";
          readonly placeholder?: string;
          readonly getValue: (row: Row) => string;
          readonly setValue: (row: Row, next: string) => Partial<Row>;
      })
    | (DataGridColumnBase<Row> & {
          readonly kind: "number";
          readonly placeholder?: string;
          readonly min?: number;
          readonly max?: number;
          readonly step?: number;
          readonly getValue: (row: Row) => number | undefined;
          readonly setValue: (
              row: Row,
              next: number | undefined,
          ) => Partial<Row>;
      })
    | (DataGridColumnBase<Row> & {
          readonly kind: "select";
          readonly items: readonly DataGridSelectOption[];
          readonly getValue: (row: Row) => string;
          readonly setValue: (row: Row, next: string) => Partial<Row>;
      })
    | (DataGridColumnBase<Row> & {
          readonly kind: "checkbox";
          readonly getValue: (row: Row) => boolean;
          readonly setValue: (row: Row, next: boolean) => Partial<Row>;
      })
    | (DataGridColumnBase<Row> & {
          readonly kind: "readonly";
          readonly getValue: (row: Row) => string;
      })
    | (DataGridColumnBase<Row> & {
          readonly kind: "custom";
          readonly renderCell: (
              ctx: DataGridCustomCellContext<Row>,
          ) => SolidElement;
      });

export interface EditableDataGridProps<Row> {
    readonly ariaLabel: string;
    readonly columns: readonly DataGridColumn<Row>[];
    readonly rows: readonly Row[];
    readonly getRowKey?: (row: Row) => string;
    readonly onUpdateRow?: (index: number, patch: Partial<Row>) => void;
    readonly onAddRow?: () => void;
    readonly onEditRow?: (index: number) => void;
    readonly onRemoveRow?: (index: number) => void;
    readonly onMoveRow?: (from: number, to: number) => void;
    readonly minRows?: number;
    readonly maxRows?: number;
    readonly addLabel?: string;
    readonly emptyText?: string;
    readonly removeDisabledReason?: string;
    readonly disabled?: boolean;
    readonly density?: "compact" | "comfortable";
    readonly showRowNumbers?: boolean;
    readonly footerContent?: SolidElement;
}

const frameStyles = css({
    display: "flex",
    flexDirection: "column",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    overflow: "hidden",
});

const scrollWrapStyles = css({
    width: "100%",
    overflowX: "auto",
});

const tableStyles = css({
    width: "100%",
    borderCollapse: "collapse",
    borderSpacing: "0",
    tableLayout: "auto",
});

const headerRowStyles = css({
    backgroundColor: "surfaceContainerLow",
});

const headerCellStyles = cva({
    base: {
        backgroundColor: "surfaceContainerLow",
        color: "onSurfaceVariant",
        fontWeight: "600",
        letterSpacing: "0.02em",
        borderBlockEndWidth: "1px",
        borderBlockEndStyle: "solid",
        borderBlockEndColor: "outlineVariant",
        borderInlineEndWidth: "1px",
        borderInlineEndStyle: "solid",
        borderInlineEndColor:
            "color-mix(in srgb, var(--colors-outline-variant) 50%, transparent)",
        whiteSpace: "nowrap",
        textAlign: "start",
        verticalAlign: "middle",
        "&:last-child": {
            borderInlineEndWidth: "0",
        },
    },
    variants: {
        density: {
            compact: {
                paddingBlock: "0.4rem",
                paddingInline: "0.55rem",
                textStyle: "labelSmall",
            },
            comfortable: {
                paddingBlock: "0.75rem",
                paddingInline: "0.85rem",
                textStyle: "labelMedium",
            },
        },
        align: {
            start: { textAlign: "start" },
            center: { textAlign: "center" },
            end: { textAlign: "end" },
        },
        stickyEnd: {
            true: {
                position: "sticky",
                insetInlineEnd: "0",
                zIndex: 2,
                width: "1%",
                paddingInline: "0.35rem",
                backgroundColor: "surfaceContainerLow",
                borderInlineStartWidth: "1px",
                borderInlineStartStyle: "solid",
                borderInlineStartColor:
                    "color-mix(in srgb, var(--colors-outline-variant) 60%, transparent)",
            },
        },
    },
});

const bodyRowStyles = css({
    borderBlockEndWidth: "1px",
    borderBlockEndStyle: "solid",
    borderBlockEndColor:
        "color-mix(in srgb, var(--colors-outline-variant) 65%, transparent)",
    "&:last-child": {
        borderBlockEndWidth: "0",
    },
    _hover: {
        backgroundColor:
            "color-mix(in srgb, var(--colors-surface-container-low) 55%, transparent)",
    },
});

const bodyCellStyles = cva({
    base: {
        padding: "0",
        margin: "0",
        height: "1px",
        verticalAlign: "middle",
        borderInlineEndWidth: "1px",
        borderInlineEndStyle: "solid",
        borderInlineEndColor:
            "color-mix(in srgb, var(--colors-outline-variant) 50%, transparent)",
        "&:last-child": {
            borderInlineEndWidth: "0",
        },
    },
    variants: {
        invalid: {
            true: {
                backgroundColor:
                    "color-mix(in srgb, var(--colors-error-container) 35%, transparent)",
            },
        },
        stickyEnd: {
            true: {
                position: "sticky",
                insetInlineEnd: "0",
                zIndex: 1,
                width: "1%",
                whiteSpace: "nowrap",
                overflow: "clip",
                backgroundColor: "surfaceContainerLowest",
                borderInlineStartWidth: "1px",
                borderInlineStartStyle: "solid",
                borderInlineStartColor:
                    "color-mix(in srgb, var(--colors-outline-variant) 60%, transparent)",
                paddingInline: "0.25rem",
                paddingBlock: "0.2rem",
            },
        },
        density: {
            compact: {},
            comfortable: {},
        },
    },
    compoundVariants: [
        {
            stickyEnd: true,
            density: "comfortable",
            css: {
                paddingInline: "0.45rem",
                paddingBlock: "0.35rem",
            },
        },
    ],
});

const rowNumberCellStyles = cva({
    base: {
        textAlign: "center",
        color: "onSurfaceVariant",
        fontVariantNumeric: "tabular-nums",
        userSelect: "none",
        borderInlineEndWidth: "1px",
        borderInlineEndStyle: "solid",
        borderInlineEndColor:
            "color-mix(in srgb, var(--colors-outline-variant) 50%, transparent)",
    },
    variants: {
        density: {
            compact: {
                width: "2rem",
                paddingInline: "0.4rem",
                textStyle: "labelSmall",
            },
            comfortable: {
                width: "2.75rem",
                paddingInline: "0.65rem",
                textStyle: "labelMedium",
            },
        },
    },
});

export const dataGridCellInputStyles = cva({
    base: {
        display: "block",
        width: "100%",
        height: "100%",
        minWidth: "4rem",
        border: "none",
        outline: "none",
        background: "transparent",
        color: "onSurface",
        fontFamily: "inherit",
        boxSizing: "border-box",
        transition: "background-color 120ms ease, box-shadow 120ms ease",
        _placeholder: {
            color: "onSurfaceVariant",
            opacity: 0.65,
        },
        _hover: {
            backgroundColor:
                "color-mix(in srgb, var(--colors-surface-container-high) 40%, transparent)",
        },
        _focusVisible: {
            backgroundColor: "surfaceContainerLowest",
            boxShadow: "inset 0 0 0 2px var(--colors-primary)",
        },
        _disabled: {
            opacity: 0.55,
            cursor: "not-allowed",
        },
    },
    variants: {
        density: {
            compact: {
                paddingBlock: "0.4rem",
                paddingInline: "0.55rem",
                minHeight: "2.1rem",
                textStyle: "bodySmall",
            },
            comfortable: {
                paddingBlock: "0.75rem",
                paddingInline: "0.85rem",
                minHeight: "3.15rem",
                textStyle: "bodyMedium",
            },
        },
        align: {
            start: { textAlign: "start" },
            center: { textAlign: "center" },
            end: { textAlign: "end", fontVariantNumeric: "tabular-nums" },
        },
        invalid: {
            true: {
                boxShadow: "inset 0 0 0 1.5px var(--colors-error)",
                _focusVisible: {
                    boxShadow: "inset 0 0 0 2px var(--colors-error)",
                },
            },
        },
    },
});

export const dataGridCellSelectStyles = cva({
    base: {
        display: "block",
        width: "100%",
        height: "100%",
        minWidth: "5rem",
        border: "none",
        outline: "none",
        backgroundColor: "transparent",
        color: "onSurface",
        fontFamily: "inherit",
        cursor: "pointer",
        boxSizing: "border-box",
        _hover: {
            backgroundColor:
                "color-mix(in srgb, var(--colors-surface-container-high) 40%, transparent)",
        },
        _focusVisible: {
            backgroundColor: "surfaceContainerLowest",
            boxShadow: "inset 0 0 0 2px var(--colors-primary)",
        },
        _disabled: {
            opacity: 0.55,
            cursor: "not-allowed",
        },
    },
    variants: {
        density: {
            compact: {
                paddingBlock: "0.4rem",
                paddingInline: "0.5rem",
                minHeight: "2.1rem",
                textStyle: "bodySmall",
            },
            comfortable: {
                paddingBlock: "0.75rem",
                paddingInline: "0.8rem",
                minHeight: "3.15rem",
                textStyle: "bodyMedium",
            },
        },
        invalid: {
            true: {
                boxShadow: "inset 0 0 0 1.5px var(--colors-error)",
                _focusVisible: {
                    boxShadow: "inset 0 0 0 2px var(--colors-error)",
                },
            },
        },
    },
});

export const dataGridCellCheckboxWrapStyles = cva({
    base: {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
    },
    variants: {
        density: {
            compact: {
                paddingBlock: "0.2rem",
                paddingInline: "0.4rem",
                minHeight: "2.1rem",
            },
            comfortable: {
                paddingBlock: "0.45rem",
                paddingInline: "0.65rem",
                minHeight: "3.15rem",
            },
        },
    },
    defaultVariants: {
        density: "compact",
    },
});

export const dataGridCellReadonlyStyles = cva({
    base: {
        display: "block",
        color: "onSurfaceVariant",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
    },
    variants: {
        density: {
            compact: {
                paddingBlock: "0.4rem",
                paddingInline: "0.55rem",
                textStyle: "bodySmall",
            },
            comfortable: {
                paddingBlock: "0.75rem",
                paddingInline: "0.85rem",
                textStyle: "bodyMedium",
            },
        },
        align: {
            start: { textAlign: "start" },
            center: { textAlign: "center" },
            end: { textAlign: "end", fontVariantNumeric: "tabular-nums" },
        },
    },
});

const actionsCellInnerStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "flex-end",
    },
    variants: {
        density: {
            compact: { gap: "0.1rem" },
            comfortable: { gap: "0.2rem" },
        },
    },
});

const emptyRowStyles = cva({
    base: {
        textAlign: "center",
        color: "onSurfaceVariant",
    },
    variants: {
        density: {
            compact: {
                paddingBlock: "1rem",
                paddingInline: "0.75rem",
            },
            comfortable: {
                paddingBlock: "1.5rem",
                paddingInline: "1rem",
            },
        },
    },
});

const footerBarStyles = cva({
    base: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.5rem",
        flexWrap: "wrap",
        borderBlockStartWidth: "1px",
        borderBlockStartStyle: "solid",
        borderBlockStartColor: "outlineVariant",
        backgroundColor: "surfaceContainerLow",
    },
    variants: {
        density: {
            compact: {
                paddingBlock: "0.4rem",
                paddingInline: "0.55rem",
            },
            comfortable: {
                paddingBlock: "0.65rem",
                paddingInline: "0.85rem",
            },
        },
    },
});

const errorBannerStyles = css({
    paddingBlock: "0.35rem",
    paddingInline: "0.55rem",
    backgroundColor:
        "color-mix(in srgb, var(--colors-error-container) 55%, transparent)",
    color: "onErrorContainer",
    borderBlockStartWidth: "1px",
    borderBlockStartStyle: "solid",
    borderBlockStartColor:
        "color-mix(in srgb, var(--colors-error) 30%, transparent)",
});

export function EditableDataGrid<Row>(
    props: EditableDataGridProps<Row>,
): SolidElement {
    const visibleColumns = createMemo(() =>
        props.columns.filter((col) => !col.hidden),
    );
    const density = () => props.density ?? "compact";
    const minRows = () => props.minRows ?? 0;
    const hasActions = () =>
        Boolean(props.onEditRow) ||
        Boolean(props.onMoveRow) ||
        Boolean(props.onRemoveRow);
    const canAdd = () => {
        if (props.disabled || !props.onAddRow) return false;
        if (props.maxRows !== undefined && props.rows.length >= props.maxRows) {
            return false;
        }
        return true;
    };
    const canRemove = () =>
        !props.disabled &&
        Boolean(props.onRemoveRow) &&
        props.rows.length > minRows();

    const validation = createMemo(() =>
        validateGridRows(props.rows, visibleColumns()),
    );

    const firstErrorMessage = createMemo(() => {
        const errs = validation().errors;
        for (const key of Object.keys(errs)) {
            const msg = errs[key];
            if (msg) return msg;
        }
        return undefined;
    });

    const cellRefs = new Map<string, HTMLElement>();

    const registerCellRef = (
        rowIndex: number,
        colIndex: number,
        el: HTMLElement | null,
    ) => {
        const key = `${rowIndex}:${colIndex}`;
        if (el) {
            cellRefs.set(key, el);
        } else {
            cellRefs.delete(key);
        }
    };

    const focusCell = (rowIndex: number, colIndex: number) => {
        const target = cellRefs.get(`${rowIndex}:${colIndex}`);
        if (target) {
            target.focus();
            if (
                target instanceof HTMLInputElement &&
                target.type !== "checkbox"
            ) {
                target.select();
            }
        }
    };

    const navigateFrom = (
        rowIndex: number,
        colIndex: number,
        direction: GridMoveDirection,
    ) => {
        const cols = visibleColumns();
        const next = computeNextGridCell(
            rowIndex,
            colIndex,
            props.rows.length,
            cols.length,
            direction,
            canAdd(),
        );
        if (!next) return;
        if (next.shouldAddRow && props.onAddRow) {
            props.onAddRow();
            queueMicrotask(() => focusCell(next.row, next.col));
            return;
        }
        focusCell(next.row, next.col);
    };

    const handleCellKeyDown = (
        event: KeyboardEvent,
        rowIndex: number,
        colIndex: number,
        kind: DataGridColumn<Row>["kind"],
    ) => {
        if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            navigateFrom(rowIndex, colIndex, event.shiftKey ? "up" : "down");
            return;
        }

        if (kind === "text") {
            if (event.key === "ArrowDown") {
                event.preventDefault();
                navigateFrom(rowIndex, colIndex, "down");
            } else if (event.key === "ArrowUp") {
                event.preventDefault();
                navigateFrom(rowIndex, colIndex, "up");
            }
        }
    };

    const handleCellPaste = (
        event: ClipboardEvent,
        startRowIndex: number,
        startColIndex: number,
    ) => {
        if (props.disabled || !props.onUpdateRow) return;
        const text = event.clipboardData?.getData("text/plain");
        if (!text || (!text.includes("\t") && !text.includes("\n"))) {
            return;
        }

        const matrix = parseDelimitedGridPaste(text);
        if (matrix.length === 0) return;

        event.preventDefault();
        const cols = visibleColumns();

        for (let rOffset = 0; rOffset < matrix.length; rOffset += 1) {
            const targetRowIndex = startRowIndex + rOffset;
            const cells = matrix[rOffset];
            if (!cells) continue;

            if (targetRowIndex >= props.rows.length) {
                if (!canAdd() || !props.onAddRow) break;
                props.onAddRow();
            }

            const currentRow = props.rows[targetRowIndex];
            if (currentRow === undefined) continue;

            let patch: Partial<Row> = {};
            for (let cOffset = 0; cOffset < cells.length; cOffset += 1) {
                const col = cols[startColIndex + cOffset];
                const raw = cells[cOffset];
                if (!col || col.readOnly || raw === undefined) continue;

                if (col.kind === "text") {
                    patch = { ...patch, ...col.setValue(currentRow, raw) };
                } else if (col.kind === "number") {
                    const trimmed = raw.trim();
                    const parsed = trimmed === "" ? undefined : Number(trimmed);
                    if (parsed === undefined || Number.isFinite(parsed)) {
                        patch = {
                            ...patch,
                            ...col.setValue(currentRow, parsed),
                        };
                    }
                } else if (col.kind === "select") {
                    const matched = col.items.find(
                        (item) => item.value === raw || item.label === raw,
                    );
                    if (matched) {
                        patch = {
                            ...patch,
                            ...col.setValue(currentRow, matched.value),
                        };
                    }
                }
            }

            if (Object.keys(patch).length > 0) {
                props.onUpdateRow(targetRowIndex, patch);
            }
        }
    };

    const renderRowContent = (
        rowAccessor: () => Row,
        indexAccessor: () => number,
        rowValue: () => string,
    ) => (
        <Table.Row
            value={rowValue()}
            index={indexAccessor()}
            class={bodyRowStyles}
        >
            <Show when={props.showRowNumbers}>
                <Table.Cell class={rowNumberCellStyles({ density: density() })}>
                    {indexAccessor() + 1}
                </Table.Cell>
            </Show>

            <For each={visibleColumns()} keyed={(col) => col.id}>
                {(col, colIndex) => {
                    const cellError = () =>
                        validation().errors[
                            gridCellKey(indexAccessor(), col().id)
                        ];
                    const isInvalid = () => Boolean(cellError());
                    const align = () =>
                        col().align ??
                        (col().kind === "number"
                            ? "end"
                            : col().kind === "checkbox"
                              ? "center"
                              : "start");
                    const isCellDisabled = () =>
                        Boolean(props.disabled) || Boolean(col().readOnly);

                    return (
                        <Table.Cell
                            class={bodyCellStyles({ invalid: isInvalid() })}
                            style={{
                                width: col().width,
                                "min-width": col().minWidth,
                            }}
                        >
                            <Switch>
                                <Match when={col().kind === "text"}>
                                    {(_isText) => {
                                        const textCol = () =>
                                            col() as Extract<
                                                DataGridColumn<Row>,
                                                { readonly kind: "text" }
                                            >;
                                        return (
                                            <input
                                                type="text"
                                                ref={(el) =>
                                                    registerCellRef(
                                                        indexAccessor(),
                                                        colIndex(),
                                                        el,
                                                    )
                                                }
                                                class={dataGridCellInputStyles({
                                                    density: density(),
                                                    align: align(),
                                                    invalid: isInvalid(),
                                                })}
                                                aria-label={`${textCol().header}, row ${indexAccessor() + 1}`}
                                                aria-invalid={
                                                    isInvalid()
                                                        ? "true"
                                                        : undefined
                                                }
                                                title={cellError()}
                                                placeholder={
                                                    textCol().placeholder
                                                }
                                                disabled={props.disabled}
                                                readonly={textCol().readOnly}
                                                value={textCol().getValue(
                                                    rowAccessor(),
                                                )}
                                                onInput={(e) => {
                                                    if (isCellDisabled())
                                                        return;
                                                    props.onUpdateRow?.(
                                                        indexAccessor(),
                                                        textCol().setValue(
                                                            rowAccessor(),
                                                            e.currentTarget
                                                                .value,
                                                        ),
                                                    );
                                                }}
                                                onKeyDown={(e) =>
                                                    handleCellKeyDown(
                                                        e,
                                                        indexAccessor(),
                                                        colIndex(),
                                                        "text",
                                                    )
                                                }
                                                onPaste={(e) =>
                                                    handleCellPaste(
                                                        e,
                                                        indexAccessor(),
                                                        colIndex(),
                                                    )
                                                }
                                            />
                                        );
                                    }}
                                </Match>

                                <Match when={col().kind === "number"}>
                                    {(_isNum) => {
                                        const numCol = () =>
                                            col() as Extract<
                                                DataGridColumn<Row>,
                                                { readonly kind: "number" }
                                            >;
                                        const numVal = () => {
                                            const v =
                                                numCol().getValue(
                                                    rowAccessor(),
                                                );
                                            return v === undefined
                                                ? ""
                                                : String(v);
                                        };
                                        return (
                                            <input
                                                type="number"
                                                ref={(el) =>
                                                    registerCellRef(
                                                        indexAccessor(),
                                                        colIndex(),
                                                        el,
                                                    )
                                                }
                                                class={dataGridCellInputStyles({
                                                    density: density(),
                                                    align: align(),
                                                    invalid: isInvalid(),
                                                })}
                                                aria-label={`${numCol().header}, row ${indexAccessor() + 1}`}
                                                aria-invalid={
                                                    isInvalid()
                                                        ? "true"
                                                        : undefined
                                                }
                                                title={cellError()}
                                                placeholder={
                                                    numCol().placeholder
                                                }
                                                min={numCol().min}
                                                max={numCol().max}
                                                step={numCol().step}
                                                disabled={props.disabled}
                                                readonly={numCol().readOnly}
                                                value={numVal()}
                                                onInput={(e) => {
                                                    if (isCellDisabled())
                                                        return;
                                                    const raw =
                                                        e.currentTarget.value.trim();
                                                    if (raw === "") {
                                                        props.onUpdateRow?.(
                                                            indexAccessor(),
                                                            numCol().setValue(
                                                                rowAccessor(),
                                                                undefined,
                                                            ),
                                                        );
                                                        return;
                                                    }
                                                    const parsed = Number(raw);
                                                    if (
                                                        Number.isFinite(parsed)
                                                    ) {
                                                        props.onUpdateRow?.(
                                                            indexAccessor(),
                                                            numCol().setValue(
                                                                rowAccessor(),
                                                                parsed,
                                                            ),
                                                        );
                                                    }
                                                }}
                                                onKeyDown={(e) =>
                                                    handleCellKeyDown(
                                                        e,
                                                        indexAccessor(),
                                                        colIndex(),
                                                        "number",
                                                    )
                                                }
                                            />
                                        );
                                    }}
                                </Match>

                                <Match when={col().kind === "select"}>
                                    {(_isSelect) => {
                                        const selCol = () =>
                                            col() as Extract<
                                                DataGridColumn<Row>,
                                                { readonly kind: "select" }
                                            >;
                                        return (
                                            <select
                                                ref={(el) =>
                                                    registerCellRef(
                                                        indexAccessor(),
                                                        colIndex(),
                                                        el,
                                                    )
                                                }
                                                class={dataGridCellSelectStyles(
                                                    {
                                                        density: density(),
                                                        invalid: isInvalid(),
                                                    },
                                                )}
                                                aria-label={`${selCol().header}, row ${indexAccessor() + 1}`}
                                                aria-invalid={
                                                    isInvalid()
                                                        ? "true"
                                                        : undefined
                                                }
                                                title={cellError()}
                                                disabled={isCellDisabled()}
                                                value={selCol().getValue(
                                                    rowAccessor(),
                                                )}
                                                onChange={(e) => {
                                                    if (isCellDisabled())
                                                        return;
                                                    props.onUpdateRow?.(
                                                        indexAccessor(),
                                                        selCol().setValue(
                                                            rowAccessor(),
                                                            e.currentTarget
                                                                .value,
                                                        ),
                                                    );
                                                }}
                                            >
                                                <For
                                                    each={selCol().items}
                                                    keyed={(item) => item.value}
                                                >
                                                    {(item) => (
                                                        <option
                                                            value={item().value}
                                                            disabled={
                                                                item().disabled
                                                            }
                                                        >
                                                            {item().label}
                                                        </option>
                                                    )}
                                                </For>
                                            </select>
                                        );
                                    }}
                                </Match>

                                <Match when={col().kind === "checkbox"}>
                                    {(_isCheck) => {
                                        const checkCol = () =>
                                            col() as Extract<
                                                DataGridColumn<Row>,
                                                { readonly kind: "checkbox" }
                                            >;
                                        return (
                                            <div
                                                class={dataGridCellCheckboxWrapStyles(
                                                    { density: density() },
                                                )}
                                            >
                                                <Checkbox
                                                    checked={checkCol().getValue(
                                                        rowAccessor(),
                                                    )}
                                                    disabled={isCellDisabled()}
                                                    aria-label={`${checkCol().header}, row ${indexAccessor() + 1}`}
                                                    onCheckedChange={(d) => {
                                                        if (isCellDisabled())
                                                            return;
                                                        props.onUpdateRow?.(
                                                            indexAccessor(),
                                                            checkCol().setValue(
                                                                rowAccessor(),
                                                                d.checked ===
                                                                    true,
                                                            ),
                                                        );
                                                    }}
                                                />
                                            </div>
                                        );
                                    }}
                                </Match>

                                <Match when={col().kind === "readonly"}>
                                    {(_isRo) => {
                                        const roCol = () =>
                                            col() as Extract<
                                                DataGridColumn<Row>,
                                                { readonly kind: "readonly" }
                                            >;
                                        return (
                                            <span
                                                class={dataGridCellReadonlyStyles(
                                                    {
                                                        density: density(),
                                                        align: align(),
                                                    },
                                                )}
                                            >
                                                {roCol().getValue(
                                                    rowAccessor(),
                                                )}
                                            </span>
                                        );
                                    }}
                                </Match>

                                <Match when={col().kind === "custom"}>
                                    {(_isCustom) => {
                                        const customCol = () =>
                                            col() as Extract<
                                                DataGridColumn<Row>,
                                                { readonly kind: "custom" }
                                            >;
                                        return customCol().renderCell({
                                            row: rowAccessor,
                                            index: indexAccessor,
                                            update: (patch) =>
                                                props.onUpdateRow?.(
                                                    indexAccessor(),
                                                    patch,
                                                ),
                                            disabled: Boolean(props.disabled),
                                            registerCell: (el) =>
                                                registerCellRef(
                                                    indexAccessor(),
                                                    colIndex(),
                                                    el,
                                                ),
                                            onKeyDown: (e) =>
                                                handleCellKeyDown(
                                                    e,
                                                    indexAccessor(),
                                                    colIndex(),
                                                    "custom",
                                                ),
                                        });
                                    }}
                                </Match>
                            </Switch>
                        </Table.Cell>
                    );
                }}
            </For>

            <Show when={hasActions()}>
                <Table.Cell
                    class={bodyCellStyles({
                        stickyEnd: true,
                        density: density(),
                    })}
                >
                    <div class={actionsCellInnerStyles({ density: density() })}>
                        <Show when={props.onEditRow}>
                            {(editRow) => (
                                <ActionTooltip text="Edit row">
                                    <IconButton
                                        type="button"
                                        variant="standard"
                                        size="xsmall"
                                        disabled={props.disabled}
                                        aria-label={`Edit row ${indexAccessor() + 1}`}
                                        icon={
                                            <LucideIcon
                                                icon={Pencil}
                                                size={14}
                                            />
                                        }
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            editRow()(indexAccessor());
                                        }}
                                    />
                                </ActionTooltip>
                            )}
                        </Show>
                        <Show when={props.onMoveRow}>
                            {(moveRow) => (
                                <>
                                    <ActionTooltip text="Move up">
                                        <IconButton
                                            type="button"
                                            variant="standard"
                                            size="xsmall"
                                            disabled={
                                                props.disabled ||
                                                indexAccessor() === 0
                                            }
                                            aria-label={`Move row ${indexAccessor() + 1} up`}
                                            icon={
                                                <LucideIcon
                                                    icon={ArrowUp}
                                                    size={14}
                                                />
                                            }
                                            onClick={() =>
                                                moveRow()(
                                                    indexAccessor(),
                                                    indexAccessor() - 1,
                                                )
                                            }
                                        />
                                    </ActionTooltip>
                                    <ActionTooltip text="Move down">
                                        <IconButton
                                            type="button"
                                            variant="standard"
                                            size="xsmall"
                                            disabled={
                                                props.disabled ||
                                                indexAccessor() >=
                                                    props.rows.length - 1
                                            }
                                            aria-label={`Move row ${indexAccessor() + 1} down`}
                                            icon={
                                                <LucideIcon
                                                    icon={ArrowDown}
                                                    size={14}
                                                />
                                            }
                                            onClick={() =>
                                                moveRow()(
                                                    indexAccessor(),
                                                    indexAccessor() + 1,
                                                )
                                            }
                                        />
                                    </ActionTooltip>
                                </>
                            )}
                        </Show>
                        <Show when={props.onRemoveRow}>
                            {(removeRow) => (
                                <ActionTooltip
                                    text={
                                        !canRemove() &&
                                        props.removeDisabledReason
                                            ? props.removeDisabledReason
                                            : "Remove row"
                                    }
                                >
                                    <IconButton
                                        type="button"
                                        variant="standard"
                                        size="xsmall"
                                        color="error"
                                        disabled={!canRemove()}
                                        aria-label={`Remove row ${indexAccessor() + 1}`}
                                        icon={
                                            <LucideIcon
                                                icon={Trash2}
                                                size={14}
                                            />
                                        }
                                        onClick={() =>
                                            removeRow()(indexAccessor())
                                        }
                                    />
                                </ActionTooltip>
                            )}
                        </Show>
                    </div>
                </Table.Cell>
            </Show>
        </Table.Row>
    );

    const totalColumnCount = () =>
        visibleColumns().length +
        (props.showRowNumbers ? 1 : 0) +
        (hasActions() ? 1 : 0);

    return (
        <div class={frameStyles}>
            <div class={scrollWrapStyles}>
                <Table.Root
                    unstyled
                    aria-label={props.ariaLabel}
                    class={tableStyles}
                >
                    <Table.Header>
                        <Table.HeaderRow class={headerRowStyles}>
                            <Show when={props.showRowNumbers}>
                                <Table.HeaderCell
                                    class={headerCellStyles({
                                        density: density(),
                                        align: "center",
                                    })}
                                >
                                    #
                                </Table.HeaderCell>
                            </Show>
                            <For
                                each={visibleColumns()}
                                keyed={(col) => col.id}
                            >
                                {(col) => (
                                    <Table.HeaderCell
                                        column={col().id}
                                        class={headerCellStyles({
                                            density: density(),
                                            align:
                                                col().align ??
                                                (col().kind === "number"
                                                    ? "end"
                                                    : col().kind === "checkbox"
                                                      ? "center"
                                                      : "start"),
                                        })}
                                        style={{
                                            width: col().width,
                                            "min-width": col().minWidth,
                                        }}
                                    >
                                        {col().header}
                                    </Table.HeaderCell>
                                )}
                            </For>
                            <Show when={hasActions()}>
                                <Table.HeaderCell
                                    class={headerCellStyles({
                                        density: density(),
                                        align: "end",
                                        stickyEnd: true,
                                    })}
                                    aria-label="Row actions"
                                />
                            </Show>
                        </Table.HeaderRow>
                    </Table.Header>

                    <Table.Body>
                        <Show
                            when={props.rows.length > 0}
                            fallback={
                                <tr>
                                    <td
                                        colspan={totalColumnCount()}
                                        class={emptyRowStyles({
                                            density: density(),
                                        })}
                                    >
                                        <Text as="span" textStyle="bodySmall">
                                            {props.emptyText ?? "No rows yet."}
                                        </Text>
                                    </td>
                                </tr>
                            }
                        >
                            <Show
                                when={props.getRowKey}
                                fallback={
                                    <For each={props.rows} keyed={false}>
                                        {(row, idx) =>
                                            renderRowContent(
                                                row,
                                                () => idx,
                                                () => String(idx),
                                            )
                                        }
                                    </For>
                                }
                            >
                                {(getKey) => (
                                    <For
                                        each={props.rows}
                                        keyed={(row) => getKey()(row)}
                                    >
                                        {(row, idx) =>
                                            renderRowContent(row, idx, () =>
                                                getKey()(row()),
                                            )
                                        }
                                    </For>
                                )}
                            </Show>
                        </Show>
                    </Table.Body>
                </Table.Root>
            </div>

            <Show when={firstErrorMessage()}>
                {(err) => (
                    <div class={errorBannerStyles} role="alert">
                        <Text as="span" textStyle="bodySmall">
                            {err()}
                        </Text>
                    </div>
                )}
            </Show>

            <Show
                when={Boolean(props.onAddRow) || Boolean(props.footerContent)}
            >
                <div class={footerBarStyles({ density: density() })}>
                    <Show when={props.onAddRow}>
                        {(addRow) => (
                            <Button
                                type="button"
                                variant="tonal"
                                size={
                                    density() === "comfortable"
                                        ? "small"
                                        : "xsmall"
                                }
                                label={props.addLabel ?? "Add row"}
                                icon={
                                    <LucideIcon
                                        icon={Plus}
                                        size={
                                            density() === "comfortable"
                                                ? 16
                                                : 14
                                        }
                                    />
                                }
                                disabled={!canAdd()}
                                onClick={() => addRow()()}
                            />
                        )}
                    </Show>
                    <Show when={props.footerContent}>
                        {props.footerContent}
                    </Show>
                </div>
            </Show>
        </div>
    );
}
