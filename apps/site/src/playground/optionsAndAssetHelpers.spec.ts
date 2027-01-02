import type { Node } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    isAssetFieldNode,
    isChoiceFieldNode,
    parseMapKey,
    readAssetConfig,
    readCascadeConfig,
    readMapOptions,
    readOptionsSourceKind,
    readProviderOptions,
    withAssetConfig,
    withCascadeConfig,
    withOptionsSource,
} from "./optionsAndAssetHelpers";

describe("optionsAndAssetHelpers", () => {
    it("round-trips map, provider, and cascade options on choice fields", () => {
        const choice = {
            kind: "field",
            id: "city",
            fieldType: "choice",
            options: { source: "static", items: [] },
        } as unknown as Node;
        expect(isChoiceFieldNode(choice)).toBe(true);
        expect(readOptionsSourceKind(choice)).toBe("static");

        const asMap = withOptionsSource(choice, {
            source: "map",
            key: "/country",
            map: { US: [{ value: "nyc", label: "New York" }] },
        });
        expect(readOptionsSourceKind(asMap)).toBe("map");
        expect(readMapOptions(asMap).key).toBe("/country");

        const asProvider = withOptionsSource(asMap, {
            source: "provider",
            providerId: "cities",
            trigger: "query",
            dependsOn: ["/country"],
            queryDebounceMs: 200,
        });
        expect(readOptionsSourceKind(asProvider)).toBe("provider");
        expect(readProviderOptions(asProvider)).toEqual({
            providerId: "cities",
            trigger: "query",
            dependsOn: "/country",
            queryDebounceMs: 200,
        });

        const withCascade = withCascadeConfig(asProvider, {
            dependsOn: ["/country"],
            whenEmpty: "disable",
            onChange: "clear",
        });
        expect(readCascadeConfig(withCascade)).toEqual({
            dependsOn: ["/country"],
            whenEmpty: "disable",
            onChange: "clear",
        });
    });

    it("round-trips asset and multi-asset configuration", () => {
        const multi = {
            kind: "field",
            id: "docs",
            fieldType: "multi-asset",
            storeId: "default",
        } as unknown as Node;
        expect(isAssetFieldNode(multi)).toBe(true);

        const updated = withAssetConfig(multi, {
            storeId: "s3-uploads",
            accept: "image/*, .pdf",
            maxBytes: 5_000_000,
            maxFiles: 4,
            concurrency: 2,
        });
        expect(readAssetConfig(updated)).toEqual({
            isMulti: true,
            storeId: "s3-uploads",
            accept: "image/*, .pdf",
            maxBytes: 5_000_000,
            maxFiles: 4,
            concurrency: 2,
        });
    });

    it("parses both string path keys and JSON expression keys for map options", () => {
        expect(parseMapKey("/country")).toBe("/country");
        expect(
            parseMapKey(
                JSON.stringify({ lang: "json-logic", expr: { var: "/tier" } }),
            ),
        ).toEqual({ lang: "json-logic", expr: { var: "/tier" } });
        expect(() => parseMapKey('{"invalid":true}')).toThrow("Expression key");
    });
});
