import { createFormEngine } from "@formgraph/engine";
import { compileSchema, type FormSchema } from "@formgraph/schema";
import { describe, expect, test, vi } from "vitest";

import { resolveRelativeDataPath } from "./context.js";
import { shallowEqual } from "./hooks.js";
import {
    createDefaultOnSubmitFailed,
    createWebFocusDriver,
} from "./platform.js";
import {
    and,
    defineRenderers,
    hasExt,
    hasVariant,
    isField,
    isFieldType,
    not,
    or,
    rankWith,
} from "./registry.js";

const CompA = () => null;
const CompB = () => null;
const CompC = () => null;
const CompFallback = () => null;

const testSchema: FormSchema = {
    schemaVersion: "1.0",
    formId: "registry-unit",
    structure: [
        {
            kind: "field",
            id: "alpha",
            fieldType: "text",
            label: "Alpha",
            ui: { variant: "x-custom" },
        },
        {
            kind: "field",
            id: "beta",
            fieldType: "text",
            label: "Beta",
        },
        {
            kind: "field",
            id: "country",
            fieldType: "choice",
            label: "Country",
            options: {
                source: "static",
                items: [{ value: "US", label: "USA" }],
            },
            "x-widget": "country",
        },
        {
            kind: "field",
            id: "mystery",
            fieldType: "x-unknown",
            label: "Mystery",
        },
        {
            kind: "group",
            id: "step1",
            step: true,
            label: "Step 1",
            children: [],
        },
    ],
};

function mustCompile(schema: FormSchema) {
    const res = compileSchema(schema);
    if (!res.ok) {
        throw new Error(
            `Schema failed to compile: ${res.diagnostics.map((d) => d.message).join("; ")}`,
        );
    }
    return res.schema;
}

describe("defineRenderers & ranked testers", () => {
    test("resolves exact fieldType:variant (10) > fieldType (5) > fallback (0)", () => {
        const compiled = mustCompile(testSchema);
        const reg = defineRenderers({
            field: {
                "text:x-custom": CompA,
                text: CompB,
            },
            fallback: CompFallback,
        });

        const alpha = compiled.nodes.get("alpha" as never)!;
        const beta = compiled.nodes.get("beta" as never)!;
        const mystery = compiled.nodes.get("mystery" as never)!;

        expect(reg.resolve(alpha).component).toBe(CompA);
        expect(reg.resolve(alpha).isFallback).toBe(false);
        expect(reg.resolve(beta).component).toBe(CompB);
        expect(reg.resolve(beta).isFallback).toBe(false);
        expect(reg.resolve(mystery).component).toBe(CompFallback);
        expect(reg.resolve(mystery).isFallback).toBe(true);
    });

    test("custom ranked testers override defaults and later registrations win ties", () => {
        const compiled = mustCompile(testSchema);
        const reg = defineRenderers({
            field: { choice: CompA },
        });

        reg.register(
            CompB,
            rankWith(
                20,
                and(isFieldType("choice"), hasExt("x-widget", "country")),
            ),
        );
        const country = compiled.nodes.get("country" as never)!;
        expect(reg.resolve(country).component).toBe(CompB);

        // Tie at rank 20: later registration wins.
        reg.register(
            CompC,
            rankWith(
                20,
                and(
                    isFieldType("choice"),
                    or(hasExt("x-widget", "country"), hasVariant("flag")),
                    not(hasVariant("hidden")),
                ),
            ),
            { renderHidden: true },
        );
        const resolved = reg.resolve(country);
        expect(resolved.component).toBe(CompC);
        expect(resolved.renderHidden).toBe(true);
        expect(isField(country, "choice")).toBe(true);
    });

    test("missing() reports field types that fall through to fallback without rendering", () => {
        const compiled = mustCompile(testSchema);
        const reg = defineRenderers({
            field: { text: CompA, choice: CompB },
        });

        const missing = reg.missing(compiled);
        expect(missing).toEqual([
            { fieldType: "x-unknown", paths: ["mystery"] },
        ]);
    });

    test("extend() creates a derived registry without mutating the base", () => {
        const compiled = mustCompile(testSchema);
        const base = defineRenderers({ field: { text: CompA } });
        const extended = base.extend({ field: { text: CompB } });

        const beta = compiled.nodes.get("beta" as never)!;
        expect(base.resolve(beta).component).toBe(CompA);
        expect(extended.resolve(beta).component).toBe(CompB);
    });
});

describe("shallowEqual & platform helpers", () => {
    test("shallowEqual compares primitives, arrays, and plain objects", () => {
        expect(shallowEqual(1, 1)).toBe(true);
        expect(shallowEqual({ a: 1, b: "x" }, { a: 1, b: "x" })).toBe(true);
        expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false);
        expect(shallowEqual([1, 2], [1, 2])).toBe(true);
        expect(shallowEqual([1, 2], [1, 3])).toBe(false);
        expect(shallowEqual(null, {})).toBe(false);
    });

    test("createWebFocusDriver calls focus() when present and returns false otherwise", () => {
        const driver = createWebFocusDriver();
        const focus = vi.fn<() => void>();
        expect(driver.focus({ focus })).toBe(true);
        expect(focus).toHaveBeenCalledTimes(1);
        expect(driver.focus({})).toBe(false);
        expect(driver.focus(null)).toBe(false);
    });

    test("createDefaultOnSubmitFailed focuses firstInvalid only for focusable reasons", async () => {
        const focused: unknown[] = [];
        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "submit-fail",
                structure: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        validations: [{ type: "required" }],
                    },
                ],
            },
            focusDriver: {
                focus(el) {
                    focused.push(el);
                    return true;
                },
            },
        });
        const target = { id: "name-input" };
        engine.field("name").registerElement(target);
        engine.validate();

        const handler = createDefaultOnSubmitFailed(() => engine);
        // Non-focusable reason: should not focus.
        handler({ status: "cancelled" } as never);
        expect(focused).toHaveLength(0);

        // Focusable reason: should focus firstInvalid ('name').
        handler({ status: "invalid", reason: "errors" } as never);
        await Promise.resolve();
        expect(focused).toEqual([target]);
        engine.dispose();
    });

    test("resolveRelativeDataPath normalizes ., ./, ../, and nested segments", () => {
        expect(resolveRelativeDataPath("items[0]", ".")).toBe("items[0]");
        expect(resolveRelativeDataPath("items[0]", "./name")).toBe(
            "items[0].name",
        );
        expect(resolveRelativeDataPath("items[0].addr", "../name")).toBe(
            "items[0].name",
        );
        expect(resolveRelativeDataPath("items[0]", "../other")).toBe("other");
        expect(resolveRelativeDataPath("a.b.c", "../../d")).toBe("a.d");
        expect(resolveRelativeDataPath("", "./top")).toBe("top");
    });
});
