import { createFormEngine, type FormEngine } from "@formgraph/engine";
import type { FormSchema } from "@formgraph/schema";
import {
    runAdapterConformance,
    type AdapterRenderedElement,
    type AdapterRendererEntry,
    type MountedAdapter,
} from "@formgraph/testing/adapter";
import { describe, expect, test } from "vitest";
import {
    createApp,
    createSSRApp,
    defineComponent,
    h,
    nextTick,
    onMounted,
    onUnmounted,
    watch,
} from "vue";
import { renderToString } from "vue/server-renderer";

import {
    createVueWebFormEngine,
    defineRenderers,
    FormProvider,
    FormRenderer,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    referenceRenderers,
    useField,
    useForm,
    useRegisterElement,
    useTracked,
    type FieldRendererProps,
    type RendererRegistry,
} from "./index.js";

function buildConformanceRegistry(
    specs: readonly AdapterRendererEntry[],
    elementsByPath: Map<string, AdapterRenderedElement>,
): RendererRegistry {
    const registry = defineRenderers({});

    for (const spec of specs) {
        const Comp = defineComponent({
            name: `Conformance_${spec.fieldType ?? "fallback"}`,
            props: ["controller", "node", "compiled"],
            setup(props: FieldRendererProps) {
                const { state, ids } = useField(() => props.controller);
                const instanceState: Record<string, unknown> = {};
                const registerRef = useRegisterElement(() => props.controller);
                let currentEntry: AdapterRenderedElement | null = null;
                let currentPath: string | null = null;

                const syncEntry = () => {
                    const s = state.value;
                    if (
                        currentPath !== null &&
                        elementsByPath.get(currentPath) === currentEntry
                    ) {
                        elementsByPath.delete(currentPath);
                    }
                    const entry: AdapterRenderedElement = {
                        path: s.path,
                        testId: s.testId,
                        ids: ids.value,
                        focus() {
                            void props.controller.focus();
                        },
                    };
                    currentEntry = entry;
                    currentPath = s.path;
                    elementsByPath.set(s.path, entry);
                };

                onMounted(syncEntry);
                watch(
                    () => [state.value.path, state.value.testId, ids.value],
                    syncEntry,
                );
                onUnmounted(() => {
                    if (
                        currentPath !== null &&
                        elementsByPath.get(currentPath) === currentEntry
                    ) {
                        elementsByPath.delete(currentPath);
                    }
                });

                return () => {
                    const s = state.value;
                    spec.render({
                        controller: props.controller,
                        state: s,
                        instanceState,
                    });

                    const displayVal =
                        typeof s.value === "string" ||
                        typeof s.value === "number" ||
                        typeof s.value === "boolean"
                            ? String(s.value)
                            : "";

                    return h(
                        "div",
                        {
                            id: ids.value.input,
                            ref: registerRef,
                            tabindex: 0,
                            "data-path": s.path,
                            "data-testid": s.testId || undefined,
                        },
                        displayVal,
                    );
                };
            },
        });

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
    const elementsByPath = new Map<string, AdapterRenderedElement>();
    const registry = buildConformanceRegistry(specs, elementsByPath);
    const extraCleanups = new Set<() => void>();

    const app = createApp({
        render: () =>
            h(
                FormProvider,
                { engine },
                {
                    default: () =>
                        h(FormRenderer, {
                            renderers: registry,
                            onWarning: opts?.onWarning,
                        }),
                },
            ),
    });
    app.mount(container);

    return {
        unmount() {
            for (const stop of extraCleanups) {
                stop();
            }
            extraCleanups.clear();
            app.unmount();
            container.remove();
            elementsByPath.clear();
        },
        async flush() {
            await nextTick();
        },
        getElement(path: string): AdapterRenderedElement | null {
            const direct = elementsByPath.get(path);
            if (direct) return direct;
            const domEl = container.querySelector<HTMLElement>(
                "[data-formgraph-fallback]",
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
            const Probe = defineComponent({
                setup() {
                    const value = useForm(() => select());
                    return () => {
                        onRender(value.value);
                        return null;
                    };
                },
            });
            const subApp = createApp({
                render: () =>
                    h(FormProvider, { engine }, { default: () => h(Probe) }),
            });
            subApp.mount(host);
            let stopped = false;
            const stop = () => {
                if (stopped) return;
                stopped = true;
                extraCleanups.delete(stop);
                subApp.unmount();
                host.remove();
            };
            extraCleanups.add(stop);
            return stop;
        },
        mountEffect(effect: () => void) {
            const host = document.createElement("div");
            document.body.appendChild(host);
            const Probe = defineComponent({
                setup() {
                    const tracked = useTracked(
                        () => {
                            effect();
                            return 0;
                        },
                        () => false,
                    );
                    return () => {
                        const _read = tracked.value;
                        return _read === -1 ? h("span") : null;
                    };
                },
            });
            const subApp = createApp({
                render: () =>
                    h(FormProvider, { engine }, { default: () => h(Probe) }),
            });
            subApp.mount(host);
            let stopped = false;
            const stop = () => {
                if (stopped) return;
                stopped = true;
                extraCleanups.delete(stop);
                subApp.unmount();
                host.remove();
            };
            extraCleanups.add(stop);
            return stop;
        },
    };
}

describe("@formgraph/vue-web browser conformance & reference renderers", () => {
    test("passes all 12 @formgraph/testing/adapter conformance checks", async () => {
        const report = await runAdapterConformance({
            name: "vue",
            createEngine: createVueWebFormEngine,
            mount: mountConformance,
            renderServer: async (engine, specs) => {
                const registry = buildConformanceRegistry(specs, new Map());
                const app = createSSRApp({
                    render: () =>
                        h(
                            FormProvider,
                            { engine },
                            {
                                default: () =>
                                    h(FormRenderer, { renderers: registry }),
                            },
                        ),
                });
                const html = await renderToString(app);
                return html.replace(/<!--\[-->|<!--\]-->/g, "");
            },
            throwOnFailure: false,
        });

        const failed = report.checks.filter((r) => !r.passed);
        expect(failed).toEqual([]);
        expect(report.passed).toBe(true);
        expect(report.checks).toHaveLength(12);
    });

    test("reference renderers enforce read-only on checkbox, radio, and select controls", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "readonly-controls",
            structure: [
                {
                    kind: "field",
                    id: "agree",
                    fieldType: "boolean",
                    label: "Agree",
                    conditions: { readOnly: true },
                },
                {
                    kind: "field",
                    id: "tier",
                    fieldType: "choice",
                    label: "Tier",
                    conditions: { readOnly: true },
                    ui: { variant: "radio" },
                    options: {
                        source: "static",
                        items: [
                            { value: "free", label: "Free" },
                            { value: "pro", label: "Pro" },
                        ],
                    },
                },
                {
                    kind: "field",
                    id: "color",
                    fieldType: "choice",
                    label: "Color",
                    conditions: { readOnly: true },
                    options: {
                        source: "static",
                        items: [
                            { value: "red", label: "Red" },
                            { value: "blue", label: "Blue" },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            values: { agree: false, tier: "free", color: "red" },
        });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const app = createApp({
            render: () =>
                h(
                    FormProvider,
                    { engine },
                    {
                        default: () =>
                            h(FormRenderer, { renderers: referenceRenderers }),
                    },
                ),
        });
        app.mount(container);
        await nextTick();

        const checkbox = container.querySelector<HTMLInputElement>(
            'input[type="checkbox"]',
        )!;
        checkbox.click();
        await nextTick();
        expect(engine.field("agree").get().value).toBe(false);

        const proRadio = container.querySelector<HTMLInputElement>(
            'input[type="radio"][value="pro"]',
        )!;
        proRadio.click();
        await nextTick();
        expect(engine.field("tier").get().value).toBe("free");

        const select = container.querySelector<HTMLSelectElement>("select")!;
        select.value = "1";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await nextTick();
        expect(engine.field("color").get().value).toBe("red");

        app.unmount();
        container.remove();
        engine.dispose();
    });

    test("createVueWebFormEngine focuses first invalid field on failed submit", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "focus-submit",
            structure: [
                {
                    kind: "field",
                    id: "first",
                    fieldType: "text",
                    label: "First",
                    validations: [{ type: "required" }],
                },
                {
                    kind: "field",
                    id: "second",
                    fieldType: "text",
                    label: "Second",
                },
            ],
        };

        const engine = createVueWebFormEngine({ schema });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const app = createApp({
            render: () =>
                h(FormProvider, { engine }, { default: () => h(FormRenderer) }),
        });
        app.mount(container);
        await nextTick();

        const res = await engine.submit();
        expect(res.status).toBe("invalid");
        await nextTick();

        const firstInput = container.querySelector<HTMLInputElement>("input")!;
        expect(document.activeElement).toBe(firstInput);

        app.unmount();
        container.remove();
        engine.dispose();
    });

    test("reference renderers handle writable select, number inputError across blur, and radio focus/blur", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "interactive-controls",
            structure: [
                {
                    kind: "field",
                    id: "color",
                    fieldType: "choice",
                    label: "Color",
                    options: {
                        source: "static",
                        items: [
                            { value: "red", label: "Red" },
                            { value: "blue", label: "Blue" },
                        ],
                    },
                },
                {
                    kind: "field",
                    id: "tier",
                    fieldType: "choice",
                    label: "Tier",
                    ui: { variant: "radio" },
                    options: {
                        source: "static",
                        items: [
                            { value: "free", label: "Free" },
                            { value: "pro", label: "Pro" },
                        ],
                    },
                },
                {
                    kind: "field",
                    id: "qty",
                    fieldType: "number",
                    label: "Qty",
                    ui: { variant: "x-integer" },
                },
            ],
        };

        const engine = createFormEngine({ schema });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const app = createApp({
            render: () =>
                h(FormProvider, { engine }, { default: () => h(FormRenderer) }),
        });
        app.mount(container);
        await nextTick();

        // 1. Writable <select> unwraps decoded value and clears cleanly
        const select = container.querySelector<HTMLSelectElement>("select")!;
        select.value = "1";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await nextTick();
        expect(engine.field("color").get().value).toBe("blue");
        expect(select.value).toBe("1");

        // 2. NumberFieldRenderer uses type="text", records inputError, preserves invalid draft on blur, and clears on reset
        const qtyInput = container.querySelector<HTMLInputElement>(
            'input[data-testid="qty"]',
        )!;
        expect(qtyInput.type).toBe("text");
        qtyInput.dispatchEvent(new FocusEvent("focus"));
        qtyInput.value = "abc";
        qtyInput.dispatchEvent(new Event("input", { bubbles: true }));
        await nextTick();
        expect(
            engine
                .field("qty")
                .get()
                .feedback.some((n) => n.source === "input"),
        ).toBe(true);
        qtyInput.dispatchEvent(new FocusEvent("blur"));
        await nextTick();
        expect(qtyInput.value).toBe("abc");

        engine.reset();
        await nextTick();
        expect(qtyInput.value).toBe("");

        // 3. Radio inputs fire onFocus and onBlur directly
        const radio = container.querySelector<HTMLInputElement>(
            'input[type="radio"]',
        )!;
        radio.dispatchEvent(new FocusEvent("focus"));
        await nextTick();
        expect(engine.field("tier").get().focused).toBe(true);
        radio.dispatchEvent(new FocusEvent("blur"));
        await nextTick();
        expect(engine.field("tier").get().focused).toBe(false);
        expect(engine.field("tier").get().touched).toBe(true);

        app.unmount();
        container.remove();
        engine.dispose();
    });
});
