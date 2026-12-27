import { createFormEngine, type FormEngine } from "@formgraph/engine";
import {
    defineRenderers,
    FormProvider,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    ScopeProvider,
    useField,
    useForm,
    useRegisterElement,
    useTracked,
    useWizard,
    type FieldRendererProps,
    type RendererRegistry,
} from "@formgraph/react";
import type { FormSchema } from "@formgraph/schema";
import {
    runAdapterConformance,
    type AdapterRenderedElement,
    type AdapterRendererEntry,
    type MountedAdapter,
} from "@formgraph/testing/adapter";
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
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

function buildConformanceRegistry(
    specs: readonly AdapterRendererEntry[],
    elementsByPath: Map<string, AdapterRenderedElement>,
): RendererRegistry {
    const registry = defineRenderers({});

    for (const spec of specs) {
        const Comp = ({ controller }: FieldRendererProps) => {
            const { state, ids } = useField(controller);
            const instanceStateRef = useRef<Record<string, unknown>>({});
            const registerRef = useRegisterElement(controller);

            spec.render({
                controller,
                state,
                instanceState: instanceStateRef.current,
            });

            useEffect(() => {
                const path = state.path;
                const entry: AdapterRenderedElement = {
                    path,
                    testId: state.testId,
                    ids,
                    focus() {
                        void controller.focus();
                    },
                };
                elementsByPath.set(path, entry);
                return () => {
                    if (elementsByPath.get(path) === entry) {
                        elementsByPath.delete(path);
                    }
                };
            }, [controller, ids, state.path, state.testId]);

            const displayVal =
                typeof state.value === "string" ||
                typeof state.value === "number" ||
                typeof state.value === "boolean"
                    ? String(state.value)
                    : "";

            return (
                <div
                    id={ids.input}
                    ref={registerRef}
                    tabIndex={0}
                    data-path={state.path}
                    data-testid={state.testId || undefined}
                >
                    {displayVal}
                </div>
            );
        };

        if (spec.fallback) {
            registry.register(Comp, rankWith(0, isKind("field")), {
                isFallback: true,
            });
        } else if (spec.fieldType && spec.widget) {
            const ft = spec.fieldType;
            const w = spec.widget;
            registry.register(
                Comp,
                rankWith(
                    10,
                    (n, ctx) =>
                        isFieldType(ft)(n, ctx) && hasVariant(w)(n, ctx),
                ),
            );
        } else if (spec.fieldType) {
            const ft = spec.fieldType;
            registry.register(Comp, rankWith(5, isFieldType(ft)));
        }
    }

    return registry;
}

function mountConformance(
    engine: FormEngine,
    specs: readonly AdapterRendererEntry[],
    opts?: { readonly onWarning?: (code: string, path: string) => void },
): MountedAdapter {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    const elementsByPath = new Map<string, AdapterRenderedElement>();
    const registry = buildConformanceRegistry(specs, elementsByPath);

    // Extra sidecar roots for mountSelector / mountEffect probes.
    const extraCleanups = new Set<() => void>();

    flushAct(() => {
        root.render(
            <FormProvider engine={engine}>
                <FormRenderer
                    renderers={registry}
                    onWarning={opts?.onWarning}
                />
            </FormProvider>,
        );
    });

    return {
        unmount() {
            for (const stop of extraCleanups) {
                stop();
            }
            extraCleanups.clear();
            flushAct(() => {
                root.unmount();
            });
            container.remove();
            elementsByPath.clear();
        },
        async flush() {
            await act(async () => {
                await Promise.resolve();
            });
        },
        getElement(path: string): AdapterRenderedElement | null {
            const direct = elementsByPath.get(path);
            if (direct) return direct;
            // Fallback DOM lookup for BuiltInFallback elements (e.g. unknownWidget).
            const domEl = container.querySelector<HTMLElement>(
                `[data-formgraph-fallback]`,
            );
            if (domEl && path === "unknownWidget") {
                const testId = domEl.dataset.testid;
                return testId !== undefined
                    ? {
                          path,
                          testId,
                          focus() {
                              domEl.focus();
                          },
                      }
                    : {
                          path,
                          focus() {
                              domEl.focus();
                          },
                      };
            }
            return null;
        },
        getMarkup(): string {
            return container.innerHTML;
        },
        mountSelector<T>(select: () => T, onRender: (value: T) => void) {
            const host = document.createElement("div");
            document.body.appendChild(host);
            const subRoot = createRoot(host);
            const Probe = () => {
                const value = useForm(() => select());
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
            let stopped = false;
            const stop = () => {
                if (stopped) return;
                stopped = true;
                extraCleanups.delete(stop);
                flushAct(() => {
                    subRoot.unmount();
                });
                host.remove();
            };
            extraCleanups.add(stop);
            return stop;
        },
        mountEffect(effect: () => void) {
            const host = document.createElement("div");
            document.body.appendChild(host);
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
            let stopped = false;
            const stop = () => {
                if (stopped) return;
                stopped = true;
                extraCleanups.delete(stop);
                flushAct(() => {
                    subRoot.unmount();
                });
                host.remove();
            };
            extraCleanups.add(stop);
            return stop;
        },
    };
}

describe("@formgraph/react browser conformance & reference renderers", () => {
    test("passes all 12 @formgraph/testing/adapter conformance checks", async () => {
        const report = await runAdapterConformance({
            name: "react",
            createEngine: createReactFormEngine,
            mount: mountConformance,
            renderServer(engine, specs) {
                const registry = buildConformanceRegistry(specs, new Map());
                return renderToStaticMarkup(
                    <FormProvider engine={engine}>
                        <FormRenderer renderers={registry} />
                    </FormProvider>,
                );
            },
            throwOnFailure: false,
        });

        const failures = report.checks.filter((c) => !c.passed);
        expect(failures).toEqual([]);
        expect(report.passed).toBe(true);
        expect(report.checks).toHaveLength(12);
    });

    test("reference renderers support text, number inputError, choice, boolean, and array row moves", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "ref-renderers",
            structure: [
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
                        children: [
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

    test("useWizard drives multi-step navigation", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "wizard-test",
            structure: [
                {
                    kind: "group",
                    id: "step1",
                    step: true,
                    label: "Step 1",
                    children: [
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
                    step: true,
                    label: "Step 2",
                    children: [
                        {
                            kind: "field",
                            id: "email",
                            fieldType: "text",
                        },
                    ],
                },
            ],
        };

        const engine = createFormEngine({ schema });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);

        let wizApi: ReturnType<typeof useWizard> | null = null;
        const WizardProbe = () => {
            wizApi = useWizard();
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

    test("scoped relative useField('./name') resolves correctly and W_NO_RENDERER deduplicates across re-renders", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "scope-and-warn",
            structure: [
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
                        children: [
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
            const { state } = useField<string>("./name");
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
            structure: [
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
                    children: [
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
});
