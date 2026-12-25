import { describe, expect, test } from "vitest";

import {
    checkCoreMessageSyntax,
    isValidBcp47Tag,
    normalizeBcp47Tag,
} from "./locales";

describe("locales", () => {
    test("validates and normalizes BCP 47 tags without Intl", () => {
        expect(isValidBcp47Tag("en")).toBe(true);
        expect(isValidBcp47Tag("de-DE")).toBe(true);
        expect(isValidBcp47Tag("zh-hant-tw")).toBe(true);
        expect(isValidBcp47Tag("es-419")).toBe(true);
        expect(isValidBcp47Tag("de_DE")).toBe(false);
        expect(isValidBcp47Tag("")).toBe(false);

        expect(normalizeBcp47Tag("DE-de")).toBe("de-DE");
        expect(normalizeBcp47Tag("zh-HANT-tw")).toBe("zh-Hant-TW");
        expect(normalizeBcp47Tag("PT-br")).toBe("pt-BR");
    });

    test("checks core {name} syntax and flags ICU constructs as icu-required", () => {
        expect(checkCoreMessageSyntax("Hello {name}!")).toEqual({ ok: true });
        expect(checkCoreMessageSyntax("Escaped {{braces}} ok")).toEqual({
            ok: true,
        });

        const unclosed = checkCoreMessageSyntax("Hello {name");
        expect(unclosed.ok).toBe(false);
        if (!unclosed.ok) {
            expect(unclosed.kind).toBe("invalid");
        }

        const unmatched = checkCoreMessageSyntax("Hello name}");
        expect(unmatched.ok).toBe(false);
        if (!unmatched.ok) {
            expect(unmatched.kind).toBe("invalid");
        }

        const icu = checkCoreMessageSyntax(
            "{count, plural, one {# item} other {# items}}",
        );
        expect(icu.ok).toBe(false);
        if (!icu.ok) {
            expect(icu.kind).toBe("icu-required");
        }
    });
});
