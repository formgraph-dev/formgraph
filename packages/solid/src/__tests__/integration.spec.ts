import {
    createFormEngine,
    createRegistry,
    type FormEngine,
} from "@formgraph/engine";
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
    useArray,
    useContent,
    useDynamicGroup,
    useField,
    useForm,
    useFormEngineAccessor,
    useReadable,
    useRegisterElement,
    useScope,
    useScopeController,
    useTracked,
    useWizard,
} from "../index.js";

const BASIC_SCHEMA: FormSchema = {
    formId: "solid-int-basic",
    schemaVersion: "1.0",
    structure: [
        { id: "first", kind: "field", fieldType: "text", label: "First" },
        { id: "last", kind: "field", fieldType: "text", label: "Last" },
        {
            id: "address",
            kind: "group",
            children: [
                { id: "city", kind: "field", fieldType: "text", label: "City" },
            ],
        },
        {
            id: "items",
            kind: "array",
            item: {
                id: "item",
                kind: "group",
                children: [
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
    test("useField subscribes to engine mutations and updates synchronously on flush", () => {
        const engine = createSolidFormEngine({
            schema: BASIC_SCHEMA,
            values: { first: "Ada" },
        });

        let fieldHandle!: ReturnType<typeof useField<string | null>>;
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            evaluateTree(
                createComponent(FormProvider, {
                    engine,
                    get children() {
                        fieldHandle = useField<string | null>("first");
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

    test("useField selector tracks reactive Solid signals captured inside selector", () => {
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
                    const { state } = useField<string | null, string>(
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
                    const scope = useScope();
                    const { state } = useField("first");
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
                                const { state } = useField<string | null>(
                                    "./city",
                                );
                                const { state: scopeState } =
                                    useScopeController();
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

    test("useForm and useArray reflect mutations", () => {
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
                        dirty = useForm("dirty");
                        arr = useArray("items");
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

    test("useContent distinguishes zero-arity selector from explicit scope options", () => {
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
                        const fixed = useContent("note", () => "fixed");
                        expect(fixed.state()).toBe("fixed");

                        const scoped = useContent("note", {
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

    test("useDynamicGroup subscribes to loader state", async () => {
        const schema: FormSchema = {
            formId: "solid-dyn-test",
            schemaVersion: "1.0",
            structure: [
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
                    const { state } = useDynamicGroup("extra");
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

    test("useWizard exposes reactive step state", async () => {
        const schema: FormSchema = {
            formId: "solid-wizard-test",
            schemaVersion: "1.0",
            structure: [
                {
                    id: "step1",
                    kind: "group",
                    step: true,
                    children: [{ id: "a", kind: "field", fieldType: "text" }],
                },
                {
                    id: "step2",
                    kind: "group",
                    step: true,
                    children: [{ id: "b", kind: "field", fieldType: "text" }],
                },
            ],
        };

        const engine = createFormEngine({ schema });

        let ran = false;
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            evaluateTree(
                createComponent(FormProvider, {
                    engine: engine as unknown as FormEngine,
                    get children() {
                        ran = true;
                        const w = useWizard();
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
