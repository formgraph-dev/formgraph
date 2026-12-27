import {
    describeBy,
    formatReadOnlyFallbackValue,
    isDevRuntime,
    truncateJson,
} from "@formgraph/binding-web";
import type {
    ContentController,
    FieldController,
} from "@formgraph/engine/core";
import type { CompiledNode, Field, Node } from "@formgraph/schema";
import {
    useContent,
    useField,
    useRegisterElement,
    type FieldRendererProps,
} from "@formgraph/vue";
import { Fragment, defineComponent, h, type PropType } from "vue";

/**
 * Built-in diagnostic field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in development builds when no renderer matches a field.
 */
export const DiagnosticFallback = defineComponent({
    name: "DiagnosticFallback",
    props: {
        controller: {
            type: Object as PropType<FieldController>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Field>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<FieldRendererProps["compiled"]>,
            required: true,
        },
    },
    setup(props) {
        const { state, ids, onFocus, onBlur } = useField(
            () => props.controller,
        );
        const ref = useRegisterElement(() => props.controller);

        return () => {
            const s = state.value;
            const fieldIds = ids.value;
            const hasFeedback = s.feedback.length > 0;
            const describedBy = describeBy(
                Boolean(s.description),
                hasFeedback,
                fieldIds,
            );

            return h(
                "div",
                {
                    "data-formgraph-fallback": "diagnostic",
                    "data-testid": s.testId || undefined,
                    style: {
                        border: "1px dashed #d97706",
                        padding: "0.5rem",
                        backgroundColor: "#fffbeb",
                    },
                },
                [
                    h(
                        "label",
                        { id: fieldIds.label, for: fieldIds.input },
                        `${s.label || props.node.id} (${props.node.fieldType})`,
                    ),
                    s.description
                        ? h("p", { id: fieldIds.description }, s.description)
                        : null,
                    h(
                        "div",
                        {
                            id: fieldIds.input,
                            ref,
                            tabindex: -1,
                            role: "textbox",
                            "aria-readonly": "true",
                            "aria-labelledby": fieldIds.label,
                            "aria-describedby": describedBy,
                            "aria-invalid":
                                s.severity === "error" ? "true" : undefined,
                            "aria-required": s.required ? "true" : undefined,
                            onFocus,
                            onBlur,
                        },
                        [
                            h(
                                "code",
                                null,
                                `${s.path}: ${truncateJson(s.value)}`,
                            ),
                            h(
                                "p",
                                null,
                                `No renderer registered for fieldType "${props.node.fieldType}". Add a renderer or a contract fallback.`,
                            ),
                        ],
                    ),
                    hasFeedback
                        ? h(
                              "div",
                              { id: fieldIds.feedback, role: "alert" },
                              s.feedback.map((n, i) =>
                                  h("p", { key: `${n.code}-${i}` }, n.message),
                              ),
                          )
                        : null,
                ],
            );
        };
    },
});

/**
 * Built-in read-only field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in production builds when no renderer matches a field.
 */
export const ReadOnlyFallback = defineComponent({
    name: "ReadOnlyFallback",
    props: {
        controller: {
            type: Object as PropType<FieldController>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Field>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<FieldRendererProps["compiled"]>,
            required: true,
        },
    },
    setup(props) {
        const { state, ids, onFocus, onBlur } = useField(
            () => props.controller,
        );
        const ref = useRegisterElement(() => props.controller);

        return () => {
            const s = state.value;
            const fieldIds = ids.value;
            const hasFeedback = s.feedback.length > 0;
            const describedBy = describeBy(
                Boolean(s.description),
                hasFeedback,
                fieldIds,
            );

            return h(
                "div",
                {
                    "data-formgraph-fallback": "readonly",
                    "data-testid": s.testId || undefined,
                },
                [
                    h(
                        "label",
                        { id: fieldIds.label, for: fieldIds.input },
                        s.label || props.node.id,
                    ),
                    s.description
                        ? h("p", { id: fieldIds.description }, s.description)
                        : null,
                    h(
                        "div",
                        {
                            id: fieldIds.input,
                            ref,
                            tabindex: -1,
                            role: "textbox",
                            "aria-readonly": "true",
                            "aria-labelledby": fieldIds.label,
                            "aria-describedby": describedBy,
                            "aria-invalid":
                                s.severity === "error" ? "true" : undefined,
                            "aria-required": s.required ? "true" : undefined,
                            onFocus,
                            onBlur,
                        },
                        formatReadOnlyFallbackValue(s),
                    ),
                    hasFeedback
                        ? h(
                              "div",
                              { id: fieldIds.feedback, role: "alert" },
                              s.feedback.map((n, i) =>
                                  h("p", { key: `${n.code}-${i}` }, n.message),
                              ),
                          )
                        : null,
                ],
            );
        };
    },
});

const BuiltInContentFallback = defineComponent({
    name: "BuiltInContentFallback",
    props: {
        controller: {
            type: Object as PropType<ContentController>,
            required: true,
        },
    },
    setup(props) {
        const { state } = useContent(() => props.controller);
        return () =>
            h("div", null, [
                state.value.label ? h("p", null, state.value.label) : null,
                state.value.description
                    ? h("p", null, state.value.description)
                    : null,
            ]);
    },
});

/**
 * Built-in fallback dispatcher for all node kinds (`11 §4.2`).
 */
export const BuiltInFallback = defineComponent({
    name: "BuiltInFallback",
    props: {
        controller: {
            type: Object as PropType<unknown>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Node>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode>,
            required: true,
        },
        dev: {
            type: Boolean as PropType<boolean | undefined>,
            default: undefined,
        },
    },
    setup(props, { slots }) {
        return () => {
            if (props.compiled.kind === "field") {
                const useDev = props.dev ?? isDevRuntime();
                const Comp = useDev ? DiagnosticFallback : ReadOnlyFallback;
                return h(Comp, {
                    controller: props.controller as FieldController,
                    node: props.node as Readonly<Field>,
                    compiled: props.compiled as FieldRendererProps["compiled"],
                });
            }
            if (props.compiled.kind === "content") {
                return h(BuiltInContentFallback, {
                    controller: props.controller as ContentController,
                });
            }
            // Groups, arrays, dynamic-groups: render children with no wrapper (§4.2).
            return h(Fragment, null, slots.default?.() ?? []);
        };
    },
});
