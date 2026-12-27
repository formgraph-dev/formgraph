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

    test("matches Node SSR HTML & field IDs when resuming state in Chromium", async () => {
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
                }>;
            }
        ).renderSvelteWebSsr(schema, { email: "ada@example.com" }, "ssr-sv");

        const clientEngine = createSvelteWebFormEngine({
            schema,
            idPrefix: "ssr-sv",
            resume: ssr.exported as never,
        });
        expect(clientEngine.field("email").ids).toEqual(ssr.emailIds);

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

        try {
            const ssrContainer = document.createElement("div");
            ssrContainer.innerHTML = ssr.html;
            const ssrInput = ssrContainer.querySelector("input");
            const clientInput = host.querySelector("input");
            expect(ssrInput?.id).toBe(clientInput?.id);
            expect(ssrInput?.getAttribute("aria-describedby")).toBe(
                clientInput?.getAttribute("aria-describedby"),
            );
            expect(ssrInput?.getAttribute("value")).toBe("ada@example.com");
            expect(clientInput?.value).toBe("ada@example.com");
        } finally {
            await unmount(app);
            host.remove();
            clientEngine.dispose();
        }
    });
});
