import { describe, expect, it } from "vitest";

import {
    computeSpanFromPointer,
    resolveContainerColumnsStyle,
    resolveNodeLayoutStyle,
    ROW_BREAK_ATTR,
    shouldRenderRowBreak,
} from "./index.js";

describe("@formgraph/layout-web", () => {
    it("maps LayoutHints to CSS custom properties and inline styles", () => {
        expect(resolveNodeLayoutStyle(undefined)).toBeUndefined();
        expect(resolveNodeLayoutStyle({})).toBeUndefined();
        expect(
            resolveNodeLayoutStyle({
                span: { xs: 12, sm: 6, lg: 4 },
                start: { sm: 7 },
                newRow: true,
                justify: "end",
                align: "center",
                order: 2,
            }),
        ).toEqual({
            "--fg-span-xs": "12",
            "--fg-span-sm": "6",
            "--fg-span-lg": "4",
            "--fg-start-sm": "7",
            "--fg-start-base": "1",
            justifySelf: "end",
            alignSelf: "center",
            order: 2,
        });

        expect(
            resolveNodeLayoutStyle({
                span: 6,
                start: 7,
                newRow: true,
            }),
        ).toEqual({
            "--fg-span-xs": "6",
            "--fg-start-xs": "7",
            "--fg-start-base": "1",
        });
    });

    it("maps numeric and responsive layout.columns to container CSS vars", () => {
        expect(resolveContainerColumnsStyle(undefined)).toBeUndefined();
        expect(resolveContainerColumnsStyle(undefined, 6)).toEqual({
            "--fg-default-span": "6",
        });
        expect(resolveContainerColumnsStyle(2)).toEqual({
            "--fg-default-span-sm": "6",
            "--fg-default-span": "6",
        });
        expect(resolveContainerColumnsStyle({ xs: 1, sm: 2, lg: 4 })).toEqual({
            "--fg-default-span-xs": "12",
            "--fg-default-span-sm": "6",
            "--fg-default-span-lg": "3",
            "--fg-default-span": "6",
        });
        expect(resolveContainerColumnsStyle(4, { gridColumns: 16 })).toEqual({
            "--fg-grid-columns": "16",
            "--fg-default-span-sm": "4",
            "--fg-default-span": "4",
        });
    });

    it("detects row-break elements and computes pointer spans", () => {
        expect(ROW_BREAK_ATTR).toBe("data-fg-row-break");
        expect(shouldRenderRowBreak({ newRow: true, start: { sm: 7 } })).toBe(
            true,
        );
        expect(shouldRenderRowBreak({ newRow: true })).toBe(false);

        expect(
            computeSpanFromPointer({
                clientX: 400,
                itemLeft: 100,
                gridWidth: 600,
            }),
        ).toBe(6);
        expect(
            computeSpanFromPointer({
                clientX: 400,
                itemLeft: 100,
                gridWidth: 600,
                gridColumns: 16,
            }),
        ).toBe(8);
    });
});
