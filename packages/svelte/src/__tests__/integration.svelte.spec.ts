import { shallowEqual } from "@formgraph/binding-core";
import type { Readable } from "@formgraph/engine/core";
import type { FormSchema } from "@formgraph/schema";
import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";

import { createSvelteFormEngine } from "../platform.js";
import {
    registerElement,
    toStore,
    useReadable,
    useRegisterElement,
    useTracked,
} from "../primitives.svelte.js";
import { defineRenderers } from "../registry.svelte.js";

function createTestReadable<T>(initial: T): {
    readonly readable: Readable<T>;
    readonly set: (next: T) => void;
    readonly listenerCount: () => number;
} {
    let value = initial;
    const listeners = new Set<() => void>();
    return {
        readable: {
            get: () => value,
            subscribe: (fn: () => void) => {
                listeners.add(fn);
                return () => {
                    listeners.delete(fn);
                };
            },
        },
        set: (next: T) => {
            value = next;
            for (const fn of Array.from(listeners)) {
                fn();
            }
        },
        listenerCount: () => listeners.size,
    };
}

const SCHEMA: FormSchema = {
    schemaVersion: "1.0",
    formId: "svelte-integration",
    structure: [
        { id: "first", kind: "field", fieldType: "text", label: "First" },
        { id: "last", kind: "field", fieldType: "text", label: "Last" },
    ],
};

describe("@formgraph/svelte reactive primitives", () => {
    it("bridges Readable<T> via useReadable (.current and $store subscribe)", () => {
        const src = createTestReadable("alpha");
        const seen: string[] = [];

        const cleanup = $effect.root(() => {
            const bound = useReadable(src.readable);
            $effect(() => {
                seen.push(bound.current);
            });
        });

        flushSync();
        expect(seen).toEqual(["alpha"]);
        expect(src.listenerCount()).toBe(1);

        src.set("beta");
        flushSync();
        expect(seen).toEqual(["alpha", "beta"]);

        cleanup();
        flushSync();
        expect(src.listenerCount()).toBe(0);

        // Svelte $store contract: immediate initial emit + updates
        const storeValues: string[] = [];
        const store = toStore(src.readable);
        const unsub = store.subscribe((v) => storeValues.push(v));
        expect(storeValues).toEqual(["beta"]);
        src.set("gamma");
        expect(storeValues).toEqual(["beta", "gamma"]);
        unsub();
        expect(src.listenerCount()).toBe(0);
    });

    it("tracks dynamic engine reads with useTracked and custom equality", () => {
        const engine = createSvelteFormEngine({
            schema: SCHEMA,
            values: { first: "Ada", last: "Lovelace" },
        });
        const snapshots: Array<{ full: string }> = [];

        const cleanup = $effect.root(() => {
            const tracked = useTracked(() => {
                const first = engine.field("first").get().value;
                const last = engine.field("last").get().value;
                return {
                    full: `${typeof first === "string" ? first : ""} ${typeof last === "string" ? last : ""}`,
                };
            }, shallowEqual);
            $effect(() => {
                snapshots.push(tracked.current);
            });
        });

        flushSync();
        expect(snapshots).toEqual([{ full: "Ada Lovelace" }]);

        engine.field("first").set("Grace");
        flushSync();
        expect(snapshots).toEqual([
            { full: "Ada Lovelace" },
            { full: "Grace Lovelace" },
        ]);

        // Unrelated touch does not re-trigger shallowEqual-identical result
        engine.field("first").handlers.onBlur();
        flushSync();
        expect(snapshots).toHaveLength(2);

        cleanup();
        engine.dispose();
    });

    it("invalidates reactive registry resolution when register() is called", () => {
        const engine = createSvelteFormEngine({ schema: SCHEMA });
        const firstNode = engine.resolveNode("first")!;
        const DummyA = (() => {}) as never;
        const DummyB = (() => {}) as never;
        const registry = defineRenderers({ field: { text: DummyA } });
        const resolvedComponents: unknown[] = [];

        const cleanup = $effect.root(() => {
            $effect(() => {
                resolvedComponents.push(registry.resolve(firstNode).component);
            });
        });

        flushSync();
        expect(resolvedComponents).toEqual([DummyA]);

        registry.register(DummyB, () => 100);
        flushSync();
        expect(resolvedComponents).toEqual([DummyA, DummyB]);

        cleanup();
        engine.dispose();
    });

    it("supports registerElement Svelte action and useRegisterElement attachment", () => {
        const registered: unknown[] = [];
        const unregistered: unknown[] = [];
        const makeCtrl = (tag: string) => ({
            registerElement(el: unknown) {
                registered.push([tag, el]);
                return () => {
                    unregistered.push([tag, el]);
                };
            },
        });

        const c1 = makeCtrl("c1");
        const c2 = makeCtrl("c2");
        const node = { id: "input-1" };

        const action = registerElement(node, c1);
        expect(registered).toEqual([["c1", node]]);
        action.update(c2);
        expect(unregistered).toEqual([["c1", node]]);
        expect(registered).toEqual([
            ["c1", node],
            ["c2", node],
        ]);
        action.destroy();
        expect(unregistered).toEqual([
            ["c1", node],
            ["c2", node],
        ]);

        const attach = useRegisterElement(() => c1);
        const detach = attach(node);
        expect(registered).toHaveLength(3);
        detach();
        expect(unregistered).toHaveLength(3);
    });

    it("re-subscribes SvelteReadable.subscribe() when reactive getter target changes", () => {
        const engine = createSvelteFormEngine({
            schema: SCHEMA,
            values: { first: "Ada", second: "Grace" },
        });
        let activePath = $state<"first" | "second">("first");
        const seen: unknown[] = [];

        const readable = useReadable(() => engine.field(activePath));
        const unsub = readable.subscribe((snap) => {
            seen.push(snap.value);
        });

        expect(seen).toEqual(["Ada"]);

        engine.field("first").set("Ada2");
        expect(seen).toEqual(["Ada", "Ada2"]);

        activePath = "second";
        flushSync();
        expect(seen).toEqual(["Ada", "Ada2", "Grace"]);

        // Old target mutations no longer emit; new target mutations do.
        engine.field("first").set("Ada3");
        expect(seen).toEqual(["Ada", "Ada2", "Grace"]);

        engine.field("second").set("Grace2");
        expect(seen).toEqual(["Ada", "Ada2", "Grace", "Grace2"]);

        unsub();
        engine.dispose();
    });

    it("observes synchronous source mutations made inside initial subscribe() callback", () => {
        const src = createTestReadable(0);
        const seen: number[] = [];
        const store = toStore(src.readable);
        const unsub = store.subscribe((v) => {
            seen.push(v);
            if (v === 0) {
                src.set(1);
            }
        });
        expect(seen).toEqual([0, 1]);
        unsub();
    });
});
