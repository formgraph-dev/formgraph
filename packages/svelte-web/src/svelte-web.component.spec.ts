import type { FormSchema } from "@formgraph/schema";
import {
    createAdapterConformanceHarness,
    createBindingCoreRegistrar,
    runAdapterConformance,
} from "@formgraph/testing/adapter";
import { flushSync, mount, unmount } from "svelte";
import { describe, expect, test } from "vitest";
import { commands } from "vitest/browser";

import ConformanceField from "./__tests__/ConformanceField.svelte";
import ConformanceFormHost from "./__tests__/ConformanceFormHost.svelte";
import type {
    ConformanceFieldHelpers,
    ConformanceFieldSpec,
} from "./__tests__/conformanceTypes.js";
import CustomBadgeRenderer from "./__tests__/CustomBadgeRenderer.svelte";
import EffectProbe from "./__tests__/EffectProbe.svelte";
import SelectorProbe from "./__tests__/SelectorProbe.svelte";
import {
    createSvelteWebFormEngine,
    defineRenderers,
    FormRenderer,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    referenceRenderers,
    type AnyRendererComponent,
} from "./index.js";

function createBoundConformanceField(
    spec: ConformanceFieldSpec,
    helpers: ConformanceFieldHelpers,
): AnyRendererComponent {
    return ((anchor: unknown, props: Record<string, unknown>) => {
        const mergedProps = new Proxy(props, {
            get(target, key, receiver) {
                if (key === "spec") return spec;
                if (key === "helpers") return helpers;
                return Reflect.get(target, key, receiver);
            },
            has(target, key) {
                return key === "spec" || key === "helpers" || key in target;
            },
        });
        return (
            ConformanceField as unknown as (
                a: unknown,
                p: Record<string, unknown>,
            ) => unknown
        )(anchor, mergedProps);
    }) as unknown as AnyRendererComponent;
}

const svelteConformanceHarness = createAdapterConformanceHarness({
    name: "svelte",
    createEngine: createSvelteWebFormEngine,
    async flush() {
        flushSync();
        await Promise.resolve();
        flushSync();
    },
    normalizeMarkup(html) {
        return html.replace(/<!--\[-->|<!--\]-->|<!---->/g, "");
    },
    createRegistry: () => defineRenderers({}),
    registerRenderer: createBindingCoreRegistrar({
        rankWith,
        isKind,
        isFieldType,
        hasVariant,
    }),
    createRenderer(spec, helpers) {
        return createBoundConformanceField(spec, helpers);
    },
    mountForm(container, { engine, registry, onWarning }) {
        const instance = mount(ConformanceFormHost, {
            target: container,
            props: {
                engine,
                registry,
                onWarning,
            },
        });
        flushSync();
        return () => {
            void unmount(instance);
        };
    },
    mountSelector(host, { engine, select, onRender }) {
        const instance = mount(SelectorProbe, {
            target: host,
            props: {
                engine,
                select,
                onRender: onRender as (value: unknown) => void,
            },
        });
        flushSync();
        return () => {
            void unmount(instance);
        };
    },
    mountEffect(host, { engine, effect }) {
        const instance = mount(EffectProbe, {
            target: host,
            props: { engine, effect },
        });
        flushSync();
        return () => {
            void unmount(instance);
        };
    },
    // Svelte 5 splits client and server runtimes via package export conditions
    // ("browser" vs "node"): svelte/server render() only runs in Node. Real
    // server-to-browser SSR resume markup & ID parity is verified below via
    // Vitest's Node browser command (`renderSvelteWebSsr`) against the built
    // SSR bundle (`dist/server/index.js`).
    skipChecks: ["ssr-resume-parity"],
});

test("@formgraph/svelte-web passes shared adapter conformance suite", async () => {
    const report = await runAdapterConformance(svelteConformanceHarness);
    expect(report.adapter).toBe("svelte");
});

describe("@formgraph/svelte-web reference renderers & browser interactions", () => {
    test("renders reference fields, edits values, manages arrays, and enforces container idPrefix isolation", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "svelte-web-ref",
            structure: [
                {
                    id: "title",
                    kind: "field",
                    fieldType: "text",
                    label: "Title",
                    conditions: { required: true },
                },
                {
                    id: "count",
                    kind: "field",
                    fieldType: "number",
                    label: "Count",
                },
                {
                    id: "agree",
                    kind: "field",
                    fieldType: "boolean",
                    label: "Agree",
                },
                {
                    id: "role",
                    kind: "field",
                    fieldType: "choice",
                    label: "Role",
                    options: {
                        source: "static",
                        items: [
                            { value: "dev", label: "Developer" },
                            { value: "pm", label: "PM" },
                        ],
                    },
                },
                {
                    id: "profile",
                    kind: "group",
                    label: "Profile",
                    description: "User profile",
                    dataScope: true,
                    children: [
                        {
                            id: "city",
                            kind: "field",
                            fieldType: "text",
                            label: "City",
                        },
                    ],
                },
                {
                    id: "tags",
                    kind: "array",
                    label: "Tags",
                    description: "Tag list",
                    item: {
                        id: "tag",
                        kind: "field",
                        fieldType: "text",
                        label: "Tag",
                    },
                },
            ],
        };

        const engineA = createSvelteWebFormEngine({
            schema,
            idPrefix: "form-a",
            values: {
                title: "Initial",
                count: 5,
                agree: false,
                role: "dev",
                profile: { city: "NYC" },
                tags: ["alpha"],
            },
        });
        const engineB = createSvelteWebFormEngine({
            schema,
            idPrefix: "form-b",
            values: {
                title: "Second",
                count: 10,
                agree: true,
                role: "pm",
                profile: { city: "LA" },
                tags: ["beta"],
            },
        });

        const hostA = document.createElement("div");
        const hostB = document.createElement("div");
        document.body.append(hostA, hostB);

        const appA = mount(FormRenderer, {
            target: hostA,
            props: { engine: engineA, renderers: referenceRenderers },
        });
        const appB = mount(FormRenderer, {
            target: hostB,
            props: { engine: engineB, renderers: referenceRenderers },
        });
        flushSync();

        try {
            // Verify distinct container description IDs across two mounted forms
            const descA = hostA.querySelector(
                `#${CSS.escape(engineA.field("profile").ids.description)}`,
            );
            const descB = hostB.querySelector(
                `#${CSS.escape(engineB.field("profile").ids.description)}`,
            );
            expect(descA?.textContent).toBe("User profile");
            expect(descB?.textContent).toBe("User profile");
            expect(descA?.id).not.toBe(descB?.id);

            // Text input interaction
            const titleInput = hostA.querySelector<HTMLInputElement>(
                `#${CSS.escape(engineA.field("title").ids.input)}`,
            )!;
            expect(titleInput.value).toBe("Initial");
            titleInput.value = "Updated";
            titleInput.dispatchEvent(new Event("input", { bubbles: true }));
            flushSync();
            expect(engineA.field("title").get().value).toBe("Updated");

            // Number input invalid draft -> error -> valid recovery
            const countInput = hostA.querySelector<HTMLInputElement>(
                `#${CSS.escape(engineA.field("count").ids.input)}`,
            )!;
            countInput.dispatchEvent(new FocusEvent("focus"));
            countInput.value = "abc";
            countInput.dispatchEvent(new Event("input", { bubbles: true }));
            flushSync();
            expect(engineA.field("count").get().severity).toBe("error");
            countInput.value = "42";
            countInput.dispatchEvent(new Event("input", { bubbles: true }));
            flushSync();
            expect(engineA.field("count").get().value).toBe(42);
            expect(engineA.field("count").get().severity).toBeNull();

            // Boolean checkbox toggle
            const agreeInput = hostA.querySelector<HTMLInputElement>(
                `#${CSS.escape(engineA.field("agree").ids.input)}`,
            )!;
            agreeInput.checked = true;
            agreeInput.dispatchEvent(new Event("change", { bubbles: true }));
            flushSync();
            expect(engineA.field("agree").get().value).toBe(true);

            // Array append button
            const addBtn = [...hostA.querySelectorAll("button")].find(
                (b) => b.textContent?.trim() === "Add",
            )!;
            addBtn.click();
            flushSync();
            expect(engineA.array("tags").get().rows.length).toBe(2);
        } finally {
            await unmount(appA);
            await unmount(appB);
            hostA.remove();
            hostB.remove();
        }
    });

    test("re-resolves live mounted nodes when a higher-ranked renderer is registered after mount", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "svelte-hot-swap",
            structure: [
                {
                    id: "badge",
                    kind: "field",
                    fieldType: "text",
                    label: "Badge",
                },
            ],
        };
        const engine = createSvelteWebFormEngine({
            schema,
            values: { badge: "VIP" },
        });
        const registry = referenceRenderers.extend({});

        const host = document.createElement("div");
        document.body.append(host);
        const app = mount(FormRenderer, {
            target: host,
            props: { engine, renderers: registry },
        });
        flushSync();

        try {
            expect(host.querySelector("input")).not.toBeNull();
            expect(host.querySelector("[data-custom-badge]")).toBeNull();

            registry.register(
                CustomBadgeRenderer,
                rankWith(100, isFieldType("text")),
            );
            flushSync();

            expect(host.querySelector("[data-custom-badge]")?.textContent).toBe(
                "BADGE:VIP",
            );
        } finally {
            await unmount(app);
            host.remove();
        }
    });

    test("matches Node SSR HTML & field/row IDs when resuming state in Chromium", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "svelte-ssr-parity",
            structure: [
                {
                    id: "email",
                    kind: "field",
                    fieldType: "text",
                    label: "Email",
                    description: "Work email",
                    conditions: { required: true },
                },
                {
                    id: "items",
                    kind: "array",
                    label: "Items",
                    item: {
                        id: "row",
                        kind: "group",
                        dataScope: true,
                        children: [
                            {
                                id: "name",
                                kind: "field",
                                fieldType: "text",
                                label: "Item Name",
                            },
                        ],
                    },
                },
            ],
        };
        const ssr = await (
            commands as unknown as {
                renderSvelteWebSsr: (
                    s: FormSchema,
                    v: Record<string, unknown>,
                    p: string,
                ) => Promise<{
                    html: string;
                    exported: unknown;
                    emailIds: { input: string; label: string };
                    rowIds: { input: string; label: string };
                }>;
            }
        ).renderSvelteWebSsr(
            schema,
            { email: "ada@example.com", items: [{ name: "Widget" }] },
            "ssr-sv",
        );

        const clientEngine = createSvelteWebFormEngine({
            schema,
            idPrefix: "ssr-sv",
            resume: ssr.exported as never,
        });
        expect(clientEngine.field("email").ids).toEqual(ssr.emailIds);
        expect(clientEngine.field("items[0].name").ids).toEqual(ssr.rowIds);

        const host = document.createElement("div");
        document.body.append(host);
        const app = mount(FormRenderer, {
            target: host,
            props: {
                engine: clientEngine,
                renderers: referenceRenderers,
                dev: false,
            },
        });
        flushSync();

        const normalize = (container: HTMLElement): string => {
            const clone = container.cloneNode(true) as HTMLElement;
            // Sync live input `.value` properties to `value` attributes so
            // client DOM serialization matches SSR HTML attribute serialization,
            // and sort attributes so attribute insertion order doesn't differ.
            const origInputs = container.querySelectorAll("input");
            const cloneInputs = clone.querySelectorAll("input");
            origInputs.forEach((orig, idx) => {
                cloneInputs[idx]?.setAttribute("value", orig.value);
            });
            for (const el of clone.querySelectorAll("*")) {
                const attrs = [...el.attributes].sort((a, b) =>
                    a.name.localeCompare(b.name),
                );
                for (const attr of attrs) {
                    el.removeAttribute(attr.name);
                }
                for (const attr of attrs) {
                    el.setAttribute(attr.name, attr.value);
                }
            }
            return clone.innerHTML
                .replace(/<!--[\s\S]*?-->/g, "")
                .replace(/\s+/g, " ")
                .trim();
        };

        try {
            const ssrContainer = document.createElement("div");
            ssrContainer.innerHTML = ssr.html;
            expect(normalize(host)).toBe(normalize(ssrContainer));

            const clientRowInput = host.querySelector<HTMLInputElement>(
                `#${CSS.escape(ssr.rowIds.input)}`,
            );
            expect(clientRowInput?.value).toBe("Widget");
        } finally {
            await unmount(app);
            host.remove();
            clientEngine.dispose();
        }
    });

    test("FormRenderer preserves mounted DOM nodes for unchanged fields across engine rebuild", async () => {
        const schemaA: FormSchema = {
            schemaVersion: "1.0",
            formId: "svelte-swap-preserve",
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
            formId: "svelte-swap-preserve",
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

        const engineA = createSvelteWebFormEngine({
            schema: schemaA,
            values: { title: "Hello" },
        });
        const engineB = createSvelteWebFormEngine({
            schema: schemaB,
            values: { title: "Hello" },
        });

        const { default: EngineSwapHost } =
            await import("./__tests__/EngineSwapHost.svelte");
        const host = document.createElement("div");
        document.body.append(host);
        const app = mount(EngineSwapHost, {
            target: host,
            props: {
                initialEngine: engineA,
                renderers: referenceRenderers,
            },
        }) as { readonly setEngine: (next: typeof engineA) => void };
        flushSync();

        try {
            const titleBefore = host.querySelector<HTMLInputElement>(
                '[data-testid="title"]',
            );
            const noteBefore = host.querySelector<HTMLInputElement>(
                '[data-testid="note"]',
            );
            expect(titleBefore).not.toBeNull();
            expect(noteBefore).not.toBeNull();

            app.setEngine(engineB);
            flushSync();

            const titleAfter = host.querySelector<HTMLInputElement>(
                '[data-testid="title"]',
            );
            const noteAfter = host.querySelector<HTMLInputElement>(
                '[data-testid="note"]',
            );
            const extraAfter = host.querySelector<HTMLInputElement>(
                '[data-testid="extra"]',
            );
            expect(titleAfter).toBe(titleBefore);
            expect(noteAfter).toBe(noteBefore);
            expect(extraAfter).not.toBeNull();
            expect(
                host.querySelector(`label[for="${titleAfter!.id}"]`)
                    ?.textContent,
            ).toBe("Title B");
        } finally {
            await unmount(app);
            host.remove();
            engineA.dispose();
            engineB.dispose();
        }
    });

    test("FormRenderer handles fieldType changes, kind changes, group child mutations, and disjoint schema swaps across engine rebuilds", async () => {
        const schema1: FormSchema = {
            schemaVersion: "1.0",
            formId: "svelte-swap-regressions",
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
            formId: "svelte-swap-regressions",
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
            formId: "svelte-swap-regressions",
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
            formId: "svelte-swap-disjoint",
            structure: [
                {
                    kind: "field",
                    id: "other",
                    fieldType: "boolean",
                    label: "Other Flag",
                },
            ],
        };

        const e1 = createSvelteWebFormEngine({
            schema: schema1,
            values: { morph: "hi", a: "keep-me", b: "bye" },
        });
        const e2 = createSvelteWebFormEngine({
            schema: schema2,
            values: { morph: "y", a: "still-here", c: "added" },
        });
        const e3 = createSvelteWebFormEngine({
            schema: schema3,
            values: { sec: { a: "scoped-val" } },
        });
        const e4 = createSvelteWebFormEngine({
            schema: schema4,
            values: { other: true },
        });

        const { default: EngineSwapHost } =
            await import("./__tests__/EngineSwapHost.svelte");
        const host = document.createElement("div");
        document.body.append(host);
        const app = mount(EngineSwapHost, {
            target: host,
            props: {
                initialEngine: e1,
                renderers: referenceRenderers,
            },
        }) as { readonly setEngine: (next: typeof e1) => void };
        flushSync();

        try {
            const aBefore =
                host.querySelector<HTMLInputElement>('[data-testid="a"]');
            expect(aBefore?.value).toBe("keep-me");
            expect(host.querySelector('[data-testid="morph"]')?.tagName).toBe(
                "INPUT",
            );

            app.setEngine(e2);
            flushSync();
            expect(host.querySelector('[data-testid="morph"]')?.tagName).toBe(
                "SELECT",
            );
            const aAfter2 =
                host.querySelector<HTMLInputElement>('[data-testid="a"]');
            expect(aAfter2).toBe(aBefore);
            expect(aAfter2?.value).toBe("still-here");
            expect(host.querySelector('[data-testid="b"]')).toBeNull();
            expect(
                host.querySelector<HTMLInputElement>('[data-testid="c"]')
                    ?.value,
            ).toBe("added");

            app.setEngine(e3);
            flushSync();
            expect(host.textContent).toContain("Morph Banner");
            expect(host.textContent).toContain("Now a callout");
            expect(
                host.querySelector<HTMLInputElement>('[data-testid="sec.a"]')
                    ?.value,
            ).toBe("scoped-val");

            app.setEngine(e4);
            flushSync();
            expect(host.querySelector('[data-testid="sec.a"]')).toBeNull();
            const otherCheckbox = host.querySelector<HTMLInputElement>(
                '[data-testid="other"]',
            );
            expect(otherCheckbox?.type).toBe("checkbox");
            expect(otherCheckbox?.checked).toBe(true);
        } finally {
            await unmount(app);
            host.remove();
            e1.dispose();
            e2.dispose();
            e3.dispose();
            e4.dispose();
        }
    });
});
