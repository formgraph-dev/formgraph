import {
    mountDevtools,
    type DevtoolsHandle,
    type DevtoolsTheme,
} from "./panel.js";
import type { DevtoolsSource } from "./protocol.js";

export const DEFAULT_DEVTOOLS_TAG = "formgraph-devtools" as const;

export interface FormGraphDevtoolsElement extends HTMLElement {
    source: DevtoolsSource | null;
    theme: DevtoolsTheme;
}

/**
 * Registers the `<formgraph-devtools>` Shadow DOM custom element so any
 * framework (React, Vue, Solid, Svelte, vanilla HTML) can embed the read-only
 * inspector UI without framework-specific wrappers.
 *
 * Safe to call in SSR / non-DOM environments (no-op when `customElements` is
 * unavailable) and idempotent if already registered.
 */
export function defineDevtoolsElement(
    tagName: string = DEFAULT_DEVTOOLS_TAG,
): void {
    if (
        typeof globalThis.customElements === "undefined" ||
        typeof globalThis.HTMLElement === "undefined"
    ) {
        return;
    }
    if (globalThis.customElements.get(tagName)) {
        return;
    }

    class FormGraphDevtoolsEl
        extends globalThis.HTMLElement
        implements FormGraphDevtoolsElement
    {
        static observedAttributes = ["theme"];

        #shadow: ShadowRoot;
        #source: DevtoolsSource | null = null;
        #theme: DevtoolsTheme = "dark";
        #handle: DevtoolsHandle | null = null;

        constructor() {
            super();
            this.#shadow = this.attachShadow({ mode: "open" });
        }

        get source(): DevtoolsSource | null {
            return this.#source;
        }

        set source(value: DevtoolsSource | null) {
            if (this.#source === value) return;
            this.#source = value;
            if (this.isConnected) {
                this.#remount();
            }
        }

        get theme(): DevtoolsTheme {
            return this.#theme;
        }

        set theme(value: DevtoolsTheme) {
            this.#theme = value === "light" ? "light" : "dark";
            this.#handle?.setTheme(this.#theme);
        }

        connectedCallback(): void {
            const attrTheme = this.getAttribute("theme");
            if (attrTheme === "light" || attrTheme === "dark") {
                this.#theme = attrTheme;
            }
            this.#remount();
        }

        disconnectedCallback(): void {
            this.#teardown();
        }

        attributeChangedCallback(
            name: string,
            _oldValue: string | null,
            newValue: string | null,
        ): void {
            if (name === "theme") {
                this.theme = newValue === "light" ? "light" : "dark";
            }
        }

        #teardown(): void {
            if (this.#handle) {
                this.#handle.dispose();
                this.#handle = null;
            }
        }

        #remount(): void {
            this.#teardown();
            if (!this.#source) return;
            this.#handle = mountDevtools(this.#shadow, {
                source: this.#source,
                theme: this.#theme,
                injectStyles: true,
            });
        }
    }

    globalThis.customElements.define(tagName, FormGraphDevtoolsEl);
}
