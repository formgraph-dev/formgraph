// Bounded regex safety parser and engine wrapper (docs/design/06 §2.2).

import { DEFAULT_LIMITS, type RegexEngine } from "@formgraph/contract";

import { EngineDiagnosticError } from "./origins.js";

const SAFE_SIMPLE_ESCAPES = new Set([
    "d",
    "D",
    "w",
    "W",
    "s",
    "S",
    "t",
    "n",
    "r",
    "f",
    "v",
    "0",
]);

const SYNTAX_ESCAPES = new Set([
    "^",
    "$",
    "\\",
    ".",
    "*",
    "+",
    "?",
    "(",
    ")",
    "[",
    "]",
    "{",
    "}",
    "|",
    "/",
    "-",
]);

function isHex(ch: string): boolean {
    const c = ch.charCodeAt(0);
    return (
        (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)
    );
}

/**
 * Consume a single escape sequence starting at `pos` (where `source[pos] === "\\"`).
 * Returns the next index after the escape, or `-1` if unsafe/invalid.
 */
function consumeSafeEscape(
    source: string,
    pos: number,
    inClass: boolean,
): number {
    const next = source[pos + 1];
    if (next === undefined) {
        return -1;
    }
    if (SAFE_SIMPLE_ESCAPES.has(next)) {
        // Reject \0 followed by a digit (octal/backref ambiguity).
        if (next === "0" && pos + 2 < source.length) {
            const after = source.charCodeAt(pos + 2);
            if (after >= 48 && after <= 57) {
                return -1;
            }
        }
        return pos + 2;
    }
    if (SYNTAX_ESCAPES.has(next) || (inClass && next === "]")) {
        return pos + 2;
    }
    if (next === "x") {
        if (
            pos + 3 < source.length &&
            isHex(source[pos + 2]!) &&
            isHex(source[pos + 3]!)
        ) {
            return pos + 4;
        }
        return -1;
    }
    if (next === "u") {
        if (source[pos + 2] === "{") {
            const close = source.indexOf("}", pos + 3);
            if (close === -1 || close === pos + 3) {
                return -1;
            }
            for (let i = pos + 3; i < close; i++) {
                if (!isHex(source[i]!)) {
                    return -1;
                }
            }
            const cp = Number.parseInt(source.slice(pos + 3, close), 16);
            if (Number.isNaN(cp) || cp > 0x10ffff) {
                return -1;
            }
            return close + 1;
        }
        if (pos + 5 < source.length) {
            for (let i = pos + 2; i < pos + 6; i++) {
                if (!isHex(source[i]!)) {
                    return -1;
                }
            }
            return pos + 6;
        }
        return -1;
    }
    // Reject backreferences (\1..\9), word boundaries (\b/\B), property escapes (\p/\P), and unknown escapes.
    return -1;
}

/**
 * Validates that `source` belongs to the bounded default regex grammar (06 §2.2):
 * optional leading `^`, optional trailing `$`, concatenated single-character atoms
 * (literals, fixed-width escapes, `.`, and character classes `[...]`).
 * Groups, alternation, quantifiers, lookarounds, and backreferences are rejected.
 */
export function isSafeRegexPattern(source: string): boolean {
    let i = 0;
    const len = source.length;
    if (i < len && source[i] === "^") {
        i++;
    }
    const end = len > i && source[len - 1] === "$" ? len - 1 : len;
    // Check if trailing `$` was escaped (e.g. `\$` should be treated as an atom, not anchor).
    let effectiveEnd = end;
    if (end < len) {
        let backslashes = 0;
        for (let k = end - 1; k >= i && source[k] === "\\"; k--) {
            backslashes++;
        }
        if (backslashes % 2 === 1) {
            effectiveEnd = len;
        }
    }

    while (i < effectiveEnd) {
        const ch = source[i]!;
        if (
            ch === "(" ||
            ch === ")" ||
            ch === "|" ||
            ch === "*" ||
            ch === "+" ||
            ch === "?" ||
            ch === "{" ||
            ch === "}" ||
            ch === "^" ||
            ch === "$" ||
            ch === "]"
        ) {
            return false;
        }
        if (ch === "\\") {
            const nextPos = consumeSafeEscape(source, i, false);
            if (nextPos === -1 || nextPos > effectiveEnd) {
                return false;
            }
            i = nextPos;
            continue;
        }
        if (ch === "[") {
            i++;
            if (i < effectiveEnd && source[i] === "^") {
                i++;
            }
            if (i >= effectiveEnd || source[i] === "]") {
                return false;
            }
            let closed = false;
            while (i < effectiveEnd) {
                const c = source[i]!;
                if (c === "]") {
                    i++;
                    closed = true;
                    break;
                }
                if (c === "[") {
                    return false;
                }
                if (c === "\\") {
                    const nextPos = consumeSafeEscape(source, i, true);
                    if (nextPos === -1 || nextPos > effectiveEnd) {
                        return false;
                    }
                    i = nextPos;
                    continue;
                }
                i++;
            }
            if (!closed) {
                return false;
            }
            continue;
        }
        i++;
    }
    return true;
}

export interface CompiledRegex {
    test(input: string): boolean;
}

export interface CompileSafeRegexOptions {
    readonly engine?: RegexEngine;
    readonly maxLength?: number;
}

export function compileSafeRegex(
    source: string,
    options?: CompileSafeRegexOptions,
): CompiledRegex {
    const maxLength = options?.maxLength ?? DEFAULT_LIMITS.regexLength;
    if (source.length > maxLength) {
        throw new EngineDiagnosticError(
            "E_LIMIT_EXCEEDED",
            `Regex pattern length (${String(source.length)}) exceeds limit ${String(maxLength)}.`,
            {
                limit: "regexLength",
                max: maxLength,
                actual: source.length,
            },
        );
    }

    const engine = options?.engine;
    const isLinear = engine?.linear === true;
    if (!isLinear && !isSafeRegexPattern(source)) {
        throw new EngineDiagnosticError(
            "E_UNSAFE_PATTERN",
            `Regex pattern '${source}' is outside the bounded default grammar; register a linear-time RegexEngine to allow full patterns.`,
        );
    }

    try {
        return engine ? engine.compile(source, "u") : new RegExp(source, "u");
    } catch (err) {
        throw new EngineDiagnosticError(
            "E_INVALID_PATTERN",
            `Invalid regex pattern '${source}': ${err instanceof Error ? err.message : "unknown error"}`,
        );
    }
}

export function createDefaultRegexEngine(maxLength?: number): RegexEngine {
    return {
        compile(pattern: string): CompiledRegex {
            return compileSafeRegex(
                pattern,
                maxLength !== undefined ? { maxLength } : undefined,
            );
        },
    };
}
