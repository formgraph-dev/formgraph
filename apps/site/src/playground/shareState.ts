import type { FormSchema } from "@formgraph/schema";
import { deflateSync, Inflate } from "fflate";

import {
    DEFAULT_PROVIDERS,
    DEFAULT_SUBMIT_CONFIG,
    DEFAULT_VALIDATION_SOURCES,
    type MockOptionItem,
    type MockProviderConfig,
    type MockSubmitBehavior,
    type MockSubmitConfig,
    type MockValidationSourceConfig,
} from "./dataSources";

export const SHARE_QUERY_PARAM = "s";

const CODEC_RAW_V1 = 0x00;
const CODEC_DEFLATE_RAW_V1 = 0x01;
const CODEC_DEFLATE_DICT_V1 = 0x02;
const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024;
const MAX_ENCODED_CHARS = Math.ceil(((MAX_DECOMPRESSED_BYTES + 1) * 4) / 3);
const INFLATE_CHUNK_BYTES = 1024;
const MAX_NODE_DEPTH = 64;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Advisory DEFLATE preset dictionary for codec `0x02` (`deflate-dict`).
 * Pre-seeds the LZ77 sliding window with common FormGraph schema fragments.
 * NEVER modify this string after release; introduce a new codec byte for a new
 * dictionary so existing `0x02` links remain decodable.
 */
const FORMGRAPH_SHARE_DICT_V1 = new TextEncoder().encode(
    `{"s":{"schemaVersion":"1.0","title":"","plugins":["wizard","draft-rows"],"submit":{"target":"playground-submit","mode":"full"},"layout":{"columns":12,"tracks":12},"nodes":[` +
        `{"kind":"field","id":"","fieldType":"text","label":"","placeholder":"","description":"","required":true,"disabled":false,"readOnly":false,"defaultValue":null,"layout":{"span":6,"newRow":true},"ui":{"variant":"textarea","tone":"info"}},` +
        `{"kind":"field","fieldType":"number","min":0,"max":100,"step":1,"precision":2},` +
        `{"kind":"field","fieldType":"boolean","ui":{"variant":"switch"}},` +
        `{"kind":"field","fieldType":"date-time"},{"kind":"field","fieldType":"choice","options":[{"value":"","label":""}],"source":{"provider":"countries","selectedResolver":"countries-selected","deps":["/country"]}},` +
        `{"kind":"field","fieldType":"multi-choice"},{"kind":"content","ui":{"tone":"warning"}},` +
        `{"kind":"group","dataScope":true,"pluginOptions":{"wizard@1":{"step":true}},"nodes":[]},` +
        `{"kind":"array","minItems":0,"maxItems":10,"ui":{"variant":"table"},"pluginOptions":{"draft-rows@1":{"surface":"dialog","summaryFields":[]}},"item":{"kind":"group","nodes":[]}},` +
        `"rules":[{"when":{"expr":"json-logic","value":{"==":[{"var":""},""]}},"then":{"visible":true,"required":true,"disabled":false}}],"validators":[{"code":"","severity":"error","message":""}],"asyncValidators":[{"source":"check-username"}]`,
);

export interface ShareableState {
    readonly schema: FormSchema;
    readonly providers?: readonly MockProviderConfig[];
    readonly validationSources?: readonly MockValidationSourceConfig[];
    readonly submitConfig?: MockSubmitConfig;
}

export interface RestoredShareState {
    readonly schema: FormSchema;
    readonly providers: readonly MockProviderConfig[];
    readonly validationSources: readonly MockValidationSourceConfig[];
    readonly submitConfig: MockSubmitConfig;
}

export interface EncodedShareState {
    readonly encoded: string;
    readonly rawJsonLength: number;
    readonly encodedLength: number;
    readonly codec: "deflate-dict" | "deflate-raw" | "raw";
}

interface ShareEnvelope {
    readonly s: FormSchema;
    readonly p?: readonly MockProviderConfig[];
    readonly v?: readonly MockValidationSourceConfig[];
    readonly m?: MockSubmitConfig;
}

const DEFAULT_PROVIDERS_JSON = JSON.stringify(DEFAULT_PROVIDERS);
const DEFAULT_VALIDATION_SOURCES_JSON = JSON.stringify(
    DEFAULT_VALIDATION_SOURCES,
);
const DEFAULT_SUBMIT_CONFIG_JSON = JSON.stringify(DEFAULT_SUBMIT_CONFIG);

function bytesToBase64Url(bytes: Uint8Array): string {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode(...chunk);
    }
    return btoa(binary)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array {
    if (!input || !BASE64URL_RE.test(input)) {
        throw new Error("Invalid base64url share payload.");
    }
    const padded = input
        .replace(/-/g, "+")
        .replace(/_/g, "/")
        .padEnd(Math.ceil(input.length / 4) * 4, "=");
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
    }
    return out;
}

function inflateWithLimit(
    input: Uint8Array,
    dictionary?: Uint8Array,
): Uint8Array {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const inflator = new Inflate(dictionary ? { dictionary } : {});
    inflator.ondata = (chunk) => {
        total += chunk.byteLength;
        if (total > MAX_DECOMPRESSED_BYTES) {
            throw new Error(
                "Shared payload exceeds maximum allowed decompressed size.",
            );
        }
        chunks.push(chunk);
    };

    for (
        let offset = 0;
        offset < input.byteLength;
        offset += INFLATE_CHUNK_BYTES
    ) {
        const end = Math.min(offset + INFLATE_CHUNK_BYTES, input.byteLength);
        inflator.push(input.subarray(offset, end), end === input.byteLength);
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidShareNode(raw: unknown, depth = 0): boolean {
    if (depth > MAX_NODE_DEPTH) return false;
    if (
        !isRecord(raw) ||
        typeof raw["kind"] !== "string" ||
        typeof raw["id"] !== "string"
    ) {
        return false;
    }
    if (raw["kind"] === "group") {
        return (
            Array.isArray(raw["nodes"]) &&
            raw["nodes"].every((child) => isValidShareNode(child, depth + 1))
        );
    }
    if (raw["kind"] === "array") {
        return isValidShareNode(raw["item"], depth + 1);
    }
    if (raw["nodes"] !== undefined) {
        return (
            Array.isArray(raw["nodes"]) &&
            raw["nodes"].every((child) => isValidShareNode(child, depth + 1))
        );
    }
    return true;
}

function parseOptionItems(raw: unknown): readonly MockOptionItem[] {
    if (!Array.isArray(raw)) return [];
    const items: MockOptionItem[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        if (
            typeof entry["value"] !== "string" ||
            typeof entry["label"] !== "string"
        ) {
            continue;
        }
        items.push({
            value: entry["value"],
            label: entry["label"],
            ...(typeof entry["parent"] === "string"
                ? { parent: entry["parent"] }
                : {}),
        });
    }
    return items;
}

function parseProviders(raw: unknown): readonly MockProviderConfig[] {
    if (!Array.isArray(raw)) return DEFAULT_PROVIDERS;
    const out: MockProviderConfig[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        if (typeof entry["id"] !== "string") continue;
        out.push({
            id: entry["id"],
            label:
                typeof entry["label"] === "string"
                    ? entry["label"]
                    : entry["id"],
            delayMs:
                typeof entry["delayMs"] === "number" &&
                Number.isFinite(entry["delayMs"]) &&
                entry["delayMs"] >= 0
                    ? entry["delayMs"]
                    : 0,
            ...(typeof entry["parentParam"] === "string"
                ? { parentParam: entry["parentParam"] }
                : {}),
            options: parseOptionItems(entry["options"]),
        });
    }
    return out;
}

function parseValidationSources(
    raw: unknown,
): readonly MockValidationSourceConfig[] {
    if (!Array.isArray(raw)) return DEFAULT_VALIDATION_SOURCES;
    const out: MockValidationSourceConfig[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        if (typeof entry["id"] !== "string") continue;
        const takenValues = Array.isArray(entry["takenValues"])
            ? entry["takenValues"].filter(
                  (v): v is string => typeof v === "string",
              )
            : [];
        out.push({
            id: entry["id"],
            label:
                typeof entry["label"] === "string"
                    ? entry["label"]
                    : entry["id"],
            delayMs:
                typeof entry["delayMs"] === "number" &&
                Number.isFinite(entry["delayMs"]) &&
                entry["delayMs"] >= 0
                    ? entry["delayMs"]
                    : 0,
            takenValues,
            errorMessage:
                typeof entry["errorMessage"] === "string"
                    ? entry["errorMessage"]
                    : "Value is not available.",
        });
    }
    return out;
}

function parseSubmitConfig(raw: unknown): MockSubmitConfig {
    if (!isRecord(raw)) return DEFAULT_SUBMIT_CONFIG;
    const behavior: MockSubmitBehavior =
        raw["behavior"] === "accept" ||
        raw["behavior"] === "reject-field" ||
        raw["behavior"] === "network-error"
            ? raw["behavior"]
            : DEFAULT_SUBMIT_CONFIG.behavior;
    return {
        behavior,
        delayMs:
            typeof raw["delayMs"] === "number" &&
            Number.isFinite(raw["delayMs"]) &&
            raw["delayMs"] >= 0
                ? raw["delayMs"]
                : DEFAULT_SUBMIT_CONFIG.delayMs,
        rejectPath:
            typeof raw["rejectPath"] === "string"
                ? raw["rejectPath"]
                : DEFAULT_SUBMIT_CONFIG.rejectPath,
        rejectMessage:
            typeof raw["rejectMessage"] === "string"
                ? raw["rejectMessage"]
                : DEFAULT_SUBMIT_CONFIG.rejectMessage,
    };
}

/**
 * Encodes user-defined Form Builder state into the smallest URL-safe token
 * using raw DEFLATE level 9 with a static FormGraph preset dictionary
 * (`fflate`) + unpadded Base64url, omitting configs equal to built-in defaults.
 */
export async function encodeShareState(
    state: ShareableState,
): Promise<EncodedShareState> {
    const envelope: {
        s: FormSchema;
        p?: readonly MockProviderConfig[];
        v?: readonly MockValidationSourceConfig[];
        m?: MockSubmitConfig;
    } = { s: state.schema };

    if (
        state.providers !== undefined &&
        JSON.stringify(state.providers) !== DEFAULT_PROVIDERS_JSON
    ) {
        envelope.p = state.providers;
    }
    if (
        state.validationSources !== undefined &&
        JSON.stringify(state.validationSources) !==
            DEFAULT_VALIDATION_SOURCES_JSON
    ) {
        envelope.v = state.validationSources;
    }
    if (
        state.submitConfig !== undefined &&
        JSON.stringify(state.submitConfig) !== DEFAULT_SUBMIT_CONFIG_JSON
    ) {
        envelope.m = state.submitConfig;
    }

    const rawJson = JSON.stringify(envelope);
    const rawBytes = new TextEncoder().encode(rawJson);
    if (rawBytes.byteLength > MAX_DECOMPRESSED_BYTES) {
        throw new Error(
            "Shared state exceeds maximum allowed size for a share link.",
        );
    }
    const dictCompressed = deflateSync(rawBytes, {
        level: 9,
        dictionary: FORMGRAPH_SHARE_DICT_V1,
    });

    let codec: "deflate-dict" | "deflate-raw" | "raw" = "raw";
    let payload: Uint8Array;
    if (dictCompressed.byteLength < rawBytes.byteLength) {
        codec = "deflate-dict";
        payload = new Uint8Array(1 + dictCompressed.byteLength);
        payload[0] = CODEC_DEFLATE_DICT_V1;
        payload.set(dictCompressed, 1);
    } else {
        payload = new Uint8Array(1 + rawBytes.byteLength);
        payload[0] = CODEC_RAW_V1;
        payload.set(rawBytes, 1);
    }

    const encoded = bytesToBase64Url(payload);
    return {
        encoded,
        rawJsonLength: rawJson.length,
        encodedLength: encoded.length,
        codec,
    };
}

/**
 * Decodes a `?s=<DATA>` share token back into a schema and data source configs.
 */
export async function decodeShareState(
    encoded: string,
): Promise<RestoredShareState> {
    const trimmed = encoded.trim();
    if (trimmed.length > MAX_ENCODED_CHARS) {
        throw new Error("Shared payload exceeds maximum allowed encoded size.");
    }
    const bytes = base64UrlToBytes(trimmed);
    if (bytes.byteLength < 2) {
        throw new Error("Shared payload is truncated.");
    }

    const header = bytes[0];
    const body = bytes.subarray(1);

    let jsonBytes: Uint8Array;
    if (header === CODEC_DEFLATE_DICT_V1) {
        jsonBytes = inflateWithLimit(body, FORMGRAPH_SHARE_DICT_V1);
    } else if (header === CODEC_DEFLATE_RAW_V1) {
        jsonBytes = inflateWithLimit(body);
    } else if (header === CODEC_RAW_V1) {
        if (body.byteLength > MAX_DECOMPRESSED_BYTES) {
            throw new Error(
                "Shared payload exceeds maximum allowed decompressed size.",
            );
        }
        jsonBytes = body;
    } else {
        throw new Error(`Unsupported share payload version (${header}).`);
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(new TextDecoder().decode(jsonBytes));
    } catch {
        throw new Error("Shared payload is not valid JSON.");
    }

    if (!isRecord(parsed) || !isRecord(parsed["s"])) {
        throw new Error("Shared payload is missing a valid form schema.");
    }

    const rawSchema = parsed["s"];
    if (
        !Array.isArray(rawSchema["nodes"]) ||
        !rawSchema["nodes"].every((node) => isValidShareNode(node))
    ) {
        throw new Error("Shared schema contains invalid node definitions.");
    }

    const envelope = parsed as unknown as ShareEnvelope;
    return {
        schema: envelope.s,
        providers:
            envelope.p !== undefined
                ? parseProviders(envelope.p)
                : DEFAULT_PROVIDERS,
        validationSources:
            envelope.v !== undefined
                ? parseValidationSources(envelope.v)
                : DEFAULT_VALIDATION_SOURCES,
        submitConfig:
            envelope.m !== undefined
                ? parseSubmitConfig(envelope.m)
                : DEFAULT_SUBMIT_CONFIG,
    };
}

export function buildShareUrl(
    target: "builder" | "form",
    encoded: string,
    origin?: string,
): string {
    const base = origin ? origin.replace(/\/+$/, "") : "";
    return `${base}/${target}?${SHARE_QUERY_PARAM}=${encoded}`;
}

export function readShareQueryParam(search?: string): string | null {
    const rawSearch =
        search ?? (typeof window !== "undefined" ? window.location.search : "");
    if (!rawSearch) return null;
    const value = new URLSearchParams(rawSearch).get(SHARE_QUERY_PARAM);
    if (!value || !value.trim()) return null;
    return value.trim();
}

export function clearShareQueryParam(win?: Window): void {
    const target = win ?? (typeof window !== "undefined" ? window : undefined);
    if (!target) return;
    try {
        const url = new URL(target.location.href);
        if (!url.searchParams.has(SHARE_QUERY_PARAM)) return;
        url.searchParams.delete(SHARE_QUERY_PARAM);
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        target.history.replaceState(target.history.state, "", nextUrl);
    } catch {
        // Ignore history errors in restricted environments.
    }
}
