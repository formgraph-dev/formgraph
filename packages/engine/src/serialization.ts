import {
    asDataPath,
    type CompiledNode,
    type CompiledSchema,
    type DataPath,
    type Json,
    type SchemaPath,
    type Text,
} from "@formgraph/schema";

import { formatDataPath, parseDataPath, type DataSegment } from "./layers.js";
import type { AbortSignalLike, Severity } from "./notices.js";
import type { AsyncSource, SourceCtx } from "./options.js";

// ---------------------------------------------------------------------------
// Load, Submit, Conflict & Serialization types (docs/design/09-loading-and-submission.md)
// ---------------------------------------------------------------------------

export type ReloadPolicy = "preserve-edits" | "replace" | "replace-unchanged";

export interface ReloadOptions {
    readonly entity?: Json;
    readonly policy?: ReloadPolicy;
    readonly signal?: AbortSignalLike;
}

export interface SerializeOptions {
    readonly mode?: "full" | "patch";
    readonly validate?: boolean;
    readonly confirmed?: readonly string[];
}

export type EntitySource = AsyncSource<{ readonly id: Json }, Json>;

export interface ExternalErrorItem {
    readonly path: string;
    readonly message: Text;
    readonly code?: string;
    readonly severity?: Severity;
}

export type ExternalErrors = readonly ExternalErrorItem[];

export interface SubmitTargetInput {
    readonly payload: Json;
    readonly mode: "full" | "patch";
    readonly confirmed: readonly string[];
    readonly serializedPaths: readonly DataPath[];
}

export interface SubmitTargetResult {
    readonly ok?: boolean;
    readonly errors?: ExternalErrors;
    readonly entity?: Json;
    readonly acknowledgedPaths?: readonly DataPath[];
    readonly [key: string]: unknown;
}

export type SubmitTarget = AsyncSource<
    SubmitTargetInput,
    SubmitTargetResult | void
>;

export type InboundTransformer = (
    raw: Json,
    mapped: Json,
    ctx: { readonly context: Record<string, Json>; readonly locale: string },
) => Json;

export interface Conflict {
    readonly path: DataPath;
    readonly base: Json;
    readonly local: Json;
    readonly external: Json;
}

export interface ExternalChange {
    readonly path: string;
    readonly value?: Json;
    readonly op?: "set" | "remove";
}

export interface ApplyExternalOptions {
    readonly paths?: "wire" | "data";
}

// ---------------------------------------------------------------------------
// Wire-path (`serializeAs`) & nested object helpers
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, Json> {
    return v !== null && typeof v === "object" && !Array.isArray(v);
}

function cloneJson(v: Json): Json {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(cloneJson);
    const out: Record<string, Json> = {};
    for (const k of Object.keys(v)) {
        out[k] = cloneJson(v[k]!);
    }
    return out;
}

const FORBIDDEN_WIRE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isSafeWireSegment(seg: DataSegment): boolean {
    return typeof seg === "number" || !FORBIDDEN_WIRE_KEYS.has(seg);
}

export function setNestedValue(
    root: Record<string, Json>,
    segments: readonly DataSegment[],
    value: Json,
): void {
    if (segments.length === 0) return;
    for (const seg of segments) {
        if (!isSafeWireSegment(seg)) return;
    }
    let cur: Record<string, Json> | Json[] = root;
    for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i]!;
        const nextSeg = segments[i + 1]!;
        if (typeof seg === "number") {
            const arr = cur as Json[];
            let existing = arr[seg];
            if (
                existing === null ||
                existing === undefined ||
                typeof existing !== "object"
            ) {
                existing = typeof nextSeg === "number" ? [] : {};
                arr[seg] = existing;
            }
            cur = existing as Record<string, Json> | Json[];
        } else {
            const obj = cur as Record<string, Json>;
            let existing = Object.prototype.hasOwnProperty.call(obj, seg)
                ? obj[seg]
                : undefined;
            if (
                existing === null ||
                existing === undefined ||
                typeof existing !== "object"
            ) {
                existing = typeof nextSeg === "number" ? [] : {};
                obj[seg] = existing;
            }
            cur = existing as Record<string, Json> | Json[];
        }
    }
    const leaf = segments[segments.length - 1]!;
    if (typeof leaf === "number") {
        (cur as Json[])[leaf] = cloneJson(value);
    } else {
        (cur as Record<string, Json>)[leaf] = cloneJson(value);
    }
}

export function readNestedValue(
    root: unknown,
    segments: readonly DataSegment[],
): { readonly present: boolean; readonly value: Json } {
    let cur: unknown = root;
    for (const seg of segments) {
        if (cur === null || cur === undefined || typeof cur !== "object") {
            return { present: false, value: null };
        }
        if (typeof seg === "number") {
            if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
                return { present: false, value: null };
            }
            cur = cur[seg];
        } else {
            if (
                Array.isArray(cur) ||
                !Object.prototype.hasOwnProperty.call(cur, seg)
            ) {
                return { present: false, value: null };
            }
            cur = (cur as Record<string, unknown>)[seg];
        }
    }
    return { present: true, value: cur as Json };
}

export function deleteNestedKey(
    root: unknown,
    segments: readonly DataSegment[],
): void {
    if (segments.length === 0 || !isRecord(root)) return;
    for (const seg of segments) {
        if (!isSafeWireSegment(seg)) return;
    }
    let cur: unknown = root;
    for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i]!;
        if (cur === null || cur === undefined || typeof cur !== "object") {
            return;
        }
        if (Array.isArray(cur)) {
            cur = cur[seg as number];
        } else if (
            typeof seg === "string" &&
            Object.prototype.hasOwnProperty.call(cur, seg)
        ) {
            cur = (cur as Record<string, unknown>)[seg];
        } else {
            return;
        }
    }
    const leaf = segments[segments.length - 1]!;
    if (
        isRecord(cur) &&
        typeof leaf === "string" &&
        Object.prototype.hasOwnProperty.call(cur, leaf)
    ) {
        delete cur[leaf];
    }
}

function getSerializeAs(node: CompiledNode): string | undefined {
    const raw = node.node as { readonly serializeAs?: string };
    return raw.serializeAs;
}

/**
 * Computes the wire path segments for a concrete `dataPath` using `serializeAs`
 * on the node (and its ancestors if any).
 */
export function dataPathToWireSegments(
    dp: DataPath,
    schema: CompiledSchema,
    resolveNode?: (dp: DataPath) => CompiledNode | undefined,
): readonly DataSegment[] {
    const segments = parseDataPath(dp);
    const out: DataSegment[] = [];
    const schemaSegs: string[] = [];
    const dataSegs: string[] = [];

    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]!;
        if (typeof seg === "number") {
            out.push(seg);
            schemaSegs.push("[*]");
            dataSegs.push(`[${String(seg)}]`);
            continue;
        }
        schemaSegs.push(schemaSegs.length === 0 ? seg : `.${seg}`);
        dataSegs.push(dataSegs.length === 0 ? seg : `.${seg}`);
        const sp = schemaSegs.join("") as SchemaPath;
        const prefixDp = asDataPath(dataSegs.join(""));
        const node = resolveNode ? resolveNode(prefixDp) : schema.nodes.get(sp);
        const serializeAs = node ? getSerializeAs(node) : undefined;
        if (serializeAs) {
            // `serializeAs` replaces the full wire path for top-level / leaf fields.
            if (i === segments.length - 1 && !schemaSegs.includes("[*]")) {
                const parsed = parseDataPath(asDataPath(serializeAs));
                return parsed.every(isSafeWireSegment) ? parsed : [];
            }
            for (const w of serializeAs.split(".")) {
                if (!isSafeWireSegment(w)) return [];
                out.push(w);
            }
        } else {
            if (!isSafeWireSegment(seg)) return [];
            out.push(seg);
        }
    }
    return out;
}

const WILDCARD_TOKEN = Symbol("wildcard");
type PatternToken = string | typeof WILDCARD_TOKEN;

function parseSchemaPattern(sp: SchemaPath): readonly PatternToken[] {
    const out: PatternToken[] = [];
    let i = 0;
    while (i < sp.length) {
        if (sp[i] === ".") {
            i += 1;
            continue;
        }
        if (sp.startsWith("[*]", i)) {
            out.push(WILDCARD_TOKEN);
            i += 3;
            continue;
        }
        let end = i;
        while (end < sp.length && sp[end] !== "." && sp[end] !== "[") {
            end += 1;
        }
        if (end > i) {
            out.push(sp.slice(i, end));
            i = end;
        } else {
            break;
        }
    }
    return out;
}

function schemaPathToWirePattern(
    sp: SchemaPath,
    schema: CompiledSchema,
): readonly PatternToken[] {
    const tokens = parseSchemaPattern(sp);
    const out: PatternToken[] = [];
    const schemaSegs: string[] = [];

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok === WILDCARD_TOKEN) {
            out.push(WILDCARD_TOKEN);
            schemaSegs.push("[*]");
            continue;
        }
        schemaSegs.push(schemaSegs.length === 0 ? tok : `.${tok}`);
        const curSp = schemaSegs.join("") as SchemaPath;
        const node = schema.nodes.get(curSp);
        const serializeAs = node ? getSerializeAs(node) : undefined;
        if (serializeAs) {
            if (i === tokens.length - 1 && !schemaSegs.includes("[*]")) {
                const parsed = parseDataPath(asDataPath(serializeAs));
                if (!parsed.every(isSafeWireSegment)) return [];
                return parsed.map((s) =>
                    typeof s === "number" ? String(s) : s,
                );
            }
            for (const w of serializeAs.split(".")) {
                if (!isSafeWireSegment(w)) return [];
                out.push(w);
            }
        } else {
            if (!isSafeWireSegment(tok)) return [];
            out.push(tok);
        }
    }
    return out;
}

function materializeSchemaPattern(
    dataPattern: readonly PatternToken[],
    indices: readonly number[],
): DataPath {
    const segs: DataSegment[] = [];
    let idx = 0;
    for (const tok of dataPattern) {
        if (tok === WILDCARD_TOKEN) {
            segs.push(indices[idx++] ?? 0);
        } else {
            segs.push(tok);
        }
    }
    return formatDataPath(segs);
}

/**
 * Maps a wire path (from `applyExternal` or `ExternalErrors`) back to a concrete
 * `DataPath` plus optional `subPath` when the path goes deeper than a field.
 */
export function mapWirePathToDataPath(
    rawPath: string,
    schema: CompiledSchema,
): { readonly dataPath: DataPath; readonly subPath?: string } | null {
    // Normalize JSON-pointer style leading slash or slash separators.
    const normalized = rawPath.startsWith("/")
        ? rawPath.slice(1).replace(/\//g, ".")
        : rawPath;
    if (normalized.length === 0) return null;

    // 1. Parse wire path into segments (accepting bracket or dot array indices like `rows.0.qty`).
    const parts = normalized.split(".");
    const rebuilt: DataSegment[] = [];
    for (const part of parts) {
        if (part.length === 0) return null;
        if (/^\d+$/.test(part)) {
            rebuilt.push(Number(part));
        } else {
            try {
                for (const seg of parseDataPath(asDataPath(part))) {
                    rebuilt.push(seg);
                }
            } catch {
                return null;
            }
        }
    }

    // 2. Match against composed wire patterns (inverse of `dataPathToWireSegments`,
    //    supporting `serializeAs` on top-level fields, arrays, and nested array items).
    let bestMatch: {
        readonly dataPath: DataPath;
        readonly subPath?: string;
        readonly matchedLen: number;
        readonly exact: boolean;
    } | null = null;

    for (const node of schema.nodes.values()) {
        if (!node.isDataNode) continue;
        const wirePattern = schemaPathToWirePattern(node.schemaPath, schema);
        if (wirePattern.length === 0 || wirePattern.length > rebuilt.length) {
            continue;
        }
        if (wirePattern.length < rebuilt.length && node.kind !== "field") {
            continue;
        }
        const indices: number[] = [];
        let matched = true;
        for (let i = 0; i < wirePattern.length; i++) {
            const pTok = wirePattern[i]!;
            const rSeg = rebuilt[i]!;
            if (pTok === WILDCARD_TOKEN) {
                if (typeof rSeg !== "number") {
                    matched = false;
                    break;
                }
                indices.push(rSeg);
            } else {
                if (String(rSeg) !== pTok) {
                    matched = false;
                    break;
                }
            }
        }
        if (!matched) continue;

        const exact = wirePattern.length === rebuilt.length;
        if (
            !bestMatch ||
            (exact && !bestMatch.exact) ||
            (exact === bestMatch.exact &&
                wirePattern.length > bestMatch.matchedLen)
        ) {
            const dataPattern = parseSchemaPattern(node.schemaPath);
            const dataPath = materializeSchemaPattern(dataPattern, indices);
            if (exact) {
                bestMatch = {
                    dataPath,
                    matchedLen: wirePattern.length,
                    exact: true,
                };
            } else {
                const subPath = rebuilt
                    .slice(wirePattern.length)
                    .map((s) => String(s))
                    .join(".");
                bestMatch = {
                    dataPath,
                    subPath,
                    matchedLen: wirePattern.length,
                    exact: false,
                };
            }
        }
    }

    if (bestMatch) {
        return bestMatch.subPath !== undefined
            ? { dataPath: bestMatch.dataPath, subPath: bestMatch.subPath }
            : { dataPath: bestMatch.dataPath };
    }

    // 3. Fallback: walk longest prefix matching a direct schema data path.
    for (let len = rebuilt.length; len >= 1; len--) {
        const prefix = rebuilt.slice(0, len);
        const dp = formatDataPath(prefix);
        const sp = dp.replace(/\[\d+\]/g, "[*]") as SchemaPath;
        const node = schema.nodes.get(sp);
        if (node && node.isDataNode) {
            if (len === rebuilt.length) {
                return { dataPath: dp };
            }
            if (node.kind === "field") {
                const rest = rebuilt
                    .slice(len)
                    .map((s) => String(s))
                    .join(".");
                return { dataPath: dp, subPath: rest };
            }
        }
    }

    return null;
}

function expandPatternContainers(
    current: unknown,
    tokens: readonly PatternToken[],
    idx: number,
    visit: (container: Record<string, Json>) => void,
): void {
    if (idx >= tokens.length) {
        if (isRecord(current)) {
            visit(current);
        }
        return;
    }
    const tok = tokens[idx]!;
    if (tok === WILDCARD_TOKEN) {
        if (!Array.isArray(current)) return;
        for (let i = 0; i < current.length; i++) {
            expandPatternContainers(current[i], tokens, idx + 1, visit);
        }
        return;
    }
    if (
        !isRecord(current) ||
        !Object.prototype.hasOwnProperty.call(current, tok)
    ) {
        return;
    }
    expandPatternContainers(current[tok], tokens, idx + 1, visit);
}

/**
 * Applies reverse `serializeAs` mapping to a raw entity before the inbound transformer.
 */
export function applyReverseSerializeAs(
    rawEntity: Json,
    schema: CompiledSchema,
): Json {
    if (!isRecord(rawEntity)) return rawEntity;
    const mapped = cloneJson(rawEntity) as Record<string, Json>;

    // Sort aliased data nodes shallowest-first so ancestor array/group aliases
    // are reversed before their nested descendants are processed.
    const aliasedNodes: {
        readonly node: CompiledNode;
        readonly sa: string;
        readonly pattern: readonly PatternToken[];
    }[] = [];
    for (const node of schema.nodes.values()) {
        if (!node.isDataNode) continue;
        const sa = getSerializeAs(node);
        if (!sa) continue;
        aliasedNodes.push({
            node,
            sa,
            pattern: parseSchemaPattern(node.schemaPath),
        });
    }
    aliasedNodes.sort((a, b) => a.pattern.length - b.pattern.length);

    for (const { node, sa, pattern } of aliasedNodes) {
        if (!node.schemaPath.includes("[*]")) {
            const wireSegs = parseDataPath(asDataPath(sa));
            const read = readNestedValue(mapped, wireSegs);
            if (read.present) {
                const dataSegs = parseDataPath(asDataPath(node.schemaPath));
                setNestedValue(mapped, dataSegs, read.value);
                if (sa !== node.schemaPath) {
                    deleteNestedKey(mapped, wireSegs);
                }
            }
            continue;
        }

        // Wildcard node: ancestors have already been reversed in `mapped`.
        const ownKey = pattern[pattern.length - 1];
        if (typeof ownKey !== "string" || ownKey === "*") continue;
        const ancestorTokens = pattern.slice(0, pattern.length - 1);
        const relWireSegs = sa.split(".").filter((s) => s.length > 0);
        if (relWireSegs.length === 0 || !relWireSegs.every(isSafeWireSegment)) {
            continue;
        }
        expandPatternContainers(mapped, ancestorTokens, 0, (container) => {
            const read = readNestedValue(container, relWireSegs);
            if (read.present) {
                setNestedValue(container, [ownKey], read.value);
                if (relWireSegs.length !== 1 || relWireSegs[0] !== ownKey) {
                    deleteNestedKey(container, relWireSegs);
                }
            }
        });
    }

    return mapped;
}

/**
 * Strips runtime-only fields from asset / multi-asset values during serialization.
 */
export function serializeAssetValue(
    fieldType: string | undefined,
    value: Json,
): Json {
    if (fieldType !== "asset" && fieldType !== "multi-asset") {
        return cloneJson(value);
    }
    const strip = (item: Json): Json => {
        if (!isRecord(item)) return item;
        const out: Record<string, Json> = {};
        if (item["ref"] !== undefined) out["ref"] = item["ref"];
        if (item["name"] !== undefined) out["name"] = item["name"];
        if (item["size"] !== undefined) out["size"] = item["size"];
        if (item["mime"] !== undefined) out["mime"] = item["mime"];
        if (item["meta"] !== undefined) out["meta"] = cloneJson(item["meta"]);
        return out;
    };
    if (fieldType === "multi-asset" && Array.isArray(value)) {
        return value.map(strip);
    }
    return strip(value);
}

/**
 * Returns the empty value for a built-in field type (used by `missing: "empty"`).
 */
export function emptyValueForType(fieldType: string | undefined): Json {
    switch (fieldType) {
        case "text":
            return "";
        case "boolean":
            return false;
        case "multi-choice":
        case "multi-asset":
            return [];
        default:
            return null;
    }
}

/**
 * Fills absent fields in `values` when `missing === "empty"` (09 §2.1).
 * For `missing === "default"`, absent keys simply fall through to the default layer.
 */
export function fillMissingEmptyValues(
    values: Json,
    schema: CompiledSchema,
    getEmptyForType?: (fieldType: string) => Json,
): Json {
    if (!isRecord(values)) return values;
    const result = cloneJson(values) as Record<string, Json>;

    // Fill top-level / object-scoped fields and missing arrays first.
    for (const node of schema.nodes.values()) {
        if (!node.isDataNode) continue;
        const sp = node.schemaPath;
        if (sp.includes("[*]")) continue;

        const segs = parseDataPath(asDataPath(sp));
        const existing = readNestedValue(result, segs);
        if (existing.present) continue;

        if (node.kind === "array") {
            setNestedValue(result, segs, []);
        } else if (node.kind === "field") {
            const empty =
                node.fieldType && getEmptyForType
                    ? getEmptyForType(node.fieldType)
                    : emptyValueForType(node.fieldType);
            setNestedValue(result, segs, empty);
        }
    }

    // Fill fields and nested arrays inside loaded array rows (recursively across nested arrays).
    const fillWildcardNode = (
        current: unknown,
        tokens: readonly PatternToken[],
        idx: number,
        leafValue: () => Json,
    ): void => {
        if (idx >= tokens.length) return;
        const tok = tokens[idx]!;
        if (tok === WILDCARD_TOKEN) {
            if (!Array.isArray(current)) return;
            for (let i = 0; i < current.length; i++) {
                fillWildcardNode(current[i], tokens, idx + 1, leafValue);
            }
            return;
        }
        if (!isRecord(current)) return;
        if (idx === tokens.length - 1) {
            if (!Object.prototype.hasOwnProperty.call(current, tok)) {
                current[tok] = leafValue();
            }
            return;
        }
        const nextTok = tokens[idx + 1];
        if (nextTok === WILDCARD_TOKEN) {
            // Do not create rows for absent arrays.
            if (!Object.prototype.hasOwnProperty.call(current, tok)) return;
            fillWildcardNode(current[tok], tokens, idx + 1, leafValue);
            return;
        }
        if (
            !Object.prototype.hasOwnProperty.call(current, tok) ||
            !isRecord(current[tok])
        ) {
            current[tok] = {};
        }
        fillWildcardNode(current[tok], tokens, idx + 1, leafValue);
    };

    for (const node of schema.nodes.values()) {
        if (!node.isDataNode) continue;
        const sp = node.schemaPath;
        if (!sp.includes("[*]")) continue;
        const tokens = parseSchemaPattern(sp);
        if (node.kind === "array") {
            fillWildcardNode(result, tokens, 0, () => []);
        } else if (node.kind === "field") {
            fillWildcardNode(result, tokens, 0, () =>
                node.fieldType && getEmptyForType
                    ? getEmptyForType(node.fieldType)
                    : emptyValueForType(node.fieldType),
            );
        }
    }

    return result;
}

export type { SourceCtx };
