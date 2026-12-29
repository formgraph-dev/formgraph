import type { Field, FormSchema, SelectOption } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import {
    CLEAR_OPTION_TOKEN,
    createAdapterFormEngine,
    createWebFocusDriver,
    createWebFormEngine,
    decodeSelectOptionToken,
    describeBy,
    encodeSelectOptionToken,
    formatDateInputValue,
    parseDateInputValue,
    parseNumberInput,
    resolveDateInputType,
} from "./index.js";

describe("@formgraph/binding-web", () => {
    it("creates a web focus driver that invokes .focus() and skips hidden/detached DOM elements", () => {
        const driver = createWebFocusDriver();
        const focus = vi.fn<() => void>();
        expect(driver.focus({ focus })).toBe(true);
        expect(focus).toHaveBeenCalledTimes(1);
        expect(driver.focus(null)).toBe(false);
        expect(driver.focus({})).toBe(false);

        const prevElement = globalThis.Element;
        class FakeElement {
            isConnected = true;
            focus = vi.fn<() => void>();
            checkVisibility = vi.fn<() => boolean>(() => true);
        }
        (globalThis as unknown as { Element: unknown }).Element = FakeElement;
        try {
            const visible = new FakeElement();
            expect(driver.focus(visible)).toBe(true);
            expect(visible.focus).toHaveBeenCalledTimes(1);

            const hidden = new FakeElement();
            hidden.checkVisibility.mockReturnValue(false);
            expect(driver.focus(hidden)).toBe(false);
            expect(hidden.focus).not.toHaveBeenCalled();

            const detached = new FakeElement();
            detached.isConnected = false;
            expect(driver.focus(detached)).toBe(false);
            expect(detached.focus).not.toHaveBeenCalled();
        } finally {
            (globalThis as unknown as { Element: unknown }).Element =
                prevElement;
        }
    });

    it("builds aria-describedby strings", () => {
        const ids = { description: "f-desc", feedback: "f-fb" };
        expect(describeBy(false, false, ids)).toBeUndefined();
        expect(describeBy(true, false, ids)).toBe("f-desc");
        expect(describeBy(false, true, ids)).toBe("f-fb");
        expect(describeBy(true, true, ids)).toBe("f-desc f-fb");
    });

    it("resolves HTML date input types from granularity and variant", () => {
        expect(
            resolveDateInputType({
                kind: "field",
                id: "a",
                fieldType: "date-time",
                granularity: "date-time",
            } as Field),
        ).toBe("datetime-local");
        expect(
            resolveDateInputType({
                kind: "field",
                id: "b",
                fieldType: "date-time",
                granularity: "time",
            } as Field),
        ).toBe("time");
        expect(
            resolveDateInputType({
                kind: "field",
                id: "c",
                fieldType: "date-time",
                granularity: "date",
            } as Field),
        ).toBe("date");
        expect(
            resolveDateInputType({
                kind: "field",
                id: "d",
                fieldType: "date-time",
                ui: { variant: "datetime" },
            } as unknown as Field),
        ).toBe("datetime-local");
    });

    it("encodes and decodes select option tokens without type collisions", () => {
        const options: SelectOption[] = [
            { value: "", label: "Empty" },
            { value: 1, label: "Num 1" },
            { value: "1", label: "Str 1" },
        ];
        expect(encodeSelectOptionToken(null, options)).toBe(CLEAR_OPTION_TOKEN);
        expect(encodeSelectOptionToken("", options)).toBe("0");
        expect(encodeSelectOptionToken(1, options)).toBe("1");
        expect(encodeSelectOptionToken("1", options)).toBe("2");

        expect(decodeSelectOptionToken(CLEAR_OPTION_TOKEN, options)).toEqual({
            matched: true,
            value: null,
        });
        expect(decodeSelectOptionToken("0", options)).toEqual({
            matched: true,
            value: "",
        });
        expect(decodeSelectOptionToken("1", options)).toEqual({
            matched: true,
            value: 1,
        });
        expect(decodeSelectOptionToken("2", options)).toEqual({
            matched: true,
            value: "1",
        });
        expect(decodeSelectOptionToken("99", options)).toEqual({
            matched: false,
        });
        expect(decodeSelectOptionToken("", options)).toEqual({
            matched: false,
        });
        expect(decodeSelectOptionToken("   ", options)).toEqual({
            matched: false,
        });
        expect(decodeSelectOptionToken("-0", options)).toEqual({
            matched: false,
        });
        expect(decodeSelectOptionToken("01", options)).toEqual({
            matched: false,
        });
    });

    it("creates a web form engine with default focus driver and re-exports binding-core", async () => {
        expect(createAdapterFormEngine).toBe(createWebFormEngine);
        expect(parseNumberInput("42")).toEqual({ kind: "valid", value: 42 });

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "web-engine",
            nodes: [
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    validations: [{ type: "required" }],
                },
            ],
        };
        const engine = createWebFormEngine({ schema });
        const focus = vi.fn<() => void>();
        const unreg = engine.field("name").registerElement({ focus });
        await engine.submit();
        expect(focus).toHaveBeenCalledTimes(1);
        unreg();
        engine.dispose();
    });

    it("converts date-time values to and from utc and IANA timezones", () => {
        const utcField = {
            kind: "field",
            id: "atUtc",
            fieldType: "date-time",
            granularity: "date-time",
            timezone: "utc",
        } as Field;
        expect(parseDateInputValue("2026-10-21T07:00", utcField)).toBe(
            "2026-10-21T07:00:00Z",
        );
        expect(formatDateInputValue("2026-10-21T07:00:00Z", utcField)).toBe(
            "2026-10-21T07:00",
        );
        expect(
            formatDateInputValue("2026-10-21T09:00:00+02:00", utcField),
        ).toBe("2026-10-21T07:00");
        // Bare wall-clock strings without an offset must not shift by host TZ.
        expect(formatDateInputValue("2026-10-21T07:00", utcField)).toBe(
            "2026-10-21T07:00",
        );

        const berlinField = {
            kind: "field",
            id: "atBerlin",
            fieldType: "date-time",
            granularity: "date-time",
            timezone: "Europe/Berlin",
        } as Field;
        // October 21 is CEST (+02:00); January 15 is CET (+01:00).
        expect(parseDateInputValue("2026-10-21T09:00", berlinField)).toBe(
            "2026-10-21T09:00:00+02:00",
        );
        expect(parseDateInputValue("2026-01-15T09:00", berlinField)).toBe(
            "2026-01-15T09:00:00+01:00",
        );
        expect(formatDateInputValue("2026-10-21T07:00:00Z", berlinField)).toBe(
            "2026-10-21T09:00",
        );

        // Fractional seconds are preserved in both directions.
        expect(formatDateInputValue("2026-10-21T07:00:00.500Z", utcField)).toBe(
            "2026-10-21T07:00:00.500",
        );
        expect(parseDateInputValue("2026-10-21T07:00:00.500", utcField)).toBe(
            "2026-10-21T07:00:00.500Z",
        );
        expect(
            formatDateInputValue("2026-10-21T07:00:00.500Z", berlinField),
        ).toBe("2026-10-21T09:00:00.500");
        expect(
            parseDateInputValue("2026-10-21T09:00:00.500", berlinField),
        ).toBe("2026-10-21T09:00:00.500+02:00");

        // Nonexistent DST spring-forward wall time (Berlin 2026-03-29 skips 02:00–02:59) returns null.
        expect(parseDateInputValue("2026-03-29T02:30", berlinField)).toBeNull();

        const localField = {
            kind: "field",
            id: "atLocal",
            fieldType: "date-time",
            granularity: "date-time",
            timezone: "local",
        } as Field;
        expect(parseDateInputValue("2026-10-21T07:00", localField)).toBe(
            "2026-10-21T07:00",
        );
        expect(formatDateInputValue("2026-10-21T07:00", localField)).toBe(
            "2026-10-21T07:00",
        );
    });
});
