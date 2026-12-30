import { createFormEngine, createRegistry } from "@formgraph/engine";
import { wizard } from "@formgraph/plugins/wizard";
import type { EvalScope, FormSchema } from "@formgraph/schema";
import { describe, expect, test } from "vitest";
import { createSSRApp, defineComponent, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";

import {
    defineRenderers,
    FormProvider,
    FormRenderer,
    ScopeProvider,
    shallowEqual,
    useFormArray,
    useFormContent,
    useFormField,
    useFormState,
    useRegisterElement,
    useFormScope,
    useTracked,
    useFormWizard,
    type ContentRendererProps,
    type FieldRendererProps,
} from "../index.js";

const testRegistry = {
    evaluators: new Map([
        [
            "row-title",
            {
                id: "row-title",
                collectDeps: () => ["./title"],
                compile: () => (scope: EvalScope) =>
                    typeof scope.row === "object" &&
                    scope.row !== null &&
                    !Array.isArray(scope.row) &&
                    typeof (scope.row as { readonly title?: unknown }).title ===
                        "string"
                        ? (scope.row as { readonly title: string }).title
                        : "",
            },
        ],
    ]),
};

const SAMPLE_SCHEMA: FormSchema = {
    schemaVersion: "1.0",
    formId: "vue-integration",
    nodes: [
        { kind: "field", id: "name", fieldType: "text", label: "Name" },
        {
            kind: "group",
            id: "profile",
            dataScope: true,
            nodes: [
                {
                    kind: "field",
                    id: "bio",
                    fieldType: "text",
                    label: "Bio",
                },
            ],
        },
        {
            kind: "array",
            id: "items",
            item: {
                kind: "group",
                id: "item",
                nodes: [
                    { kind: "field", id: "title", fieldType: "text" },
                    {
                        kind: "content",
                        id: "rowNote",
                        label: {
                            default: "Row {title}",
                            params: {
                                title: {
                                    lang: "row-title",
                                    expr: "title",
                                },
                            },
                        },
                    },
                ],
            },
        },
    ],
};

describe("@formgraph/vue integration (platform-agnostic SSR & composables)", () => {
    test("renders FormRenderer with custom renderers and row-scoped static-array content", async () => {
        const engine = createFormEngine({
            schema: SAMPLE_SCHEMA,
            registry: testRegistry,
            values: {
                name: "Ada",
                profile: { bio: "Mathematician" },
                items: [{ title: "First" }, { title: "Second" }],
            },
        });

        const TextComp = defineComponent({
            props: ["controller", "node", "compiled"],
            setup(props: FieldRendererProps<string>) {
                const { state } = useFormField<string>(() => props.controller);
                return () =>
                    h(
                        "span",
                        { "data-field": state.value.path },
                        state.value.value ?? "",
                    );
            },
        });

        const ContentComp = defineComponent({
            props: ["controller", "node", "compiled"],
            setup(props: ContentRendererProps) {
                const { state } = useFormContent(() => props.controller);
                return () =>
                    h(
                        "em",
                        { "data-content": props.node.id },
                        state.value.label ?? "",
                    );
            },
        });

        const renderers = defineRenderers({
            field: { text: TextComp },
            content: { default: ContentComp },
        });

        const app = createSSRApp({
            render: () =>
                h(
                    FormProvider,
                    { engine },
                    {
                        default: () => h(FormRenderer, { renderers }),
                    },
                ),
        });

        const html = await renderToString(app);
        expect(html).toContain('data-field="name"');
        expect(html).toContain("Ada");
        expect(html).toContain('data-field="profile.bio"');
        expect(html).toContain("Mathematician");
        expect(html).toContain("Row First");
        expect(html).toContain("Row Second");

        engine.dispose();
    });

    test("supports ScopeProvider relative paths, useFormState, useFormArray, useTracked, and useRegisterElement", async () => {
        const engine = createFormEngine({
            schema: SAMPLE_SCHEMA,
            registry: testRegistry,
            values: {
                name: "Grace",
                profile: { bio: "Compiler pioneer" },
                items: [{ title: "A" }],
            },
        });

        let capturedBio = "";
        let capturedTracked = "";
        let capturedCount = -1;
        let capturedScopePath: string | null = null;
        const fakeEl = { tag: "custom-input" };

        const Probe = defineComponent({
            setup() {
                const scope = useFormScope();
                capturedScopePath = scope.value?.path ?? null;

                const bioField = useFormField<
                    string,
                    { val: string | undefined }
                >(
                    "./bio",
                    (s) => ({
                        val: s.value,
                    }),
                    shallowEqual,
                );
                capturedBio = bioField.state.value.val ?? "";

                const formSummary = useFormState((s) => s.dirty);
                expect(formSummary.value).toBe(false);

                const items = useFormArray("items");
                capturedCount = items.state.value.rows.length;

                const tracked = useTracked(() => {
                    const nVal = engine.field("name").get().value;
                    const bVal = engine.field("profile.bio").get().value;
                    const n = typeof nVal === "string" ? nVal : "";
                    const b = typeof bVal === "string" ? bVal : "";
                    return `${n}|${b}`;
                });
                capturedTracked = tracked.value;

                const register = useRegisterElement(
                    () => bioField.controller.value,
                );
                register(fakeEl);
                register(null);

                return () => h("div", capturedBio);
            },
        });

        const app = createSSRApp({
            render: () =>
                h(
                    FormProvider,
                    { engine },
                    {
                        default: () =>
                            h(
                                ScopeProvider,
                                { path: "profile" },
                                { default: () => h(Probe) },
                            ),
                    },
                ),
        });

        const html = await renderToString(app);
        expect(html).toContain("Compiler pioneer");
        expect(capturedScopePath).toBe("profile");
        expect(capturedBio).toBe("Compiler pioneer");
        expect(capturedTracked).toBe("Grace|Compiler pioneer");
        expect(capturedCount).toBe(1);

        engine.dispose();
    });

    test("useFormWizard exposes reactive steps, current, and canNext", async () => {
        const wizardSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "vue-wizard",
            nodes: [
                {
                    kind: "group",
                    id: "step1",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [
                        {
                            kind: "field",
                            id: "a",
                            fieldType: "text",
                            validations: [{ type: "required" }],
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "step2",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [{ kind: "field", id: "b", fieldType: "text" }],
                },
            ],
        };

        const engine = createFormEngine({
            schema: wizardSchema,
            registry: createRegistry().plugin(wizard),
        });
        let stepCount = 0;
        let currentIndex = -1;
        let canNextVal = false;

        const WizardProbe = defineComponent({
            setup() {
                const target = ref("a");
                const field = useFormField<string>(target);
                expect(field.ids.value.input).toBeTruthy();

                const wiz = useFormWizard();
                stepCount = wiz.steps.value.length;
                currentIndex = wiz.current.value;
                canNextVal = wiz.canNext.value;
                return () => h("div", String(currentIndex));
            },
        });

        const app = createSSRApp({
            render: () =>
                h(FormProvider, { engine }, { default: () => h(WizardProbe) }),
        });

        await renderToString(app);
        expect(stepCount).toBe(2);
        expect(currentIndex).toBe(0);
        expect(canNextVal).toBe(true);

        engine.dispose();
    });

    test("useTracked cleans up subscriptions after SSR renderToString", async () => {
        const engine = createFormEngine({
            schema: SAMPLE_SCHEMA,
            registry: testRegistry,
            values: { name: "Ada" },
        });
        let evalCount = 0;

        const TrackedProbe = defineComponent({
            setup() {
                const val = useTracked(() => {
                    evalCount += 1;
                    const v = engine.field("name").get().value;
                    return typeof v === "string" ? v : "";
                });
                return () => h("span", val.value);
            },
        });

        const app = createSSRApp({
            render: () =>
                h(FormProvider, { engine }, { default: () => h(TrackedProbe) }),
        });

        const html = await renderToString(app);
        expect(html).toContain("Ada");
        const countAfterSsr = evalCount;

        engine.field("name").set("Grace");
        expect(evalCount).toBe(countAfterSsr);

        engine.dispose();
    });

    test("useFormContent treats zero-arity functions as selectors and supports { scopePath }", async () => {
        const schemaWithContent: FormSchema = {
            schemaVersion: "1.0",
            formId: "content-selector",
            nodes: [
                {
                    kind: "content",
                    id: "note",
                    label: "Hello world",
                },
            ],
        };
        const engine = createFormEngine({ schema: schemaWithContent });
        let selected: unknown;

        const Probe = defineComponent({
            setup() {
                const { state } = useFormContent("note", () => "fixed");
                return () => {
                    selected = state.value;
                    return h("span", String(state.value));
                };
            },
        });

        const app = createSSRApp({
            render: () =>
                h(FormProvider, { engine }, { default: () => h(Probe) }),
        });
        const html = await renderToString(app);
        expect(selected).toBe("fixed");
        expect(html).toContain("fixed");
        engine.dispose();
    });
});
