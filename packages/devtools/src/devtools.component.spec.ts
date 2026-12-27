import { createFormEngine, createRegistry } from "@formgraph/engine";
import { debug } from "@formgraph/engine/plugins/debug";
import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import type { FormSchema } from "@formgraph/schema";
import { describe, expect, test } from "vitest";

import {
    defineDevtoolsElement,
    type FormGraphDevtoolsElement,
} from "./element.js";
import { mountDevtools } from "./panel.js";

const BROWSER_SCHEMA: FormSchema = {
    schemaVersion: "1.0",
    formId: "devtools-browser",
    structure: [
        {
            id: "country",
            kind: "field",
            fieldType: "text",
            label: "Country",
            conditions: { required: true },
        },
        {
            id: "state",
            kind: "field",
            fieldType: "text",
            label: "State",
            conditions: {
                visible: {
                    lang: "json-logic",
                    expr: { "==": [{ var: "/country" }, "US"] },
                },
            },
        },
        {
            id: "secret",
            kind: "field",
            fieldType: "text",
            label: "Secret",
        },
    ],
};

function createBrowserEngine() {
    const registry = createRegistry()
        .evaluator("json-logic", createJsonLogicEvaluator())
        .plugin(debug);
    return createFormEngine({
        schema: BROWSER_SCHEMA,
        registry,
        plugins: {
            debug: {
                capture: { values: true, notices: true },
                redact: { values: ["/secret"] },
            },
        },
        values: { country: "US", state: "NY", secret: "top-secret" },
    });
}

describe("@formgraph/devtools browser inspector UI", () => {
    test("renders state, redaction badges, DAG navigation, live timeline, and notices in Chromium", async () => {
        const engine = createBrowserEngine();
        const host = document.createElement("div");
        document.body.append(host);

        const handle = mountDevtools(host, {
            source: engine.debug,
            theme: "dark",
        });

        try {
            const header = host.querySelector('[data-testid="fg-dt-header"]');
            expect(header?.textContent).toContain("devtools-browser");
            expect(
                host.querySelector('[data-testid="fg-dt-status"]')?.textContent,
            ).toBe("CONNECTED");

            // Inspect captured field
            const countryRow = host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-field-row-country"]',
            );
            countryRow?.click();
            expect(
                host.querySelector('[data-testid="fg-dt-value-state"]')
                    ?.textContent,
            ).toBe("CAPTURED");
            expect(
                host.querySelector('[data-testid="fg-dt-value-value"]')
                    ?.textContent,
            ).toContain('"US"');

            // Inspect redacted field
            const secretRow = host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-field-row-secret"]',
            );
            secretRow?.click();
            expect(
                host.querySelector('[data-testid="fg-dt-value-state"]')
                    ?.textContent,
            ).toBe("REDACTED");
            expect(host.textContent).not.toContain("top-secret");

            // Jump from field to DAG tab
            const stateRow = host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-field-row-state"]',
            );
            stateRow?.click();
            host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-jump-graph"]',
            )?.click();

            const upEdge = host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-edge-up-country-visible"]',
            );
            expect(upEdge).not.toBeNull();
            upEdge?.click();
            expect(
                host.querySelector('[data-testid="fg-dt-graph-detail"]')
                    ?.textContent,
            ).toContain("country");

            // Live timeline updates on engine write
            host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-tab-timeline"]',
            )?.click();
            const beforeEventCount = host.querySelectorAll(
                'details[data-testid^="fg-dt-event-"]',
            ).length;
            engine.field("country").set("");
            engine.validate();
            await Promise.resolve();

            const afterEventCount = host.querySelectorAll(
                'details[data-testid^="fg-dt-event-"]',
            ).length;
            expect(afterEventCount).toBeGreaterThan(beforeEventCount);

            // Notices tab shows validation error for required empty country
            host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-tab-notices"]',
            )?.click();
            const noticeRow = host.querySelector<HTMLButtonElement>(
                '[data-testid="fg-dt-notice-field-country"]',
            );
            expect(noticeRow).not.toBeNull();
        } finally {
            handle.dispose();
            host.remove();
            engine.dispose();
        }
    });

    test("mounts via <formgraph-devtools> Shadow DOM custom element", () => {
        defineDevtoolsElement();
        const engine = createBrowserEngine();
        const el = document.createElement(
            "formgraph-devtools",
        ) as FormGraphDevtoolsElement;
        el.setAttribute("theme", "light");
        el.source = engine.debug;
        document.body.append(el);

        try {
            const shadow = el.shadowRoot;
            expect(shadow).not.toBeNull();
            const root = shadow?.querySelector<HTMLElement>(
                '[data-testid="fg-devtools"]',
            );
            expect(root?.dataset.theme).toBe("light");
            expect(
                shadow?.querySelector('[data-testid="fg-dt-header"]')
                    ?.textContent,
            ).toContain("devtools-browser");
        } finally {
            el.remove();
            engine.dispose();
        }
    });

    test("reference-counts shared light-DOM styles and preserves focus across multiple panels", async () => {
        const engineA = createBrowserEngine();
        const engineB = createBrowserEngine();
        const hostA = document.createElement("div");
        const hostB = document.createElement("div");
        document.body.append(hostA, hostB);

        const handleA = mountDevtools(hostA, { source: engineA.debug });
        const handleB = mountDevtools(hostB, { source: engineB.debug });

        try {
            expect(
                document.head.querySelectorAll(
                    "style[data-formgraph-devtools-styles]",
                ).length,
            ).toBe(1);

            const searchA = hostA.querySelector<HTMLInputElement>(
                '[data-testid="fg-dt-field-search"]',
            );
            expect(searchA).not.toBeNull();
            searchA?.focus();
            expect(document.activeElement).toBe(searchA);

            // Live event in engineB re-renders Panel B — must not steal focus from Panel A.
            engineB.field("country").set("CA");
            await Promise.resolve();
            expect(document.activeElement).toBe(searchA);

            handleA.dispose();
            // Second panel is still mounted — style tag must remain!
            expect(
                document.head.querySelectorAll(
                    "style[data-formgraph-devtools-styles]",
                ).length,
            ).toBe(1);

            handleB.dispose();
            // Last panel disposed — style tag cleaned up!
            expect(
                document.head.querySelectorAll(
                    "style[data-formgraph-devtools-styles]",
                ).length,
            ).toBe(0);
        } finally {
            handleA.dispose();
            handleB.dispose();
            hostA.remove();
            hostB.remove();
            engineA.dispose();
            engineB.dispose();
        }
    });

    test("injects styles into an ancestor ShadowRoot, preserves expanded timeline details, and shows unloaded notices", async () => {
        const engine = createBrowserEngine();
        const shadowHost = document.createElement("div");
        const shadowRoot = shadowHost.attachShadow({ mode: "open" });
        const innerTarget = document.createElement("div");
        shadowRoot.append(innerTarget);
        document.body.append(shadowHost);

        const handle = mountDevtools(innerTarget, {
            source: engine.debug,
            pageSize: 1,
        });

        try {
            // Styles must be injected into the ancestor ShadowRoot, not document.head.
            expect(
                shadowRoot.querySelectorAll(
                    "style[data-formgraph-devtools-styles]",
                ).length,
            ).toBe(1);
            expect(
                document.head.querySelectorAll(
                    "style[data-formgraph-devtools-styles]",
                ).length,
            ).toBe(0);

            // Notices tab must indicate unloaded fields and allow loading more.
            innerTarget
                .querySelector<HTMLButtonElement>(
                    '[data-testid="fg-dt-tab-notices"]',
                )
                ?.click();
            expect(
                innerTarget.querySelector(
                    '[data-testid="fg-dt-notices-load-more"]',
                ),
            ).not.toBeNull();

            // Timeline preserves expanded <details> across live renders.
            innerTarget
                .querySelector<HTMLButtonElement>(
                    '[data-testid="fg-dt-tab-timeline"]',
                )
                ?.click();
            engine.field("country").set("CA");
            await Promise.resolve();

            const firstDetails = innerTarget.querySelector<HTMLDetailsElement>(
                'details[data-testid^="fg-dt-event-"]',
            );
            expect(firstDetails).not.toBeNull();
            const openTestId = firstDetails?.dataset.testid;
            // Open without dispatching `toggle` synchronously to verify the microtask race is handled.
            if (firstDetails) {
                firstDetails.open = true;
            }

            engine.field("country").set("MX");
            await Promise.resolve();

            const sameDetails = innerTarget.querySelector<HTMLDetailsElement>(
                `details[data-testid="${openTestId}"]`,
            );
            expect(sameDetails?.open).toBe(true);
        } finally {
            handle.dispose();
            shadowHost.remove();
            engine.dispose();
        }
    });
});
