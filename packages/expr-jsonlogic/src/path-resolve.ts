// Path-grammar-aware runtime reader for EvalScope (docs/design/04 §2, 05 §3).

import {
    parsePathRef,
    type EvalScope,
    type ParsedPathRef,
    type PathSegment,
} from "@formgraph/contract";

import { DynamicPathError } from "./errors.js";

const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function readOwnProp(obj: unknown, key: string): unknown {
    if (
        !obj ||
        typeof obj !== "object" ||
        Array.isArray(obj) ||
        UNSAFE_KEYS.has(key)
    ) {
        return undefined;
    }
    return Object.prototype.hasOwnProperty.call(obj, key)
        ? (obj as Record<string, unknown>)[key]
        : undefined;
}

interface DataPathToken {
    readonly key: string;
    readonly indices: readonly number[];
}

function parseDataPathTokens(dataPath: string): DataPathToken[] {
    if (!dataPath) {
        return [];
    }
    return dataPath.split(".").map((part) => {
        const [key = "", ...rest] = part.split("[");
        const indices = rest
            .map((r) => Number(r.slice(0, -1)))
            .filter((n) => Number.isInteger(n) && n >= 0);
        return { key, indices };
    });
}

function popScopeLevel(tokens: readonly DataPathToken[]): DataPathToken[] {
    const last = tokens[tokens.length - 1];
    if (!last) {
        return [];
    }
    return last.indices.length > 1
        ? [
              ...tokens.slice(0, -1),
              { key: last.key, indices: last.indices.slice(0, -1) },
          ]
        : tokens.slice(0, -1);
}

function readDataTokens(
    root: unknown,
    tokens: readonly DataPathToken[],
): unknown {
    let cur: unknown = root;
    for (const token of tokens) {
        if (token.key) {
            cur = readOwnProp(cur, token.key);
        }
        for (const idx of token.indices) {
            if (!Array.isArray(cur)) {
                return undefined;
            }
            cur = cur[idx];
        }
    }
    return cur;
}

function expandWildcards(cur: unknown, count: number): unknown[] {
    let list: unknown[] = [cur];
    for (let w = 0; w < count; w++) {
        const next: unknown[] = [];
        for (const item of list) {
            if (Array.isArray(item)) {
                next.push(...item);
            }
        }
        list = next;
    }
    return list;
}

function walkSegments(
    start: unknown,
    leadingWildcards: number,
    segments: readonly PathSegment[],
): unknown {
    const hasWild =
        leadingWildcards > 0 || segments.some((s) => s.wildcards > 0);
    let cur: unknown[] =
        leadingWildcards > 0
            ? expandWildcards(start, leadingWildcards)
            : [start];
    for (const seg of segments) {
        const next: unknown[] = [];
        for (const item of cur) {
            const prop = readOwnProp(item, seg.key);
            if (seg.wildcards > 0) {
                next.push(...expandWildcards(prop, seg.wildcards));
            } else {
                next.push(prop);
            }
        }
        cur = next;
    }
    return hasWild ? cur : cur[0];
}

export function parseVarPath(rawPath: string): ParsedPathRef {
    const parsed = parsePathRef(rawPath, {
        allowOptionRoot: true,
        allowSelectedRoot: true,
        inExpression: true,
    });
    if (!parsed.ok) {
        throw new DynamicPathError(parsed.diagnostic.message);
    }
    return parsed.parsed;
}

function readScopeBase(scope: EvalScope, upLevels = 0): unknown {
    let tokens = parseDataPathTokens(scope.scopePath);
    for (let i = 0; i < upLevels; i++) {
        tokens = popScopeLevel(tokens);
    }
    return readDataTokens(scope.values, tokens);
}

export function resolveParsedVar(
    parsed: ParsedPathRef,
    scope: EvalScope,
    hasIterContext = false,
    iterContext?: unknown,
): unknown {
    const walk = (base: unknown): unknown =>
        walkSegments(base, parsed.leadingWildcards, parsed.segments);

    switch (parsed.kind) {
        case "index":
            return scope.index;
        case "context":
            return walk(scope.context);
        case "option":
            return walk(scope.option);
        case "selected":
            return walk(scope.selected);
        case "row":
            return walk(
                hasIterContext
                    ? iterContext
                    : scope.row !== undefined
                      ? scope.row
                      : readScopeBase(scope),
            );
        case "self":
            return hasIterContext
                ? iterContext
                : scope.row !== undefined
                  ? scope.row
                  : readScopeBase(scope);
        case "absolute":
            return walk(scope.values);
        case "relative":
            return walk(
                hasIterContext && parsed.upLevels === 0
                    ? iterContext
                    : readScopeBase(scope, parsed.upLevels),
            );
    }
}
