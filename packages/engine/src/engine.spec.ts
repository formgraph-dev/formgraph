import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import {
    asSchemaPath,
    type CompiledEdge,
    type FormSchema,
    type GraphNodeKey,
} from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { createFormEngine } from "./engine.js";
import { detectCycles } from "./graph.js";
import type { CoreProbeEvent } from "./inspection.js";
import { SeverityRegistry } from "./notices.js";
import { ValidatorRegistry, type StandardSchemaV1 } from "./validation.js";

const evaluators = new Map([["json-logic", createJsonLogicEvaluator()]]);

describe("FormEngine (Phase 5 core)", () => {
    it("evaluates conditions, parent visibility inheritance, and whenHidden: clear", () => {
        const schema: FormSchema = {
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
            schema,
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
        expect(company.get().value).toBe("");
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
        const schema: FormSchema = {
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
            schema,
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

        // Regex input length cap fails closed without running regex (matching control vs over-limit).
        let regexTestCalls = 0;
        const trackedEngine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "regex-cap-form",
                structure: [
                    {
                        kind: "field",
                        id: "code",
                        fieldType: "text",
                        validations: [
                            { type: "pattern", value: "^[A-Z0-9]+$" },
                        ],
                    },
                ],
            },
            limits: { regexInputLength: 2 },
            registry: {
                evaluators,
                regex: {
                    linear: true,
                    compile: (src) => {
                        const re = new RegExp(src, "u");
                        return {
                            test: (input) => {
                                regexTestCalls++;
                                return re.test(input);
                            },
                        };
                    },
                },
            },
        });
        const trackedCode = trackedEngine.field("code");
        trackedCode.set("A1");
        trackedCode.handlers.onBlur();
        expect(trackedCode.get().valid).toBe(true);
        expect(regexTestCalls).toBe(1);
        // "A12" matches ^[A-Z0-9]+$, but exceeds regexInputLength: 2 -> rejected without calling test().
        trackedCode.set("A12");
        expect(trackedCode.get().valid).toBe(false);
        expect(regexTestCalls).toBe(1);

        // Throwing validator fails closed as a blocking error.
        const broken = engine.field("broken");
        broken.set("x");
        broken.handlers.onBlur();
        expect(broken.get().valid).toBe(false);
        expect(broken.get().errors[0]?.rule).toBe("throws");
    });

    it("supports setInputError, report, setBusy, external error invalidation, and probes", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "ctrl-form",
            structure: [
                { kind: "field", id: "price", fieldType: "number" },
                { kind: "field", id: "note", fieldType: "text" },
            ],
        };
        const engine = createFormEngine({ schema, registry: { evaluators } });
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

        // setExternalErrors([]) clears both field-level and form-level external errors.
        engine.setExternalErrors([
            { path: "note", message: "Server rejected note" },
            { message: "Server rejected form" },
        ]);
        expect(engine.field("note").get().valid).toBe(false);
        expect(engine.getFormState().valid).toBe(false);
        engine.setExternalErrors([]);
        expect(engine.field("note").get().valid).toBe(true);
        expect(engine.getFormState().valid).toBe(true);
        expect(engine.getFormState().notices).toEqual([]);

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
        const schema: FormSchema = {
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
            schema,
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
        // Re-show and hide with user origin -> clears value to field type's empty value.
        engine.setValue("toggle", true, { origin: "user" });
        engine.setValue("toggle", false, { origin: "user" });
        expect(engine.field("secret").get().value).toBe("");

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

        // 4. compileSchema preserves E_UNSAFE_PATTERN from default regex engine.
        try {
            createFormEngine({
                schema: {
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
            // oxlint-disable-next-line vitest/no-conditional-expect
            expect(
                (err as { diagnostic?: { code?: string } }).diagnostic?.code,
            ).toBe("E_UNSAFE_PATTERN");
        }
    });

    it("covers CodeRabbit PR #7 review fixes (nested defaults, equals, bail warnings, temporal min, component validators, container notices, row-key touched/busy, tickSteps recovery)", () => {
        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "cr-fixes",
                structure: [
                    {
                        kind: "group",
                        id: "billing",
                        dataScope: true,
                        children: [
                            {
                                kind: "field",
                                id: "city",
                                fieldType: "text",
                                defaultValue: "Seattle",
                            },
                        ],
                    },
                    {
                        kind: "field",
                        id: "password",
                        fieldType: "text",
                    },
                    {
                        kind: "field",
                        id: "confirmPassword",
                        fieldType: "text",
                        validations: [
                            { type: "equals", value: "/password" },
                            { type: "required", when: false },
                        ],
                    },
                    {
                        kind: "field",
                        id: "amount",
                        fieldType: "number",
                        validations: [
                            { type: "min", value: 10, severity: "error" },
                            { type: "min", value: 5, severity: "warning" },
                        ],
                    },
                    {
                        kind: "field",
                        id: "startTime",
                        fieldType: "date-time",
                        validations: [{ type: "min", value: "10:00:00" }],
                    },
                    {
                        kind: "array",
                        id: "items",
                        validations: [{ type: "min-items", value: 1 }],
                        item: {
                            kind: "group",
                            id: "row",
                            children: [
                                {
                                    kind: "field",
                                    id: "name",
                                    fieldType: "text",
                                },
                            ],
                        },
                    },
                ],
            },
            values: {
                password: "secret",
                confirmPassword: "secret",
                amount: 1,
                startTime: "08:00:00",
                items: [],
            },
            registry: { evaluators },
        });

        // Nested literal default applied.
        expect(engine.getValue("billing.city")).toBe("Seattle");

        // Same-value setValue clears input error.
        const amount = engine.field("amount");
        amount.setInputError("Bad number");
        expect(amount.get().valid).toBe(false);
        engine.setValue("amount", 1);
        expect(amount.get().errors.some((e) => e.source === "input")).toBe(
            false,
        );

        // Component sync validator runs in validate().
        const city = engine.field("billing.city");
        city.onValidate("comp", () => [{ message: "City rejected" }]);

        // Cache array snapshot before validate(), then ensure it invalidates.
        const items = engine.array("items");
        expect(items.get().valid).toBe(true);

        const res = engine.validate();
        expect(res.valid).toBe(false);
        // equals "/password" succeeds when matching, and when: false skipped.
        expect(engine.field("confirmPassword").get().valid).toBe(true);
        // bail: true still runs warning rules after an error rule.
        expect(amount.get().errors).toHaveLength(1);
        expect(amount.get().feedback).toHaveLength(1);
        // time min comparison fails for "08:00:00" < "10:00:00".
        expect(engine.field("startTime").get().valid).toBe(false);
        // Component validator error recorded.
        expect(city.get().errors.some((e) => e.source === "component")).toBe(
            true,
        );
        // Array container snapshot invalidated and reflects min-items error.
        expect(items.get().valid).toBe(false);

        // Touched state and busy token follow row identity across array edits.
        items.append({ name: "A" });
        items.append({ name: "B" });
        engine.touch("items[0].name", { validate: false });
        const row0Name = engine.field("items[0].name");
        row0Name.setBusy("upload", true);
        expect(engine.getFormState().validating).toBe(true);
        items.move(0, 1);
        expect(engine.field("items[1].name").get().touched).toBe(true);
        expect(engine.field("items[0].name").get().touched).toBe(false);
        items.remove(1);
        expect(engine.getFormState().validating).toBe(false);
    });

    it("applies static literal defaults recursively across nested arrays", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "nested-defaults",
            structure: [
                {
                    kind: "array",
                    id: "orders",
                    defaultValue: [{}],
                    item: {
                        kind: "group",
                        id: "orderRow",
                        children: [
                            {
                                kind: "array",
                                id: "lines",
                                defaultValue: [{}],
                                item: {
                                    kind: "group",
                                    id: "lineRow",
                                    children: [
                                        {
                                            kind: "field",
                                            id: "sku",
                                            fieldType: "text",
                                            defaultValue: "DEFAULT-SKU",
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                },
            ],
        };
        const engine = createFormEngine({ schema });
        expect(engine.getValue("orders[0].lines[0].sku")).toBe("DEFAULT-SKU");
    });

    it("re-evaluates aggregates when emptying a nested array while a sibling parent row still has items", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "nested-array-empty",
            structure: [
                {
                    kind: "array",
                    id: "orders",
                    item: {
                        kind: "group",
                        id: "orderRow",
                        children: [
                            {
                                kind: "array",
                                id: "items",
                                item: {
                                    kind: "group",
                                    id: "itemRow",
                                    children: [
                                        {
                                            kind: "field",
                                            id: "qty",
                                            fieldType: "number",
                                        },
                                    ],
                                },
                            },
                            {
                                kind: "field",
                                id: "emptyFlag",
                                fieldType: "text",
                                conditions: {
                                    visible: {
                                        lang: "json-logic",
                                        expr: {
                                            "==": [
                                                {
                                                    sum: [
                                                        {
                                                            var: "./items[*].qty",
                                                        },
                                                    ],
                                                },
                                                0,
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
            schema,
            values: {
                orders: [{ items: [{ qty: 5 }] }, { items: [{ qty: 7 }] }],
            },
            registry: { evaluators },
        });
        expect(engine.field("orders[0].emptyFlag").get().visible).toBe(false);
        expect(engine.field("orders[1].emptyFlag").get().visible).toBe(false);

        // Removing the last item in orders[0].items while orders[1].items still has rows
        // must still seed and re-evaluate orders[0].emptyFlag to visible: true.
        engine.array("orders[0].items").remove(0);
        expect(engine.field("orders[0].emptyFlag").get().visible).toBe(true);
        expect(engine.field("orders[1].emptyFlag").get().visible).toBe(false);
    });

    it("marks cross-row aggregate validation edges and re-validates other rows on change", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "aggregate-validation",
            structure: [
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "itemRow",
                        children: [
                            {
                                kind: "field",
                                id: "qty",
                                fieldType: "number",
                                validations: [
                                    {
                                        type: "max",
                                        value: 10,
                                        when: {
                                            lang: "json-logic",
                                            expr: {
                                                ">": [
                                                    {
                                                        sum: [
                                                            {
                                                                var: "/items[*].qty",
                                                            },
                                                        ],
                                                    },
                                                    20,
                                                ],
                                            },
                                        },
                                        message: "Over total cap",
                                    },
                                ],
                            },
                        ],
                    },
                },
            ],
        };
        const engine = createFormEngine({
            schema,
            values: { items: [{ qty: 15 }, { qty: 1 }] },
            registry: { evaluators },
        });

        // Total is 16 (<= 20), so row 0's `max: 10` rule is inactive.
        expect(engine.validate().valid).toBe(true);

        // Updating row 1 raises total to 25 (> 20), activating row 0's rule via aggregate edge.
        engine.setValue("items[1].qty", 10);
        expect(engine.field("items[0].qty").get().valid).toBe(false);
    });

    it("preserves text template and params in confirmation metadata for field.report()", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "report-confirm-meta",
            structure: [{ kind: "field", id: "amount", fieldType: "number" }],
        };
        const severities = new SeverityRegistry();
        severities.register("x-warn", {
            extends: "warning",
            gate: "warn-gate",
        });
        const engine = createFormEngine({
            schema,
            gates: { "warn-gate": "confirm" },
            registry: {
                severities,
                textResolver: (ref) => ref.default ?? ref.key ?? "",
            },
        });

        const amount = engine.field("amount");
        amount.report("comp", [
            {
                severity: "x-warn",
                message: {
                    key: "warn.limit",
                    default: "Limit exceeded",
                    params: { tier: "gold" },
                },
            },
        ]);
        expect(engine.getFormState().gates["warn-gate"]?.confirmed).toBe(false);
        engine.confirmGate("warn-gate");
        expect(engine.getFormState().gates["warn-gate"]?.confirmed).toBe(true);

        // Re-reporting with identical resolved text but changed params must invalidate confirmation.
        amount.report("comp", [
            {
                severity: "x-warn",
                message: {
                    key: "warn.limit",
                    default: "Limit exceeded",
                    params: { tier: "platinum" },
                },
            },
        ]);
        expect(engine.getFormState().gates["warn-gate"]?.confirmed).toBe(false);
    });

    it("clears hidden date-time fields to empty string when whenHidden is 'clear'", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "datetime-clear",
            structure: [
                { kind: "field", id: "show", fieldType: "boolean" },
                {
                    kind: "field",
                    id: "scheduledAt",
                    fieldType: "date-time",
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: { "==": [{ var: "/show" }, true] },
                        },
                    },
                    whenHidden: "clear",
                },
            ],
        };
        const engine = createFormEngine({
            schema,
            values: {
                show: true,
                scheduledAt: "2025-05-01T12:00:00Z",
            },
            registry: { evaluators },
        });
        expect(engine.getValue("scheduledAt")).toBe("2025-05-01T12:00:00Z");

        engine.setValue("show", false);
        expect(engine.getValue("scheduledAt")).toBe("");
    });

    it("implements Disposable via [Symbol.dispose] for `using` and `await using`", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "disposable-form",
            structure: [{ kind: "field", id: "name", fieldType: "text" }],
        };

        let escaped!: ReturnType<typeof createFormEngine>;
        let calls = 0;
        {
            using engine = createFormEngine({ schema });
            const disposable: Disposable = engine;
            expect(disposable).toBe(engine);
            escaped = engine;
            engine.subscribeForm(() => {
                calls += 1;
            });
            engine.setValue("name", "before");
            expect(engine.getValue("name")).toBe("before");
            expect(calls).toBeGreaterThan(0);
        }

        const callsAfterDispose = calls;
        escaped.setValue("name", "after");
        expect(escaped.getValue("name")).toBe("before");
        expect(calls).toBe(callsAfterDispose);

        // `await using` falls back to Symbol.dispose cleanly.
        let asyncEscaped!: ReturnType<typeof createFormEngine>;
        {
            await using engine = createFormEngine({ schema });
            asyncEscaped = engine;
            engine.setValue("name", "async-before");
        }
        asyncEscaped.setValue("name", "async-after");
        expect(asyncEscaped.getValue("name")).toBe("async-before");

        // Descriptor is non-enumerable and no stray "undefined" property exists.
        const proto = Object.getPrototypeOf(escaped);
        const desc = Object.getOwnPropertyDescriptor(proto, Symbol.dispose);
        expect(desc?.enumerable).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(proto, "undefined")).toBe(
            false,
        );
    });
});
