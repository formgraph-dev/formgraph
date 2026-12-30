import type { FormSchema } from "@formgraph/schema";
import {
    createAdapterConformanceHarness,
    createBindingCoreRegistrar,
    runAdapterConformance,
} from "@formgraph/testing/adapter";
import { render } from "@solidjs/web";
import { createEffect, createSignal, flush, onCleanup } from "solid-js";
import { describe, expect, test } from "vitest";
import { commands } from "vitest/browser";

import {
    createSolidWebFormEngine,
    defineRenderers,
    FormProvider,
    FormRenderer,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    useFormField,
    useFormState,
    useRegisterElement,
    useTracked,
    type FieldRendererProps,
} from "./index.js";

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
            const { state, ids } = useFormField(() => props.controller);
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

            return (
                <div
                    id={ids().input}
                    ref={registerRef}
                    tabindex={0}
                    data-path={state().path}
                    data-testid={state().testId || undefined}
                >
                    {(() => {
                        const s = state();
                        spec.render({
                            controller: props.controller,
                            state: s,
                            instanceState,
                        });
                        return helpers.formatDisplayValue(s.value);
                    })()}
                </div>
            );
        };
    },
    mountForm(container, { engine, registry, onWarning }) {
        return render(
            () => (
                <FormProvider engine={engine}>
                    <FormRenderer renderers={registry} onWarning={onWarning} />
                </FormProvider>
            ),
            container,
        );
    },
    mountSelector(host, { engine, select, onRender }) {
        function Probe() {
            const value = useFormState(() => select());
            createEffect(
                () => value(),
                (v) => {
                    onRender(v);
                },
            );
            return null;
        }
        return render(
            () => (
                <FormProvider engine={engine}>
                    <Probe />
                </FormProvider>
            ),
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
            () => (
                <FormProvider engine={engine}>
                    <Probe />
                </FormProvider>
            ),
            host,
        );
    },
    // SolidJS 2 splits @solidjs/web via package export conditions ("browser" vs
    // "node"): renderToString is only implemented on the Node server entry.
    // Real server-to-browser SSR resume markup & ID parity is verified below via
    // Vitest's Node browser command (`renderSolidWebSsr`) against the built SSR
    // bundle (`dist/server/index.mjs`).
    skipChecks: ["ssr-resume-parity"],
});

test("@formgraph/solid-web passes shared adapter conformance suite", async () => {
    const report = await runAdapterConformance(solidConformanceHarness);
    expect(report.passed).toBe(true);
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
            () => (
                <FormProvider engine={engine}>
                    <FormRenderer />
                </FormProvider>
            ),
            container,
        );
        flush();
        return {
            container,
            engine,
            cleanup: () => {
                unmount();
                container.remove();
            },
        };
    }

    test("NumberFieldRenderer syncs external reset while focused and preserves invalid draft", () => {
        const schema: FormSchema = {
            formId: "solid-num-test",
            schemaVersion: "1.0",
            nodes: [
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
            nodes: [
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
            nodes: [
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
            nodes: [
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
            nodes: [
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
            return (
                <FormProvider engine={active()}>
                    <FormRenderer />
                </FormProvider>
            );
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

    test("GroupRenderer and ArrayRenderer associate descriptions and feedback via aria-describedby and aria-invalid", () => {
        const schema: FormSchema = {
            formId: "solid-a11y-container",
            schemaVersion: "1.0",
            nodes: [
                {
                    id: "profile",
                    kind: "group",
                    dataScope: true,
                    label: "Profile",
                    description: "Personal details",
                    nodes: [
                        {
                            id: "name",
                            kind: "field",
                            fieldType: "text",
                            label: "Name",
                        },
                    ],
                },
                {
                    id: "items",
                    kind: "array",
                    label: "Items",
                    description: "At least one item",
                    minItems: 1,
                    item: {
                        id: "row",
                        kind: "group",
                        dataScope: true,
                        nodes: [
                            {
                                id: "title",
                                kind: "field",
                                fieldType: "text",
                                label: "Title",
                            },
                        ],
                    },
                },
            ],
        };
        const { container, engine, cleanup } = mountTestForm(schema, {
            profile: { name: "" },
            items: [],
        });
        try {
            const profileFieldset = container.querySelector(
                '[data-testid="profile"]',
            ) as HTMLFieldSetElement;
            expect(profileFieldset.getAttribute("aria-describedby")).toBe(
                "fg-profile-desc",
            );

            void engine.validate();
            flush();
            const itemsFieldset = container.querySelector(
                '[data-testid="items"]',
            ) as HTMLFieldSetElement;
            expect(itemsFieldset.getAttribute("aria-invalid")).toBe("true");
            expect(itemsFieldset.getAttribute("aria-describedby")).toBe(
                "fg-items-desc fg-items-feedback",
            );
        } finally {
            cleanup();
        }
    });

    test("two forms with distinct idPrefix produce non-colliding container description and feedback IDs", () => {
        const schema: FormSchema = {
            formId: "solid-two-forms",
            schemaVersion: "1.0",
            nodes: [
                {
                    id: "profile",
                    kind: "group",
                    dataScope: true,
                    label: "Profile",
                    description: "Form profile details",
                    nodes: [
                        {
                            id: "name",
                            kind: "field",
                            fieldType: "text",
                            label: "Name",
                        },
                    ],
                },
            ],
        };

        const engineA = createSolidWebFormEngine({
            schema,
            idPrefix: "formA",
            values: { profile: { name: "Ada" } },
        });
        const engineB = createSolidWebFormEngine({
            schema,
            idPrefix: "formB",
            values: { profile: { name: "Grace" } },
        });

        const host = document.createElement("div");
        document.body.appendChild(host);
        const unmount = render(
            () => (
                <div>
                    <div data-form="a">
                        <FormProvider engine={engineA}>
                            <FormRenderer />
                        </FormProvider>
                    </div>
                    <div data-form="b">
                        <FormProvider engine={engineB}>
                            <FormRenderer />
                        </FormProvider>
                    </div>
                </div>
            ),
            host,
        );
        flush();

        try {
            const fieldsetA = host.querySelector(
                '[data-form="a"] [data-testid="profile"]',
            ) as HTMLFieldSetElement;
            const fieldsetB = host.querySelector(
                '[data-form="b"] [data-testid="profile"]',
            ) as HTMLFieldSetElement;

            const descA = fieldsetA.getAttribute("aria-describedby");
            const descB = fieldsetB.getAttribute("aria-describedby");
            expect(descA).toBe("formA-profile-desc");
            expect(descB).toBe("formB-profile-desc");
            expect(descA).not.toBe(descB);

            expect(document.getElementById(descA!)?.textContent).toBe(
                "Form profile details",
            );
            expect(document.getElementById(descB!)?.textContent).toBe(
                "Form profile details",
            );
        } finally {
            unmount();
            host.remove();
            engineA.dispose();
            engineB.dispose();
        }
    });

    test("Node SSR renderToString matches first resumed Chromium browser render (markup & IDs)", async () => {
        const schema: FormSchema = {
            formId: "solid-ssr-browser-parity",
            schemaVersion: "1.0",
            nodes: [
                {
                    id: "email",
                    kind: "field",
                    fieldType: "text",
                    label: "Email address",
                    description: "Primary contact",
                },
                {
                    id: "heading",
                    kind: "content",
                    label: "Overview",
                    ui: { variant: "heading" },
                },
            ],
        };

        const renderSolidWebSsr = (
            commands as unknown as {
                renderSolidWebSsr: (
                    s: FormSchema,
                    v: Record<string, unknown>,
                    prefix: string,
                ) => Promise<{
                    html: string;
                    exported: ReturnType<
                        ReturnType<
                            typeof createSolidWebFormEngine
                        >["exportState"]
                    >;
                    emailIds: { input: string; label: string };
                }>;
            }
        ).renderSolidWebSsr;

        const server = await renderSolidWebSsr(
            schema,
            { email: "ada@example.com" },
            "ssr",
        );

        const resumed = createSolidWebFormEngine({
            schema,
            idPrefix: "ssr",
            resume: server.exported,
        });
        expect(resumed.field("email").ids.input).toBe(server.emailIds.input);
        expect(resumed.field("email").ids.label).toBe(server.emailIds.label);

        const container = document.createElement("div");
        document.body.appendChild(container);
        const unmount = render(
            () => (
                <FormProvider engine={resumed}>
                    <FormRenderer dev={false} />
                </FormProvider>
            ),
            container,
        );
        flush();

        try {
            // Solid's DOM `value` property does not reflect as a static HTML
            // attribute the way SSR does, so normalize both into canonical DOM
            // structure + live input values for true browser parity.
            const serverHost = document.createElement("div");
            serverHost.innerHTML = normalizeSolidMarkup(server.html);
            const serverInput = serverHost.querySelector(
                "input",
            ) as HTMLInputElement;
            const clientInput = container.querySelector(
                "input",
            ) as HTMLInputElement;

            expect(clientInput.id).toBe(serverInput.id);
            expect(clientInput.value).toBe(serverInput.value);
            expect(clientInput.value).toBe("ada@example.com");

            // Strip `value="..."` attribute from server snapshot so DOM structure
            // comparison verifies every tag, id, label, and aria attribute identically.
            serverInput.removeAttribute("value");
            expect(normalizeSolidMarkup(container.innerHTML)).toBe(
                normalizeSolidMarkup(serverHost.innerHTML),
            );
        } finally {
            unmount();
            container.remove();
            resumed.dispose();
        }
    });

    test("FormRenderer preserves mounted DOM nodes for unchanged fields across engine rebuild", () => {
        const schemaA: FormSchema = {
            schemaVersion: "1.0",
            formId: "solid-swap-preserve",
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
            formId: "solid-swap-preserve",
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

        const engineA = createSolidWebFormEngine({
            schema: schemaA,
            values: { title: "Hello" },
        });
        const engineB = createSolidWebFormEngine({
            schema: schemaB,
            values: { title: "Hello" },
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const [active, setActive] = createSignal(engineA);
        const unmount = render(
            () => (
                <FormProvider engine={active()}>
                    <FormRenderer />
                </FormProvider>
            ),
            container,
        );
        flush();

        try {
            const titleBefore = container.querySelector<HTMLInputElement>(
                '[data-testid="title"]',
            );
            const noteBefore = container.querySelector<HTMLInputElement>(
                '[data-testid="note"]',
            );
            expect(titleBefore).not.toBeNull();
            expect(noteBefore).not.toBeNull();

            setActive(engineB);
            flush();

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
            unmount();
            container.remove();
            engineA.dispose();
            engineB.dispose();
        }
    });

    test("FormRenderer handles fieldType changes, kind changes, group child mutations, and disjoint schema swaps across engine rebuilds", () => {
        const schema1: FormSchema = {
            schemaVersion: "1.0",
            formId: "swap-regressions-1",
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

        // 2: morph changes fieldType text -> choice; sec adds child c and removes b
        const schema2: FormSchema = {
            schemaVersion: "1.0",
            formId: "swap-regressions-1",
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

        // 3: morph changes kind field -> content; sec toggles dataScope -> true
        const schema3: FormSchema = {
            schemaVersion: "1.0",
            formId: "swap-regressions-1",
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

        // 4: completely disjoint schema
        const schema4: FormSchema = {
            schemaVersion: "1.0",
            formId: "swap-regressions-disjoint",
            nodes: [
                {
                    kind: "field",
                    id: "other",
                    fieldType: "boolean",
                    label: "Other Flag",
                },
            ],
        };

        const e1 = createSolidWebFormEngine({
            schema: schema1,
            values: { morph: "hi", a: "keep-me", b: "bye" },
        });
        const e2 = createSolidWebFormEngine({
            schema: schema2,
            values: { morph: "y", a: "still-here", c: "added" },
        });
        const e3 = createSolidWebFormEngine({
            schema: schema3,
            values: { sec: { a: "scoped-val" } },
        });
        const e4 = createSolidWebFormEngine({
            schema: schema4,
            values: { other: true },
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const [active, setActive] = createSignal(e1);
        const unmount = render(
            () => (
                <FormProvider engine={active()}>
                    <FormRenderer />
                </FormProvider>
            ),
            container,
        );
        flush();

        try {
            const aBefore =
                container.querySelector<HTMLInputElement>('[data-testid="a"]');
            expect(aBefore?.value).toBe("keep-me");
            expect(
                container.querySelector<HTMLInputElement>(
                    '[data-testid="morph"]',
                )?.tagName,
            ).toBe("INPUT");

            // Swap 1 -> 2: fieldType change + group child add/remove (unchanged child `a` preserved!)
            setActive(e2);
            flush();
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

            // Swap 2 -> 3: kind change (field -> content) + group dataScope false -> true
            setActive(e3);
            flush();
            expect(container.textContent).toContain("Morph Banner");
            expect(container.textContent).toContain("Now a callout");
            const scopedA = container.querySelector<HTMLInputElement>(
                '[data-testid="sec.a"]',
            );
            expect(scopedA?.value).toBe("scoped-val");

            // Swap 3 -> 4: completely disjoint schema
            setActive(e4);
            flush();
            expect(container.querySelector('[data-testid="sec.a"]')).toBeNull();
            const otherCheckbox = container.querySelector<HTMLInputElement>(
                '[data-testid="other"]',
            );
            expect(otherCheckbox?.type).toBe("checkbox");
            expect(otherCheckbox?.checked).toBe(true);
        } finally {
            unmount();
            container.remove();
            e1.dispose();
            e2.dispose();
            e3.dispose();
            e4.dispose();
        }
    });
});
