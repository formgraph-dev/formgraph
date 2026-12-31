import { describe, expect, it } from "vitest";

import {
    clampTracks,
    clampTrack,
    columnsToDefaultSpan,
    computeDivisibleTrackFractions,
    computeStartColumnPositions,
    DEFAULT_TRACKS,
    needsRowBreak,
    normalizeContainerColumns,
    normalizeNodeLayout,
    resolveBreakpointValue,
    solveGridLayout,
} from "./index.js";

describe("@formgraph/layout-core", () => {
    it("clamps grid columns and track values", () => {
        expect(DEFAULT_TRACKS).toBe(12);
        expect(clampTracks(undefined)).toBe(12);
        expect(clampTracks(16)).toBe(16);
        expect(clampTracks(0)).toBe(12);
        expect(clampTrack(0)).toBe(1);
        expect(clampTrack(18)).toBe(12);
        expect(clampTrack(14, 16)).toBe(14);
        expect(clampTrack(Number.NaN)).toBeUndefined();
    });

    it("normalizes numeric and responsive container columns", () => {
        expect(columnsToDefaultSpan(2)).toBe(6);
        expect(columnsToDefaultSpan(3)).toBe(4);
        expect(columnsToDefaultSpan(4, 16)).toBe(4);
        expect(normalizeContainerColumns(2)).toEqual({ xs: 6 });
        expect(normalizeContainerColumns({ xs: 1, sm: 2, lg: 4 })).toEqual({
            xs: 12,
            sm: 6,
            lg: 3,
        });
        expect(normalizeContainerColumns(undefined)).toBeUndefined();
    });

    it("cascades breakpoint values mobile-first", () => {
        const map = { sm: 6, lg: 4 };
        expect(resolveBreakpointValue(map, "xs", 12)).toBe(12);
        expect(resolveBreakpointValue(map, "sm", 12)).toBe(6);
        expect(resolveBreakpointValue(map, "md", 12)).toBe(6);
        expect(resolveBreakpointValue(map, "lg", 12)).toBe(4);
        expect(resolveBreakpointValue(map, "xl", 12)).toBe(4);
    });

    it("normalizes node layout hints and detects row-break requirement", () => {
        expect(
            normalizeNodeLayout({
                span: { sm: 6, md: 99 },
                start: { sm: 7 },
                newRow: true,
                justify: "end",
                align: "center",
                order: 2,
            }),
        ).toEqual({
            span: { sm: 6, md: 12 },
            start: { sm: 7 },
            newRow: true,
            justify: "end",
            align: "center",
            order: 2,
        });

        expect(
            normalizeNodeLayout({
                span: 6,
                start: 7,
                newRow: true,
                order: 1.6,
            }),
        ).toEqual({
            span: { xs: 6 },
            start: { xs: 7 },
            newRow: true,
            order: 2,
        });

        expect(needsRowBreak({ newRow: true })).toBe(false);
        expect(needsRowBreak({ newRow: true, start: 1 })).toBe(false);
        expect(needsRowBreak({ newRow: true, start: 7 })).toBe(true);
        expect(needsRowBreak({ newRow: true, start: { sm: 1 } })).toBe(false);
        expect(needsRowBreak({ newRow: true, start: { sm: 7 } })).toBe(true);
        expect(needsRowBreak({ newRow: false, start: { sm: 7 } })).toBe(false);
    });

    it("solves 2D grid placement with newRow + start, wrapping, order, and responsive columns", () => {
        const solved = solveGridLayout(
            [
                { id: "intro", layout: { span: { sm: 6 } } },
                {
                    id: "customerName",
                    layout: {
                        span: { sm: 6 },
                        start: { sm: 7 },
                        newRow: true,
                        align: "center",
                    },
                },
                { id: "notes", layout: { span: { sm: 12 } } },
            ],
            { breakpoint: "sm" },
        );

        expect(solved.rowCount).toBe(3);
        expect(
            solved.items.map((i) => [i.id, i.row, i.colStart, i.colSpan]),
        ).toEqual([
            ["intro", 1, 1, 6],
            ["customerName", 2, 7, 6],
            ["notes", 3, 1, 12],
        ]);
        expect(solved.items[1]?.align).toBe("center");
    });

    it("applies responsive container columns and stable order sorting in solveGridLayout", () => {
        const items = [
            { id: "a", layout: { order: 2 } },
            { id: "b" },
            { id: "c", layout: { order: 1 } },
            { id: "d" },
        ];

        const mobile = solveGridLayout(items, {
            breakpoint: "xs",
            columns: { xs: 1, sm: 2, lg: 4 },
        });
        expect(mobile.rowCount).toBe(4);
        expect(
            mobile.items.map((i) => [i.id, i.row, i.colStart, i.colSpan]),
        ).toEqual([
            ["b", 1, 1, 12],
            ["d", 2, 1, 12],
            ["c", 3, 1, 12],
            ["a", 4, 1, 12],
        ]);

        const desktop = solveGridLayout(items, {
            breakpoint: "lg",
            columns: { xs: 1, sm: 2, lg: 4 },
        });
        expect(desktop.rowCount).toBe(1);
        expect(
            desktop.items.map((i) => [i.id, i.row, i.colStart, i.colSpan]),
        ).toEqual([
            ["b", 1, 1, 3],
            ["d", 1, 4, 3],
            ["c", 1, 7, 3],
            ["a", 1, 10, 3],
        ]);
    });

    it("supports custom tracks option and span 'full'", () => {
        const solved = solveGridLayout(
            [
                { id: "hdr", layout: { span: "full" } },
                { id: "a", layout: { span: { xs: "full", md: 16 } } },
                { id: "b", layout: { span: { xs: "full", md: 8 } } },
            ],
            { breakpoint: "md", tracks: 24 },
        );
        expect(solved.gridColumns).toBe(24);
        expect(
            solved.items.map((i) => [i.id, i.row, i.colStart, i.colSpan]),
        ).toEqual([
            ["hdr", 1, 1, 24],
            ["a", 2, 1, 16],
            ["b", 2, 17, 8],
        ]);
    });

    it("computes start column positions and divisible track fractions", () => {
        expect(computeStartColumnPositions(6, 12)).toEqual({
            maxStart: 7,
            centerStart: 4,
            rightStart: 7,
        });
        expect(computeStartColumnPositions(12, 12)).toEqual({
            maxStart: 1,
            centerStart: 1,
            rightStart: 1,
        });

        expect(computeDivisibleTrackFractions(12)).toEqual([
            { numerator: 2, denominator: 3, tracks: 8 },
            { numerator: 1, denominator: 2, tracks: 6 },
            { numerator: 1, denominator: 3, tracks: 4 },
            { numerator: 1, denominator: 4, tracks: 3 },
        ]);
        expect(computeDivisibleTrackFractions(5)).toEqual([]);
        expect(computeDivisibleTrackFractions(6)).toEqual([
            { numerator: 2, denominator: 3, tracks: 4 },
            { numerator: 1, denominator: 2, tracks: 3 },
            { numerator: 1, denominator: 3, tracks: 2 },
        ]);
    });
});
