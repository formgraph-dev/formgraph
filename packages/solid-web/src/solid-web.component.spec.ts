import type { FormSchema } from "@formgraph/schema";
import {
    createAdapterConformanceHarness,
    createBindingCoreRegistrar,
    runAdapterConformance,
} from "@formgraph/testing/adapter";
import { render } from "@solidjs/web";
import {
    createComponent,
    createEffect,
    createSignal,
    flush,
    onCleanup,
} from "solid-js";
import { describe, expect, test } from "vitest";

import {
    createSolidWebFormEngine,
    defineRenderers,
    FormProvider,
    FormRenderer,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    useField,
    useForm,
    useRegisterElement,
    useTracked,
    type FieldRendererProps,
} from "./index.js";
import { Div } from "./renderers/dom.js";

function normalizeSolidMarkup(html: string): string {
    return html
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/\s+_hk="[^"]*"/g, "")
        .replace(/\s+data-hk="[^"]*"/g, "");
}

const solidConformanceHarness = createAdapterConformanceHarness({
    name: "solid",
    createEngine: createSolidWebFormEngine,
    async flush() {
        flush();
        await Promise.resolve();
        flush();
    },
    normalizeMarkup: normalizeSolidMarkup,
    createRegistry: () => defineRenderers({}),
    registerRenderer: createBindingCoreRegistrar({
        rankWith,
        isKind,
        isFieldType,
        hasVariant,
    }),
    createRenderer(spec, helpers) {
        return function ConformanceRenderer(props: FieldRendererProps) {
            const { state, ids } = useField(() => props.controller);
            const instanceState: Record<string, unknown> = {};
            const registerRef = useRegisterElement<HTMLElement>(
                () => props.controller,
            );

            createEffect(
                () => [state().path, state().testId, ids()] as const,
                ([path, testId, fieldIds]) => {
                    const untrack = helpers.trackElement({
                        path,
                        testId,
                        ids: fieldIds,
                        focus() {
                            void props.controller.focus();
                        },
                    });
                    return () => {
                        untrack();
                    };
                },
            );

            return createComponent(Div, {
                get id() {
                    return ids().input;
                },
                ref: registerRef,
                tabindex: 0,
                get "data-path"() {
                    return state().path;
                },
                get "data-testid"() {
                    return state().testId || undefined;
                },
                get children() {
                    const s = state();
                    spec.render({
                        controller: props.controller,
                        state: s,
                        instanceState,
                    });
                    return helpers.formatDisplayValue(s.value);
                },
            });
        };
    },
    mountForm(container, { engine, registry, onWarning }) {
        return render(
            () =>
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        return createComponent(FormRenderer, {
                            renderers: registry,
                            onWarning,
                        });
                    },
                }),
            container,
        );
    },
    mountSelector(host, { engine, select, onRender }) {
        function Probe() {
            const value = useForm(() => select());
            createEffect(
                () => value(),
                (v) => {
                    onRender(v);
                },
            );
            return null;
        }
        return render(
            () =>
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        return createComponent(Probe, {});
                    },
                }),
            host,
        );
    },
    mountEffect(host, { engine, effect }) {
        function Probe() {
            const tracked = useTracked(
                () => {
                    effect();
                    return 0;
                },
                () => false,
            );
            createEffect(
                () => tracked(),
                () => undefined,
            );
            return null;
        }
        return render(
            () =>
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        return createComponent(Probe, {});
                    },
                }),
            host,
        );
    },
    // SolidJS 2 splits @solidjs/web via package export conditions ("browser" vs
    // "node"): renderToString is only implemented on the Node server entry and
    // is verified end-to-end (including exportState -> initialState resume
    // parity) in solid-web.ssr.spec.ts.
    skipChecks: ["ssr-resume-parity"],
});

test("@formgraph/solid-web passes shared adapter conformance suite", async () => {
    await runAdapterConformance(solidConformanceHarness);
});

describe("@formgraph/solid-web reference renderers (browser)", () => {
    function mountTestForm(
        schema: FormSchema,
        values?: Record<string, unknown>,
    ) {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const engine = createSolidWebFormEngine({
            schema,
            values: values as never,
        });
        const unmount = render(
            () =>
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        return createComponent(FormRenderer, {});
                    },
                }),
            container,
        );
        flush();
        return {
            container,
            engine,
            cleanup() {
                unmount();
                container.remove();
            },
        };
    }

    test("NumberFieldRenderer syncs external reset while focused and preserves invalid draft", () => {
        const schema: FormSchema = {
            formId: "solid-num-test",
            schemaVersion: "1.0",
            structure: [
                {
                    id: "qty",
                    kind: "field",
                    fieldType: "number",
                    label: "Quantity",
                },
            ],
        };
        const { container, engine, cleanup } = mountTestForm(schema, {
            qty: 10,
        });
        try {
            const input = container.querySelector(
                '[data-testid="qty"]',
            ) as HTMLInputElement;
            expect(input.value).toBe("10");

            input.focus();
            input.dispatchEvent(new FocusEvent("focus"));
            flush();

            // External reset while focused updates displayed value
            engine.reset({ qty: 5 });
            flush();
            expect(input.value).toBe("5");

            // Invalid draft sets input error without clobbering user text (even across blur)
            input.value = "12abc";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            flush();
            expect(input.value).toBe("12abc");
            expect(engine.field("qty").get().severity).toBe("error");

            input.dispatchEvent(new FocusEvent("blur"));
            flush();
            expect(input.value).toBe("12abc");
            expect(engine.field("qty").get().severity).toBe("error");

            // External reset with invalid draft clears error and resyncs value
            engine.reset({ qty: 7 });
            flush();
            expect(input.value).toBe("7");
            expect(engine.field("qty").get().severity).toBeNull();
        } finally {
            cleanup();
        }
    });

    test("NumberFieldRenderer enforces integer mode for x-integer variant", () => {
        const schema: FormSchema = {
            formId: "solid-integer-test",
            schemaVersion: "1.0",
            structure: [
                {
                    id: "count",
                    kind: "field",
                    fieldType: "number",
                    label: "Count",
                    ui: { variant: "x-integer" },
                },
            ],
        };
        const { container, engine, cleanup } = mountTestForm(schema, {
            count: 2,
        });
        try {
            const input = container.querySelector(
                '[data-testid="count"]',
            ) as HTMLInputElement;
            expect(input.inputMode).toBe("numeric");

            input.value = "3.5";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            flush();
            expect(engine.field("count").get().value).toBe(2);
            expect(engine.field("count").get().severity).toBe("error");
            expect(
                engine
                    .field("count")
                    .get()
                    .feedback.some((n) => n.source === "input"),
            ).toBe(true);
        } finally {
            cleanup();
        }
    });

    test("DateFieldRenderer handles timezone conversion, badInput, clear, and nonexistent DST gap", () => {
        const schema: FormSchema = {
            formId: "solid-date-test",
            schemaVersion: "1.0",
            structure: [
                {
                    id: "meeting",
                    kind: "field",
                    fieldType: "date-time",
                    label: "Meeting",
                    testId: "meeting",
                    granularity: "date-time",
                    timezone: "America/New_York",
                } as never,
            ],
        };
        const { container, engine, cleanup } = mountTestForm(schema, {
            meeting: "2025-01-15T17:30:00.000Z",
        });
        try {
            const input = container.querySelector(
                '[data-testid="meeting"]',
            ) as HTMLInputElement;
            expect(input.type).toBe("datetime-local");
            expect(input.value).toBe("2025-01-15T12:30");

            // Nonexistent DST spring-forward wall time (2025-03-09 02:30 in America/New_York)
            input.value = "2025-03-09T02:30";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            flush();
            expect(input.value).toBe("2025-03-09T02:30");
            expect(engine.field("meeting").get().value).toBe(
                "2025-01-15T17:30:00.000Z",
            );
            expect(engine.field("meeting").get().severity).toBe("error");

            // Explicit clear resets value to null and clears input error
            input.value = "";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            flush();
            expect(engine.field("meeting").get().value).toBeNull();
            expect(engine.field("meeting").get().severity).toBeNull();
        } finally {
            cleanup();
        }
    });

    test("ChoiceFieldRenderer supports select clear, radio, and multi-choice", () => {
        const schema: FormSchema = {
            formId: "solid-choice-test",
            schemaVersion: "1.0",
            structure: [
                {
                    id: "role",
                    kind: "field",
                    fieldType: "choice",
                    label: "Role",
                    options: {
                        source: "static",
                        items: [
                            { value: "dev", label: "Developer" },
                            { value: "ops", label: "Operator" },
                        ],
                    },
                },
                {
                    id: "tags",
                    kind: "field",
                    fieldType: "multi-choice",
                    label: "Tags",
                    options: {
                        source: "static",
                        items: [
                            { value: "a", label: "Alpha" },
                            { value: "b", label: "Beta" },
                        ],
                    },
                },
            ],
        };
        const { container, engine, cleanup } = mountTestForm(schema, {
            role: "dev",
            tags: ["a"],
        });
        try {
            const select = container.querySelector(
                '[data-testid="role"]',
            ) as HTMLSelectElement;
            expect(select.value).toBe("0");

            select.value = "1";
            select.dispatchEvent(new Event("change", { bubbles: true }));
            flush();
            expect(engine.field("role").get().value).toBe("ops");

            const tagsFieldset = container.querySelector(
                '[data-testid="tags"]',
            ) as HTMLFieldSetElement;
            expect(tagsFieldset.tabIndex).toBe(-1);
            void engine.field("tags").focus();
            expect(document.activeElement).toBe(tagsFieldset);

            const checkboxes = container.querySelectorAll(
                '[data-testid="tags"] input[type="checkbox"]',
            );
            expect(checkboxes).toHaveLength(2);
            const beta = checkboxes[1] as HTMLInputElement;
            beta.checked = true;
            beta.dispatchEvent(new Event("change", { bubbles: true }));
            flush();
            expect(engine.field("tags").get().value).toEqual(["a", "b"]);
        } finally {
            cleanup();
        }
    });

    test("FormProvider swaps engine reactively in mounted DOM", () => {
        const schema: FormSchema = {
            formId: "solid-swap-test",
            schemaVersion: "1.0",
            structure: [
                {
                    id: "title",
                    kind: "field",
                    fieldType: "text",
                    label: "Title",
                },
            ],
        };
        const engineA = createSolidWebFormEngine({
            schema,
            values: { title: "First" },
        });
        const engineB = createSolidWebFormEngine({
            schema,
            values: { title: "Second" },
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const [active, setActive] = createSignal(engineA);
        const unmount = render(() => {
            onCleanup(() => undefined);
            return createComponent(FormProvider, {
                get engine() {
                    return active();
                },
                get children() {
                    return createComponent(FormRenderer, {});
                },
            });
        }, container);
        flush();

        try {
            const input = () =>
                container.querySelector(
                    '[data-testid="title"]',
                ) as HTMLInputElement;
            expect(input().value).toBe("First");

            setActive(engineB);
            flush();
            expect(input().value).toBe("Second");
        } finally {
            unmount();
            container.remove();
        }
    });
});
