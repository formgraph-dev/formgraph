import {
    createFormEngine,
    createRegistry,
    loadSchema,
} from "@formgraph/engine";
import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import { defineMacro, defineSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { registerStandardMacros } from "../index.js";

function makeRegistry() {
    const reg = createRegistry().evaluator(
        "json-logic",
        createJsonLogicEvaluator(),
    );
    return registerStandardMacros(reg);
}

describe("@formgraph/macros end-to-end engine integration", () => {
    it("runs choice-with-other, variable, yes-no, list, and multi-choice-with-none through loadSchema + FormEngine", async () => {
        const registry = makeRegistry();
        const loaded = await loadSchema(
            {
                schemaVersion: "1.0",
                formId: "e2e-macros",
                nodes: [
                    {
                        macro: "choice-with-other",
                        id: "source",
                        options: [{ value: "search", label: "Search" }],
                    },
                    {
                        macro: "multi-choice-with-none",
                        id: "allergies",
                        options: [
                            { value: "peanuts", label: "Peanuts" },
                            { value: "dairy", label: "Dairy" },
                        ],
                    },
                    {
                        kind: "field",
                        id: "age",
                        fieldType: "number",
                        defaultValue: 20,
                    },
                    {
                        macro: "variable",
                        id: "doubleAge",
                        expr: {
                            lang: "json-logic",
                            expr: { "*": [{ var: "/age" }, 2] },
                        },
                    },
                    {
                        kind: "field",
                        id: "summary",
                        fieldType: "number",
                        computed: {
                            expr: {
                                lang: "json-logic",
                                expr: { "+": [{ var: "/doubleAge" }, 1] },
                            },
                        },
                    },
                    {
                        macro: "yes-no",
                        id: "consent",
                        required: true,
                    },
                    {
                        macro: "list",
                        id: "emails",
                        itemId: "email",
                        itemValidations: [{ type: "email" }],
                    },
                ],
            },
            { registry },
        );

        expect(loaded.ok).toBe(true);
        if (!loaded.ok) return;

        const engine = createFormEngine({ schema: loaded.schema, registry });
        await engine.ready;

        // choice-with-other: hidden until "other" is selected, clears on hide
        expect(engine.field("source__other").get().visible).toBe(false);
        engine.setValue("source", "other");
        expect(engine.field("source__other").get().visible).toBe(true);
        expect(engine.field("source__other").get().required).toBe(true);
        engine.setValue("source__other", "Friend");
        expect(engine.field("source__other").get().value).toBe("Friend");
        engine.setValue("source", "search");
        expect(engine.field("source__other").get().visible).toBe(false);
        expect(engine.field("source__other").get().value).toBe("");

        // multi-choice-with-none: adding "none" collapses to ["none"]
        engine.setValue("allergies", ["peanuts", "none"]);
        expect(engine.field("allergies").get().value).toEqual(["none"]);

        // variable: readable by sibling expressions, excluded from serialized payload
        expect(engine.field("summary").get().value).toBe(41);
        engine.setValue("consent", true);
        const payload = engine.serialize({ validate: false }) as Record<
            string,
            unknown
        >;
        expect(payload["doubleAge"]).toBeUndefined();
        expect(payload["summary"]).toBe(41);
        expect(payload["consent"]).toBe(true);

        engine.dispose();
    });

    it("runs carry-forward, hierarchy, and reset-when end-to-end", async () => {
        const registry = makeRegistry();
        const loaded = await loadSchema(
            {
                schemaVersion: "1.0",
                formId: "e2e-cascading",
                nodes: [
                    {
                        kind: "field",
                        id: "interests",
                        fieldType: "multi-choice",
                        options: [
                            { value: "music", label: "Music" },
                            { value: "sports", label: "Sports" },
                            { value: "art", label: "Art" },
                        ],
                    },
                    {
                        macro: "carry-forward",
                        id: "favourite",
                        from: "./interests",
                        options: [
                            { value: "music", label: "Music" },
                            { value: "sports", label: "Sports" },
                            { value: "art", label: "Art" },
                        ],
                    },
                    {
                        macro: "hierarchy",
                        id: "geo",
                        levels: [
                            { id: "country", label: "Country" },
                            { id: "state", label: "State" },
                        ],
                        tree: [
                            {
                                value: "US",
                                label: "USA",
                                children: [
                                    { value: "NY", label: "New York" },
                                    { value: "WA", label: "Washington" },
                                ],
                            },
                            {
                                value: "CA",
                                label: "Canada",
                                children: [{ value: "ON", label: "Ontario" }],
                            },
                        ],
                        cascade: { onChange: "clear" },
                    },
                    {
                        macro: "reset-when",
                        id: "plan-addons",
                        sources: [
                            {
                                kind: "field",
                                id: "plan",
                                fieldType: "choice",
                                options: [
                                    { value: "basic", label: "Basic" },
                                    { value: "pro", label: "Pro" },
                                ],
                            },
                        ],
                        target: {
                            kind: "field",
                            id: "addons",
                            fieldType: "text",
                            defaultValue: "default-addon",
                        },
                    },
                ],
            },
            { registry },
        );

        expect(loaded.ok).toBe(true);
        if (!loaded.ok) return;

        const engine = createFormEngine({ schema: loaded.schema, registry });
        await engine.ready;

        // carry-forward: options filtered to selected interests
        engine.setValue("interests", ["music", "art"]);
        const favOpts = (
            engine.field("favourite").options?.get().items ?? []
        ).map((o) => o.value);
        expect(favOpts).toEqual(["music", "art"]);

        // hierarchy: map options follow country; changing country clears state via cascade
        engine.setValue("country", "US");
        const usStates = (engine.field("state").options?.get().items ?? []).map(
            (o) => o.value,
        );
        expect(usStates).toEqual(["NY", "WA"]);
        engine.setValue("state", "NY");
        expect(engine.field("state").get().value).toBe("NY");
        engine.setValue("country", "CA");
        expect(engine.field("state").get().value).toBeNull();
        const caStates = (engine.field("state").options?.get().items ?? []).map(
            (o) => o.value,
        );
        expect(caStates).toEqual(["ON"]);

        // reset-when: changing plan resets addons to its default value
        engine.setValue("plan", "basic");
        engine.setValue("addons", "custom-addon");
        expect(engine.field("addons").get().value).toBe("custom-addon");
        engine.setValue("plan", "pro");
        expect(engine.field("addons").get().value).toBe("default-addon");

        engine.dispose();
    });

    it("preserves standard macro types when chaining additional registry methods", () => {
        const customMacro = defineMacro({
            id: "x-custom",
            args: z.object({ id: z.string(), label: z.string() }),
            expand: (node) => [
                {
                    kind: "field",
                    id: node.id,
                    fieldType: "text",
                    label: node.label,
                },
            ],
        });

        const chainedAfter = registerStandardMacros(createRegistry())
            .macro("x-custom", customMacro)
            .optionsProvider("cities", async () => ({ items: [] }));

        const validAfter = defineSchema(chainedAfter, {
            schemaVersion: "1.0",
            formId: "chained-after",
            nodes: [
                { macro: "yes-no", id: "agree", required: true },
                { macro: "x-custom", id: "note", label: "Note" },
                {
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    options: { source: "provider", providerId: "cities" },
                },
            ],
        });
        expect(validAfter.formId).toBe("chained-after");

        defineSchema(chainedAfter, {
            schemaVersion: "1.0",
            formId: "bad-yes-no-after-chain",
            // @ts-expect-error required must be boolean on yes-no even after chaining
            nodes: [{ macro: "yes-no", id: "agree", required: "nope" }],
        });

        const chainedBefore = registerStandardMacros(
            createRegistry().optionsProvider("cities", async () => ({
                items: [],
            })),
        );
        const validBefore = defineSchema(chainedBefore, {
            schemaVersion: "1.0",
            formId: "chained-before",
            nodes: [
                { macro: "yes-no", id: "agree", required: true },
                {
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    options: { source: "provider", providerId: "cities" },
                },
            ],
        });
        expect(validBefore.formId).toBe("chained-before");
    });
});
