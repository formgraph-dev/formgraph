import {
    asSchemaPath,
    type CompiledEdge,
    type FormContract,
    type GraphNodeKey,
} from "@formgraph/contract";
import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import { describe, expect, it } from "vitest";

import { createFormEngine } from "./engine.js";
import { detectCycles } from "./graph.js";
import type { CoreProbeEvent } from "./inspection.js";
import { SeverityRegistry } from "./notices.js";
import { ValidatorRegistry, type StandardSchemaV1 } from "./validation.js";

const evaluators = new Map([["json-logic", createJsonLogicEvaluator()]]);

describe("FormEngine (Phase 5 core)", () => {
    it("evaluates conditions, parent visibility inheritance, and whenHidden: clear", () => {
        const contract: FormContract = {
            schemaVersion: "1.0",
            formId: "cond-form",
            structure: [
                {
                    kind: "field",
                    id: "type",
                    fieldType: "choice",
                    defaultValue: "business",
                },
                {
                    kind: "field",
                    id: "companyName",
                    fieldType: "text",
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: { "==": [{ var: "/type" }, "business"] },
                        },
                        required: {
                            lang: "json-logic",
                            expr: { "==": [{ var: "/type" }, "business"] },
                        },
                    },
                    whenHidden: "clear",
                },
                {
                    kind: "content",
                    id: "bizBanner",
                    label: "Business account",
                    description: "Tax ID may be required",
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: { "==": [{ var: "/type" }, "business"] },
                        },
                    },
                },
            ],
        };

        const engine = createFormEngine({
            contract,
            values: { companyName: "Acme Corp" },
            registry: { evaluators },
        });

        const company = engine.field("companyName");
        const banner = engine.content("bizBanner");

        expect(company.get().visible).toBe(true);
        expect(company.get().required).toBe(true);
        expect(banner.get().visible).toBe(true);
        expect(banner.get().label).toBe("Business account");

        let bannerUpdates = 0;
        banner.subscribe(() => {
            bannerUpdates++;
        });

        engine.setValue("type", "personal");
        expect(company.get().visible).toBe(false);
        expect(company.get().required).toBe(false);
        expect(company.get().value).toBeNull();
        expect(banner.get().visible).toBe(false);
        expect(bannerUpdates).toBe(1);
    });

    it("supports built-in sync rules, trigger filtering, bail-on-error-only, and Standard Schema v1", () => {
        const validators = new ValidatorRegistry();
        const couponSchema: StandardSchemaV1<string> = {
            "~standard": {
                version: 1,
                vendor: "test",
                validate(val) {
                    if (typeof val === "string" && val.startsWith("SAVE-")) {
                        return { value: val };
                    }
                    return {
                        issues: [
                            {
                                message: "Coupon must start with SAVE-",
                                path: ["code", 0],
                            },
                        ],
                    };
                },
            },
        };
        validators.registerSchema("coupon", couponSchema);
        validators.register("warnLong", {
            validate: (v) =>
                typeof v === "string" && v.length > 5
                    ? "Long coupon code"
                    : true,
        });
        validators.register("throws", () => {
            throw new Error("boom");
        });

        const severities = new SeverityRegistry();
        const contract: FormContract = {
            schemaVersion: "1.0",
            formId: "val-form",
            validation: { mode: "touched", bail: true },
            structure: [
                {
                    kind: "field",
                    id: "coupon",
                    fieldType: "text",
                    validations: [
                        { type: "warnLong", severity: "warning" },
                        { type: "coupon", trigger: "blur" },
                    ],
                },
                {
                    kind: "field",
                    id: "age",
                    fieldType: "number",
                    validations: [
                        { type: "min", value: 18 },
                        { type: "max", value: 120 },
                        { type: "step", value: 1 },
                    ],
                },
                {
                    kind: "field",
                    id: "code",
                    fieldType: "text",
                    validations: [{ type: "pattern", value: "^[A-Z][0-9]$" }],
                },
                {
                    kind: "field",
                    id: "broken",
                    fieldType: "text",
                    validations: [{ type: "throws" }],
                },
            ],
        };

        const engine = createFormEngine({
            contract,
            limits: { regexInputLength: 10 },
            registry: { evaluators, validators, severities },
        });

        const coupon = engine.field("coupon");
        // Untouched under mode: "touched" -> no validation on change yet.
        coupon.set("BADCODE");
        expect(coupon.get().notices).toHaveLength(0);

        // Blur runs both warning (doesn't bail) and blur-triggered Standard Schema rule.
        coupon.handlers.onBlur();
        expect(coupon.get().notices).toHaveLength(2);
        expect(coupon.get().errors).toHaveLength(1);
        expect(coupon.get().errors[0]?.subPath).toBe("/code/0");
        expect(coupon.get().feedback).toHaveLength(1);
        expect(coupon.get().severity).toBe("error");

        // Regex input length cap fails closed without running regex.
        const code = engine.field("code");
        code.set("A".repeat(20));
        code.handlers.onBlur();
        expect(code.get().valid).toBe(false);

        // Throwing validator fails closed as a blocking error.
        const broken = engine.field("broken");
        broken.set("x");
        broken.handlers.onBlur();
        expect(broken.get().valid).toBe(false);
        expect(broken.get().errors[0]?.rule).toBe("throws");
    });

    it("supports setInputError, report, setBusy, external error invalidation, and probes", () => {
        const contract: FormContract = {
            schemaVersion: "1.0",
            formId: "ctrl-form",
            structure: [
                { kind: "field", id: "price", fieldType: "number" },
                { kind: "field", id: "note", fieldType: "text" },
            ],
        };
        const engine = createFormEngine({ contract, registry: { evaluators } });
        const events: CoreProbeEvent[] = [];
        const off = engine.attachProbe((e) => events.push(e));

        const price = engine.field("price");
        price.setInputError("Not a number", { code: "PARSE" });
        expect(price.get().valid).toBe(false);
        expect(price.get().errors[0]?.source).toBe("input");
        expect(price.get().errors[0]?.code).toBe("PARSE");

        // Writing a valid value clears input error.
        price.set(42);
        expect(price.get().valid).toBe(true);
        expect(events.some((e) => e.type === "tick:start")).toBe(true);
        expect(events.some((e) => e.type === "tick:end")).toBe(true);

        // Component report & busy flag.
        price.report("grid", [{ message: "Cell invalid", subPath: "/0/1" }]);
        price.setBusy("grid", true);
        expect(price.get().valid).toBe(false);
        expect(price.get().validating).toBe(true);
        expect(engine.getFormState().validating).toBe(true);

        price.report("grid", null);
        price.setBusy("grid", false);
        expect(price.get().valid).toBe(true);
        expect(price.get().validating).toBe(false);

        // External error cleared on user edit.
        engine.setExternalErrors([
            { path: "note", message: "Server rejected note" },
        ]);
        expect(engine.field("note").get().valid).toBe(false);
        engine.setValue("note", "updated");
        expect(engine.field("note").get().valid).toBe(true);

        off();
    });

    it("detects runtime cycles with Tarjan SCC detectCycles", () => {
        const a = asSchemaPath("a");
        const b = asSchemaPath("b");
        const nodes: GraphNodeKey[] = [`${a}::value`, `${b}::value`];
        const edges: CompiledEdge[] = [
            {
                from: a,
                fromFacet: "value",
                to: b,
                toFacet: "value",
                kind: "read",
            },
            {
                from: b,
                fromFacet: "value",
                to: a,
                toFacet: "value",
                kind: "read",
            },
        ];
        const cycles = detectCycles(nodes, edges);
        expect(cycles).toHaveLength(1);
        expect(cycles[0]?.nodes).toHaveLength(2);
    });

    it("propagates $context and parent readOnly transitively, gates whenHidden: clear on origin, preserves E_UNSAFE_PATTERN, and invalidates array row snapshots", () => {
        const contract: FormContract = {
            schemaVersion: "1.0",
            formId: "review-fixes",
            structure: [
                {
                    kind: "field",
                    id: "toggle",
                    fieldType: "boolean",
                    defaultValue: true,
                },
                {
                    kind: "field",
                    id: "secret",
                    fieldType: "text",
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: { var: "/toggle" },
                        },
                    },
                    whenHidden: "clear",
                },
                {
                    kind: "group",
                    id: "ctxGroup",
                    dataScope: true,
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: { "==": [{ var: "$context.role" }, "admin"] },
                        },
                        readOnly: {
                            lang: "json-logic",
                            expr: { "==": [{ var: "$context.locked" }, true] },
                        },
                    },
                    children: [
                        { kind: "field", id: "note", fieldType: "text" },
                    ],
                },
                {
                    kind: "array",
                    id: "rows",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "kind", fieldType: "text" },
                            {
                                kind: "field",
                                id: "extra",
                                fieldType: "text",
                                conditions: {
                                    visible: {
                                        lang: "json-logic",
                                        expr: {
                                            "==": [
                                                { var: "./kind" },
                                                "special",
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            contract,
            context: { role: "admin", locked: false },
            values: {
                secret: "keep-on-load",
                rows: [
                    { kind: "special", extra: "first" },
                    { kind: "normal", extra: "second" },
                ],
            },
            registry: { evaluators },
        });

        // 1. whenHidden: "clear" does NOT fire on origin: "load".
        engine.setValue("toggle", false, { origin: "load" });
        expect(engine.field("secret").get().visible).toBe(false);
        expect(engine.field("secret").get().value).toBe("keep-on-load");
        // Re-show and hide with user origin -> clears value.
        engine.setValue("toggle", true, { origin: "user" });
        engine.setValue("toggle", false, { origin: "user" });
        expect(engine.field("secret").get().value).toBeNull();

        // 2. $context propagates transitively to child visible & readOnly.
        const note = engine.field("ctxGroup.note");
        expect(note.get().visible).toBe(true);
        expect(note.get().readOnly).toBe(false);
        engine.setContext({ locked: true });
        expect(note.get().readOnly).toBe(true);
        engine.setContext({ role: "guest" });
        expect(note.get().visible).toBe(false);

        // 3. Array row removal invalidates descendant flags & snapshots.
        const row0Extra = engine.field("rows[0].extra");
        expect(row0Extra.get().visible).toBe(true);
        expect(row0Extra.get().value).toBe("first");
        engine.array("rows").remove(0);
        expect(row0Extra.get().visible).toBe(false);
        expect(row0Extra.get().value).toBe("second");

        // 4. compileContract preserves E_UNSAFE_PATTERN from default regex engine.
        try {
            createFormEngine({
                contract: {
                    schemaVersion: "1.0",
                    formId: "unsafe-re",
                    structure: [
                        {
                            kind: "field",
                            id: "bad",
                            fieldType: "text",
                            validations: [{ type: "pattern", value: "(a+)+" }],
                        },
                    ],
                },
                registry: { evaluators },
            });
            expect.unreachable("Expected E_UNSAFE_PATTERN");
        } catch (err) {
            expect(
                (err as { diagnostic?: { code?: string } }).diagnostic?.code,
            ).toBe("E_UNSAFE_PATTERN");
        }
    });
});
