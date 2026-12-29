import { createFormEngine } from "@formgraph/engine";
import type { FormSchema } from "@formgraph/schema";
import {
    createAdapterConformanceHarness,
    createBindingCoreRegistrar,
    runAdapterConformance,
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
    useScopeController,
    useTracked,
    type FieldRendererProps,
} from "./index.js";

const vueConformanceHarness = createAdapterConformanceHarness({
    name: "vue",
    createEngine: createVueWebFormEngine,
    async flush() {
        await nextTick();
    },
    normalizeMarkup(html) {
        return html.replace(/<!--\[-->|<!--\]-->/g, "");
    },
    createRegistry: () => defineRenderers({}),
    registerRenderer: createBindingCoreRegistrar({
        rankWith,
        isKind,
        isFieldType,
        hasVariant,
    }),
    createRenderer(spec, helpers) {
        return defineComponent({
            name: `Conformance_${spec.fieldType ?? "fallback"}`,
            props: ["controller", "node", "compiled"],
            setup(props: FieldRendererProps) {
                const { state, ids } = useField(() => props.controller);
                const instanceState: Record<string, unknown> = {};
                const registerRef = useRegisterElement(() => props.controller);
                let untrack: (() => void) | null = null;

                const syncEntry = () => {
                    untrack?.();
                    const s = state.value;
                    untrack = helpers.trackElement({
                        path: s.path,
                        testId: s.testId,
                        ids: ids.value,
                        focus() {
                            void props.controller.focus();
                        },
                    });
                };

                onMounted(syncEntry);
                watch(
                    () => [state.value.path, state.value.testId, ids.value],
                    syncEntry,
                );
                onUnmounted(() => {
                    untrack?.();
                    untrack = null;
                });

                return () => {
                    const s = state.value;
                    spec.render({
                        controller: props.controller,
                        state: s,
                        instanceState,
                    });

                    return h(
                        "div",
                        {
                            id: ids.value.input,
                            ref: registerRef,
                            tabindex: 0,
                            "data-path": s.path,
                            "data-testid": s.testId || undefined,
                        },
                        helpers.formatDisplayValue(s.value),
                    );
                };
            },
        });
    },
    mountForm(container, { engine, registry, onWarning }) {
        const app = createApp({
            render: () =>
                h(
                    FormProvider,
                    { engine },
                    {
                        default: () =>
                            h(FormRenderer, {
                                renderers: registry,
                                onWarning,
                            }),
                    },
                ),
        });
        app.mount(container);
        return () => {
            app.unmount();
        };
    },
    mountSelector(host, { engine, select, onRender }) {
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
        return () => {
            subApp.unmount();
        };
    },
    mountEffect(host, { engine, effect }) {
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
        return () => {
            subApp.unmount();
        };
    },
    renderServer(engine, registry) {
        const app = createSSRApp({
            render: () =>
                h(
                    FormProvider,
                    { engine },
                    {
                        default: () => h(FormRenderer, { renderers: registry }),
                    },
                ),
        });
        return renderToString(app);
    },
    throwOnFailure: false,
});

describe("@formgraph/vue-web browser conformance & reference renderers", () => {
    test("passes all 12 @formgraph/testing/adapter conformance checks", async () => {
        const report = await runAdapterConformance(vueConformanceHarness);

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

        // 4. External number reset updates focused input draft
        qtyInput.dispatchEvent(new FocusEvent("focus"));
        qtyInput.value = "10";
        qtyInput.dispatchEvent(new Event("input", { bubbles: true }));
        await nextTick();
        expect(engine.field("qty").get().value).toBe(10);
        engine.reset({ qty: 5 });
        await nextTick();
        expect(qtyInput.value).toBe("5");

        app.unmount();
        container.remove();
        engine.dispose();
    });

    test("DateFieldRenderer handles badInput vs clear and UTC/IANA date-time timezone conversion", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "date-tz-test",
            structure: [
                {
                    kind: "field",
                    id: "atUtc",
                    fieldType: "date-time",
                    label: "UTC Time",
                    granularity: "date-time",
                    timezone: "utc",
                } as FormSchema["structure"][number],
                {
                    kind: "field",
                    id: "atBerlin",
                    fieldType: "date-time",
                    label: "Berlin Time",
                    granularity: "date-time",
                    timezone: "Europe/Berlin",
                } as FormSchema["structure"][number],
            ],
        };
        const engine = createFormEngine({
            schema,
            values: {
                atUtc: "2026-10-21T07:00:00.500Z",
                atBerlin: "2026-03-29T00:30:00Z",
            },
        });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const app = createApp({
            render: () =>
                h(FormProvider, { engine }, { default: () => h(FormRenderer) }),
        });
        app.mount(container);
        await nextTick();

        const inputs = container.querySelectorAll<HTMLInputElement>(
            'input[type="datetime-local"]',
        );
        const dtInput = inputs[0]!;
        const berlinInput = inputs[1]!;
        // HTML <input type="datetime-local"> strips trailing fractional zeros.
        expect(dtInput.value).toBe("2026-10-21T07:00:00.5");

        // Nonexistent DST spring-forward wall time in Berlin sets input error and preserves stored value
        berlinInput.value = "2026-03-29T02:30";
        berlinInput.dispatchEvent(new Event("input", { bubbles: true }));
        await nextTick();
        expect(engine.field("atBerlin").get().value).toBe(
            "2026-03-29T00:30:00Z",
        );
        expect(
            engine
                .field("atBerlin")
                .get()
                .feedback.some((n) => n.source === "input"),
        ).toBe(true);

        // Update via datetime-local with fractional seconds -> stores offset-bearing UTC string
        dtInput.value = "2026-10-21T08:30:15.25";
        dtInput.dispatchEvent(new Event("input", { bubbles: true }));
        await nextTick();
        expect(engine.field("atUtc").get().value).toBe(
            "2026-10-21T08:30:15.25Z",
        );

        // Update via datetime-local -> stores offset-bearing UTC string
        dtInput.value = "2026-10-21T08:30";
        dtInput.dispatchEvent(new Event("input", { bubbles: true }));
        await nextTick();
        expect(engine.field("atUtc").get().value).toBe("2026-10-21T08:30:00Z");

        // Simulated incomplete edit (badInput === true, value === "") preserves stored value and sets input error
        const origValidity = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "validity",
        );
        Object.defineProperty(dtInput, "validity", {
            configurable: true,
            value: { badInput: true },
        });
        dtInput.value = "";
        dtInput.dispatchEvent(new Event("input", { bubbles: true }));
        await nextTick();
        expect(engine.field("atUtc").get().value).toBe("2026-10-21T08:30:00Z");
        expect(
            engine
                .field("atUtc")
                .get()
                .feedback.some((n) => n.source === "input"),
        ).toBe(true);

        // Explicit clear (badInput === false, value === "") clears error and sets null
        if (origValidity) {
            Object.defineProperty(dtInput, "validity", origValidity);
        } else {
            delete (dtInput as { validity?: unknown }).validity;
        }
        dtInput.value = "";
        dtInput.dispatchEvent(new Event("input", { bubbles: true }));
        await nextTick();
        expect(engine.field("atUtc").get().value).toBeNull();
        expect(
            engine
                .field("atUtc")
                .get()
                .feedback.some((n) => n.source === "input"),
        ).toBe(false);

        app.unmount();
        container.remove();
        engine.dispose();
    });

    test("FormProvider reactively propagates engine and scope switches and selector ref reads", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "reactive-provider",
            structure: [
                {
                    kind: "group",
                    id: "addr",
                    dataScope: true,
                    children: [
                        { kind: "field", id: "city", fieldType: "text" },
                    ],
                },
                { kind: "field", id: "title", fieldType: "text" },
            ],
        };
        const engineA = createFormEngine({
            schema,
            values: { title: "From A", addr: { city: "Paris" } },
        });
        const engineB = createFormEngine({
            schema,
            values: { title: "From B", addr: { city: "Tokyo" } },
        });

        const { ref: vueRef, shallowRef } = await import("vue");
        const activeEngine = shallowRef(engineA);
        const activeScope = shallowRef<
            ReturnType<typeof engineA.scope> | undefined
        >(undefined);
        const suffix = vueRef("!");
        let latestScopePath = "";

        const Probe = defineComponent({
            setup() {
                const { state } = useField(
                    "title",
                    (s) =>
                        `${typeof s.value === "string" ? s.value : ""}${suffix.value}`,
                );
                const { controller: scopeCtrl } = useScopeController();
                return () => {
                    latestScopePath = scopeCtrl.value.path;
                    return h("span", { "data-probe": "1" }, state.value);
                };
            },
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const app = createApp({
            render: () =>
                h(
                    FormProvider,
                    { engine: activeEngine.value, scope: activeScope.value },
                    { default: () => h(Probe) },
                ),
        });
        app.mount(container);
        await nextTick();
        expect(container.textContent).toBe("From A!");
        expect(latestScopePath).toBe("");

        // Selector reading a Vue ref updates when the ref changes
        suffix.value = "?";
        await nextTick();
        expect(container.textContent).toBe("From A?");

        // Switching FormProvider engine updates consumers without remounting
        activeEngine.value = engineB;
        await nextTick();
        expect(container.textContent).toBe("From B?");

        // Setting scope on FormProvider after initial undefined updates useScopeController
        activeScope.value = engineB.scope("addr");
        await nextTick();
        expect(latestScopePath).toBe("addr");

        // Clearing scope back to undefined restores root/parent scope
        activeScope.value = undefined;
        await nextTick();
        expect(latestScopePath).toBe("");

        app.unmount();
        container.remove();
        engineA.dispose();
        engineB.dispose();
    });

    test("FormRenderer preserves mounted DOM nodes for unchanged fields across engine rebuild", async () => {
        const schemaA: FormSchema = {
            schemaVersion: "1.0",
            formId: "vue-swap-preserve",
            structure: [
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
            formId: "vue-swap-preserve",
            structure: [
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

        const engineA = createFormEngine({
            schema: schemaA,
            values: { title: "Hello" },
        });
        const engineB = createFormEngine({
            schema: schemaB,
            values: { title: "Hello" },
        });

        const { shallowRef } = await import("vue");
        const activeEngine = shallowRef(engineA);
        const container = document.createElement("div");
        document.body.appendChild(container);
        const app = createApp({
            render: () =>
                h(
                    FormProvider,
                    { engine: activeEngine.value },
                    {
                        default: () =>
                            h(FormRenderer, { renderers: referenceRenderers }),
                    },
                ),
        });
        app.mount(container);
        await nextTick();

        try {
            const titleBefore = container.querySelector<HTMLInputElement>(
                '[data-testid="title"]',
            );
            const noteBefore = container.querySelector<HTMLInputElement>(
                '[data-testid="note"]',
            );
            expect(titleBefore).not.toBeNull();
            expect(noteBefore).not.toBeNull();

            activeEngine.value = engineB;
            await nextTick();

            const titleAfter = container.querySelector<HTMLInputElement>(
                '[data-testid="title"]',
            );
            const noteAfter = container.querySelector<HTMLInputElement>(
                '[data-testid="note"]',
            );
            const extraAfter = container.querySelector<HTMLInputElement>(
                '[data-testid="extra"]',
            );
            expect(titleAfter).toBe(titleBefore);
            expect(noteAfter).toBe(noteBefore);
            expect(extraAfter).not.toBeNull();
            expect(
                container.querySelector(`label[for="${titleAfter!.id}"]`)
                    ?.textContent,
            ).toBe("Title B");
        } finally {
            app.unmount();
            container.remove();
            engineA.dispose();
            engineB.dispose();
        }
    });

    test("FormRenderer handles fieldType changes, kind changes, group child mutations, and disjoint schema swaps across engine rebuilds", async () => {
        const schema1: FormSchema = {
            schemaVersion: "1.0",
            formId: "vue-swap-regressions",
            structure: [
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
                    children: [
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
            formId: "vue-swap-regressions",
            structure: [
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
                    children: [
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
            formId: "vue-swap-regressions",
            structure: [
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
                    children: [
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
            formId: "vue-swap-disjoint",
            structure: [
                {
                    kind: "field",
                    id: "other",
                    fieldType: "boolean",
                    label: "Other Flag",
                },
            ],
        };

        const e1 = createFormEngine({
            schema: schema1,
            values: { morph: "hi", a: "keep-me", b: "bye" },
        });
        const e2 = createFormEngine({
            schema: schema2,
            values: { morph: "y", a: "still-here", c: "added" },
        });
        const e3 = createFormEngine({
            schema: schema3,
            values: { sec: { a: "scoped-val" } },
        });
        const e4 = createFormEngine({
            schema: schema4,
            values: { other: true },
        });

        const { shallowRef } = await import("vue");
        const activeEngine = shallowRef(e1);
        const container = document.createElement("div");
        document.body.appendChild(container);
        const app = createApp({
            render: () =>
                h(
                    FormProvider,
                    { engine: activeEngine.value },
                    {
                        default: () =>
                            h(FormRenderer, { renderers: referenceRenderers }),
                    },
                ),
        });
        app.mount(container);
        await nextTick();

        try {
            const aBefore =
                container.querySelector<HTMLInputElement>('[data-testid="a"]');
            expect(aBefore?.value).toBe("keep-me");
            expect(
                container.querySelector('[data-testid="morph"]')?.tagName,
            ).toBe("INPUT");

            activeEngine.value = e2;
            await nextTick();
            expect(
                container.querySelector('[data-testid="morph"]')?.tagName,
            ).toBe("SELECT");
            const aAfter2 =
                container.querySelector<HTMLInputElement>('[data-testid="a"]');
            expect(aAfter2).toBe(aBefore);
            expect(aAfter2?.value).toBe("still-here");
            expect(container.querySelector('[data-testid="b"]')).toBeNull();
            expect(
                container.querySelector<HTMLInputElement>('[data-testid="c"]')
                    ?.value,
            ).toBe("added");

            activeEngine.value = e3;
            await nextTick();
            expect(container.textContent).toContain("Morph Banner");
            expect(container.textContent).toContain("Now a callout");
            expect(
                container.querySelector<HTMLInputElement>(
                    '[data-testid="sec.a"]',
                )?.value,
            ).toBe("scoped-val");

            activeEngine.value = e4;
            await nextTick();
            expect(container.querySelector('[data-testid="sec.a"]')).toBeNull();
            const otherCheckbox = container.querySelector<HTMLInputElement>(
                '[data-testid="other"]',
            );
            expect(otherCheckbox?.type).toBe("checkbox");
            expect(otherCheckbox?.checked).toBe(true);
        } finally {
            app.unmount();
            container.remove();
            e1.dispose();
            e2.dispose();
            e3.dispose();
            e4.dispose();
        }
    });
});
