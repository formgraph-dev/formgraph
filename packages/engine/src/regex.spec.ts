import { describe, expect, it } from "vitest";

import { EngineDiagnosticError } from "./origins.js";
import {
    compileSafeRegex,
    createDefaultRegexEngine,
    isSafeRegexPattern,
} from "./regex.js";

describe("bounded regex safety (06 §2.2)", () => {
    it("accepts bounded single-character atoms, classes, fixed escapes, and anchors", () => {
        const safe = [
            "^abc$",
            "^[A-Z][0-9][0-9][0-9]$",
            "\\d\\d-\\w\\w",
            "^[a-z0-9_.-]$",
            "\\x41\\u0042\\u{1F600}",
            "price\\$",
            "foo.bar",
        ];
        for (const p of safe) {
            expect(isSafeRegexPattern(p)).toBe(true);
            const compiled = compileSafeRegex(p);
            expect(typeof compiled.test).toBe("function");
        }
        expect(compileSafeRegex("^[A-Z][0-9]$").test("A5")).toBe(true);
        expect(compileSafeRegex("^[A-Z][0-9]$").test("a5")).toBe(false);
        expect(compileSafeRegex("price\\$").test("price$")).toBe(true);
    });

    it("rejects ReDoS patterns, groups, alternation, quantifiers, lookarounds, and backrefs", () => {
        const unsafe = [
            "^(a|aa)+$",
            "(a+)+",
            "a*",
            "a+",
            "a?",
            "a{1,3}",
            "(abc)",
            "a|b",
            "(?=a)b",
            "\\1",
            "\\bword\\b",
            "\\p{L}",
            "[]",
            "[a-z",
        ];
        for (const p of unsafe) {
            expect(isSafeRegexPattern(p)).toBe(false);
            try {
                compileSafeRegex(p);
                expect.unreachable(`Expected E_UNSAFE_PATTERN for ${p}`);
            } catch (err) {
                expect(err).toBeInstanceOf(EngineDiagnosticError);
                expect((err as EngineDiagnosticError).diagnostic.code).toBe(
                    "E_UNSAFE_PATTERN",
                );
            }
        }
    });

    it("enforces regexLength cap with E_LIMIT_EXCEEDED", () => {
        try {
            compileSafeRegex("a".repeat(25), { maxLength: 20 });
            expect.unreachable("Expected E_LIMIT_EXCEEDED");
        } catch (err) {
            expect(err).toBeInstanceOf(EngineDiagnosticError);
            expect((err as EngineDiagnosticError).diagnostic.code).toBe(
                "E_LIMIT_EXCEEDED",
            );
        }
    });

    it("allows full patterns only when a linear-time RegexEngine is registered", () => {
        const nonLinear = {
            compile: (src: string) => new RegExp(src, "u"),
        };
        expect(() =>
            compileSafeRegex("^[a-z]+$", { engine: nonLinear }),
        ).toThrowError(EngineDiagnosticError);

        const linear = {
            linear: true as const,
            compile: (src: string, flags?: "u") =>
                new RegExp(src, flags ?? "u"),
        };
        const re = compileSafeRegex("^[a-z]+$", { engine: linear });
        expect(re.test("hello")).toBe(true);
        expect(re.test("123")).toBe(false);

        try {
            compileSafeRegex("[unclosed", { engine: linear });
            expect.unreachable("Expected E_INVALID_PATTERN");
        } catch (err) {
            expect(err).toBeInstanceOf(EngineDiagnosticError);
            expect((err as EngineDiagnosticError).diagnostic.code).toBe(
                "E_INVALID_PATTERN",
            );
        }
    });

    it("creates a default RegexEngine that enforces the bounded grammar", () => {
        const engine = createDefaultRegexEngine(50);
        expect(engine.compile("^[0-9][0-9]$", "u").test("42")).toBe(true);
        expect(() => engine.compile("^[0-9]+$", "u")).toThrowError(
            EngineDiagnosticError,
        );
    });
});
