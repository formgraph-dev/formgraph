import {
    createFormEngine,
    createRegistry,
    type FieldController,
} from "@formgraph/engine";
import { wizard } from "@formgraph/plugins/wizard";
import {
    defineRenderers,
    FormProvider,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    ScopeProvider,
    useFormField,
    useFormState,
    useRegisterElement,
    useTracked,
    useFormWizard,
    type FieldRendererProps,
} from "@formgraph/react";
import type { FormSchema } from "@formgraph/schema";
import {
    createAdapterConformanceHarness,
    createBindingCoreRegistrar,
    runAdapterConformance,
} from "@formgraph/testing/adapter";
import { act, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { FormRenderer } from "./FormRenderer.js";
import { createReactWebFormEngine as createReactFormEngine } from "./platform.js";
import {
    BooleanFieldRenderer,
    ChoiceFieldRenderer,
    DateFieldRenderer,
    GroupRenderer,
    NumberFieldRenderer,
    referenceRenderers,
    TextFieldRenderer,
} from "./renderers/reference.js";

// Enable React act() environment in browser component tests.
(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function flushAct(fn: () => void): void {
    act(fn);
}

const reactConformanceHarness = createAdapterConformanceHarness({
    name: "react",
    createEngine: createReactFormEngine,
    async flush() {
        await act(async () => {
            await Promise.resolve();
        });
    },
    createRegistry: () => defineRenderers({}),
    registerRenderer: createBindingCoreRegistrar({
        rankWith,
        isKind,
        isFieldType,
        hasVariant,
    }),
    createRenderer(spec, helpers) {
        return ({ controller }: FieldRendererProps) => {
            const { state, ids } = useFormField(controller);
            const instanceStateRef = useRef<Record<string, unknown>>({});
            const registerRef = useRegisterElement(controller);

            spec.render({
                controller,
                state,
                instanceState: instanceStateRef.current,
            });

            useEffect(
                () =>
                    helpers.trackElement({
                        path: state.path,
                        testId: state.testId,
                        ids,
                        focus() {
                            void controller.focus();
                        },
                    }),
                [controller, ids, state.path, state.testId],
            );

            return (
                <div
                    id={ids.input}
                    ref={registerRef}
                    tabIndex={0}
                    data-path={state.path}
                    data-testid={state.testId || undefined}
                >
                    {helpers.formatDisplayValue(state.value)}
                </div>
            );
        };
    },
    mountForm(container, { engine, registry, onWarning }) {
        const root = createRoot(container);
        flushAct(() => {
            root.render(
                <FormProvider engine={engine}>
                    <FormRenderer renderers={registry} onWarning={onWarning} />
                </FormProvider>,
            );
        });
        return () => {
            flushAct(() => {
                root.unmount();
            });
        };
    },
    mountSelector(host, { engine, select, onRender }) {
        const subRoot = createRoot(host);
        const Probe = () => {
            const value = useFormState(() => select());
            onRender(value);
            return null;
        };
        flushAct(() => {
            subRoot.render(
                <FormProvider engine={engine}>
                    <Probe />
                </FormProvider>,
            );
        });
        return () => {
            flushAct(() => {
                subRoot.unmount();
            });
        };
    },
    mountEffect(host, { engine, effect }) {
        const subRoot = createRoot(host);
        const Probe = () => {
            useTracked(
                () => {
                    effect();
                    return 0;
                },
                () => false,
            );
            return null;
        };
        flushAct(() => {
            subRoot.render(
                <FormProvider engine={engine}>
                    <Probe />
                </FormProvider>,
            );
        });
        return () => {
            flushAct(() => {
                subRoot.unmount();
            });
        };
    },
    renderServer(engine, registry) {
        return renderToStaticMarkup(
            <FormProvider engine={engine}>
                <FormRenderer renderers={registry} />
            </FormProvider>,
        );
    },
    throwOnFailure: false,
});

describe("@formgraph/react browser conformance & reference renderers", () => {
    test("passes all 12 @formgraph/testing/adapter conformance checks", async () => {
        const report = await runAdapterConformance(reactConformanceHarness);

        const failures = report.checks.filter((c) => !c.passed);
        expect(failures).toEqual([]);
        expect(report.passed).toBe(true);
        expect(report.checks).toHaveLength(12);
    });

    test("reference renderers support text, number inputError, choice, boolean, and array row moves", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "ref-renderers",
            nodes: [
                {
                    kind: "field",
                    id: "title",
                    fieldType: "text",
                    label: "Title",
                    validations: [{ type: "required" }],
                },
                {
                    kind: "field",
                    id: "qty",
                    fieldType: "number",
                    label: "Quantity",
                    ui: { variant: "x-integer" },
                },
                {
                    kind: "field",
                    id: "agree",
                    fieldType: "boolean",
                    label: "Agree",
                },
                {
                    kind: "field",
                    id: "plan",
                    fieldType: "choice",
                    label: "Plan",
                    options: {
                        source: "static",
                        items: [
                            { value: "free", label: "Free" },
                            { value: "pro", label: "Pro" },
                        ],
                    },
                },
                {
                    kind: "array",
                    id: "items",
                    label: "Items",
                    item: {
                        kind: "group",
                        id: "item",
                        nodes: [
                            {
                                kind: "field",
                                id: "name",
                                fieldType: "text",
                                label: "Item Name",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createReactFormEngine({
            schema,
            testIds: { prefix: "f" },
        });
        engine.array("items").append({ name: "First" });
        engine.array("items").append({ name: "Second" });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        try {
            flushAct(() => {
                root.render(
                    <FormProvider engine={engine}>
                        <FormRenderer renderers={referenceRenderers} />
                    </FormProvider>,
                );
            });

            // Text input has accessible label, testId, and aria-invalid after validate
            const titleInput = container.querySelector<HTMLInputElement>(
                '[data-testid="f:title"]',
            );
            expect(titleInput).not.toBeNull();
            const titleLabel = container.querySelector(
                `label[for="${titleInput!.id}"]`,
            );
            expect(titleLabel?.textContent).toBe("Title");

            flushAct(() => {
                engine.validate();
            });
            expect(titleInput?.getAttribute("aria-invalid")).toBe("true");

            // Number input keeps raw invalid text locally and blocks submit via setInputError
            const qtyInput = container.querySelector<HTMLInputElement>(
                '[data-testid="f:qty"]',
            )!;
            expect(qtyInput).not.toBeNull();

            const setInputVal = (input: HTMLInputElement, next: string) => {
                const desc = Object.getOwnPropertyDescriptor(
                    HTMLInputElement.prototype,
                    "value",
                );
                const setter: unknown = desc ? Reflect.get(desc, "set") : null;
                if (typeof setter === "function") {
                    Reflect.apply(setter, input, [next]);
                }
                input.dispatchEvent(new Event("input", { bubbles: true }));
            };

            flushAct(() => {
                setInputVal(qtyInput, "12.5");
            });
            expect(engine.field("qty").get().errors.length).toBeGreaterThan(0);

            // Blurring while inputError is active must preserve the invalid raw text.
            flushAct(() => {
                qtyInput.dispatchEvent(
                    new FocusEvent("focusout", { bubbles: true }),
                );
            });
            expect(qtyInput.value).toBe("12.5");
            expect(engine.field("qty").get().errors.length).toBeGreaterThan(0);

            flushAct(() => {
                setInputVal(qtyInput, "42");
            });
            expect(engine.field("qty").get().value).toBe(42);
            expect(engine.field("qty").get().errors).toHaveLength(0);

            // Array row move updates testIds
            const before0 = container.querySelector<HTMLInputElement>(
                '[data-testid="f:items.0.name"]',
            );
            expect(before0?.value).toBe("First");

            flushAct(() => {
                engine.array("items").move(1, 0);
            });
            const after0 = container.querySelector<HTMLInputElement>(
                '[data-testid="f:items.0.name"]',
            );
            expect(after0?.value).toBe("Second");
        } finally {
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            engine.dispose();
        }
    });

    test("useFormWizard drives multi-step navigation", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "wizard-test",
            nodes: [
                {
                    kind: "group",
                    id: "step1",
                    pluginOptions: { "wizard@1": { step: true } },
                    label: "Step 1",
                    nodes: [
                        {
                            kind: "field",
                            id: "name",
                            fieldType: "text",
                            validations: [{ type: "required" }],
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "step2",
                    pluginOptions: { "wizard@1": { step: true } },
                    label: "Step 2",
                    nodes: [
                        {
                            kind: "field",
                            id: "email",
                            fieldType: "text",
                        },
                    ],
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: createRegistry().plugin(wizard),
        });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        let wizApi: ReturnType<typeof useFormWizard> | null = null;
        const WizardProbe = () => {
            wizApi = useFormWizard();
            return (
                <div data-step={wizApi.current}>
                    {wizApi.steps[wizApi.current]?.label}
                </div>
            );
        };

        try {
            flushAct(() => {
                root.render(
                    <FormProvider engine={engine}>
                        <WizardProbe />
                    </FormProvider>,
                );
            });

            expect(container.textContent).toBe("Step 1");

            // Blocked on required field in step1
            await act(async () => {
                const res = await wizApi!.next();
                expect(res.ok).toBe(false);
            });
            expect(container.textContent).toBe("Step 1");

            // Fill required field and advance
            await act(async () => {
                engine.field("name").set("Ada");
                const res = await wizApi!.next();
                expect(res.ok).toBe(true);
            });
            expect(container.textContent).toBe("Step 2");

            flushAct(() => {
                wizApi!.prev();
            });
            expect(container.textContent).toBe("Step 1");
        } finally {
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            engine.dispose();
        }
    });

    test("scoped relative useFormField('./name') resolves correctly and W_NO_RENDERER deduplicates across re-renders", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "scope-and-warn",
            nodes: [
                {
                    kind: "field",
                    id: "mystery",
                    fieldType: "x-dedup-test",
                    label: "Mystery",
                },
                {
                    kind: "array",
                    id: "items",
                    label: "Items",
                    item: {
                        kind: "group",
                        id: "item",
                        nodes: [
                            {
                                kind: "field",
                                id: "name",
                                fieldType: "text",
                                label: "Name",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createReactFormEngine({ schema });
        engine.array("items").append({ name: "RowA" });

        const warnings: string[] = [];
        const ScopedProbe = () => {
            const { state } = useFormField<string>("./name");
            return <span data-scoped>{state.value ?? ""}</span>;
        };

        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        try {
            flushAct(() => {
                root.render(
                    <FormProvider engine={engine}>
                        <FormRenderer
                            renderers={referenceRenderers}
                            onWarning={(code, path) =>
                                warnings.push(`${code}:${path}`)
                            }
                        />
                        <ScopeProvider path="items[0]">
                            <ScopedProbe />
                        </ScopeProvider>
                    </FormProvider>,
                );
            });

            expect(container.querySelector("[data-scoped]")?.textContent).toBe(
                "RowA",
            );
            expect(warnings).toEqual(["W_NO_RENDERER:mystery"]);

            // Re-render fallback field by updating its value — W_NO_RENDERER must not fire again.
            flushAct(() => {
                engine.field("mystery").set("changed");
                engine.field("items[0].name").set("RowB");
            });

            expect(container.querySelector("[data-scoped]")?.textContent).toBe(
                "RowB",
            );
            expect(warnings).toEqual(["W_NO_RENDERER:mystery"]);
        } finally {
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            engine.dispose();
        }
    });

    test("regression suite: useTracked, NumberField -0/reset, readOnly, select tokens, date-time, localized legends, group-derived dynamic-group", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "regression-suite",
            nodes: [
                {
                    kind: "field",
                    id: "alpha",
                    fieldType: "text",
                    label: "Alpha",
                },
                {
                    kind: "field",
                    id: "beta",
                    fieldType: "text",
                    label: "Beta",
                },
                {
                    kind: "field",
                    id: "amount",
                    fieldType: "number",
                    label: "Amount",
                },
                {
                    kind: "field",
                    id: "roCheck",
                    fieldType: "boolean",
                    label: "RO Check",
                    conditions: { readOnly: true },
                },
                {
                    kind: "field",
                    id: "roChoice",
                    fieldType: "choice",
                    label: "RO Choice",
                    conditions: { readOnly: true },
                    options: {
                        source: "static",
                        items: [
                            { value: "a", label: "A" },
                            { value: "b", label: "B" },
                        ],
                    },
                },
                {
                    kind: "field",
                    id: "mixedSelect",
                    fieldType: "choice",
                    label: "Mixed",
                    options: {
                        source: "static",
                        items: [
                            { value: "", label: "Empty String" },
                            { value: 1, label: "Number One" },
                            { value: "1", label: "String One" },
                        ],
                    },
                },
                {
                    kind: "field",
                    id: "meeting",
                    fieldType: "date-time",
                    granularity: "date-time",
                    label: "Meeting",
                },
                {
                    kind: "field",
                    id: "alarm",
                    fieldType: "date-time",
                    granularity: "time",
                    label: "Alarm",
                },
                {
                    kind: "field",
                    id: "birthday",
                    fieldType: "date-time",
                    granularity: "date",
                    label: "Birthday",
                },
                {
                    kind: "group",
                    id: "locGroup",
                    label: { key: "grp.title", default: "Localized Group" },
                    nodes: [
                        {
                            kind: "field",
                            id: "inner",
                            fieldType: "text",
                            label: "Inner",
                        },
                    ],
                },
                {
                    kind: "dynamic-group",
                    id: "dyn",
                    dataScope: true,
                    schemaSourceId: "dynSrc",
                    discriminator: "/alpha",
                },
            ],
        };

        const engine = createReactFormEngine({
            schema,
            values: {
                alpha: "v1",
                beta: "b1",
                roCheck: false,
                roChoice: "a",
            },
            registry: {
                schemaSources: new Map([
                    [
                        "dynSrc",
                        async () => [
                            {
                                kind: "field" as const,
                                id: "d1",
                                fieldType: "text",
                                label: "Dyn Field",
                            },
                        ],
                    ],
                ]),
            },
            testIds: { prefix: "r" },
        });
        await engine.ready;

        // Registry with only group.default (no dynamic-group entry) verifies
        // DynamicGroupNodeView passes ScopeController to group-derived renderers.
        const groupFallbackRegistry = defineRenderers({
            field: {
                text: TextFieldRenderer,
                number: NumberFieldRenderer,
                boolean: BooleanFieldRenderer,
                choice: ChoiceFieldRenderer,
                "date-time": DateFieldRenderer,
            },
            group: {
                default: GroupRenderer,
            },
        });

        let trackedRenders = 0;
        const TrackedProbe = () => {
            trackedRenders++;
            const val = useTracked(
                () => engine.field("alpha").get().value as string,
            );
            return <span data-tracked>{val}</span>;
        };

        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        try {
            flushAct(() => {
                root.render(
                    <FormProvider engine={engine}>
                        <TrackedProbe />
                        <FormRenderer renderers={groupFallbackRegistry} />
                    </FormProvider>,
                );
            });

            // 1. useTracked observes engine.field().get() and ignores unrelated fields
            const rendersBefore = trackedRenders;
            expect(container.querySelector("[data-tracked]")?.textContent).toBe(
                "v1",
            );
            flushAct(() => {
                engine.field("beta").set("b2");
            });
            expect(trackedRenders).toBe(rendersBefore);
            flushAct(() => {
                engine.field("alpha").set("v2");
            });
            expect(container.querySelector("[data-tracked]")?.textContent).toBe(
                "v2",
            );
            expect(trackedRenders).toBeGreaterThan(rendersBefore);

            // 2. NumberFieldRenderer preserves "-0" on own write & re-syncs on reset()
            const amountInput = container.querySelector<HTMLInputElement>(
                '[data-testid="r:amount"]',
            )!;
            const setInputVal = (el: HTMLInputElement, next: string) => {
                Object.getOwnPropertyDescriptor(
                    HTMLInputElement.prototype,
                    "value",
                )?.set?.call(el, next);
                el.dispatchEvent(new Event("input", { bubbles: true }));
            };
            flushAct(() => {
                setInputVal(amountInput, "-0");
            });
            expect(amountInput.value).toBe("-0");
            expect(Object.is(engine.field("amount").get().value, -0)).toBe(
                true,
            );

            // Invalid text stays on blur, then clears when engine.reset() clears inputError
            flushAct(() => {
                setInputVal(amountInput, "bad");
            });
            expect(amountInput.value).toBe("bad");
            flushAct(() => {
                engine.reset({
                    alpha: "v2",
                    amount: -0,
                    roCheck: false,
                    roChoice: "a",
                });
            });
            expect(amountInput.value).toBe("0");

            // 3. Read-only checkbox and select reject edits
            const roCheck = container.querySelector<HTMLInputElement>(
                '[data-testid="r:roCheck"]',
            )!;
            expect(roCheck.getAttribute("aria-readonly")).toBe("true");
            flushAct(() => {
                roCheck.click();
            });
            expect(engine.field("roCheck").get().value).toBe(false);

            const roChoice = container.querySelector<HTMLSelectElement>(
                '[data-testid="r:roChoice"]',
            )!;
            expect(roChoice.getAttribute("aria-readonly")).toBe("true");
            const setSelectVal = (el: HTMLSelectElement, next: string) => {
                Object.getOwnPropertyDescriptor(
                    HTMLSelectElement.prototype,
                    "value",
                )?.set?.call(el, next);
                el.dispatchEvent(new Event("change", { bubbles: true }));
            };
            flushAct(() => {
                setSelectVal(roChoice, "1");
            });
            expect(engine.field("roChoice").get().value).toBe("a");

            // 4. Select disambiguates "", 1 (number), and "1" (string)
            const mixedSelect = container.querySelector<HTMLSelectElement>(
                '[data-testid="r:mixedSelect"]',
            )!;
            flushAct(() => {
                setSelectVal(mixedSelect, "0");
            });
            expect(engine.field("mixedSelect").get().value).toBe("");
            flushAct(() => {
                setSelectVal(mixedSelect, "1");
            });
            expect(engine.field("mixedSelect").get().value).toBe(1);
            flushAct(() => {
                setSelectVal(mixedSelect, "2");
            });
            expect(engine.field("mixedSelect").get().value).toBe("1");

            // 5. Date-time granularities map to datetime-local, time, and date inputs
            const meetingInput = container.querySelector<HTMLInputElement>(
                '[data-testid="r:meeting"]',
            )!;
            expect(meetingInput.type).toBe("datetime-local");
            const alarmInput = container.querySelector<HTMLInputElement>(
                '[data-testid="r:alarm"]',
            )!;
            expect(alarmInput.type).toBe("time");
            const birthdayInput = container.querySelector<HTMLInputElement>(
                '[data-testid="r:birthday"]',
            )!;
            expect(birthdayInput.type).toBe("date");

            // 6. Localized group legend resolved via engine.resolveText
            const legends = Array.from(
                container.querySelectorAll("legend"),
            ).map((el) => el.textContent);
            expect(legends).toContain("Localized Group");

            // 7. Group-derived dynamic-group rendered with ScopeController & child field
            expect(
                container.querySelector('[data-testid="r:dyn.d1"]'),
            ).not.toBeNull();
        } finally {
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            engine.dispose();
        }
    });

    test("FormRenderer preserves mounted DOM nodes for unchanged fields across engine rebuild", () => {
        const schemaA: FormSchema = {
            schemaVersion: "1.0",
            formId: "swap-preserve",
            nodes: [
                {
                    kind: "field",
                    id: "title",
                    fieldType: "text",
                    label: "Title A",
                },
                {
                    kind: "field",
                    id: "note",
                    fieldType: "text",
                    label: "Note",
                },
            ],
        };
        const schemaB: FormSchema = {
            schemaVersion: "1.0",
            formId: "swap-preserve",
            nodes: [
                {
                    kind: "field",
                    id: "title",
                    fieldType: "text",
                    label: "Title B",
                },
                {
                    kind: "field",
                    id: "note",
                    fieldType: "text",
                    label: "Note",
                },
                {
                    kind: "field",
                    id: "extra",
                    fieldType: "text",
                    label: "Extra",
                },
            ],
        };

        const engineA = createReactFormEngine({
            schema: schemaA,
            values: { title: "Hello" },
            testIds: { prefix: "sp" },
        });
        const engineB = createReactFormEngine({
            schema: schemaB,
            values: { title: "Hello" },
            testIds: { prefix: "sp" },
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        try {
            flushAct(() => {
                root.render(
                    <FormProvider engine={engineA}>
                        <FormRenderer renderers={referenceRenderers} />
                    </FormProvider>,
                );
            });

            const titleBefore = container.querySelector<HTMLInputElement>(
                '[data-testid="sp:title"]',
            );
            const noteBefore = container.querySelector<HTMLInputElement>(
                '[data-testid="sp:note"]',
            );
            expect(titleBefore).not.toBeNull();
            expect(noteBefore).not.toBeNull();

            flushAct(() => {
                root.render(
                    <FormProvider engine={engineB}>
                        <FormRenderer renderers={referenceRenderers} />
                    </FormProvider>,
                );
            });

            const titleAfter = container.querySelector<HTMLInputElement>(
                '[data-testid="sp:title"]',
            );
            const noteAfter = container.querySelector<HTMLInputElement>(
                '[data-testid="sp:note"]',
            );
            const extraAfter = container.querySelector<HTMLInputElement>(
                '[data-testid="sp:extra"]',
            );
            expect(titleAfter).toBe(titleBefore);
            expect(noteAfter).toBe(noteBefore);
            expect(extraAfter).not.toBeNull();
            expect(
                container.querySelector(`label[for="${titleAfter!.id}"]`)
                    ?.textContent,
            ).toBe("Title B");
        } finally {
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            engineA.dispose();
            engineB.dispose();
        }
    });

    test("FormRenderer handles fieldType changes, kind changes, group child mutations, and disjoint schema swaps across engine rebuilds", () => {
        const schema1: FormSchema = {
            schemaVersion: "1.0",
            formId: "react-swap-regressions",
            nodes: [
                {
                    kind: "field",
                    id: "morph",
                    fieldType: "text",
                    label: "Morph Text",
                },
                {
                    kind: "group",
                    id: "sec",
                    label: "Section",
                    dataScope: false,
                    nodes: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            label: "A",
                        },
                        {
                            kind: "field",
                            id: "b",
                            fieldType: "text",
                            label: "B",
                        },
                    ],
                },
            ],
        };
        const schema2: FormSchema = {
            schemaVersion: "1.0",
            formId: "react-swap-regressions",
            nodes: [
                {
                    kind: "field",
                    id: "morph",
                    fieldType: "choice",
                    label: "Morph Choice",
                    options: {
                        source: "static",
                        items: [
                            { value: "x", label: "Option X" },
                            { value: "y", label: "Option Y" },
                        ],
                    },
                },
                {
                    kind: "group",
                    id: "sec",
                    label: "Section",
                    dataScope: false,
                    nodes: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            label: "A Updated",
                        },
                        {
                            kind: "field",
                            id: "c",
                            fieldType: "text",
                            label: "C",
                        },
                    ],
                },
            ],
        };
        const schema3: FormSchema = {
            schemaVersion: "1.0",
            formId: "react-swap-regressions",
            nodes: [
                {
                    kind: "content",
                    id: "morph",
                    label: "Morph Banner",
                    description: "Now a callout",
                },
                {
                    kind: "group",
                    id: "sec",
                    label: "Scoped Section",
                    dataScope: true,
                    nodes: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            label: "Scoped A",
                        },
                    ],
                },
            ],
        };
        const schema4: FormSchema = {
            schemaVersion: "1.0",
            formId: "react-swap-disjoint",
            nodes: [
                {
                    kind: "field",
                    id: "other",
                    fieldType: "boolean",
                    label: "Other Flag",
                },
            ],
        };

        const e1 = createReactFormEngine({
            schema: schema1,
            values: { morph: "hi", a: "keep-me", b: "bye" },
            testIds: { prefix: "sr" },
        });
        const e2 = createReactFormEngine({
            schema: schema2,
            values: { morph: "y", a: "still-here", c: "added" },
            testIds: { prefix: "sr" },
        });
        const e3 = createReactFormEngine({
            schema: schema3,
            values: { sec: { a: "scoped-val" } },
            testIds: { prefix: "sr" },
        });
        const e4 = createReactFormEngine({
            schema: schema4,
            values: { other: true },
            testIds: { prefix: "sr" },
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        try {
            flushAct(() => {
                root.render(
                    <FormProvider engine={e1}>
                        <FormRenderer renderers={referenceRenderers} />
                    </FormProvider>,
                );
            });

            const aBefore = container.querySelector<HTMLInputElement>(
                '[data-testid="sr:a"]',
            );
            expect(aBefore?.value).toBe("keep-me");
            expect(
                container.querySelector('[data-testid="sr:morph"]')?.tagName,
            ).toBe("INPUT");

            flushAct(() => {
                root.render(
                    <FormProvider engine={e2}>
                        <FormRenderer renderers={referenceRenderers} />
                    </FormProvider>,
                );
            });
            expect(
                container.querySelector('[data-testid="sr:morph"]')?.tagName,
            ).toBe("SELECT");
            const aAfter2 = container.querySelector<HTMLInputElement>(
                '[data-testid="sr:a"]',
            );
            expect(aAfter2).toBe(aBefore);
            expect(aAfter2?.value).toBe("still-here");
            expect(container.querySelector('[data-testid="sr:b"]')).toBeNull();
            expect(
                container.querySelector<HTMLInputElement>(
                    '[data-testid="sr:c"]',
                )?.value,
            ).toBe("added");

            flushAct(() => {
                root.render(
                    <FormProvider engine={e3}>
                        <FormRenderer renderers={referenceRenderers} />
                    </FormProvider>,
                );
            });
            expect(container.textContent).toContain("Morph Banner");
            expect(container.textContent).toContain("Now a callout");
            expect(
                container.querySelector<HTMLInputElement>(
                    '[data-testid="sr:sec.a"]',
                )?.value,
            ).toBe("scoped-val");

            flushAct(() => {
                root.render(
                    <FormProvider engine={e4}>
                        <FormRenderer renderers={referenceRenderers} />
                    </FormProvider>,
                );
            });
            expect(
                container.querySelector('[data-testid="sr:sec.a"]'),
            ).toBeNull();
            const otherCheckbox = container.querySelector<HTMLInputElement>(
                '[data-testid="sr:other"]',
            );
            expect(otherCheckbox?.type).toBe("checkbox");
            expect(otherCheckbox?.checked).toBe(true);
        } finally {
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            e1.dispose();
            e2.dispose();
            e3.dispose();
            e4.dispose();
        }
    });

    test("useFormField updates when switching between tuple paths that share null-byte-joined segments", () => {
        type NestedValue = {
            "a\0b": number;
            a: { b: number };
        };

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "react-tuple-selector-collision",
            nodes: [
                {
                    kind: "field",
                    id: "payload",
                    fieldType: "text",
                    label: "Payload",
                },
            ],
        };

        const engine = createReactFormEngine({
            schema,
            values: { payload: { "a\0b": 1, a: { b: 2 } } },
        });
        const controller = engine.field(
            "payload",
        ) as unknown as FieldController<NestedValue>;

        function Probe({
            path,
        }: {
            path: readonly ["value", "a\0b"] | readonly ["value", "a", "b"];
        }) {
            const { state } = useFormField(
                controller,
                path as readonly ["value", "a\0b"],
            );
            return <span data-testid="probe">{String(state)}</span>;
        }

        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        try {
            flushAct(() => {
                root.render(
                    <FormProvider engine={engine}>
                        <Probe path={["value", "a\0b"]} />
                    </FormProvider>,
                );
            });
            expect(
                container.querySelector('[data-testid="probe"]')?.textContent,
            ).toBe("1");

            flushAct(() => {
                root.render(
                    <FormProvider engine={engine}>
                        <Probe path={["value", "a", "b"]} />
                    </FormProvider>,
                );
            });
            expect(
                container.querySelector('[data-testid="probe"]')?.textContent,
            ).toBe("2");
        } finally {
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            engine.dispose();
        }
    });
});
