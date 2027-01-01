import { deflateSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
    DEFAULT_PROVIDERS,
    DEFAULT_SUBMIT_CONFIG,
    DEFAULT_VALIDATION_SOURCES,
    type MockProviderConfig,
    type MockSubmitConfig,
    type MockValidationSourceConfig,
} from "../dataSources";
import { PLAYGROUND_PRESETS } from "../presets";
import {
    buildShareUrl,
    clearShareQueryParam,
    decodeShareState,
    encodeShareState,
    readShareQueryParam,
} from "../shareState";

describe("shareState", () => {
    it("round-trips a preset schema with default data sources omitted", async () => {
        const preset =
            PLAYGROUND_PRESETS.find((p) => p.schema.nodes.length > 0) ??
            PLAYGROUND_PRESETS[0]!;
        const result = await encodeShareState({
            schema: preset.schema,
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            submitConfig: DEFAULT_SUBMIT_CONFIG,
        });

        expect(result.codec).toBe("deflate-dict");
        expect(result.encoded).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(result.encodedLength).toBeLessThan(result.rawJsonLength);

        const restored = await decodeShareState(result.encoded);
        expect(restored.schema).toEqual(preset.schema);
        expect(restored.providers).toEqual(DEFAULT_PROVIDERS);
        expect(restored.validationSources).toEqual(DEFAULT_VALIDATION_SOURCES);
        expect(restored.submitConfig).toEqual(DEFAULT_SUBMIT_CONFIG);
    });

    it("compresses even the minimal empty preset smaller than raw JSON", async () => {
        const emptyPreset = PLAYGROUND_PRESETS[0]!;
        const result = await encodeShareState({ schema: emptyPreset.schema });
        expect(result.codec).toBe("deflate-dict");
        expect(result.encodedLength).toBeLessThan(result.rawJsonLength);
        const restored = await decodeShareState(result.encoded);
        expect(restored.schema).toEqual(emptyPreset.schema);
    });

    it("round-trips custom providers, async validation sources, and submit config", async () => {
        const preset = PLAYGROUND_PRESETS[0]!;
        const customProviders: readonly MockProviderConfig[] = [
            {
                id: "departments",
                label: "Departments",
                delayMs: 50,
                options: [
                    { value: "eng", label: "Engineering" },
                    { value: "des", label: "Design" },
                ],
            },
        ];
        const customValidators: readonly MockValidationSourceConfig[] = [
            {
                id: "check-email",
                label: "Email uniqueness",
                delayMs: 100,
                takenValues: ["taken@example.com"],
                errorMessage: "Email already registered.",
            },
        ];
        const customSubmit: MockSubmitConfig = {
            behavior: "reject-field",
            delayMs: 75,
            rejectPath: "/email",
            rejectMessage: "Rejected by mock server",
        };

        const result = await encodeShareState({
            schema: preset.schema,
            providers: customProviders,
            validationSources: customValidators,
            submitConfig: customSubmit,
        });

        const restored = await decodeShareState(result.encoded);
        expect(restored.schema).toEqual(preset.schema);
        expect(restored.providers).toEqual(customProviders);
        expect(restored.validationSources).toEqual(customValidators);
        expect(restored.submitConfig).toEqual(customSubmit);
    });

    it("preserves intentionally empty provider and validator arrays", async () => {
        const preset = PLAYGROUND_PRESETS[0]!;
        const result = await encodeShareState({
            schema: preset.schema,
            providers: [],
            validationSources: [],
        });

        const restored = await decodeShareState(result.encoded);
        expect(restored.providers).toEqual([]);
        expect(restored.validationSources).toEqual([]);
    });

    it("rejects malformed or corrupted tokens", async () => {
        await expect(decodeShareState("")).rejects.toThrow(/base64url/i);
        await expect(decodeShareState("not!valid!base64")).rejects.toThrow(
            /base64url/i,
        );
        await expect(decodeShareState("AQ")).rejects.toThrow(/truncated/i);
        await expect(decodeShareState("AQAAAA")).rejects.toThrow(Error);
    });

    it("rejects oversized state on encode and oversized raw/deflate/encoded payloads on decode", async () => {
        const preset = PLAYGROUND_PRESETS[0]!;
        const oversizedProviders: readonly MockProviderConfig[] = [
            {
                id: "huge",
                label: "Huge",
                delayMs: 0,
                options: [
                    {
                        value: "v",
                        label: "x".repeat(2 * 1024 * 1024 + 1),
                    },
                ],
            },
        ];
        await expect(
            encodeShareState({
                schema: preset.schema,
                providers: oversizedProviders,
            }),
        ).rejects.toThrow(/maximum allowed size/i);

        // Oversized encoded string rejected before base64 decoding.
        await expect(decodeShareState("A".repeat(2_800_000))).rejects.toThrow(
            /maximum allowed encoded size/i,
        );

        // Oversized raw codec (0x00) payload rejected before JSON.parse.
        const oversizedRawJson = new TextEncoder().encode(
            JSON.stringify({
                s: { schemaVersion: "1.0", formId: "x", nodes: [] },
                pad: "a".repeat(2 * 1024 * 1024 + 16),
            }),
        );
        const rawPayload = new Uint8Array(1 + oversizedRawJson.byteLength);
        rawPayload[0] = 0x00;
        rawPayload.set(oversizedRawJson, 1);
        const rawToken = Buffer.from(rawPayload).toString("base64url");
        await expect(decodeShareState(rawToken)).rejects.toThrow(
            /maximum allowed (decompressed|encoded) size/i,
        );

        // Oversized deflate payload rejected during chunked inflation.
        const compressedBomb = deflateSync(new Uint8Array(4 * 1024 * 1024), {
            level: 9,
        });
        const bombPayload = new Uint8Array(1 + compressedBomb.byteLength);
        bombPayload[0] = 0x01;
        bombPayload.set(compressedBomb, 1);
        const bombToken = Buffer.from(bombPayload).toString("base64url");
        await expect(decodeShareState(bombToken)).rejects.toThrow(
            /maximum allowed decompressed size/i,
        );
    });

    it("rejects malformed schema node lists in decoded payloads", async () => {
        const makeRawToken = (envelope: unknown): string => {
            const jsonBytes = new TextEncoder().encode(
                JSON.stringify(envelope),
            );
            const payload = new Uint8Array(1 + jsonBytes.byteLength);
            payload[0] = 0x00;
            payload.set(jsonBytes, 1);
            return Buffer.from(payload).toString("base64url");
        };

        await expect(
            decodeShareState(
                makeRawToken({
                    s: { schemaVersion: "1.0", formId: "x", nodes: [null] },
                }),
            ),
        ).rejects.toThrow(/invalid node definitions/i);

        await expect(
            decodeShareState(
                makeRawToken({
                    s: {
                        schemaVersion: "1.0",
                        formId: "x",
                        nodes: [{ kind: "group", id: "g", nodes: [null] }],
                    },
                }),
            ),
        ).rejects.toThrow(/invalid node definitions/i);

        await expect(
            decodeShareState(
                makeRawToken({
                    s: {
                        schemaVersion: "1.0",
                        formId: "x",
                        nodes: [{ kind: "array", id: "a", item: null }],
                    },
                }),
            ),
        ).rejects.toThrow(/invalid node definitions/i);
    });

    it("builds builder and form URLs and reads/clears ?s= query param", () => {
        expect(
            buildShareUrl("builder", "abc_123-XYZ", "https://formgraph.dev"),
        ).toBe("https://formgraph.dev/builder?s=abc_123-XYZ");
        expect(
            buildShareUrl("form", "abc_123-XYZ", "https://formgraph.dev/"),
        ).toBe("https://formgraph.dev/form?s=abc_123-XYZ");

        expect(readShareQueryParam("?s=abc_123&foo=bar")).toBe("abc_123");
        expect(readShareQueryParam("?foo=bar")).toBeNull();

        let replacedUrl = "";
        const mockWindow = {
            location: {
                href: "https://formgraph.dev/form?s=abc_123&tab=1#top",
            },
            history: {
                state: { k: 1 },
                replaceState(_state: unknown, _title: string, url: string) {
                    replacedUrl = url;
                },
            },
        } as unknown as Window;

        clearShareQueryParam(mockWindow);
        expect(replacedUrl).toBe("/form?tab=1#top");
    });
});
