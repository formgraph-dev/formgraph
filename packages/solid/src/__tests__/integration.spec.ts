import {
    createFormEngine,
    createRegistry,
    type FormEngine,
} from "@formgraph/engine";
import { wizard } from "@formgraph/plugins/wizard";
import type { DataPath, FormSchema } from "@formgraph/schema";
import {
    createComponent,
    createEffect,
    createRoot,
    createSignal,
    flush,
} from "solid-js";
import { describe, expect, test } from "vitest";

import {
    createSolidFormEngine,
    FormProvider,
    ScopeProvider,
    shallowEqual,
    useFormArray,
    useFormContent,
    useFormDynamicGroup,
    useFormField,
    useFormState,
    useFormEngineAccessor,
    useReadable,
    useRegisterElement,
    useFormScope,
    useFormScopeController,
    useTracked,
    useFormWizard,
} from "../index.js";

const BASIC_SCHEMA: FormSchema = {
    formId: "solid-int-basic",
    schemaVersion: "1.0",
    nodes: [
        { id: "first", kind: "field", fieldType: "text", label: "First" },
        { id: "last", kind: "field", fieldType: "text", label: "Last" },
        {
            id: "address",
            kind: "group",
            nodes: [
                { id: "city", kind: "field", fieldType: "text", label: "City" },
            ],
        },
        {
            id: "items",
            kind: "array",
            item: {
                id: "item",
                kind: "group",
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
        {
            id: "note",
            kind: "content",
            label: "Important note",
            description: "Read carefully",
        },
    ],
};

function evaluateTree(node: unknown): void {
    createEffect(
        () => {
            let cur = node;
            while (typeof cur === "function") {
                cur = (cur as () => unknown)();
            }
            return cur;
        },
        () => {},
    );
}

describe("@formgraph/solid integration", () => {
    test("useFormField subscribes to engine mutations and updates synchronously on flush", () => {
        const engine = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { first: "Ada" },
        });

        let fieldHandle!: ReturnType<typeof useFormField<string | null>>;
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            evaluateTree(
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        fieldHandle = useFormField<string | null>("first");
                        return null;
                    },
                }),
            );
        });
        flush();
        expect(fieldHandle.state().value).toBe("Ada");

        fieldHandle.setValue("Grace");
        flush();
        expect(fieldHandle.state().value).toBe("Grace");
        expect(engine.field("first").get().value).toBe("Grace");
        dispose();
    });

    test("useFormField selector tracks reactive Solid signals captured inside selector", () => {
        const engine = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { first: "Ada" },
        });

        const [prefix, setPrefix] = createSignal("Hello");
        let observed = "";
        let dispose!: () => void;

        createRoot((d) => {
            dispose = d;
            const tree = createComponent(FormProvider, {
                engine,
                get children() {
                    const { state } = useFormField<string | null, string>(
                        "first",
                        (s) => `${prefix()}: ${s.value ?? ""}`,
                    );
                    createEffect(
                        () => state(),
                        (val) => {
                            observed = val;
                        },
                    );
                    return null;
                },
            });
            evaluateTree(tree);
        });

        flush();
        expect(observed).toBe("Hello: Ada");

        setPrefix("Welcome");
        flush();
        expect(observed).toBe("Welcome: Ada");

        engine.field("first").set("Grace");
        flush();
        expect(observed).toBe("Welcome: Grace");

        dispose();
    });

    test("FormProvider propagates reactive engine and scope changes", () => {
        const engineA = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { first: "Alpha", address: { city: "Paris" } },
        });
        const engineB = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { first: "Beta", address: { city: "Tokyo" } },
        });

        const [activeEngine, setActiveEngine] =
            createSignal<FormEngine>(engineA);
        const [activeScope, setActiveScope] = createSignal<
            ReturnType<FormEngine["scope"]> | null | undefined
        >(undefined);

        let seenValue: unknown;
        let seenScopePath: string | null = null;
        let seenEngineId = "";
        let dispose!: () => void;

        createRoot((d) => {
            dispose = d;
            const tree = createComponent(FormProvider, {
                get engine() {
                    return activeEngine();
                },
                get scope() {
                    return activeScope();
                },
                get children() {
                    const engineAccessor = useFormEngineAccessor();
                    const scope = useFormScope();
                    const { state } = useFormField("first");
                    expect(engineAccessor()).toBe(activeEngine());

                    createEffect(
                        () =>
                            [
                                state().value,
                                scope()?.path ?? null,
                                engineAccessor().schema.formId,
                            ] as const,
                        ([val, sp, id]) => {
                            seenValue = val;
                            seenScopePath = sp;
                            seenEngineId = id;
                        },
                    );
                    return null;
                },
            });
            evaluateTree(tree);
        });

        flush();
        expect(seenValue).toBe("Alpha");
        expect(seenScopePath).toBeNull();
        expect(seenEngineId).toBe("solid-int-basic");

        setActiveEngine(engineB);
        flush();
        expect(seenValue).toBe("Beta");

        setActiveScope(engineB.scope("address"));
        flush();
        expect(seenScopePath).toBe("address");

        setActiveScope(null);
        flush();
        expect(seenScopePath).toBeNull();

        dispose();
    });

    test("ScopeProvider resolves relative field paths", () => {
        const engine = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { address: { city: "London" } },
        });

        let ran = false;
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            evaluateTree(
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        return createComponent(ScopeProvider, {
                            path: "address" as DataPath,
                            get children() {
                                ran = true;
                                const { state } = useFormField<string | null>(
                                    "./city",
                                );
                                const { state: scopeState } =
                                    useFormScopeController();
                                expect(scopeState().path).toBe("address");
                                expect(state().value).toBe("London");
                                return null;
                            },
                        });
                    },
                }),
            );
        });
        flush();
        expect(ran).toBe(true);
        dispose();
    });

    test("useFormState and useFormArray reflect mutations", () => {
        const engine = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { items: [{ title: "One" }] },
        });

        let dirty!: () => boolean;
        let arr!: {
            readonly state: () => { readonly rows: readonly unknown[] };
            readonly append: (item: { readonly title: string }) => void;
            readonly remove: (index: number) => void;
        };
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            evaluateTree(
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        dirty = useFormState("dirty");
                        arr = useFormArray("items");
                        return null;
                    },
                }),
            );
        });
        flush();
        expect(dirty()).toBe(false);
        expect(arr.state().rows).toHaveLength(1);

        arr.append({ title: "Two" });
        flush();
        expect(arr.state().rows).toHaveLength(2);
        expect(dirty()).toBe(true);

        arr.remove(0);
        flush();
        expect(arr.state().rows).toHaveLength(1);
        dispose();
    });

    test("useFormContent distinguishes zero-arity selector from explicit scope options", () => {
        const engine = createSolidFormEngine({ schema: BASIC_SCHEMA });

        let ran = false;
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            evaluateTree(
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        ran = true;
                        const fixed = useFormContent("note", () => "fixed");
                        expect(fixed.state()).toBe("fixed");

                        const scoped = useFormContent("note", {
                            scopePath: undefined,
                        });
                        expect(scoped.state().label).toBe("Important note");
                        return null;
                    },
                }),
            );
        });
        flush();
        expect(ran).toBe(true);
        dispose();
    });

    test("useTracked tracks observed Readable.get() calls and respects equality", () => {
        const engine = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { first: "Ada", last: "Lovelace" },
        });

        let runs = 0;
        let seen = "";
        let dispose!: () => void;

        createRoot((d) => {
            dispose = d;
            const fullName = useTracked(() => {
                runs++;
                const f =
                    (engine.field("first").get().value as string | null) ?? "";
                const l =
                    (engine.field("last").get().value as string | null) ?? "";
                return `${f} ${l}`.trim();
            });
            createEffect(
                () => fullName(),
                (val) => {
                    seen = val;
                },
            );
        });

        flush();
        expect(seen).toBe("Ada Lovelace");
        const initialRuns = runs;

        // Unobserved field mutation should not re-run
        engine.field("address.city").set("London");
        flush();
        expect(runs).toBe(initialRuns);

        engine.field("first").set("Grace");
        flush();
        expect(seen).toBe("Grace Lovelace");
        expect(runs).toBeGreaterThan(initialRuns);

        dispose();
    });

    test("useFormState supports nested key-path tuple selectors with fine-grained updates", () => {
        const schema: FormSchema = {
            formId: "solid-path-selector-test",
            schemaVersion: "1.0",
            validation: { mode: "change", revalidate: "change" },
            nodes: [
                {
                    id: "name",
                    kind: "field",
                    fieldType: "text",
                    conditions: { required: true },
                },
                { id: "note", kind: "field", fieldType: "text" },
            ],
        };

        const engine = createFormEngine({
            schema,
            values: { name: "Ada", note: "" },
        });

        let effectRuns = 0;
        let observedErrors = -1;
        let dispose!: () => void;

        createRoot((d) => {
            dispose = d;
            const tree = createComponent(FormProvider, {
                engine: engine as unknown as FormEngine,
                get children() {
                    const errorCount = useFormState(["counts", "error"]);
                    createEffect(
                        () => errorCount(),
                        (n) => {
                            effectRuns++;
                            observedErrors = n;
                        },
                    );
                    return null;
                },
            });
            evaluateTree(tree);
        });

        flush();
        expect(observedErrors).toBe(0);
        const initialRuns = effectRuns;

        // Unrelated field change does not alter counts.error
        engine.field("note").set("hello");
        flush();
        expect(observedErrors).toBe(0);
        expect(effectRuns).toBe(initialRuns);

        // Clearing required field increments counts.error
        engine.field("name").set("");
        flush();
        expect(observedErrors).toBe(1);
        expect(effectRuns).toBe(initialRuns + 1);

        dispose();
    });

    test("useFormDynamicGroup subscribes to loader state", async () => {
        const schema: FormSchema = {
            formId: "solid-dyn-test",
            schemaVersion: "1.0",
            nodes: [
                { id: "kind", kind: "field", fieldType: "text" },
                {
                    id: "extra",
                    kind: "dynamic-group",
                    dataScope: true,
                    discriminator: "/kind",
                    schemaSourceId: "loadExtra",
                },
            ],
        };

        const registry = createRegistry().schemaSource(
            "loadExtra",
            async () => [{ id: "code", kind: "field", fieldType: "text" }],
        );

        const engine = createFormEngine({
            schema,
            registry,
            values: { kind: "a" },
        });

        let latestStatus = "";
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            const tree = createComponent(FormProvider, {
                engine: engine as unknown as FormEngine,
                get children() {
                    const { state } = useFormDynamicGroup("extra");
                    createEffect(
                        () => state().status,
                        (s) => {
                            latestStatus = s;
                        },
                    );
                    return null;
                },
            });
            evaluateTree(tree);
        });

        flush();
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
        flush();
        expect(latestStatus).toBe("ready");
        dispose();
    });

    test("useFormWizard exposes reactive step state", async () => {
        const schema: FormSchema = {
            formId: "solid-wizard-test",
            schemaVersion: "1.0",
            nodes: [
                {
                    id: "step1",
                    kind: "group",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [{ id: "a", kind: "field", fieldType: "text" }],
                },
                {
                    id: "step2",
                    kind: "group",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [{ id: "b", kind: "field", fieldType: "text" }],
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: createRegistry().plugin(wizard),
        });

        let ran = false;
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            evaluateTree(
                createComponent(FormProvider, {
                    engine: engine as unknown as FormEngine,
                    get children() {
                        ran = true;
                        const w = useFormWizard();
                        expect(w.steps()).toHaveLength(2);
                        expect(w.current()).toBe(0);
                        expect(w.canPrev()).toBe(false);
                        expect(w.canNext()).toBe(true);
                        return null;
                    },
                }),
            );
        });
        flush();
        expect(ran).toBe(true);

        const res = await engine.wizard!().next();
        expect(res.ok).toBe(true);
        dispose();
    });

    test("useRegisterElement registers and unregisters on cleanup and useReadable/shallowEqual work", () => {
        const engine = createSolidFormEngine({ schema: BASIC_SCHEMA });
        let registered: unknown = null;
        const fakeController = {
            registerElement(el: unknown) {
                registered = el;
                return () => {
                    registered = null;
                };
            },
        };

        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            const ref = useRegisterElement(() => fakeController);
            const sentinel = { tag: "INPUT" };
            ref(sentinel);
            expect(registered).toBe(sentinel);

            const fieldState = useReadable(() => engine.field("first"));
            expect(fieldState().path).toBe("first");
        });

        dispose();
        expect(registered).toBeNull();
        expect(shallowEqual({ a: 1 }, { a: 1 })).toBe(true);
        expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false);
    });

    test("useReadable refreshes immediately after subscribing when source mutates before flush", () => {
        const engine = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { first: "Alpha" },
        });

        let state!: () => { readonly value: unknown };
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            state = useReadable(() => engine.field("first"));
            expect(state().value).toBe("Alpha");
            // Mutate between initial read and effect subscription
            engine.field("first").set("Beta");
        });

        flush();
        expect(state().value).toBe("Beta");
        dispose();
    });
});
