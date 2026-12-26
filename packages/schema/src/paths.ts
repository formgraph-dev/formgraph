import { createDiagnostic, type Diagnostic } from "./diagnostics.js";
import { RESERVED_KEYS } from "./enums.js";

/**
 * Compiled schema path (e.g. `addresses[*].city`, root is `""`).
 */
export type SchemaPath = string & { readonly __brand: "SchemaPath" };

/**
 * Concrete runtime data path (e.g. `addresses[2].city`, root is `""`).
 */
export type DataPath = string & { readonly __brand: "DataPath" };

/**
 * Stable row-keyed path (e.g. `addresses[#k7].city`, root is `""`).
 */
export type RowKeyPath = string & { readonly __brand: "RowKeyPath" };

/**
 * Engine-assigned monotonic array row identity (e.g. `#k1`).
 */
export type RowKey = `#k${number}`;

export const ROOT_SCHEMA_PATH = "" as SchemaPath;
export const ROOT_DATA_PATH = "" as DataPath;
export const ROOT_ROW_KEY_PATH = "" as RowKeyPath;

const ROW_KEY_REGEX = /^#k(?:0|[1-9]\d*)$/;
const IDENT_REGEX = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const DIGITS_REGEX = /^\d+$/;
const RESERVED_SET: ReadonlySet<string> = new Set(RESERVED_KEYS);

export function asSchemaPath(path: string): SchemaPath {
    return path as SchemaPath;
}

export function asDataPath(path: string): DataPath {
    return path as DataPath;
}

export function asRowKeyPath(path: string): RowKeyPath {
    return path as RowKeyPath;
}

export function isRowKey(value: string): value is RowKey {
    return ROW_KEY_REGEX.test(value);
}

/**
 * Join a parent SchemaPath and a child key segment (or `[*]`).
 */
export function joinSchemaPath(base: SchemaPath, segment: string): SchemaPath {
    if (segment === "") {
        return base;
    }
    if (segment.startsWith("[")) {
        return asSchemaPath(`${base}${segment}`);
    }
    return base === ""
        ? asSchemaPath(segment)
        : asSchemaPath(`${base}.${segment}`);
}

export interface PathSegment {
    readonly key: string;
    readonly wildcards: number;
}

export type PathRefKind =
    | "absolute"
    | "relative"
    | "self"
    | "row"
    | "index"
    | "context"
    | "option"
    | "selected";

export interface ParsedPathRef {
    readonly kind: PathRefKind;
    readonly raw: string;
    readonly upLevels: number;
    readonly segments: readonly PathSegment[];
    readonly leadingWildcards: number;
    readonly hasWildcard: boolean;
    readonly readOnly: boolean;
}

export interface ParsePathRefOptions {
    readonly allowOptionRoot?: boolean;
    readonly allowSelectedRoot?: boolean;
    readonly inExpression?: boolean;
    readonly pointer?: string;
    readonly schemaPath?: SchemaPath;
}

export type ParsePathRefResult =
    | { readonly ok: true; readonly parsed: ParsedPathRef }
    | { readonly ok: false; readonly diagnostic: Diagnostic };

function pathError(
    code:
        | "E_IMPLICIT_PATH"
        | "E_FIXED_INDEX"
        | "E_ROOT_UNAVAILABLE"
        | "E_DYNAMIC_PATH"
        | "E_UNKNOWN_PATH"
        | "E_RESERVED_KEY"
        | "E_PATH_OUT_OF_SCOPE"
        | "E_READ_ONLY_PATH",
    message: string,
    opts?: { readonly pointer?: string; readonly schemaPath?: SchemaPath },
): Diagnostic {
    return createDiagnostic(code, "compile", message, {
        location: {
            pointer: opts?.pointer ?? "",
            ...(opts?.schemaPath !== undefined
                ? { schemaPath: opts.schemaPath }
                : {}),
        },
    });
}

function parseSegments(
    input: string,
    opts?: ParsePathRefOptions,
):
    | {
          readonly ok: true;
          readonly segments: PathSegment[];
          readonly leadingWildcards: number;
          readonly hasWildcard: boolean;
      }
    | { readonly ok: false; readonly diagnostic: Diagnostic } {
    if (input.length === 0) {
        return {
            ok: true,
            segments: [],
            leadingWildcards: 0,
            hasWildcard: false,
        };
    }

    let leadingWildcards = 0;
    let rest = input;
    while (rest.startsWith("[")) {
        const close = rest.indexOf("]");
        if (close === -1) {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_UNKNOWN_PATH",
                    `Malformed bracket in path '${input}'.`,
                    opts,
                ),
            };
        }
        const inside = rest.slice(1, close);
        if (inside === "*") {
            leadingWildcards++;
            rest = rest.slice(close + 1);
        } else if (DIGITS_REGEX.test(inside)) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_FIXED_INDEX",
                    `Fixed row index '[${inside}]' is not allowed in schema paths; use '[*]' or relative './' inside a row.`,
                    opts,
                ),
            };
        } else {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_UNKNOWN_PATH",
                    `Invalid bracket segment '[${inside}]' in path '${input}'.`,
                    opts,
                ),
            };
        }
    }

    if (rest.length === 0) {
        return {
            ok: true,
            segments: [],
            leadingWildcards,
            hasWildcard: leadingWildcards > 0,
        };
    }

    if (leadingWildcards > 0) {
        if (!rest.startsWith(".")) {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_UNKNOWN_PATH",
                    `Expected '.' after '[*]' in path '${input}'.`,
                    opts,
                ),
            };
        }
        rest = rest.slice(1);
        if (rest.length === 0) {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_UNKNOWN_PATH",
                    `Trailing '.' in path '${input}'.`,
                    opts,
                ),
            };
        }
    }

    const parts = rest.split(".");
    const segments: PathSegment[] = [];
    let hasWildcard = leadingWildcards > 0;

    for (const part of parts) {
        if (part.length === 0) {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_UNKNOWN_PATH",
                    `Empty segment in path '${input}'.`,
                    opts,
                ),
            };
        }

        const bracketIdx = part.indexOf("[");
        const key = bracketIdx === -1 ? part : part.slice(0, bracketIdx);
        let bracketPart = bracketIdx === -1 ? "" : part.slice(bracketIdx);

        if (DIGITS_REGEX.test(key)) {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_FIXED_INDEX",
                    `Numeric segment '${key}' is not allowed in schema paths.`,
                    opts,
                ),
            };
        }

        if (RESERVED_SET.has(key)) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_RESERVED_KEY",
                    `Reserved key '${key}' cannot be used in a path.`,
                    opts,
                ),
            };
        }

        if (!IDENT_REGEX.test(key)) {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_UNKNOWN_PATH",
                    `Invalid path segment '${key}' in '${input}'.`,
                    opts,
                ),
            };
        }

        let wildcards = 0;
        while (bracketPart.length > 0) {
            if (!bracketPart.startsWith("[")) {
                return {
                    ok: false,
                    diagnostic: pathError(
                        opts?.inExpression
                            ? "E_DYNAMIC_PATH"
                            : "E_UNKNOWN_PATH",
                        `Unexpected characters '${bracketPart}' after bracket in path '${input}'.`,
                        opts,
                    ),
                };
            }
            const close = bracketPart.indexOf("]");
            if (close === -1) {
                return {
                    ok: false,
                    diagnostic: pathError(
                        opts?.inExpression
                            ? "E_DYNAMIC_PATH"
                            : "E_UNKNOWN_PATH",
                        `Unclosed '[' in path '${input}'.`,
                        opts,
                    ),
                };
            }
            const inside = bracketPart.slice(1, close);
            if (inside === "*") {
                wildcards++;
                hasWildcard = true;
            } else if (DIGITS_REGEX.test(inside)) {
                return {
                    ok: false,
                    diagnostic: pathError(
                        "E_FIXED_INDEX",
                        `Fixed row index '[${inside}]' is not allowed in schema paths; use '[*]' or relative './' inside a row.`,
                        opts,
                    ),
                };
            } else {
                return {
                    ok: false,
                    diagnostic: pathError(
                        opts?.inExpression
                            ? "E_DYNAMIC_PATH"
                            : "E_UNKNOWN_PATH",
                        `Invalid bracket segment '[${inside}]' in path '${input}'.`,
                        opts,
                    ),
                };
            }
            bracketPart = bracketPart.slice(close + 1);
        }

        segments.push({ key, wildcards });
    }

    return { ok: true, segments, leadingWildcards, hasWildcard };
}

/**
 * Parse an explicit schema PathRef (`/`, `./`, `../`, `.`, or `$` root).
 * Bare names fail with `E_IMPLICIT_PATH` (D11).
 */
export function parsePathRef(
    raw: string,
    opts?: ParsePathRefOptions,
): ParsePathRefResult {
    if (raw === "") {
        return {
            ok: false,
            diagnostic: pathError(
                opts?.inExpression ? "E_DYNAMIC_PATH" : "E_IMPLICIT_PATH",
                "Path reference cannot be empty.",
                opts,
            ),
        };
    }

    if (raw === ".") {
        return {
            ok: true,
            parsed: {
                kind: "self",
                raw,
                upLevels: 0,
                segments: [],
                leadingWildcards: 0,
                hasWildcard: false,
                readOnly: false,
            },
        };
    }

    if (raw.startsWith("$")) {
        const dotIdx = raw.indexOf(".");
        const bracketIdx = raw.indexOf("[");
        let splitIdx = -1;
        if (dotIdx !== -1 && bracketIdx !== -1) {
            splitIdx = Math.min(dotIdx, bracketIdx);
        } else if (dotIdx !== -1) {
            splitIdx = dotIdx;
        } else if (bracketIdx !== -1) {
            splitIdx = bracketIdx;
        }

        const root = splitIdx === -1 ? raw : raw.slice(0, splitIdx);
        const tail = splitIdx === -1 ? "" : raw.slice(splitIdx);
        const segmentInput = tail.startsWith(".") ? tail.slice(1) : tail;

        if (tail === ".") {
            return {
                ok: false,
                diagnostic: pathError(
                    opts?.inExpression ? "E_DYNAMIC_PATH" : "E_UNKNOWN_PATH",
                    `Trailing '.' in path '${raw}'.`,
                    opts,
                ),
            };
        }

        if (root === "$index") {
            if (!opts?.inExpression) {
                return {
                    ok: false,
                    diagnostic: pathError(
                        "E_ROOT_UNAVAILABLE",
                        `'$index' is only available inside expressions.`,
                        opts,
                    ),
                };
            }
            if (tail !== "") {
                return {
                    ok: false,
                    diagnostic: pathError(
                        "E_UNKNOWN_PATH",
                        `'$index' does not support nested path segments ('${raw}').`,
                        opts,
                    ),
                };
            }
            return {
                ok: true,
                parsed: {
                    kind: "index",
                    raw,
                    upLevels: 0,
                    segments: [],
                    leadingWildcards: 0,
                    hasWildcard: false,
                    readOnly: true,
                },
            };
        }

        if (root === "$row") {
            const segs = parseSegments(segmentInput, opts);
            if (!segs.ok) {
                return segs;
            }
            return {
                ok: true,
                parsed: {
                    kind: "row",
                    raw,
                    upLevels: 0,
                    segments: segs.segments,
                    leadingWildcards: segs.leadingWildcards,
                    hasWildcard: segs.hasWildcard,
                    readOnly: segs.hasWildcard,
                },
            };
        }

        if (root === "$context") {
            const segs = parseSegments(segmentInput, opts);
            if (!segs.ok) {
                return segs;
            }
            if (segs.hasWildcard) {
                return {
                    ok: false,
                    diagnostic: pathError(
                        "E_UNKNOWN_PATH",
                        `Wildcard '[*]' is not supported on '$context' path '${raw}'.`,
                        opts,
                    ),
                };
            }
            return {
                ok: true,
                parsed: {
                    kind: "context",
                    raw,
                    upLevels: 0,
                    segments: segs.segments,
                    leadingWildcards: 0,
                    hasWildcard: false,
                    readOnly: true,
                },
            };
        }

        if (root === "$option") {
            if (!opts?.allowOptionRoot) {
                return {
                    ok: false,
                    diagnostic: pathError(
                        "E_ROOT_UNAVAILABLE",
                        `'$option' is only available in options 'filter' and 'disableWhen' expressions.`,
                        opts,
                    ),
                };
            }
            const segs = parseSegments(segmentInput, opts);
            if (!segs.ok) {
                return segs;
            }
            return {
                ok: true,
                parsed: {
                    kind: "option",
                    raw,
                    upLevels: 0,
                    segments: segs.segments,
                    leadingWildcards: segs.leadingWildcards,
                    hasWildcard: segs.hasWildcard,
                    readOnly: true,
                },
            };
        }

        if (root === "$selected") {
            if (!opts?.allowSelectedRoot) {
                return {
                    ok: false,
                    diagnostic: pathError(
                        "E_ROOT_UNAVAILABLE",
                        `'$selected' is only available in 'onSelect' expressions.`,
                        opts,
                    ),
                };
            }
            const segs = parseSegments(segmentInput, opts);
            if (!segs.ok) {
                return segs;
            }
            return {
                ok: true,
                parsed: {
                    kind: "selected",
                    raw,
                    upLevels: 0,
                    segments: segs.segments,
                    leadingWildcards: segs.leadingWildcards,
                    hasWildcard: segs.hasWildcard,
                    readOnly: true,
                },
            };
        }

        return {
            ok: false,
            diagnostic: pathError(
                "E_ROOT_UNAVAILABLE",
                `Unknown '$' root '${root}' in path '${raw}'.`,
                opts,
            ),
        };
    }

    if (raw.startsWith("/")) {
        const rest = raw.slice(1);
        if (rest.length === 0) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_UNKNOWN_PATH",
                    "Absolute path '/' must specify a field path.",
                    opts,
                ),
            };
        }
        const segs = parseSegments(rest, opts);
        if (!segs.ok) {
            return segs;
        }
        return {
            ok: true,
            parsed: {
                kind: "absolute",
                raw,
                upLevels: 0,
                segments: segs.segments,
                leadingWildcards: segs.leadingWildcards,
                hasWildcard: segs.hasWildcard,
                readOnly: segs.hasWildcard,
            },
        };
    }

    if (raw.startsWith("./")) {
        const rest = raw.slice(2);
        if (rest.length === 0) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_UNKNOWN_PATH",
                    "Relative path './' must specify a field path (use '.' for current scope).",
                    opts,
                ),
            };
        }
        const segs = parseSegments(rest, opts);
        if (!segs.ok) {
            return segs;
        }
        return {
            ok: true,
            parsed: {
                kind: "relative",
                raw,
                upLevels: 0,
                segments: segs.segments,
                leadingWildcards: segs.leadingWildcards,
                hasWildcard: segs.hasWildcard,
                readOnly: segs.hasWildcard,
            },
        };
    }

    if (raw.startsWith("../")) {
        let upLevels = 0;
        let rest = raw;
        while (rest.startsWith("../")) {
            upLevels++;
            rest = rest.slice(3);
        }
        if (rest === "..") {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_UNKNOWN_PATH",
                    `Malformed relative path '${raw}'.`,
                    opts,
                ),
            };
        }
        const segs = parseSegments(rest, opts);
        if (!segs.ok) {
            return segs;
        }
        return {
            ok: true,
            parsed: {
                kind: "relative",
                raw,
                upLevels,
                segments: segs.segments,
                leadingWildcards: segs.leadingWildcards,
                hasWildcard: segs.hasWildcard,
                readOnly: segs.hasWildcard,
            },
        };
    }

    return {
        ok: false,
        diagnostic: pathError(
            "E_IMPLICIT_PATH",
            `Bare path '${raw}' is not allowed; prefix with '/', './', '../', or a '$' root.`,
            opts,
        ),
    };
}

function appendSegments(
    base: SchemaPath,
    leadingWildcards: number,
    segments: readonly PathSegment[],
): SchemaPath {
    let cur = base;
    for (let i = 0; i < leadingWildcards; i++) {
        cur = joinSchemaPath(cur, "[*]");
    }
    for (const seg of segments) {
        cur = joinSchemaPath(cur, seg.key);
        for (let i = 0; i < seg.wildcards; i++) {
            cur = joinSchemaPath(cur, "[*]");
        }
    }
    return cur;
}

export interface ResolvePathOptions {
    /** `"read"` (default) or `"write"` (rejects read-only targets with `E_READ_ONLY_PATH`). */
    readonly mode?: "read" | "write";
    /** Permits wildcard write targets (used by declarative effect targets). */
    readonly allowWildcardWrite?: boolean;
    readonly pointer?: string;
    readonly schemaPath?: SchemaPath;
    /** Set of valid schema paths for data-bearing nodes (excludes `content` nodes). */
    readonly knownPaths?: ReadonlySet<SchemaPath>;
}

export type ResolvedPathTarget =
    | {
          readonly kind: "node";
          readonly schemaPath: SchemaPath;
          readonly hasWildcard: boolean;
      }
    | {
          readonly kind: "synthetic";
          readonly target: string;
          readonly root: "context" | "index" | "option" | "selected";
      };

export type ResolvePathResult =
    | { readonly ok: true; readonly resolved: ResolvedPathTarget }
    | { readonly ok: false; readonly diagnostic: Diagnostic };

/**
 * Resolve a parsed PathRef against the current data-scope chain.
 * `scopeAncestors` must list enclosing data scopes from root `[""]` to `currentDataScope`.
 */
export function resolvePathRef(
    parsed: ParsedPathRef,
    scopeAncestors: readonly SchemaPath[],
    opts?: ResolvePathOptions,
): ResolvePathResult {
    const mode = opts?.mode ?? "read";
    const currentScope =
        scopeAncestors[scopeAncestors.length - 1] ?? ROOT_SCHEMA_PATH;

    if (
        parsed.kind === "context" ||
        parsed.kind === "option" ||
        parsed.kind === "selected"
    ) {
        if (mode === "write") {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_READ_ONLY_PATH",
                    `Path '${parsed.raw}' is read-only and cannot be used as a write target.`,
                    opts,
                ),
            };
        }
        const prefix = `$${parsed.kind}${"[*]".repeat(parsed.leadingWildcards)}`;
        const suffix = parsed.segments
            .map((s) => `${s.key}${"[*]".repeat(s.wildcards)}`)
            .join(".");
        return {
            ok: true,
            resolved: {
                kind: "synthetic",
                target: suffix ? `${prefix}.${suffix}` : prefix,
                root: parsed.kind,
            },
        };
    }

    if (parsed.kind === "index") {
        if (mode === "write") {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_READ_ONLY_PATH",
                    `'$index' is read-only and cannot be used as a write target.`,
                    opts,
                ),
            };
        }
        const inRow = scopeAncestors.some((s) => s.endsWith("[*]"));
        if (!inRow) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_ROOT_UNAVAILABLE",
                    `'$index' is only available inside an array row scope.`,
                    opts,
                ),
            };
        }
        return {
            ok: true,
            resolved: {
                kind: "synthetic",
                target: "$index",
                root: "index",
            },
        };
    }

    let base: SchemaPath;
    if (parsed.kind === "absolute") {
        base = ROOT_SCHEMA_PATH;
    } else if (parsed.kind === "self") {
        base = currentScope;
    } else if (parsed.kind === "row") {
        let rowScope: SchemaPath | undefined;
        for (let i = scopeAncestors.length - 1; i >= 0; i--) {
            const candidate = scopeAncestors[i];
            if (candidate?.endsWith("[*]")) {
                rowScope = candidate;
                break;
            }
        }
        if (rowScope === undefined) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_ROOT_UNAVAILABLE",
                    `'$row' is only available inside an array row scope.`,
                    opts,
                ),
            };
        }
        base = rowScope;
    } else {
        // relative (`./` or `../`)
        const targetDepth = scopeAncestors.length - 1 - parsed.upLevels;
        if (targetDepth < 0) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_PATH_OUT_OF_SCOPE",
                    `Path '${parsed.raw}' traverses past the root scope.`,
                    opts,
                ),
            };
        }
        base = scopeAncestors[targetDepth] ?? ROOT_SCHEMA_PATH;
    }

    const resolvedPath = appendSegments(
        base,
        parsed.leadingWildcards,
        parsed.segments,
    );

    if (mode === "write") {
        if (parsed.hasWildcard ? !opts?.allowWildcardWrite : parsed.readOnly) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_READ_ONLY_PATH",
                    `Path '${parsed.raw}' is read-only and cannot be used as a write target.`,
                    opts,
                ),
            };
        }
        if (resolvedPath === ROOT_SCHEMA_PATH) {
            return {
                ok: false,
                diagnostic: pathError(
                    "E_READ_ONLY_PATH",
                    `Root scope '${parsed.raw}' cannot be used as a write target.`,
                    opts,
                ),
            };
        }
    }

    if (opts?.knownPaths && !opts.knownPaths.has(resolvedPath)) {
        return {
            ok: false,
            diagnostic: pathError(
                "E_UNKNOWN_PATH",
                `Path '${parsed.raw}' (resolved to '${resolvedPath}') does not match any data node.`,
                opts,
            ),
        };
    }

    return {
        ok: true,
        resolved: {
            kind: "node",
            schemaPath: resolvedPath,
            hasWildcard: parsed.hasWildcard,
        },
    };
}
