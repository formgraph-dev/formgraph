import { describe, expect, it } from "vitest";

import { createFormEngine, createRegistry } from "../core.js";
import { icu, ICU_VALIDATOR_MESSAGES, icuFormat } from "./icu.js";

describe("@formgraph/engine/plugins/icu — ICU MessageFormat subset", () => {
    it("formats simple arguments and apostrophe quoting", () => {
        expect(icuFormat("Hello, {name}!", { name: "Ada" }, "en")).toBe(
            "Hello, Ada!",
        );
        expect(icuFormat("Missing {x}", {}, "en")).toBe("Missing {x}");
        expect(icuFormat("Literal '{name}' and ''", {}, "en")).toBe(
            "Literal {name} and '",
        );
        expect(icuFormat("It''s {who}''s turn", { who: "Bo" }, "en")).toBe(
            "It's Bo's turn",
        );
    });

    it("formats plural with exact =N matches, CLDR categories, offset:N, and #", () => {
        const msg =
            "{count, plural, =0 {No items} one {# item} other {# items}}";
        expect(icuFormat(msg, { count: 0 }, "en")).toBe("No items");
        expect(icuFormat(msg, { count: 1 }, "en")).toBe("1 item");
        expect(icuFormat(msg, { count: 5 }, "en")).toBe("5 items");

        const withOffset =
            "{count, plural, offset:1 =0 {Nobody} =1 {{first} went} one {{first} and # other} other {{first} and # others}}";
        expect(icuFormat(withOffset, { count: 0, first: "Ada" }, "en")).toBe(
            "Nobody",
        );
        expect(icuFormat(withOffset, { count: 1, first: "Ada" }, "en")).toBe(
            "Ada went",
        );
        expect(icuFormat(withOffset, { count: 2, first: "Ada" }, "en")).toBe(
            "Ada and 1 other",
        );
        expect(icuFormat(withOffset, { count: 4, first: "Ada" }, "en")).toBe(
            "Ada and 3 others",
        );
    });

    it("formats selectordinal and select", () => {
        const ord =
            "{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
        expect(icuFormat(ord, { place: 1 }, "en")).toBe("1st");
        expect(icuFormat(ord, { place: 2 }, "en")).toBe("2nd");
        expect(icuFormat(ord, { place: 3 }, "en")).toBe("3rd");
        expect(icuFormat(ord, { place: 4 }, "en")).toBe("4th");

        const sel =
            "{role, select, admin {Administrator} member {Member} other {Guest}}";
        expect(icuFormat(sel, { role: "admin" }, "en")).toBe("Administrator");
        expect(icuFormat(sel, { role: "unknown" }, "en")).toBe("Guest");
    });

    it("formats number (default, integer, percent), date, and time", () => {
        expect(icuFormat("Total: {n, number}", { n: 1234.5 }, "en-US")).toBe(
            "Total: 1,234.5",
        );
        expect(
            icuFormat("Int: {n, number, integer}", { n: 42.9 }, "en-US"),
        ).toBe("Int: 43");
        expect(
            icuFormat("Rate: {n, number, percent}", { n: 0.25 }, "en-US"),
        ).toBe("Rate: 25%");

        const d = "2026-06-15T14:30:00.000Z";
        const shortDate = icuFormat("{d, date, short}", { d }, "en-US");
        const medDate = icuFormat("{d, date, medium}", { d }, "en-US");
        const longDate = icuFormat("{d, date, long}", { d }, "en-US");
        expect(shortDate.length).toBeGreaterThan(0);
        expect(medDate).toContain("2026");
        expect(longDate).toContain("2026");

        const shortTime = icuFormat("{d, time, short}", { d }, "en-US");
        const medTime = icuFormat("{d, time, medium}", { d }, "en-US");
        expect(shortTime.length).toBeGreaterThan(0);
        expect(medTime.length).toBeGreaterThan(0);

        // null / empty string / boolean do not coerce to 0
        expect(icuFormat("Val: {n, number}", { n: null }, "en-US")).toBe(
            "Val: ",
        );
        expect(
            icuFormat(
                "{n, plural, =0 {Zero} other {Other}}",
                { n: null },
                "en-US",
            ),
        ).toBe("Other");
        expect(
            icuFormat(
                "{n, plural, =0 {Zero} other {Other}}",
                { n: "" },
                "en-US",
            ),
        ).toBe("Other");
        expect(
            icuFormat(
                "{n, plural, =0 {Zero} other {Other}}",
                { n: false },
                "en-US",
            ),
        ).toBe("Other");
        expect(
            icuFormat(
                "{n, plural, =1.0 {exact} other {fallback}}",
                { n: 1 },
                "en",
            ),
        ).toBe("exact");
    });

    it("rejects unsupported ICU syntax at parse time with E_INVALID_MESSAGE", () => {
        const invalidCases = [
            "{n, number, ::currency/USD}",
            "{n, spellout}",
            "{n, duration}",
            "Hello <b>world</b>",
            "{count, plural, one {# item}}", // missing other
            "{role, select, admin {Admin}}", // missing other
            "{n, number, currency}", // unsupported style
            "{d, date, full}", // unsupported date style
            "{d, time, long}", // unsupported time style
            "{unclosed",
            "stray }",
        ];

        for (const msg of invalidCases) {
            expect(
                () => icuFormat.validate(msg),
                `expected '${msg}' to fail validation`,
            ).toThrow(Error);
        }
    });

    it("installs pluralized built-in validator messages when registered as a plugin", () => {
        expect(ICU_VALIDATOR_MESSAGES["min-items"]).toBeDefined();

        const reg = createRegistry().plugin(icu);
        const engine = createFormEngine({
            registry: reg,
            schema: {
                schemaVersion: "0.1",
                formId: "icu-plugin-test",
                nodes: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        validations: [{ type: "min-length", value: 1 }],
                    },
                    {
                        kind: "field",
                        id: "code",
                        fieldType: "text",
                        validations: [{ type: "min-length", value: 3 }],
                    },
                ],
            },
            values: { name: "", code: "a" },
        });

        engine.field("name").set("");
        engine.field("code").set("ab");
        engine.validate();

        // min=3 -> plural "characters"
        const codeErrors = engine.field("code").get().errors;
        expect(codeErrors[0]?.message).toBe("Enter at least 3 characters");
    });

    it("interpolates and selects array parameters using comma-joined string conversion", () => {
        expect(icuFormat("Picked {v}", { v: ["red", "blue"] }, "en")).toBe(
            "Picked red,blue",
        );
        expect(
            icuFormat("{v, select, a {A!} other {other}}", { v: ["a"] }, "en"),
        ).toBe("A!");
    });
});
