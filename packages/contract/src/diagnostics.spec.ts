import { describe, expect, test } from "vitest";

import {
    createDiagnostic,
    DIAGNOSTIC_CODES,
    hasErrors,
    isErrorDiagnostic,
} from "./diagnostics";

describe("diagnostics", () => {
    test("error codes always count as errors regardless of strict mode", () => {
        const d = createDiagnostic(
            "E_UNKNOWN_PROPERTY",
            "validate-input",
            "Unknown property 'foo'.",
            { location: { pointer: "/foo" } },
        );
        expect(isErrorDiagnostic(d, false)).toBe(true);
        expect(isErrorDiagnostic(d, true)).toBe(true);
        expect(hasErrors([d], false)).toBe(true);
    });

    test("strict-escalating warnings become errors only when strict is true", () => {
        const strictWarn = createDiagnostic(
            "W_UNKNOWN_UI_PROPERTY",
            "validate-input",
            "Unknown UI property.",
        );
        const nonStrictWarn = createDiagnostic(
            "W_FIELD_TYPE_FALLBACK",
            "validate-core",
            "Using fallback.",
        );

        expect(isErrorDiagnostic(strictWarn, false)).toBe(false);
        expect(isErrorDiagnostic(strictWarn, true)).toBe(true);
        expect(hasErrors([strictWarn], false)).toBe(false);
        expect(hasErrors([strictWarn], true)).toBe(true);

        expect(isErrorDiagnostic(nonStrictWarn, false)).toBe(false);
        expect(isErrorDiagnostic(nonStrictWarn, true)).toBe(false);
    });

    test("catalog keys follow E_ / W_ naming convention matching metadata kind", () => {
        for (const [code, meta] of Object.entries(DIAGNOSTIC_CODES)) {
            if (meta.kind === "error") {
                expect(code.startsWith("E_")).toBe(true);
            } else {
                expect(code.startsWith("W_")).toBe(true);
            }
        }
    });
});
