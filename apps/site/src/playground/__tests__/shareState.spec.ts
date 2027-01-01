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
