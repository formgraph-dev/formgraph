import {
    createFormEngine,
    createRegistry,
    loadSchema,
} from "@formgraph/engine";
import {
    createFormEngine as createCoreEngine,
    createRegistry as createCoreRegistry,
} from "@formgraph/engine/core";
import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import { asDataPath, defineSchema, type FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { wizard } from "./index.js";

function makeWizardSchema(
    formPluginOptions?: FormSchema["pluginOptions"],
): FormSchema {
    return {
        formId: "wizard-test",
        schemaVersion: "1.0",
        ...(formPluginOptions ? { pluginOptions: formPluginOptions } : {}),
        nodes: [
            {
                kind: "group",
                id: "step1",
                dataScope: true,
                pluginOptions: { "wizard@1": { step: true } },
                label: "Account",
                nodes: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        defaultValue: "",
                        conditions: { required: true },
                    },
                    {
                        kind: "field",
                        id: "includeExtra",
                        fieldType: "boolean",
                        defaultValue: false,
                    },
                ],
            },
            {
                kind: "group",
                id: "step2",
                dataScope: true,
                pluginOptions: { "wizard@1": { step: true } },
                label: "Extra",
                conditions: {
                    visible: {
                        lang: "json-logic",
                        expr: { "==": [{ var: "/step1.includeExtra" }, true] },
                    },
                },
                nodes: [
                    {
                        kind: "field",
                        id: "details",
                        fieldType: "text",
                        defaultValue: "",
                        conditions: { required: true },
                    },
                ],
            },
            {
                kind: "group",
                id: "step3",
                dataScope: true,
                pluginOptions: { "wizard@1": { step: true } },
                label: "Review",
                nodes: [
                    {
                        kind: "field",
                        id: "email",
                        fieldType: "text",
                        defaultValue: "",
                    },
                ],
            },
        ],
    };
}

describe("wizard plugin (@formgraph/plugins/wizard)", () => {
    it("is unprivileged and throws E_PLUGIN_MISSING pointing to @formgraph/plugins/wizard when not registered", () => {
        expect(wizard.privileged).toBeFalsy();
        const engine = createCoreEngine({
            schema: {
                formId: "slim-wiz",
                schemaVersion: "1.0.0",
                nodes: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        defaultValue: "",
                    },
                ],
            },
        });
        expect(() =>
            (engine as unknown as { wizard: () => void }).wizard(),
        ).toThrow(/@formgraph\/plugins\/wizard/);
        engine.dispose();
    });

    it("rejects wizard@1 pluginOptions when wizard is unregistered by default, and warns when onMissingPlugin is 'warning'", async () => {
        const regWithoutWizard = createCoreRegistry().evaluator(
            "json-logic",
            createJsonLogicEvaluator(),
        );
        const errRes = await loadSchema(makeWizardSchema(), {
            registry: regWithoutWizard,
        });
        expect(errRes.ok).toBe(false);
        expect(
            errRes.diagnostics.some(
                (d) => d.code === "E_UNKNOWN_PLUGIN_OPTION",
            ),
        ).toBe(true);

        const warnRes = await loadSchema(makeWizardSchema(), {
            registry: regWithoutWizard,
            onMissingPlugin: "warning",
        });
        expect(warnRes.ok).toBe(true);
        expect(
            warnRes.diagnostics.some(
                (d) => d.code === "W_UNKNOWN_PLUGIN_OPTION",
            ),
        ).toBe(true);

        // Precompiled schemas also enforce missing plugin checks against the runtime registry.
        const regWithWizard = createCoreRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(wizard);
        const compiled = await loadSchema(makeWizardSchema(), {
            registry: regWithWizard,
        });
        expect(compiled.ok).toBe(true);
        if (compiled.ok) {
            // oxlint-disable-next-line vitest/no-conditional-expect
            expect(() =>
                createCoreEngine({
                    schema: compiled.schema,
                    registry: regWithoutWizard,
                }),
            ).toThrow(/E_UNKNOWN_PLUGIN_OPTION|unregistered plugin/);

            const warnedEngine = createCoreEngine({
                schema: compiled.schema,
                registry: regWithoutWizard,
                onMissingPlugin: "warning",
            });
            // oxlint-disable-next-line vitest/no-conditional-expect
            expect(
                warnedEngine.diagnostics.some(
                    (d) => d.code === "W_UNKNOWN_PLUGIN_OPTION",
                ),
            ).toBe(true);
            warnedEngine.dispose();
        }
    });

    it("enforces strong defineSchema typing & nodeKinds for wizard@1", () => {
        const reg = createCoreRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(wizard);

        const typed = defineSchema(reg, {
            schemaVersion: "1.0",
            formId: "typed-wizard",
            pluginOptions: {
                "wizard@1": { allowLinearJump: false },
            },
            nodes: [
                {
                    kind: "group",
                    id: "step1",
                    pluginOptions: {
                        "wizard@1": { step: true },
                    },
                    nodes: [{ kind: "field", id: "name", fieldType: "text" }],
                },
            ],
        });
        expect(typed.formId).toBe("typed-wizard");

        if (false as boolean) {
            defineSchema(reg, {
                schemaVersion: "1.0",
                formId: "bad-node-kind",
                // @ts-expect-error wizard@1 is only allowed on group nodes
                nodes: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        pluginOptions: {
                            "wizard@1": { step: true },
                        },
                    },
                ],
            });

            defineSchema(reg, {
                schemaVersion: "1.0",
                formId: "bad-option-type",
                // @ts-expect-error step must be boolean
                nodes: [
                    {
                        kind: "group",
                        id: "step1",
                        pluginOptions: {
                            "wizard@1": { step: "yes" },
                        },
                        nodes: [],
                    },
                ],
            });

            defineSchema(reg, {
                schemaVersion: "1.0",
                formId: "bad-form-option-typo",
                pluginOptions: {
                    "wizard@1": {
                        // @ts-expect-error typo in WizardFormOptions property
                        allowLinearJmp: true,
                    },
                },
                nodes: [],
            });
        }
    });

    it("skips hidden steps, validates current step on next(), respects allowLinearJump, and supports prev()/goTo()", async () => {
        const reg = createCoreRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(wizard);
        const engine = createCoreEngine({
            schema: makeWizardSchema({
                "wizard@1": { allowLinearJump: false },
            }),
            registry: reg,
        });
        await engine.ready;

        const w = engine.wizard();
        // step2 is hidden initially -> only step1 and step3 are visible.
        expect(w.steps.get().map((s) => s.path)).toEqual(["step1", "step3"]);
        expect(w.current.get()).toBe(0);
        expect(w.canPrev.get()).toBe(false);
        expect(w.canNext.get()).toBe(true);

        // allowLinearJump: false prevents jumping ahead to unvisited step3.
        expect(w.goTo(asDataPath("step3"))).toBe(false);
        expect(w.current.get()).toBe(0);

        // next() fails when step1.name is empty & marks step1 fields touched.
        const blocked = await w.next();
        expect(blocked.ok).toBe(false);
        expect(blocked.reason).toBe("invalid");
        expect(w.current.get()).toBe(0);
        expect(engine.field("step1.name").get().touched).toBe(true);

        // Fill step1.name and reveal step2.
        engine.field("step1.name").set("Alice");
        engine.field("step1.includeExtra").set(true);
        expect(w.steps.get().map((s) => s.path)).toEqual([
            "step1",
            "step2",
            "step3",
        ]);

        const adv1 = await w.next();
        expect(adv1.ok).toBe(true);
        expect(w.current.get()).toBe(1);
        expect(w.canPrev.get()).toBe(true);

        // step2.details is required -> blocks next().
        const blocked2 = await w.next();
        expect(blocked2.ok).toBe(false);
        expect(blocked2.reason).toBe("invalid");

        engine.field("step2.details").set("More info");
        const adv2 = await w.next();
        expect(adv2.ok).toBe(true);
        expect(w.current.get()).toBe(2);
        expect(w.canNext.get()).toBe(false);

        // Last step returns last-step.
        const atEnd = await w.next();
        expect(atEnd.ok).toBe(false);
        expect(atEnd.reason).toBe("last-step");

        expect(w.prev()).toBe(true);
        expect(w.current.get()).toBe(1);
        expect(w.goTo(asDataPath("step1"))).toBe(true);
        expect(w.current.get()).toBe(0);

        engine.dispose();
    });

    it("reveals the owning step on engine.reveal() and persists via exportState/resume", async () => {
        const reg = createRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(wizard);
        const engine = createFormEngine({
            schema: makeWizardSchema(),
            registry: reg,
        });
        await engine.ready;

        const w = engine.wizard();
        expect(w.current.get()).toBe(0);

        // reveal() on a field inside step3 switches to step3.
        await engine.reveal("step3.email");
        expect(w.steps.get()[w.current.get()]?.path).toBe("step3");

        // Export and resume into a fresh engine.
        const exported = engine.exportState();
        const engine2 = createFormEngine({
            schema: makeWizardSchema(),
            registry: reg,
            resume: exported,
        });
        await engine2.ready;
        const w2 = engine2.wizard();
        expect(w2.steps.get()[w2.current.get()]?.path).toBe("step3");
        expect(w2.steps.get().find((s) => s.path === "step3")?.visited).toBe(
            true,
        );

        engine.dispose();
        engine2.dispose();
    });

    it("reacts to context changes that toggle step visibility", async () => {
        const schema: FormSchema = {
            formId: "wizard-context-test",
            schemaVersion: "1.0.0",
            nodes: [
                {
                    kind: "group",
                    id: "step1",
                    dataScope: true,
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [{ kind: "field", id: "name", fieldType: "text" }],
                },
                {
                    kind: "group",
                    id: "step2",
                    dataScope: true,
                    pluginOptions: { "wizard@1": { step: true } },
                    conditions: {
                        visible: {
                            lang: "json-logic",
                            expr: {
                                "==": [{ var: "$context.showStep2" }, true],
                            },
                        },
                    },
                    nodes: [{ kind: "field", id: "extra", fieldType: "text" }],
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: createRegistry()
                .evaluator("json-logic", createJsonLogicEvaluator())
                .plugin(wizard),
            context: { showStep2: false },
        });
        await engine.ready;

        const w = engine.wizard();
        let notifications = 0;
        const unsub = w.steps.subscribe(() => {
            notifications++;
        });

        expect(w.steps.get().map((s) => s.path)).toEqual(["step1"]);
        // Referential stability when unchanged (required for useSyncExternalStore).
        expect(w.steps.get()).toBe(w.steps.get());
        expect(w.canNext.get()).toBe(false);

        engine.setContext({ showStep2: true });
        expect(notifications).toBeGreaterThan(0);
        expect(w.steps.get().map((s) => s.path)).toEqual(["step1", "step2"]);
        expect(w.canNext.get()).toBe(true);

        unsub();
        engine.dispose();
    });

    it("does not drop wizard notifications when a field subscriber reads wizard signals before reconcile", async () => {
        const reg = createRegistry()
            .evaluator("json-logic", createJsonLogicEvaluator())
            .plugin(wizard);
        const engine = createFormEngine({
            schema: makeWizardSchema(),
            registry: reg,
        });
        await engine.ready;

        const w = engine.wizard();
        let stepSubCalls = 0;
        let canNextSubCalls = 0;
        const unsubSteps = w.steps.subscribe(() => {
            stepSubCalls++;
        });
        const unsubCanNext = w.canNext.subscribe(() => {
            canNextSubCalls++;
        });
        const unsubField = engine.field("step1.includeExtra").subscribe(() => {
            w.steps.get();
            w.canNext.get();
        });

        engine.field("step1.includeExtra").set(true);
        expect(w.steps.get().length).toBe(3);
        expect(stepSubCalls).toBe(1);
        expect(canNextSubCalls).toBe(0);

        unsubField();
        unsubSteps();
        unsubCanNext();
        engine.dispose();
    });

    it("supports dataScope:false steps, awaits async component validators, and cancels stale next() on goTo()", async () => {
        const schema: FormSchema = {
            formId: "wizard-datascope-async-test",
            schemaVersion: "1.0.0",
            nodes: [
                {
                    kind: "group",
                    id: "step1",
                    dataScope: false,
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [
                        {
                            kind: "field",
                            id: "firstName",
                            fieldType: "text",
                            defaultValue: "",
                            conditions: { required: true },
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "step2",
                    dataScope: false,
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [
                        {
                            kind: "field",
                            id: "lastName",
                            fieldType: "text",
                            defaultValue: "",
                        },
                    ],
                },
            ],
        };

        const reg = createRegistry().plugin(wizard);
        const engine = createFormEngine({ schema, registry: reg });
        await engine.ready;
        const w = engine.wizard();

        // Blocked by required field inside dataScope:false step1.
        const blocked = await w.next();
        expect(blocked.ok).toBe(false);
        expect(w.current.get()).toBe(0);

        // Reveal switches to step2 for a field owned by dataScope:false step2.
        await engine.reveal("lastName");
        expect(w.current.get()).toBe(1);
        w.goTo(0);

        // Register an async component validator on firstName and cancel next() mid-flight with goTo().
        engine.field("firstName").set("Ada");
        let resolveComp!: (res: []) => void;
        const unregister = engine
            .field("firstName")
            .onValidate("async-comp", (ctx) => {
                expect(ctx.trigger).toBe("next");
                return new Promise((resolve) => {
                    resolveComp = resolve;
                });
            });

        const pendingNext = w.next();
        await Promise.resolve();
        await Promise.resolve();
        w.goTo(1);
        resolveComp([]);
        const nextRes = await pendingNext;
        expect(nextRes.ok).toBe(false);
        expect(w.current.get()).toBe(1);

        // Three consecutive mid-flight value changes exhaust validation retries
        // and refuse to advance with an unvalidated value.
        w.goTo(0);
        let passCount = 0;
        let notifyPassStarted: (() => void) | null = null;
        const waitForNextPass = (): Promise<void> =>
            new Promise((resolve) => {
                notifyPassStarted = resolve;
            });
        const unregChurn = engine
            .field("firstName")
            .onValidate("churn-comp", () => {
                passCount += 1;
                const p = new Promise<[]>((resolve) => {
                    resolveComp = resolve;
                });
                notifyPassStarted?.();
                notifyPassStarted = null;
                return p;
            });
        unregister();
        let nextPassReady = waitForNextPass();
        const churnNext = w.next();
        for (let i = 1; i <= 3; i++) {
            await nextPassReady;
            engine.field("firstName").set(`Ada-${i}`);
            if (i < 3) {
                nextPassReady = waitForNextPass();
            }
            resolveComp([]);
        }
        const churnRes = await churnNext;
        expect(passCount).toBe(3);
        expect(churnRes.ok).toBe(false);
        expect(churnRes.reason).toBe("pending");
        expect(w.current.get()).toBe(0);

        // Disposal while next() is awaiting an unresolved async component validator
        // aborts the validator signal and settles next() without manual resolution.
        unregChurn();
        let capturedSignal: { readonly aborted: boolean } | undefined;
        let validatorStarted!: () => void;
        const validatorStartedPromise = new Promise<void>((resolve) => {
            validatorStarted = resolve;
        });
        const unregNever = engine
            .field("firstName")
            .onValidate("never-resolves", (ctx) => {
                capturedSignal = ctx.signal;
                validatorStarted();
                return new Promise(() => {});
            });
        const pendingBeforeDispose = w.next();
        await validatorStartedPromise;
        expect(capturedSignal?.aborted).toBe(false);
        engine.dispose();
        expect(capturedSignal?.aborted).toBe(true);
        const disposedRes = await pendingBeforeDispose;
        expect(disposedRes.ok).toBe(false);
        expect(w.current.get()).toBe(0);

        unregNever();
    });
});
