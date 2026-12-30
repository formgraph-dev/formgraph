import {
    asDataPath,
    asSchemaPath,
    compileSchema,
    type FormSchema,
} from "@formgraph/schema";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import {
    and,
    createAdapterFormEngine,
    defineRenderers,
    emitMissingRendererWarning,
    formatReadOnlyFallbackValue,
    getAtSelectorPath,
    hasPluginOption,
    hasVariant,
    isFieldType,
    isKind,
    not,
    or,
    parseNumberInput,
    rankWith,
    resolveDataPath,
    resolveRelativeDataPath,
    resolveStateSelector,
    shallowEqual,
    subscribeShared,
    truncateJson,
    type SelectorPath,
    type SelectorPathValue,
} from "./index.js";

describe("@formgraph/binding-core", () => {
    it("resolves relative and wildcard paths", () => {
        expect(resolveRelativeDataPath("address", ".")).toBe("address");
        expect(resolveRelativeDataPath("address", "./city")).toBe(
            "address.city",
        );
        expect(resolveRelativeDataPath("address.city", "../zip")).toBe(
            "address.zip",
        );
        expect(
            resolveDataPath(asSchemaPath("items[*].tags[*].name"), [2, 1]),
        ).toBe("items[2].tags[1].name");
    });

    it("multiplexes shared subscriptions and compares shallowly", () => {
        const unsub = vi.fn<() => void>();
        const emitters: Array<() => void> = [];
        const source = {
            subscribe: vi.fn<(fn: () => void) => () => void>((fn) => {
                emitters.push(fn);
                return unsub;
            }),
        };

        const a = vi.fn<() => void>();
        const b = vi.fn<() => void>();
        const offA = subscribeShared(source, a);
        const offB = subscribeShared(source, b);
        expect(source.subscribe).toHaveBeenCalledTimes(1);

        emitters[0]?.();
        expect(a).toHaveBeenCalledTimes(1);
        expect(b).toHaveBeenCalledTimes(1);

        offA();
        expect(unsub).not.toHaveBeenCalled();
        offB();
        expect(unsub).toHaveBeenCalledTimes(1);

        expect(shallowEqual({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
        expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false);
        expect(shallowEqual([1, 2], [1, 2])).toBe(true);
        expect(shallowEqual([1, 2], [1, 3])).toBe(false);
    });

    it("resolves ranked renderers and reports missing field types", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "reg",
            nodes: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    ui: { variant: "textarea" },
                },
                {
                    kind: "field",
                    id: "rating",
                    fieldType: "x-stars",
                    fallback: { fieldType: "number" },
                },
                {
                    kind: "field",
                    id: "mystery",
                    fieldType: "x-unknown",
                },
            ],
        };
        const res = compileSchema(schema);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const compiled = res.schema;

        const reg = defineRenderers<string>({
            field: {
                text: "TextBase",
                "text:textarea": "TextArea",
                number: "NumberBase",
            },
            fallback: "DefaultFallback",
        });

        const emailNode = compiled.nodes.get(asSchemaPath("email"))!;
        const ratingNode = compiled.nodes.get(asSchemaPath("rating"))!;
        const mysteryNode = compiled.nodes.get(asSchemaPath("mystery"))!;

        expect(reg.resolve(emailNode).component).toBe("TextArea");
        expect(reg.resolve(ratingNode).component).toBe("NumberBase");
        expect(reg.resolve(mysteryNode)).toEqual({
            component: "DefaultFallback",
            isFallback: true,
            renderHidden: false,
        });

        reg.register(
            "CustomStars",
            rankWith(20, and(isFieldType("x-stars"), not(hasVariant("mini")))),
        );
        expect(reg.resolve(ratingNode).component).toBe("CustomStars");
        expect(
            or(isFieldType("x-unknown"), isFieldType("text"))(mysteryNode, {
                platform: "web",
            }),
        ).toBe(true);

        expect(reg.missing(compiled)).toEqual([
            { fieldType: "x-unknown", paths: [asDataPath("mystery")] },
        ]);
    });

    it("distinguishes per-kind fallback maps from empty maps and object components", () => {
        const res = compileSchema({
            schemaVersion: "1.0",
            formId: "fb",
            nodes: [{ kind: "field", id: "a", fieldType: "x-unknown" }],
        });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const fieldNode = res.schema.nodes.get(asSchemaPath("a"))!;

        // Empty per-kind fallback map registers nothing (component: null)
        const emptyReg = defineRenderers<unknown>({ fallback: {} });
        expect(emptyReg.resolve(fieldNode)).toEqual({
            component: null,
            isFallback: true,
            renderHidden: false,
        });

        // React exotic object component (e.g., React.memo / React.forwardRef) is treated as a component
        const memoLike = {
            $$typeof: Symbol.for("react.memo"),
            field: "static-prop",
        };
        const memoReg = defineRenderers<unknown>({ fallback: memoLike });
        expect(memoReg.resolve(fieldNode).component).toBe(memoLike);

        // Vue-like object component with setup() + coincidental `field` key is treated as a component
        const vueLike = { setup: () => ({}), field: "meta" };
        const vueReg = defineRenderers<unknown>({ fallback: vueLike });
        expect(vueReg.resolve(fieldNode).component).toBe(vueLike);

        // Plain per-kind fallback map registers per-kind entries
        const perKindReg = defineRenderers<string>({
            fallback: { field: "FieldFallback" },
        });
        expect(perKindReg.resolve(fieldNode)).toEqual({
            component: "FieldFallback",
            isFallback: true,
            renderHidden: false,
        });
    });

    it("formats fallback values and deduplicates W_NO_RENDERER", () => {
        expect(truncateJson({ a: 1, b: "hello" }, 10)).toBe('{"a":1,"b"…');
        expect(
            formatReadOnlyFallbackValue({
                value: "us",
                options: [{ value: "us", label: "United States" }],
            } as never),
        ).toBe("United States");
        expect(
            formatReadOnlyFallbackValue({ value: { nested: true } } as never),
        ).toBe("Not available on this device");

        const compiledRes = compileSchema({
            schemaVersion: "1.0",
            formId: "warn",
            nodes: [{ kind: "field", id: "a", fieldType: "x-custom" }],
        });
        expect(compiledRes.ok).toBe(true);
        if (!compiledRes.ok) return;
        const node = compiledRes.schema.nodes.get(asSchemaPath("a"))! as never;
        const warned = new Set<string>();
        const onWarning = vi.fn<(code: string, path: string) => void>();
        emitMissingRendererWarning(node, asDataPath("a"), warned, onWarning);
        emitMissingRendererWarning(node, asDataPath("a"), warned, onWarning);
        expect(onWarning).toHaveBeenCalledTimes(1);
        expect(onWarning).toHaveBeenCalledWith("W_NO_RENDERER", "a");
    });

    it("parses numeric inputs including -0 and integer mode", () => {
        expect(parseNumberInput("   ")).toEqual({ kind: "empty" });
        const negZero = parseNumberInput("-0");
        expect(negZero).toEqual({ kind: "valid", value: -0 });
        expect(negZero.kind === "valid" && Object.is(negZero.value, -0)).toBe(
            true,
        );
        expect(parseNumberInput("1.5", true)).toEqual({
            kind: "invalid",
            message: "Enter a valid whole number",
        });
        expect(parseNumberInput("abc", false)).toEqual({
            kind: "invalid",
            message: "Enter a valid number",
        });
    });

    it("matches pluginOptions via hasPluginOption tester and ranks above default group renderers", () => {
        const compiledRes = compileSchema(
            {
                schemaVersion: "1.0",
                formId: "plugin-opt-rank",
                nodes: [
                    {
                        kind: "group",
                        id: "stepPlain",
                        dataScope: true,
                        pluginOptions: { "wizard@1": { step: true } },
                        nodes: [{ kind: "field", id: "a", fieldType: "text" }],
                    },
                    {
                        kind: "group",
                        id: "stepCard",
                        dataScope: true,
                        pluginOptions: { "wizard@1": { step: true } },
                        ui: { variant: "card" },
                        nodes: [{ kind: "field", id: "b", fieldType: "text" }],
                    },
                    {
                        kind: "group",
                        id: "plainGroup",
                        dataScope: true,
                        nodes: [{ kind: "field", id: "c", fieldType: "text" }],
                    },
                ],
            },
            { onMissingPlugin: "warning" },
        );
        expect(compiledRes.ok).toBe(true);
        if (!compiledRes.ok) return;

        const isWizardStep = hasPluginOption(
            "wizard@1",
            (v) =>
                typeof v === "object" &&
                v !== null &&
                !Array.isArray(v) &&
                v["step"] === true,
        );
        const StepComp = "StepComp";
        const StepCardComp = "StepCardComp";
        const CardComp = "CardComp";
        const DefaultGroup = "DefaultGroup";
        const registry = defineRenderers<string>({
            group: {
                card: CardComp,
                default: DefaultGroup,
            },
        })
            .register(
                StepComp,
                rankWith(11, and(isKind("group"), isWizardStep)),
            )
            .register(
                StepCardComp,
                rankWith(
                    12,
                    and(isKind("group"), isWizardStep, hasVariant("card")),
                ),
            );

        expect(
            registry.resolve(
                compiledRes.schema.nodes.get(asSchemaPath("stepPlain"))!,
            ).component,
        ).toBe(StepComp);
        expect(
            registry.resolve(
                compiledRes.schema.nodes.get(asSchemaPath("stepCard"))!,
            ).component,
        ).toBe(StepCardComp);
        expect(
            registry.resolve(
                compiledRes.schema.nodes.get(asSchemaPath("plainGroup"))!,
            ).component,
        ).toBe(DefaultGroup);
    });

    it("resolves top-level keys, nested key-path tuples, and selector functions", () => {
        interface SampleState {
            readonly dirty: boolean;
            readonly counts: {
                readonly error: number;
                readonly warning: number;
            };
            readonly meta?: {
                readonly nested: { readonly label: string } | null;
            };
        }

        const sample: SampleState = {
            dirty: true,
            counts: { error: 2, warning: 1 },
            meta: { nested: { label: "ok" } },
        };

        expect(resolveStateSelector<SampleState>(undefined)(sample)).toBe(
            sample,
        );
        expect(
            resolveStateSelector<SampleState, boolean>("dirty")(sample),
        ).toBe(true);
        expect(
            resolveStateSelector<SampleState, number>(["counts", "error"])(
                sample,
            ),
        ).toBe(2);
        expect(getAtSelectorPath(sample, ["meta", "nested", "label"])).toBe(
            "ok",
        );
        expect(
            getAtSelectorPath({ ...sample, meta: { nested: null } }, [
                "meta",
                "nested",
                "label",
            ]),
        ).toBeUndefined();
        expect(
            resolveStateSelector<SampleState, number>(
                (s) => s.counts.error + s.counts.warning,
            )(sample),
        ).toBe(3);

        // Compile-time path & return-type inference
        expectTypeOf<["counts", "error"]>().toExtend<
            SelectorPath<SampleState>
        >();
        expectTypeOf<["meta", "nested", "label"]>().toExtend<
            SelectorPath<SampleState>
        >();
        expectTypeOf<
            SelectorPathValue<SampleState, ["counts", "error"]>
        >().toEqualTypeOf<number>();
        expectTypeOf<
            SelectorPathValue<SampleState, ["meta", "nested", "label"]>
        >().toEqualTypeOf<string | undefined>();
    });

    it("focuses external validation failures and prefers focusable children of invalid groups", async () => {
        const focused: string[] = [];
        const driver = {
            focus(el: unknown) {
                if (typeof el === "string") {
                    focused.push(el);
                    return true;
                }
                return false;
            },
        };

        // 1. Structured external validation failure focuses the invalid field,
        //    whereas a thrown target error with no field notices is a no-op.
        const extEngine = createAdapterFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "ext-fail",
                submission: { targetId: "t1" },
                nodes: [{ kind: "field", id: "email", fieldType: "text" }],
            },
            focusDriver: driver,
            registry: {
                submitTargets: new Map([
                    [
                        "t1",
                        async () => ({
                            errors: [
                                {
                                    path: asDataPath("email"),
                                    message: "Already taken",
                                },
                            ],
                        }),
                    ],
                ]),
            },
        });
        extEngine.field("email").registerElement("el:email");
        const extRes = await extEngine.submit();
        expect(extRes.status).toBe("error");
        await Promise.resolve();
        expect(focused).toEqual(["el:email"]);
        extEngine.dispose();

        focused.length = 0;
        const throwEngine = createAdapterFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "throw-fail",
                submission: { targetId: "t1" },
                nodes: [{ kind: "field", id: "email", fieldType: "text" }],
            },
            focusDriver: driver,
            registry: {
                submitTargets: new Map([
                    [
                        "t1",
                        async () => {
                            throw new Error("network down");
                        },
                    ],
                ]),
            },
        });
        throwEngine.field("email").registerElement("el:email");
        const throwRes = await throwEngine.submit();
        expect(throwRes.status).toBe("error");
        await Promise.resolve();
        expect(focused).toEqual([]);
        throwEngine.dispose();

        // 2. Group-level validation failure focuses first focusable child before container.
        focused.length = 0;
        const groupEngine = createAdapterFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "group-fail",
                submission: { targetId: "t1" },
                nodes: [
                    {
                        kind: "group",
                        id: "range",
                        dataScope: true,
                        nodes: [
                            { kind: "field", id: "start", fieldType: "number" },
                            { kind: "field", id: "end", fieldType: "number" },
                        ],
                    },
                ],
            },
            focusDriver: driver,
            registry: {
                submitTargets: new Map([
                    [
                        "t1",
                        async () => ({
                            errors: [
                                {
                                    path: asDataPath("range"),
                                    message: "Start must be before end",
                                },
                            ],
                        }),
                    ],
                ]),
            },
        });
        groupEngine.field("range.start").registerElement("el:range.start");
        const groupRes = await groupEngine.submit();
        expect(groupRes.status).toBe("error");
        await new Promise((r) => setTimeout(r, 0));
        expect(focused).toEqual(["el:range.start"]);
        groupEngine.dispose();

        // 3. Array-level failure with nested dataScope: false layout group focuses child field.
        focused.length = 0;
        const arrEngine = createAdapterFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "arr-layout-fail",
                submission: { targetId: "t1" },
                nodes: [
                    {
                        kind: "array",
                        id: "items",
                        item: {
                            kind: "group",
                            id: "row",
                            nodes: [
                                {
                                    kind: "group",
                                    id: "layout",
                                    dataScope: false,
                                    nodes: [
                                        {
                                            kind: "field",
                                            id: "start",
                                            fieldType: "number",
                                        },
                                    ],
                                },
                            ],
                        },
                    },
                ],
            },
            values: { items: [{ start: 1 }] },
            focusDriver: driver,
            registry: {
                submitTargets: new Map([
                    [
                        "t1",
                        async () => ({
                            errors: [
                                {
                                    path: asDataPath("items"),
                                    message: "Array invalid",
                                },
                            ],
                        }),
                    ],
                ]),
            },
        });
        arrEngine.field("items[0].start").registerElement("el:items[0].start");
        const arrRes = await arrEngine.submit();
        expect(arrRes.status).toBe("error");
        await new Promise((r) => setTimeout(r, 0));
        expect(focused).toEqual(["el:items[0].start"]);
        arrEngine.dispose();
    });
});
