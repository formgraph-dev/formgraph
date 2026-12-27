import {
    CLEAR_OPTION_TOKEN,
    decodeSelectOptionToken,
    describeBy,
    encodeSelectOptionToken,
    formatDateInputValue,
    parseDateInputValue,
    parseNumberInput,
    resolveDateInputType,
} from "@formgraph/binding-web";
import type {
    ArrayController,
    ContentController,
    DynamicGroupController,
    FieldController,
    Notice,
    ScopeController,
} from "@formgraph/engine/core";
import type {
    ArrayNode,
    CompiledNode,
    Content,
    DynamicGroup,
    Field,
    Group,
    Json,
} from "@formgraph/schema";
import {
    defineRenderers,
    useArray,
    useContent,
    useDynamicGroup,
    useField,
    useFormEngineRef,
    useRegisterElement,
    useScopeController,
    type RendererRegistry,
} from "@formgraph/vue";
import { defineComponent, h, ref, watch, type PropType, type VNode } from "vue";

function getDescribedBy(
    description: string,
    feedback: readonly Notice[],
    ids: { readonly description: string; readonly feedback: string },
): string | undefined {
    return describeBy(Boolean(description), feedback.length > 0, ids);
}

function renderFeedback(id: string, feedback: readonly Notice[]): VNode | null {
    if (feedback.length === 0) return null;
    return h(
        "div",
        { id, role: "alert" },
        feedback.map((notice, i) =>
            h(
                "p",
                {
                    key: `${notice.code}-${i}`,
                    "data-severity": notice.severity,
                },
                notice.message,
            ),
        ),
    );
}

// ─── Text / String Field Renderer ────────────────────────────────────────────

export const TextFieldRenderer = defineComponent({
    name: "TextFieldRenderer",
    props: {
        controller: {
            type: Object as PropType<FieldController<string>>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Field>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<Field>>,
            required: true,
        },
    },
    setup(props) {
        const { state, setValue, onFocus, onBlur, ids } = useField<string>(
            () => props.controller,
        );
        const inputRef = useRegisterElement(() => props.controller);

        return () => {
            const s = state.value;
            const fieldIds = ids.value;
            const describedBy = getDescribedBy(
                s.description,
                s.feedback,
                fieldIds,
            );
            const variant = (
                props.node.ui as { readonly variant?: string } | undefined
            )?.variant;
            const isTextarea = variant === "textarea";
            const inputType =
                variant === "password" || variant === "x-password"
                    ? "password"
                    : variant === "email" || variant === "x-email"
                      ? "email"
                      : variant === "url" || variant === "x-url"
                        ? "url"
                        : "text";

            return h("div", null, [
                s.label
                    ? h(
                          "label",
                          { id: fieldIds.label, for: fieldIds.input },
                          s.label,
                      )
                    : null,
                s.description
                    ? h("p", { id: fieldIds.description }, s.description)
                    : null,
                isTextarea
                    ? h("textarea", {
                          id: fieldIds.input,
                          ref: inputRef,
                          "data-testid": s.testId || undefined,
                          value: s.value ?? "",
                          placeholder: s.placeholder || undefined,
                          disabled: s.disabled,
                          readonly: s.readOnly,
                          required: s.required,
                          "aria-invalid":
                              s.severity === "error" ? "true" : undefined,
                          "aria-required": s.required ? "true" : undefined,
                          "aria-describedby": describedBy,
                          onInput: (e: Event) => {
                              setValue((e.target as HTMLTextAreaElement).value);
                          },
                          onFocus,
                          onBlur,
                      })
                    : h("input", {
                          id: fieldIds.input,
                          ref: inputRef,
                          type: inputType,
                          "data-testid": s.testId || undefined,
                          value: s.value ?? "",
                          placeholder: s.placeholder || undefined,
                          disabled: s.disabled,
                          readonly: s.readOnly,
                          required: s.required,
                          "aria-invalid":
                              s.severity === "error" ? "true" : undefined,
                          "aria-required": s.required ? "true" : undefined,
                          "aria-describedby": describedBy,
                          onInput: (e: Event) => {
                              setValue((e.target as HTMLInputElement).value);
                          },
                          onFocus,
                          onBlur,
                      }),
                renderFeedback(fieldIds.feedback, s.feedback),
            ]);
        };
    },
});

// ─── Number Field Renderer ───────────────────────────────────────────────────

export const NumberFieldRenderer = defineComponent({
    name: "NumberFieldRenderer",
    props: {
        controller: {
            type: Object as PropType<FieldController<number | null>>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Field>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<Field>>,
            required: true,
        },
    },
    setup(props) {
        const { state, setValue, onFocus, onBlur, ids } = useField<
            number | null
        >(() => props.controller);
        const inputRef = useRegisterElement(() => props.controller);
        const draft = ref<string>(
            state.value.value === null || state.value.value === undefined
                ? ""
                : String(state.value.value),
        );
        const focused = ref(false);
        const hasInputError = (feedback: readonly Notice[]) =>
            feedback.some((n) => n.source === "input");
        let hasLocalWrite = false;
        let lastLocalWrite: number | null | undefined;

        watch(
            () =>
                [
                    state.value.value,
                    hasInputError(state.value.feedback),
                ] as const,
            ([val, inputErr], prev) => {
                const isOwnWrite =
                    hasLocalWrite && Object.is(val, lastLocalWrite);
                hasLocalWrite = false;
                if (isOwnWrite) return;
                const prevInputErr = prev?.[1] ?? false;
                if (
                    !inputErr &&
                    (!focused.value || prevInputErr || val !== prev?.[0])
                ) {
                    draft.value =
                        val === null || val === undefined ? "" : String(val);
                }
            },
        );

        return () => {
            const s = state.value;
            const fieldIds = ids.value;
            const describedBy = getDescribedBy(
                s.description,
                s.feedback,
                fieldIds,
            );
            const variant = (
                props.node.ui as { readonly variant?: string } | undefined
            )?.variant;
            const isInteger = variant === "x-integer";
            const inputErr = hasInputError(s.feedback);
            const displayValue =
                focused.value || inputErr
                    ? draft.value
                    : s.value === null || s.value === undefined
                      ? ""
                      : String(s.value);

            return h("div", null, [
                s.label
                    ? h(
                          "label",
                          { id: fieldIds.label, for: fieldIds.input },
                          s.label,
                      )
                    : null,
                s.description
                    ? h("p", { id: fieldIds.description }, s.description)
                    : null,
                h("input", {
                    id: fieldIds.input,
                    ref: inputRef,
                    type: "text",
                    inputmode: isInteger ? "numeric" : "decimal",
                    "data-testid": s.testId || undefined,
                    value: displayValue,
                    placeholder: s.placeholder || undefined,
                    disabled: s.disabled,
                    readonly: s.readOnly,
                    required: s.required,
                    "aria-invalid": s.severity === "error" ? "true" : undefined,
                    "aria-required": s.required ? "true" : undefined,
                    "aria-describedby": describedBy,
                    onInput: (e: Event) => {
                        const raw = (e.target as HTMLInputElement).value;
                        draft.value = raw;
                        const result = parseNumberInput(raw, isInteger);
                        if (result.kind === "empty") {
                            hasLocalWrite = true;
                            lastLocalWrite = null;
                            props.controller.setInputError(null);
                            setValue(null);
                        } else if (result.kind === "invalid") {
                            props.controller.setInputError(result.message);
                        } else {
                            hasLocalWrite = true;
                            lastLocalWrite = result.value;
                            props.controller.setInputError(null);
                            setValue(result.value);
                        }
                    },
                    onFocus: () => {
                        focused.value = true;
                        if (!hasInputError(state.value.feedback)) {
                            draft.value =
                                state.value.value === null ||
                                state.value.value === undefined
                                    ? ""
                                    : String(state.value.value);
                        }
                        onFocus();
                    },
                    onBlur: () => {
                        focused.value = false;
                        if (!hasInputError(state.value.feedback)) {
                            draft.value =
                                state.value.value === null ||
                                state.value.value === undefined
                                    ? ""
                                    : String(state.value.value);
                        }
                        onBlur();
                    },
                }),
                renderFeedback(fieldIds.feedback, s.feedback),
            ]);
        };
    },
});

// ─── Boolean Field Renderer ──────────────────────────────────────────────────

export const BooleanFieldRenderer = defineComponent({
    name: "BooleanFieldRenderer",
    props: {
        controller: {
            type: Object as PropType<FieldController<boolean>>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Field>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<Field>>,
            required: true,
        },
    },
    setup(props) {
        const { state, setValue, onFocus, onBlur, ids } = useField<boolean>(
            () => props.controller,
        );
        const inputRef = useRegisterElement(() => props.controller);

        return () => {
            const s = state.value;
            const fieldIds = ids.value;
            const describedBy = getDescribedBy(
                s.description,
                s.feedback,
                fieldIds,
            );

            return h("div", null, [
                h("input", {
                    id: fieldIds.input,
                    ref: inputRef,
                    type: "checkbox",
                    "data-testid": s.testId || undefined,
                    checked: Boolean(s.value),
                    disabled: s.disabled,
                    "aria-readonly": s.readOnly ? "true" : undefined,
                    required: s.required,
                    "aria-invalid": s.severity === "error" ? "true" : undefined,
                    "aria-required": s.required ? "true" : undefined,
                    "aria-describedby": describedBy,
                    onClick: (e: Event) => {
                        if (s.readOnly) {
                            e.preventDefault();
                        }
                    },
                    onChange: (e: Event) => {
                        const target = e.target as HTMLInputElement;
                        if (s.readOnly) {
                            target.checked = Boolean(s.value);
                            return;
                        }
                        setValue(target.checked);
                    },
                    onFocus,
                    onBlur,
                }),
                s.label
                    ? h(
                          "label",
                          { id: fieldIds.label, for: fieldIds.input },
                          s.label,
                      )
                    : null,
                s.description
                    ? h("p", { id: fieldIds.description }, s.description)
                    : null,
                renderFeedback(fieldIds.feedback, s.feedback),
            ]);
        };
    },
});

// ─── Choice Field Renderer ───────────────────────────────────────────────────

export const ChoiceFieldRenderer = defineComponent({
    name: "ChoiceFieldRenderer",
    props: {
        controller: {
            type: Object as PropType<FieldController<Json>>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Field>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<Field>>,
            required: true,
        },
    },
    setup(props) {
        const { state, setValue, onFocus, onBlur, ids } = useField<Json>(
            () => props.controller,
        );
        const inputRef = useRegisterElement(() => props.controller);

        return () => {
            const s = state.value;
            const fieldIds = ids.value;
            const describedBy = getDescribedBy(
                s.description,
                s.feedback,
                fieldIds,
            );
            const options = s.options ?? [];
            const variant = (
                props.node.ui as { readonly variant?: string } | undefined
            )?.variant;

            if (variant === "radio") {
                return h(
                    "fieldset",
                    {
                        id: fieldIds.input,
                        ref: inputRef,
                        tabindex: -1,
                        "data-testid": s.testId || undefined,
                        disabled: s.disabled,
                        "aria-readonly": s.readOnly ? "true" : undefined,
                        "aria-invalid":
                            s.severity === "error" ? "true" : undefined,
                        "aria-required": s.required ? "true" : undefined,
                        "aria-describedby": describedBy,
                    },
                    [
                        s.label
                            ? h("legend", { id: fieldIds.label }, s.label)
                            : null,
                        s.description
                            ? h(
                                  "p",
                                  { id: fieldIds.description },
                                  s.description,
                              )
                            : null,
                        ...options.map((opt, idx) => {
                            const optId = `${fieldIds.input}-opt-${idx}`;
                            const isChecked = Object.is(s.value, opt.value);
                            return h("label", { key: optId, for: optId }, [
                                h("input", {
                                    id: optId,
                                    type: "radio",
                                    name: fieldIds.input,
                                    value: String(opt.value),
                                    checked: isChecked,
                                    disabled:
                                        s.disabled || Boolean(opt.disabled),
                                    "aria-readonly": s.readOnly
                                        ? "true"
                                        : undefined,
                                    onClick: (e: Event) => {
                                        if (s.readOnly) {
                                            e.preventDefault();
                                        }
                                    },
                                    onChange: (e: Event) => {
                                        const target =
                                            e.target as HTMLInputElement;
                                        if (s.readOnly) {
                                            target.checked = isChecked;
                                            return;
                                        }
                                        setValue(opt.value);
                                    },
                                    onFocus,
                                    onBlur,
                                }),
                                opt.label,
                            ]);
                        }),
                        renderFeedback(fieldIds.feedback, s.feedback),
                    ],
                );
            }

            const selectedToken = encodeSelectOptionToken(s.value, options);

            return h("div", null, [
                s.label
                    ? h(
                          "label",
                          { id: fieldIds.label, for: fieldIds.input },
                          s.label,
                      )
                    : null,
                s.description
                    ? h("p", { id: fieldIds.description }, s.description)
                    : null,
                h(
                    "select",
                    {
                        id: fieldIds.input,
                        ref: inputRef,
                        "data-testid": s.testId || undefined,
                        value: selectedToken,
                        disabled: s.disabled,
                        "aria-readonly": s.readOnly ? "true" : undefined,
                        required: s.required,
                        "aria-invalid":
                            s.severity === "error" ? "true" : undefined,
                        "aria-required": s.required ? "true" : undefined,
                        "aria-describedby": describedBy,
                        onChange: (e: Event) => {
                            const target = e.target as HTMLSelectElement;
                            if (s.readOnly) {
                                target.value = selectedToken;
                                return;
                            }
                            const decoded = decodeSelectOptionToken(
                                target.value,
                                options,
                            );
                            if (decoded.matched) {
                                setValue(decoded.value);
                            }
                        },
                        onFocus,
                        onBlur,
                    },
                    [
                        h(
                            "option",
                            { value: CLEAR_OPTION_TOKEN },
                            s.placeholder || "",
                        ),
                        ...options.map((opt, idx) =>
                            h(
                                "option",
                                {
                                    key: idx,
                                    value: String(idx),
                                    disabled: opt.disabled,
                                },
                                opt.label,
                            ),
                        ),
                    ],
                ),
                renderFeedback(fieldIds.feedback, s.feedback),
            ]);
        };
    },
});

// ─── Date Field Renderer ─────────────────────────────────────────────────────

export const DateFieldRenderer = defineComponent({
    name: "DateFieldRenderer",
    props: {
        controller: {
            type: Object as PropType<FieldController<string | null>>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Field>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<Field>>,
            required: true,
        },
    },
    setup(props) {
        const { state, setValue, onFocus, onBlur, ids } = useField<
            string | null
        >(() => props.controller);
        const inputRef = useRegisterElement(() => props.controller);

        return () => {
            const s = state.value;
            const fieldIds = ids.value;
            const describedBy = getDescribedBy(
                s.description,
                s.feedback,
                fieldIds,
            );
            const inputType = resolveDateInputType(props.node);

            return h("div", null, [
                s.label
                    ? h(
                          "label",
                          { id: fieldIds.label, for: fieldIds.input },
                          s.label,
                      )
                    : null,
                s.description
                    ? h("p", { id: fieldIds.description }, s.description)
                    : null,
                h("input", {
                    id: fieldIds.input,
                    ref: inputRef,
                    type: inputType,
                    "data-testid": s.testId || undefined,
                    value: formatDateInputValue(s.value, props.node),
                    disabled: s.disabled,
                    readonly: s.readOnly,
                    required: s.required,
                    "aria-invalid": s.severity === "error" ? "true" : undefined,
                    "aria-required": s.required ? "true" : undefined,
                    "aria-describedby": describedBy,
                    onInput: (e: Event) => {
                        const input = e.target as HTMLInputElement;
                        if (input.validity?.badInput) {
                            props.controller.setInputError(
                                "Invalid date or time value",
                            );
                            return;
                        }
                        const raw = input.value;
                        if (raw === "") {
                            props.controller.setInputError(null);
                            setValue(null);
                            return;
                        }
                        const parsed = parseDateInputValue(raw, props.node);
                        if (parsed === null) {
                            props.controller.setInputError(
                                "Invalid date or time value",
                            );
                            return;
                        }
                        props.controller.setInputError(null);
                        setValue(parsed);
                    },
                    onFocus,
                    onBlur,
                }),
                renderFeedback(fieldIds.feedback, s.feedback),
            ]);
        };
    },
});

// ─── Group Renderer ──────────────────────────────────────────────────────────

export const GroupRenderer = defineComponent({
    name: "GroupRenderer",
    props: {
        controller: {
            type: Object as PropType<ScopeController>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Group>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<Group>>,
            required: true,
        },
    },
    setup(props, { slots }) {
        const engineRef = useFormEngineRef();
        const { state } = useScopeController(() => props.controller);
        const refEl = useRegisterElement(() => props.controller);

        return () => {
            const engine = engineRef.value;
            const s = state.value;
            const label = props.node.label
                ? engine.resolveText(props.node.label, s.path)
                : undefined;
            const description = props.node.description
                ? engine.resolveText(props.node.description, s.path)
                : undefined;

            return h(
                "fieldset",
                {
                    ref: refEl,
                    tabindex: -1,
                    "data-testid": s.testId || undefined,
                    disabled: s.disabled,
                },
                [
                    label ? h("legend", null, label) : null,
                    description ? h("p", null, description) : null,
                    ...(slots.default?.() ?? []),
                    renderFeedback(
                        `${props.controller.path}-feedback`,
                        s.feedback,
                    ),
                ],
            );
        };
    },
});

// ─── Array Renderer ──────────────────────────────────────────────────────────

export const ArrayRenderer = defineComponent({
    name: "ArrayRenderer",
    props: {
        controller: {
            type: Object as PropType<ArrayController>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<ArrayNode>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<ArrayNode>>,
            required: true,
        },
        renderRow: {
            type: Function as PropType<(index: number) => unknown>,
            required: true,
        },
    },
    setup(props) {
        const engineRef = useFormEngineRef();
        const { state, append, remove, move } = useArray(
            () => props.controller,
        );
        const refEl = useRegisterElement(() => props.controller);

        return () => {
            const engine = engineRef.value;
            const s = state.value;
            const label = props.node.label
                ? engine.resolveText(props.node.label, s.path)
                : undefined;
            const description = props.node.description
                ? engine.resolveText(props.node.description, s.path)
                : undefined;

            return h(
                "fieldset",
                {
                    ref: refEl,
                    tabindex: -1,
                    "data-testid": s.testId || undefined,
                    disabled: s.disabled,
                    "aria-invalid": s.severity === "error" ? "true" : undefined,
                },
                [
                    label ? h("legend", null, label) : null,
                    description ? h("p", null, description) : null,
                    ...s.rows.map((row) =>
                        h(
                            "div",
                            {
                                key: row.key,
                                "data-row-key": row.key,
                                "data-row-index": row.index,
                            },
                            [
                                props.renderRow(row.index) as VNode,
                                !s.readOnly
                                    ? h("div", null, [
                                          h(
                                              "button",
                                              {
                                                  type: "button",
                                                  disabled:
                                                      s.disabled ||
                                                      row.index === 0,
                                                  onClick: () =>
                                                      move(
                                                          row.index,
                                                          row.index - 1,
                                                      ),
                                              },
                                              "Move up",
                                          ),
                                          h(
                                              "button",
                                              {
                                                  type: "button",
                                                  disabled:
                                                      s.disabled ||
                                                      row.index >=
                                                          s.rows.length - 1,
                                                  onClick: () =>
                                                      move(
                                                          row.index,
                                                          row.index + 1,
                                                      ),
                                              },
                                              "Move down",
                                          ),
                                          h(
                                              "button",
                                              {
                                                  type: "button",
                                                  disabled: s.disabled,
                                                  onClick: () =>
                                                      remove(row.index),
                                              },
                                              "Remove",
                                          ),
                                      ])
                                    : null,
                            ],
                        ),
                    ),
                    !s.readOnly
                        ? h(
                              "button",
                              {
                                  type: "button",
                                  disabled: s.disabled,
                                  onClick: () => append(),
                              },
                              "Add",
                          )
                        : null,
                    renderFeedback(
                        `${props.controller.path}-feedback`,
                        s.feedback,
                    ),
                ],
            );
        };
    },
});

// ─── Dynamic Group Renderer ──────────────────────────────────────────────────

export const DynamicGroupRenderer = defineComponent({
    name: "DynamicGroupRenderer",
    props: {
        controller: {
            type: Object as PropType<DynamicGroupController>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<DynamicGroup>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<DynamicGroup>>,
            required: true,
        },
    },
    setup(props, { slots }) {
        const engineRef = useFormEngineRef();
        const { state: dynState } = useDynamicGroup(() => props.controller);
        const { state: scopeState, controller: scopeController } =
            useScopeController();
        const refEl = useRegisterElement(() => scopeController.value);

        return () => {
            const engine = engineRef.value;
            const ds = dynState.value;
            const ss = scopeState.value;
            const label = props.node.label
                ? engine.resolveText(props.node.label, ss.path)
                : undefined;
            const description = props.node.description
                ? engine.resolveText(props.node.description, ss.path)
                : undefined;

            return h(
                "fieldset",
                {
                    ref: refEl,
                    tabindex: -1,
                    "data-testid": ss.testId || undefined,
                    "data-status": ds.status,
                    disabled: ss.disabled,
                },
                [
                    label ? h("legend", null, label) : null,
                    description ? h("p", null, description) : null,
                    ds.status === "loading"
                        ? h("p", { role: "status" }, "Loading...")
                        : null,
                    ds.status === "error"
                        ? h("div", { role: "alert" }, [
                              h(
                                  "p",
                                  null,
                                  ds.error?.message ?? "Failed to load group",
                              ),
                              h(
                                  "button",
                                  {
                                      type: "button",
                                      onClick: () => {
                                          void props.controller.retry();
                                      },
                                  },
                                  "Retry",
                              ),
                          ])
                        : null,
                    ...(slots.default?.() ?? []),
                    renderFeedback(`${ss.path}-feedback`, ss.feedback),
                ],
            );
        };
    },
});

// ─── Content Renderer ────────────────────────────────────────────────────────

export const ContentRenderer = defineComponent({
    name: "ContentRenderer",
    props: {
        controller: {
            type: Object as PropType<ContentController>,
            required: true,
        },
        node: {
            type: Object as PropType<Readonly<Content>>,
            required: true,
        },
        compiled: {
            type: Object as PropType<CompiledNode<Content>>,
            required: true,
        },
    },
    setup(props) {
        const { state } = useContent(() => props.controller);

        return () => {
            const s = state.value;
            const variant = (
                props.node.ui as { readonly variant?: string } | undefined
            )?.variant;

            if (variant === "divider") {
                return h("hr");
            }
            if (variant === "heading") {
                return h("div", null, [
                    s.label ? h("h3", null, s.label) : null,
                    s.description ? h("p", null, s.description) : null,
                ]);
            }
            if (variant === "callout") {
                return h("aside", { role: "note" }, [
                    s.label ? h("strong", null, s.label) : null,
                    s.description ? h("p", null, s.description) : null,
                ]);
            }
            return h("div", { "data-variant": variant }, [
                s.label ? h("p", null, s.label) : null,
                s.description ? h("p", null, s.description) : null,
            ]);
        };
    },
});

// ─── Reference Registry Bundle ───────────────────────────────────────────────

/**
 * Unstyled, accessible HTML reference renderer set for `@formgraph/vue-web`
 * (`docs/design/11-rendering-and-adapters.md` §4 & §8).
 */
export const referenceRenderers: RendererRegistry = defineRenderers({
    field: {
        text: TextFieldRenderer,
        string: TextFieldRenderer,
        email: TextFieldRenderer,
        url: TextFieldRenderer,
        password: TextFieldRenderer,
        number: NumberFieldRenderer,
        integer: NumberFieldRenderer,
        boolean: BooleanFieldRenderer,
        choice: ChoiceFieldRenderer,
        date: DateFieldRenderer,
        "date-time": DateFieldRenderer,
        time: DateFieldRenderer,
        month: DateFieldRenderer,
        week: DateFieldRenderer,
    },
    group: {
        default: GroupRenderer,
    },
    array: {
        default: ArrayRenderer,
    },
    "dynamic-group": {
        default: DynamicGroupRenderer,
    },
    content: {
        default: ContentRenderer,
    },
});
