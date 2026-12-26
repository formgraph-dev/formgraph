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
): readonly DataSegment[] {
    const segments = parseDataPath(dp);
    const out: DataSegment[] = [];
    const schemaSegs: string[] = [];

    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]!;
        if (typeof seg === "number") {
            out.push(seg);
            schemaSegs.push("[*]");
            continue;
        }
        schemaSegs.push(schemaSegs.length === 0 ? seg : `.${seg}`);
        const sp = schemaSegs.join("") as SchemaPath;
        const node = schema.nodes.get(sp);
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

    // 1. Check exact `serializeAs` match on top-level/scoped nodes.
    for (const node of schema.nodes.values()) {
        if (!node.isDataNode) continue;
        const sa = getSerializeAs(node);
        if (!sa) continue;
        if (normalized === sa) {
            return { dataPath: asDataPath(node.schemaPath) };
        }
        if (normalized.startsWith(`${sa}.`)) {
            const remainder = normalized.slice(sa.length + 1);
            if (node.kind === "field") {
                return {
                    dataPath: asDataPath(node.schemaPath),
                    subPath: remainder,
                };
            }
        }
    }

    // 2. Parse as data path (accepting bracket or dot array indices like `rows.0.qty`).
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

    // Walk longest prefix that matches a known schema data node.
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

/**
 * Applies reverse `serializeAs` mapping to a raw entity before the inbound transformer.
 */
export function applyReverseSerializeAs(
    rawEntity: Json,
    schema: CompiledSchema,
): Json {
    if (!isRecord(rawEntity)) return rawEntity;
    const mapped = cloneJson(rawEntity) as Record<string, Json>;

    for (const node of schema.nodes.values()) {
        if (!node.isDataNode) continue;
        const sa = getSerializeAs(node);
        if (!sa || node.schemaPath.includes("[*]")) continue;
        const wireSegs = parseDataPath(asDataPath(sa));
        const read = readNestedValue(rawEntity, wireSegs);
        if (read.present) {
            const dataSegs = parseDataPath(asDataPath(node.schemaPath));
            setNestedValue(mapped, dataSegs, read.value);
            if (sa !== node.schemaPath) {
                deleteNestedKey(mapped, wireSegs);
            }
        }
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

    // Fill fields inside loaded array rows.
    for (const node of schema.nodes.values()) {
        if (!node.isDataNode || node.kind !== "field") continue;
        const sp = node.schemaPath;
        const wildcardIdx = sp.indexOf("[*]");
        if (wildcardIdx < 0) continue;

        const arrSp = sp.slice(0, wildcardIdx);
        const tail = sp.slice(wildcardIdx + 3);
        const arrSegs = parseDataPath(asDataPath(arrSp));
        const arrRead = readNestedValue(result, arrSegs);
        if (!arrRead.present || !Array.isArray(arrRead.value)) continue;

        const tailPath = tail.startsWith(".") ? tail.slice(1) : tail;
        if (tailPath.includes("[*]")) continue; // nested arrays handled if needed
        const tailSegs =
            tailPath.length > 0 ? parseDataPath(asDataPath(tailPath)) : [];

        for (let i = 0; i < arrRead.value.length; i++) {
            const fullSegs: DataSegment[] = [...arrSegs, i, ...tailSegs];
            const cellRead = readNestedValue(result, fullSegs);
            if (!cellRead.present) {
                const empty =
                    node.fieldType && getEmptyForType
                        ? getEmptyForType(node.fieldType)
                        : emptyValueForType(node.fieldType);
                setNestedValue(result, fullSegs, empty);
            }
        }
    }

    return result;
}

export type { SourceCtx };
