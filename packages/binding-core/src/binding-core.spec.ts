import {
    asDataPath,
    asSchemaPath,
    compileSchema,
    type FormSchema,
} from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import {
    and,
    defineRenderers,
    emitMissingRendererWarning,
    formatReadOnlyFallbackValue,
    hasVariant,
    isFieldType,
    not,
    or,
    parseNumberInput,
    rankWith,
    resolveDataPath,
    resolveRelativeDataPath,
    shallowEqual,
    subscribeShared,
    truncateJson,
} from "./index.js";

describe("@formgraph/binding-core", () => {
    it("resolves relative and wildcard paths", () => {
        expect(resolveRelativeDataPath("address", ".")).toBe("address");
        expect(resolveRelativeDataPath("address", "./city")).toBe(
            "address.city",
        );
        expect(resolveRelativeDataPath("address.city", "../zip")).toBe(
            "address.zip",
        );
        expect(
            resolveDataPath(asSchemaPath("items[*].tags[*].name"), [2, 1]),
        ).toBe("items[2].tags[1].name");
    });

    it("multiplexes shared subscriptions and compares shallowly", () => {
        const unsub = vi.fn<() => void>();
        const emitters: Array<() => void> = [];
        const source = {
            subscribe: vi.fn<(fn: () => void) => () => void>((fn) => {
                emitters.push(fn);
                return unsub;
            }),
        };

        const a = vi.fn<() => void>();
        const b = vi.fn<() => void>();
        const offA = subscribeShared(source, a);
        const offB = subscribeShared(source, b);
        expect(source.subscribe).toHaveBeenCalledTimes(1);

        emitters[0]?.();
        expect(a).toHaveBeenCalledTimes(1);
        expect(b).toHaveBeenCalledTimes(1);

        offA();
        expect(unsub).not.toHaveBeenCalled();
        offB();
        expect(unsub).toHaveBeenCalledTimes(1);

        expect(shallowEqual({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
        expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false);
        expect(shallowEqual([1, 2], [1, 2])).toBe(true);
        expect(shallowEqual([1, 2], [1, 3])).toBe(false);
    });

    it("resolves ranked renderers and reports missing field types", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "reg",
            structure: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    ui: { variant: "textarea" },
                },
                {
                    kind: "field",
                    id: "rating",
                    fieldType: "x-stars",
                    fallback: { fieldType: "number" },
                },
                {
                    kind: "field",
                    id: "mystery",
                    fieldType: "x-unknown",
                },
            ],
        };
        const res = compileSchema(schema);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const compiled = res.schema;

        const reg = defineRenderers<string>({
            field: {
                text: "TextBase",
                "text:textarea": "TextArea",
                number: "NumberBase",
            },
            fallback: "DefaultFallback",
        });

        const emailNode = compiled.nodes.get(asSchemaPath("email"))!;
        const ratingNode = compiled.nodes.get(asSchemaPath("rating"))!;
        const mysteryNode = compiled.nodes.get(asSchemaPath("mystery"))!;

        expect(reg.resolve(emailNode).component).toBe("TextArea");
        expect(reg.resolve(ratingNode).component).toBe("NumberBase");
        expect(reg.resolve(mysteryNode)).toEqual({
            component: "DefaultFallback",
            isFallback: true,
            renderHidden: false,
        });

        reg.register(
            "CustomStars",
            rankWith(20, and(isFieldType("x-stars"), not(hasVariant("mini")))),
        );
        expect(reg.resolve(ratingNode).component).toBe("CustomStars");
        expect(
            or(isFieldType("x-unknown"), isFieldType("text"))(mysteryNode, {
                platform: "web",
            }),
        ).toBe(true);

        expect(reg.missing(compiled)).toEqual([
            { fieldType: "x-unknown", paths: [asDataPath("mystery")] },
        ]);
    });

    it("distinguishes per-kind fallback maps from empty maps and object components", () => {
        const res = compileSchema({
            schemaVersion: "1.0",
            formId: "fb",
            structure: [{ kind: "field", id: "a", fieldType: "x-unknown" }],
        });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const fieldNode = res.schema.nodes.get(asSchemaPath("a"))!;

        // Empty per-kind fallback map registers nothing (component: null)
        const emptyReg = defineRenderers<unknown>({ fallback: {} });
        expect(emptyReg.resolve(fieldNode)).toEqual({
            component: null,
            isFallback: true,
            renderHidden: false,
        });

        // React exotic object component (e.g., React.memo / React.forwardRef) is treated as a component
        const memoLike = {
            $$typeof: Symbol.for("react.memo"),
            field: "static-prop",
        };
        const memoReg = defineRenderers<unknown>({ fallback: memoLike });
        expect(memoReg.resolve(fieldNode).component).toBe(memoLike);

        // Vue-like object component with setup() + coincidental `field` key is treated as a component
        const vueLike = { setup: () => ({}), field: "meta" };
        const vueReg = defineRenderers<unknown>({ fallback: vueLike });
        expect(vueReg.resolve(fieldNode).component).toBe(vueLike);

        // Plain per-kind fallback map registers per-kind entries
        const perKindReg = defineRenderers<string>({
            fallback: { field: "FieldFallback" },
        });
        expect(perKindReg.resolve(fieldNode)).toEqual({
            component: "FieldFallback",
            isFallback: true,
            renderHidden: false,
        });
    });

    it("formats fallback values and deduplicates W_NO_RENDERER", () => {
        expect(truncateJson({ a: 1, b: "hello" }, 10)).toBe('{"a":1,"b"…');
        expect(
            formatReadOnlyFallbackValue({
                value: "us",
                options: [{ value: "us", label: "United States" }],
            } as never),
        ).toBe("United States");
        expect(
            formatReadOnlyFallbackValue({ value: { nested: true } } as never),
        ).toBe("Not available on this device");

        const compiledRes = compileSchema({
            schemaVersion: "1.0",
            formId: "warn",
            structure: [{ kind: "field", id: "a", fieldType: "x-custom" }],
        });
        expect(compiledRes.ok).toBe(true);
        if (!compiledRes.ok) return;
        const node = compiledRes.schema.nodes.get(asSchemaPath("a"))! as never;
        const warned = new Set<string>();
        const onWarning = vi.fn<(code: string, path: string) => void>();
        emitMissingRendererWarning(node, asDataPath("a"), warned, onWarning);
        emitMissingRendererWarning(node, asDataPath("a"), warned, onWarning);
        expect(onWarning).toHaveBeenCalledTimes(1);
        expect(onWarning).toHaveBeenCalledWith("W_NO_RENDERER", "a");
    });

    it("parses numeric inputs including -0 and integer mode", () => {
        expect(parseNumberInput("   ")).toEqual({ kind: "empty" });
        const negZero = parseNumberInput("-0");
        expect(negZero).toEqual({ kind: "valid", value: -0 });
        expect(negZero.kind === "valid" && Object.is(negZero.value, -0)).toBe(
            true,
        );
        expect(parseNumberInput("1.5", true)).toEqual({
            kind: "invalid",
            message: "Enter a valid whole number",
        });
        expect(parseNumberInput("abc", false)).toEqual({
            kind: "invalid",
            message: "Enter a valid number",
        });
    });
});
