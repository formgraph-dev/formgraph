import { createFormEngine, type FormEngine } from "@formgraph/engine";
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

import { FormProvider, ScopeProvider } from "./context.js";
import { FormRenderer } from "./FormRenderer.js";
import {
    useField,
    useForm,
    useRegisterElement,
    useTracked,
    useWizard,
} from "./hooks.js";
import { createReactFormEngine } from "./platform.js";
import {
    defineRenderers,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    type FieldRendererProps,
    type RendererRegistry,
} from "./registry.js";
import { referenceRenderers } from "./renderers/reference.js";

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
                qtyInput.dispatchEvent(new FocusEvent("blur"));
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
});
