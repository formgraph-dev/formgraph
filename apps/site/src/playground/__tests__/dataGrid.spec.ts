import { createFormEngine } from "@formgraph/engine";
import type { ArrayNode, DataPath, FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    getArrayDisplayVariant,
    getArrayDraftRowsMode,
    withArrayDisplayVariant,
    withArrayDraftRowsMode,
} from "../builderModel";
import {
    applyDelimitedGridPaste,
    computeNextGridCell,
    extractArrayDataGridFields,
    gridCellKey,
    moveArrayItem,
    parseDelimitedGridPaste,
    validateGridRows,
} from "../dataGrid";
import {
    buildPlaygroundRegistry,
    DEFAULT_PROVIDERS,
    DEFAULT_SUBMIT_CONFIG,
    DEFAULT_VALIDATION_SOURCES,
} from "../dataSources";
import { getPresetById } from "../presets";
import { validatePlaygroundSchema } from "../validateSchema";

describe("EditableDataGrid utilities", () => {
    it("computes grid keyboard navigation and requests a new row on Enter at the last row", () => {
        expect(computeNextGridCell(0, 1, 2, 2, "down", true)).toEqual({
            row: 1,
            col: 1,
            shouldAddRow: false,
        });
        expect(computeNextGridCell(1, 1, 2, 2, "down", true)).toEqual({
            row: 2,
            col: 0,
            shouldAddRow: true,
        });
        expect(computeNextGridCell(1, 1, 2, 2, "down", false)).toBeNull();
        expect(computeNextGridCell(0, 0, 2, 2, "up", true)).toBeNull();
        expect(computeNextGridCell(1, 0, 2, 2, "prev", true)).toEqual({
            row: 0,
            col: 1,
            shouldAddRow: false,
        });
    });

    it("parses tab-delimited clipboard text into rows and columns", () => {
        expect(parseDelimitedGridPaste("Alpha\ta\r\nBeta\tb\r\n")).toEqual([
            ["Alpha", "a"],
            ["Beta", "b"],
        ]);
        expect(parseDelimitedGridPaste("")).toEqual([]);
    });

    it("applies multi-row paste atomically across existing and newly appended rows", () => {
        interface Row {
            readonly label: string;
            readonly value: string;
        }
        const cols = [
            {
                kind: "text" as const,
                setValue: (_row: Row, label: string) => ({ label }),
            },
            {
                kind: "text" as const,
                setValue: (_row: Row, value: string) => ({ value }),
            },
        ];
        const initial: readonly Row[] = [
            { label: "Old 1", value: "o1" },
            { label: "Old 2", value: "o2" },
        ];
        const matrix = parseDelimitedGridPaste(
            "New 1\tn1\nNew 2\tn2\nNew 3\tn3",
        );
        const res = applyDelimitedGridPaste(initial, cols, matrix, 0, 0, {
            createEmptyRow: () => ({ label: "", value: "" }),
        });
        expect(res.changed).toBe(true);
        expect(res.rows).toEqual([
            { label: "New 1", value: "n1" },
            { label: "New 2", value: "n2" },
            { label: "New 3", value: "n3" },
        ]);
        // Original array is untouched.
        expect(initial).toEqual([
            { label: "Old 1", value: "o1" },
            { label: "Old 2", value: "o2" },
        ]);
    });

    it("validates visible columns and skips hidden columns", () => {
        const rows = [
            { label: "One", value: "a" },
            { label: "Two", value: "a" },
        ];
        const res = validateGridRows(rows, [
            {
                id: "value",
                validate: (row, idx, all) =>
                    all.some((o, i) => i !== idx && o.value === row.value)
                        ? "Duplicate"
                        : undefined,
            },
            {
                id: "hiddenCol",
                hidden: true,
                validate: () => "Should be ignored",
            },
        ]);

        expect(res.errorCount).toBe(2);
        expect(res.errors[gridCellKey(0, "value")]).toBe("Duplicate");
        expect(res.errors[gridCellKey(1, "value")]).toBe("Duplicate");
        expect(res.errors[gridCellKey(0, "hiddenCol")]).toBeUndefined();
    });

    it("reorders array items without mutating the source array", () => {
        const src = ["a", "b", "c"] as const;
        expect(moveArrayItem(src, 0, 2)).toEqual(["b", "c", "a"]);
        expect(moveArrayItem(src, 2, 0)).toEqual(["c", "a", "b"]);
        expect(moveArrayItem(src, -1, 1)).toEqual(["a", "b", "c"]);
        expect(src).toEqual(["a", "b", "c"]);
    });

    it("extracts flat columns for scalar and group-of-fields arrays and rejects nested containers", () => {
        const itemsNode: ArrayNode = {
            kind: "array",
            id: "items",
            item: {
                kind: "group",
                id: "item",
                nodes: [
                    { kind: "field", id: "name", fieldType: "text" },
                    { kind: "field", id: "qty", fieldType: "number" },
                ],
            },
        };
        const scopedItemsNode: ArrayNode = {
            kind: "array",
            id: "scoped",
            item: {
                kind: "group",
                id: "entry",
                dataScope: true,
                nodes: [{ kind: "field", id: "name", fieldType: "text" }],
            },
        };
        const tagsNode: ArrayNode = {
            kind: "array",
            id: "tags",
            item: { kind: "field", id: "tag", fieldType: "text" },
        };
        const nestedNode: ArrayNode = {
            kind: "array",
            id: "nested",
            item: {
                kind: "group",
                id: "item",
                nodes: [
                    {
                        kind: "group",
                        id: "inner",
                        nodes: [{ kind: "field", id: "x", fieldType: "text" }],
                    },
                ],
            },
        };

        expect(
            extractArrayDataGridFields(itemsNode)?.map((c) => [
                c.field.id,
                c.pathSuffix,
            ]),
        ).toEqual([
            ["name", ".name"],
            ["qty", ".qty"],
        ]);

        expect(
            extractArrayDataGridFields(scopedItemsNode)?.map((c) => [
                c.field.id,
                c.pathSuffix,
            ]),
        ).toEqual([["name", ".name"]]);

        expect(
            extractArrayDataGridFields(tagsNode)?.map((c) => [
                c.field.id,
                c.pathSuffix,
            ]),
        ).toEqual([["tag", ""]]);

        expect(extractArrayDataGridFields(nestedNode)).toBeNull();
    });

    it("toggles array display variant cleanly while preserving unrelated ui hints and passing schema validation", () => {
        const base: ArrayNode = {
            kind: "array",
            id: "items",
            ui: { addLabel: "Add line" },
            item: { kind: "field", id: "val", fieldType: "text" },
        };
        expect(getArrayDisplayVariant(base)).toBe("cards");

        const asGrid = withArrayDisplayVariant(base, "table");
        expect(getArrayDisplayVariant(asGrid)).toBe("table");
        expect(asGrid.ui).toEqual({
            addLabel: "Add line",
            variant: "table",
        });

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "table-variant-test",
            nodes: [asGrid],
        };
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });
        const validation = validatePlaygroundSchema(
            JSON.stringify(schema),
            registry,
        );
        expect(validation.ok).toBe(true);
        expect(
            validation.diagnostics.filter((d) => d.code.startsWith("E_")),
        ).toHaveLength(0);

        const backToCards = withArrayDisplayVariant(asGrid, "cards");
        expect(getArrayDisplayVariant(backToCards)).toBe("cards");
        expect(backToCards.ui).toEqual({ addLabel: "Add line" });

        const bare: ArrayNode = {
            kind: "array",
            id: "bare",
            item: { kind: "field", id: "val", fieldType: "text" },
        };
        const bareGrid = withArrayDisplayVariant(bare, "table");
        expect(withArrayDisplayVariant(bareGrid, "cards").ui).toBeUndefined();
    });

    it("resolves live field and computed cell values for array rows via row().path + pathSuffix", () => {
        const orderPreset = getPresetById("order-form");
        const itemsNode = orderPreset.schema.nodes.find(
            (n): n is ArrayNode => n.kind === "array" && n.id === "items",
        );
        expect(itemsNode).toBeDefined();

        const cols = extractArrayDataGridFields(itemsNode!);
        expect(cols).not.toBeNull();

        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });
        const engine = createFormEngine({
            schema: orderPreset.schema,
            registry,
        });
        try {
            const rowPath = engine.array("items" as DataPath).row(0).path;
            const values = Object.fromEntries(
                cols!.map((col) => [
                    col.field.id,
                    engine
                        .field(`${rowPath}${col.pathSuffix}` as DataPath)
                        .get().value,
                ]),
            );
            expect(values).toEqual({
                name: "FormGraph Pro License",
                qty: 2,
                unitPrice: 49,
                lineTotal: 98,
            });
        } finally {
            engine.dispose();
        }
    });

    it("toggles draft-rows@1 pluginOptions and commits isolated draft row edits via buildPlaygroundRegistry", async () => {
        const orderPreset = getPresetById("order-form");
        const itemsIdx = orderPreset.schema.nodes.findIndex(
            (n) => n.kind === "array" && n.id === "items",
        );
        expect(itemsIdx).toBeGreaterThanOrEqual(0);
        const origItems = orderPreset.schema.nodes[itemsIdx]!;
        expect(getArrayDraftRowsMode(origItems)).toBe("inline");

        const withSheet = withArrayDraftRowsMode(origItems, "sidesheet");
        expect(getArrayDraftRowsMode(withSheet)).toBe("sidesheet");
        expect(
            getArrayDraftRowsMode(withArrayDraftRowsMode(withSheet, "inline")),
        ).toBe("inline");

        const nextNodes = orderPreset.schema.nodes.slice();
        nextNodes[itemsIdx] = withSheet;

        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });
        const engine = createFormEngine({
            schema: { ...orderPreset.schema, nodes: nextNodes },
            registry,
        });
        try {
            const handle = await engine.draftRows().open("items", 0);
            expect(handle.surface).toBe("sidesheet");
            handle.engine.field("qty").set(4);
            expect(handle.engine.getValue("lineTotal")).toBe(196);
            // Parent remains untouched until commit.
            expect(engine.getValue("items[0].qty")).toBe(2);

            const res = await handle.commit();
            expect(res.ok).toBe(true);
            expect(engine.getValue("items[0].qty")).toBe(4);
            expect(engine.getValue("items[0].lineTotal")).toBe(196);
        } finally {
            engine.dispose();
        }
    });
});
