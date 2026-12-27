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
import type { FieldIds, Notice, ResolvedOption } from "@formgraph/engine/core";
import type { Json } from "@formgraph/schema";
import {
    defineRenderers,
    useArray,
    useContent,
    useDynamicGroup,
    useField,
    useFormEngineAccessor,
    useRegisterElement,
    useScopeController,
    type ArrayRendererProps,
    type ContentRendererProps,
    type DynamicGroupRendererProps,
    type FieldRendererProps,
    type GroupRendererProps,
    type RendererRegistry,
} from "@formgraph/solid";
import {
    For,
    Show,
    createComponent,
    createEffect,
    createMemo,
    createSignal,
    type Element as SolidElement,
} from "solid-js";

import {
    Aside,
    Button,
    Div,
    Fieldset,
    H3,
    Hr,
    Input,
    Label,
    Legend,
    Option,
    P,
    Select,
    Span,
    Strong,
    Textarea,
} from "./dom.js";

function renderFeedback(
    feedbackId: () => string | undefined,
    notices: () => readonly Notice[],
): SolidElement {
    return createComponent(Show, {
        get when() {
            return notices().length > 0;
        },
        children: (_shown) =>
            createComponent(Div, {
                get id() {
                    return feedbackId();
                },
                role: "alert",
                "aria-live": "polite",
                get children() {
                    return createComponent(For, {
                        get each() {
                            return notices();
                        },
                        keyed: (n: Notice) => `${n.code}:${n.message}`,
                        children: (notice) =>
                            createComponent(P, {
                                get "data-severity"() {
                                    return notice().severity;
                                },
                                get children() {
                                    return notice().message;
                                },
                            }),
                    });
                },
            }),
    });
}

function getDescribedBy(
    description: string | undefined,
    notices: readonly Notice[],
    ids: FieldIds,
): string | undefined {
    return describeBy(Boolean(description), notices.length > 0, ids);
}

// ─── TextFieldRenderer ───────────────────────────────────────────────────────

export function TextFieldRenderer(
    props: FieldRendererProps<string | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useField<string | null>(
        () => props.controller,
    );
    const inputRef = useRegisterElement<HTMLElement>(() => props.controller);

    const variant = createMemo(
        () =>
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant,
    );

    const isMultiline = createMemo(
        () =>
            variant() === "textarea" ||
            (props.node as { readonly multiline?: boolean }).multiline === true,
    );

    const inputType = createMemo(() => {
        const ft = props.node.fieldType as string;
        if (ft === "email" || variant() === "email") return "email";
        if (ft === "url" || variant() === "url") return "url";
        if (ft === "phone" || variant() === "phone") return "tel";
        if (ft === "password" || variant() === "password") return "password";
        return "text";
    });

    const describedBy = createMemo(() =>
        getDescribedBy(state().description, state().feedback, ids()),
    );

    return createComponent(Div, {
        get children() {
            return [
                createComponent(Show, {
                    get when() {
                        return state().label;
                    },
                    children: (label) =>
                        createComponent(Label, {
                            get id() {
                                return ids().label;
                            },
                            get for() {
                                return ids().input;
                            },
                            get children() {
                                return label();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return state().description;
                    },
                    children: (desc) =>
                        createComponent(P, {
                            get id() {
                                return ids().description;
                            },
                            get children() {
                                return desc();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return isMultiline();
                    },
                    get fallback() {
                        return createComponent(Input, {
                            get id() {
                                return ids().input;
                            },
                            ref: inputRef,
                            get type() {
                                return inputType();
                            },
                            get "data-testid"() {
                                return state().testId || undefined;
                            },
                            get value() {
                                return state().value ?? "";
                            },
                            get placeholder() {
                                return state().placeholder;
                            },
                            get disabled() {
                                return state().disabled;
                            },
                            get readOnly() {
                                return state().readOnly;
                            },
                            get required() {
                                return state().required;
                            },
                            get "aria-invalid"() {
                                return state().severity === "error"
                                    ? "true"
                                    : undefined;
                            },
                            get "aria-required"() {
                                return state().required ? "true" : undefined;
                            },
                            get "aria-describedby"() {
                                return describedBy();
                            },
                            onInput: (e: InputEvent) => {
                                const raw = (e.target as HTMLInputElement)
                                    .value;
                                setValue(raw === "" ? null : raw);
                            },
                            onFocus,
                            onBlur,
                        });
                    },
                    children: (_shown) =>
                        createComponent(Textarea, {
                            get id() {
                                return ids().input;
                            },
                            ref: inputRef,
                            get "data-testid"() {
                                return state().testId || undefined;
                            },
                            get value() {
                                return state().value ?? "";
                            },
                            get placeholder() {
                                return state().placeholder;
                            },
                            get disabled() {
                                return state().disabled;
                            },
                            get readOnly() {
                                return state().readOnly;
                            },
                            get required() {
                                return state().required;
                            },
                            get "aria-invalid"() {
                                return state().severity === "error"
                                    ? "true"
                                    : undefined;
                            },
                            get "aria-required"() {
                                return state().required ? "true" : undefined;
                            },
                            get "aria-describedby"() {
                                return describedBy();
                            },
                            onInput: (e: InputEvent) => {
                                const raw = (e.target as HTMLTextAreaElement)
                                    .value;
                                setValue(raw === "" ? null : raw);
                            },
                            onFocus,
                            onBlur,
                        }),
                }),
                renderFeedback(
                    () => ids().feedback,
                    () => state().feedback,
                ),
            ];
        },
    });
}

// ─── NumberFieldRenderer ─────────────────────────────────────────────────────

export function NumberFieldRenderer(
    props: FieldRendererProps<number | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useField<number | null>(
        () => props.controller,
    );
    const inputRef = useRegisterElement<HTMLInputElement>(
        () => props.controller,
    );

    const isInteger = createMemo(
        () =>
            (props.node.fieldType as string) === "integer" ||
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant === "x-integer",
    );

    const hasInputError = createMemo(() =>
        state().feedback.some((n) => n.source === "input"),
    );

    let hasLocalWrite = false;
    let lastLocalWrite: number | null | undefined = undefined;
    let lastDraft = state().value == null ? "" : String(state().value);

    const [draft, setDraft] = createSignal<string>(() => {
        const nextVal = state().value;
        const inputErr = hasInputError();
        if (hasLocalWrite && Object.is(nextVal, lastLocalWrite)) {
            hasLocalWrite = false;
            return lastDraft;
        }
        hasLocalWrite = false;
        if (inputErr) {
            return lastDraft;
        }
        const formatted = nextVal == null ? "" : String(nextVal);
        lastDraft = formatted;
        return formatted;
    });

    const describedBy = createMemo(() =>
        getDescribedBy(state().description, state().feedback, ids()),
    );

    return createComponent(Div, {
        get children() {
            return [
                createComponent(Show, {
                    get when() {
                        return state().label;
                    },
                    children: (label) =>
                        createComponent(Label, {
                            get id() {
                                return ids().label;
                            },
                            get for() {
                                return ids().input;
                            },
                            get children() {
                                return label();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return state().description;
                    },
                    children: (desc) =>
                        createComponent(P, {
                            get id() {
                                return ids().description;
                            },
                            get children() {
                                return desc();
                            },
                        }),
                }),
                createComponent(Input, {
                    get id() {
                        return ids().input;
                    },
                    ref: inputRef,
                    type: "text",
                    get inputMode() {
                        return isInteger() ? "numeric" : "decimal";
                    },
                    get "data-testid"() {
                        return state().testId || undefined;
                    },
                    get value() {
                        return draft();
                    },
                    get placeholder() {
                        return state().placeholder;
                    },
                    get disabled() {
                        return state().disabled;
                    },
                    get readOnly() {
                        return state().readOnly;
                    },
                    get required() {
                        return state().required;
                    },
                    get "aria-invalid"() {
                        return state().severity === "error"
                            ? "true"
                            : undefined;
                    },
                    get "aria-required"() {
                        return state().required ? "true" : undefined;
                    },
                    get "aria-describedby"() {
                        return describedBy();
                    },
                    onInput: (e: InputEvent) => {
                        const raw = (e.target as HTMLInputElement).value;
                        lastDraft = raw;
                        setDraft(raw);
                        const parsed = parseNumberInput(raw, isInteger());
                        if (parsed.kind === "empty") {
                            props.controller.setInputError(null);
                            hasLocalWrite = true;
                            lastLocalWrite = null;
                            setValue(null);
                        } else if (parsed.kind === "valid") {
                            props.controller.setInputError(null);
                            hasLocalWrite = true;
                            lastLocalWrite = parsed.value;
                            setValue(parsed.value);
                        } else {
                            props.controller.setInputError(parsed.message);
                        }
                    },
                    onFocus,
                    onBlur: () => {
                        onBlur();
                        if (!hasInputError()) {
                            const val = state().value;
                            const formatted = val == null ? "" : String(val);
                            lastDraft = formatted;
                            setDraft(formatted);
                        }
                    },
                }),
                renderFeedback(
                    () => ids().feedback,
                    () => state().feedback,
                ),
            ];
        },
    });
}

// ─── BooleanFieldRenderer ────────────────────────────────────────────────────

export function BooleanFieldRenderer(
    props: FieldRendererProps<boolean | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useField<boolean | null>(
        () => props.controller,
    );
    const inputRef = useRegisterElement<HTMLInputElement>(
        () => props.controller,
    );

    const describedBy = createMemo(() =>
        getDescribedBy(state().description, state().feedback, ids()),
    );

    return createComponent(Div, {
        get children() {
            return [
                createComponent(Label, {
                    get id() {
                        return ids().label;
                    },
                    get for() {
                        return ids().input;
                    },
                    get children() {
                        return [
                            createComponent(Input, {
                                get id() {
                                    return ids().input;
                                },
                                ref: inputRef,
                                type: "checkbox",
                                get "data-testid"() {
                                    return state().testId || undefined;
                                },
                                get checked() {
                                    return Boolean(state().value);
                                },
                                get disabled() {
                                    return state().disabled;
                                },
                                get required() {
                                    return state().required;
                                },
                                get "aria-readonly"() {
                                    return state().readOnly
                                        ? "true"
                                        : undefined;
                                },
                                get "aria-invalid"() {
                                    return state().severity === "error"
                                        ? "true"
                                        : undefined;
                                },
                                get "aria-required"() {
                                    return state().required
                                        ? "true"
                                        : undefined;
                                },
                                get "aria-describedby"() {
                                    return describedBy();
                                },
                                onChange: (e: Event) => {
                                    const target = e.target as HTMLInputElement;
                                    if (state().readOnly) {
                                        target.checked = Boolean(state().value);
                                        return;
                                    }
                                    setValue(target.checked);
                                },
                                onFocus,
                                onBlur,
                            }),
                            createComponent(Show, {
                                get when() {
                                    return state().label;
                                },
                                children: (label) =>
                                    createComponent(Span, {
                                        get children() {
                                            return label();
                                        },
                                    }),
                            }),
                        ];
                    },
                }),
                createComponent(Show, {
                    get when() {
                        return state().description;
                    },
                    children: (desc) =>
                        createComponent(P, {
                            get id() {
                                return ids().description;
                            },
                            get children() {
                                return desc();
                            },
                        }),
                }),
                renderFeedback(
                    () => ids().feedback,
                    () => state().feedback,
                ),
            ];
        },
    });
}

// ─── ChoiceFieldRenderer ─────────────────────────────────────────────────────

export function ChoiceFieldRenderer(
    props: FieldRendererProps<Json>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useField<Json>(
        () => props.controller,
    );
    const inputRef = useRegisterElement<HTMLElement>(() => props.controller);

    const isMulti = createMemo(() => props.node.fieldType === "multi-choice");
    const isRadio = createMemo(
        () =>
            !isMulti() &&
            ((props.node as { readonly presentation?: string }).presentation ===
                "radio" ||
                (props.node.ui as { readonly variant?: string } | undefined)
                    ?.variant === "radio"),
    );

    const options = createMemo(() => state().options ?? []);
    const describedBy = createMemo(() =>
        getDescribedBy(state().description, state().feedback, ids()),
    );

    const selectedToken = createMemo(() =>
        encodeSelectOptionToken(state().value, options()),
    );

    let selectEl: HTMLSelectElement | undefined;
    createEffect(
        () => [selectedToken(), options()] as const,
        ([token]) => {
            if (selectEl && selectEl.value !== token) {
                selectEl.value = token;
            }
        },
    );

    return createComponent(Show, {
        get when() {
            return isMulti();
        },
        get fallback() {
            return createComponent(Show, {
                get when() {
                    return isRadio();
                },
                get fallback() {
                    // Single-choice <select>
                    return createComponent(Div, {
                        get children() {
                            return [
                                createComponent(Show, {
                                    get when() {
                                        return state().label;
                                    },
                                    children: (label) =>
                                        createComponent(Label, {
                                            get id() {
                                                return ids().label;
                                            },
                                            get for() {
                                                return ids().input;
                                            },
                                            get children() {
                                                return label();
                                            },
                                        }),
                                }),
                                createComponent(Show, {
                                    get when() {
                                        return state().description;
                                    },
                                    children: (desc) =>
                                        createComponent(P, {
                                            get id() {
                                                return ids().description;
                                            },
                                            get children() {
                                                return desc();
                                            },
                                        }),
                                }),
                                createComponent(Select, {
                                    get id() {
                                        return ids().input;
                                    },
                                    ref: (el: HTMLSelectElement) => {
                                        selectEl = el;
                                        inputRef(el);
                                    },
                                    get "data-testid"() {
                                        return state().testId || undefined;
                                    },
                                    get value() {
                                        return selectedToken();
                                    },
                                    get disabled() {
                                        return state().disabled;
                                    },
                                    get required() {
                                        return state().required;
                                    },
                                    get "aria-readonly"() {
                                        return state().readOnly
                                            ? "true"
                                            : undefined;
                                    },
                                    get "aria-invalid"() {
                                        return state().severity === "error"
                                            ? "true"
                                            : undefined;
                                    },
                                    get "aria-required"() {
                                        return state().required
                                            ? "true"
                                            : undefined;
                                    },
                                    get "aria-describedby"() {
                                        return describedBy();
                                    },
                                    onChange: (e: Event) => {
                                        const target =
                                            e.target as HTMLSelectElement;
                                        if (state().readOnly) {
                                            target.value = selectedToken();
                                            return;
                                        }
                                        const decoded = decodeSelectOptionToken(
                                            target.value,
                                            options(),
                                        );
                                        if (decoded.matched) {
                                            setValue(decoded.value);
                                        }
                                    },
                                    onFocus,
                                    onBlur,
                                    get children() {
                                        return [
                                            createComponent(Option, {
                                                value: CLEAR_OPTION_TOKEN,
                                                get selected() {
                                                    return (
                                                        selectedToken() ===
                                                        CLEAR_OPTION_TOKEN
                                                    );
                                                },
                                                get children() {
                                                    return (
                                                        state().placeholder ??
                                                        ""
                                                    );
                                                },
                                            }),
                                            createComponent(For, {
                                                get each() {
                                                    return options();
                                                },
                                                keyed: (o: ResolvedOption) =>
                                                    `${String(o.value)}:${o.label}`,
                                                children: (opt, idx) =>
                                                    createComponent(Option, {
                                                        get value() {
                                                            return String(
                                                                idx(),
                                                            );
                                                        },
                                                        get selected() {
                                                            return (
                                                                selectedToken() ===
                                                                String(idx())
                                                            );
                                                        },
                                                        get disabled() {
                                                            return opt()
                                                                .disabled;
                                                        },
                                                        get children() {
                                                            return opt().label;
                                                        },
                                                    }),
                                            }),
                                        ];
                                    },
                                }),
                                renderFeedback(
                                    () => ids().feedback,
                                    () => state().feedback,
                                ),
                            ];
                        },
                    });
                },
                // Radio group
                children: (_shown) =>
                    createComponent(Fieldset, {
                        get id() {
                            return ids().input;
                        },
                        ref: inputRef,
                        tabindex: -1,
                        get "data-testid"() {
                            return state().testId || undefined;
                        },
                        get disabled() {
                            return state().disabled;
                        },
                        get "aria-invalid"() {
                            return state().severity === "error"
                                ? "true"
                                : undefined;
                        },
                        get "aria-required"() {
                            return state().required ? "true" : undefined;
                        },
                        get "aria-readonly"() {
                            return state().readOnly ? "true" : undefined;
                        },
                        get "aria-describedby"() {
                            return describedBy();
                        },
                        get children() {
                            return [
                                createComponent(Show, {
                                    get when() {
                                        return state().label;
                                    },
                                    children: (label) =>
                                        createComponent(Legend, {
                                            get id() {
                                                return ids().label;
                                            },
                                            get children() {
                                                return label();
                                            },
                                        }),
                                }),
                                createComponent(Show, {
                                    get when() {
                                        return state().description;
                                    },
                                    children: (desc) =>
                                        createComponent(P, {
                                            get id() {
                                                return ids().description;
                                            },
                                            get children() {
                                                return desc();
                                            },
                                        }),
                                }),
                                createComponent(For, {
                                    get each() {
                                        return options();
                                    },
                                    keyed: (o: ResolvedOption) =>
                                        `${String(o.value)}:${o.label}`,
                                    children: (opt) =>
                                        createComponent(Label, {
                                            get children() {
                                                return [
                                                    createComponent(Input, {
                                                        type: "radio",
                                                        get name() {
                                                            return ids().input;
                                                        },
                                                        get checked() {
                                                            return Object.is(
                                                                state().value,
                                                                opt().value,
                                                            );
                                                        },
                                                        get disabled() {
                                                            return (
                                                                state()
                                                                    .disabled ||
                                                                Boolean(
                                                                    opt()
                                                                        .disabled,
                                                                )
                                                            );
                                                        },
                                                        onChange: (
                                                            e: Event,
                                                        ) => {
                                                            const target =
                                                                e.target as HTMLInputElement;
                                                            if (
                                                                state().readOnly
                                                            ) {
                                                                target.checked =
                                                                    Object.is(
                                                                        state()
                                                                            .value,
                                                                        opt()
                                                                            .value,
                                                                    );
                                                                return;
                                                            }
                                                            setValue(
                                                                opt().value,
                                                            );
                                                        },
                                                        onFocus,
                                                        onBlur,
                                                    }),
                                                    opt().label,
                                                ];
                                            },
                                        }),
                                }),
                                renderFeedback(
                                    () => ids().feedback,
                                    () => state().feedback,
                                ),
                            ];
                        },
                    }),
            });
        },
        // Multi-choice checkbox group
        children: (_shown) => {
            const selectedList = createMemo<readonly Json[]>(() => {
                const v = state().value;
                return Array.isArray(v) ? (v as readonly Json[]) : [];
            });
            return createComponent(Fieldset, {
                get id() {
                    return ids().input;
                },
                ref: inputRef,
                tabindex: -1,
                get "data-testid"() {
                    return state().testId || undefined;
                },
                get disabled() {
                    return state().disabled;
                },
                get "aria-invalid"() {
                    return state().severity === "error" ? "true" : undefined;
                },
                get "aria-required"() {
                    return state().required ? "true" : undefined;
                },
                get "aria-readonly"() {
                    return state().readOnly ? "true" : undefined;
                },
                get "aria-describedby"() {
                    return describedBy();
                },
                get children() {
                    return [
                        createComponent(Show, {
                            get when() {
                                return state().label;
                            },
                            children: (label) =>
                                createComponent(Legend, {
                                    get id() {
                                        return ids().label;
                                    },
                                    get children() {
                                        return label();
                                    },
                                }),
                        }),
                        createComponent(Show, {
                            get when() {
                                return state().description;
                            },
                            children: (desc) =>
                                createComponent(P, {
                                    get id() {
                                        return ids().description;
                                    },
                                    get children() {
                                        return desc();
                                    },
                                }),
                        }),
                        createComponent(For, {
                            get each() {
                                return options();
                            },
                            keyed: (o: ResolvedOption) =>
                                `${String(o.value)}:${o.label}`,
                            children: (opt) => {
                                const isChecked = () =>
                                    selectedList().some((v) =>
                                        Object.is(v, opt().value),
                                    );
                                return createComponent(Label, {
                                    get children() {
                                        return [
                                            createComponent(Input, {
                                                type: "checkbox",
                                                get checked() {
                                                    return isChecked();
                                                },
                                                get disabled() {
                                                    return (
                                                        state().disabled ||
                                                        Boolean(opt().disabled)
                                                    );
                                                },
                                                onChange: (e: Event) => {
                                                    const target =
                                                        e.target as HTMLInputElement;
                                                    const checked = isChecked();
                                                    if (state().readOnly) {
                                                        target.checked =
                                                            checked;
                                                        return;
                                                    }
                                                    const list = selectedList();
                                                    const val = opt().value;
                                                    const next = checked
                                                        ? list.filter(
                                                              (v) =>
                                                                  !Object.is(
                                                                      v,
                                                                      val,
                                                                  ),
                                                          )
                                                        : [...list, val];
                                                    setValue(next as Json);
                                                },
                                                onFocus,
                                                onBlur,
                                            }),
                                            opt().label,
                                        ];
                                    },
                                });
                            },
                        }),
                        renderFeedback(
                            () => ids().feedback,
                            () => state().feedback,
                        ),
                    ];
                },
            });
        },
    });
}

// ─── DateFieldRenderer ───────────────────────────────────────────────────────

export function DateFieldRenderer(
    props: FieldRendererProps<string | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useField<string | null>(
        () => props.controller,
    );
    const inputRef = useRegisterElement<HTMLInputElement>(
        () => props.controller,
    );

    const inputType = createMemo(() => resolveDateInputType(props.node));
    const hasInputError = createMemo(() =>
        state().feedback.some((n) => n.source === "input"),
    );
    let lastDraft = formatDateInputValue(state().value, props.node);
    const [draft, setDraft] = createSignal<string>(() => {
        const nextVal = state().value;
        if (hasInputError()) {
            return lastDraft;
        }
        const formatted = formatDateInputValue(nextVal, props.node);
        lastDraft = formatted;
        return formatted;
    });
    const describedBy = createMemo(() =>
        getDescribedBy(state().description, state().feedback, ids()),
    );

    return createComponent(Div, {
        get children() {
            return [
                createComponent(Show, {
                    get when() {
                        return state().label;
                    },
                    children: (label) =>
                        createComponent(Label, {
                            get id() {
                                return ids().label;
                            },
                            get for() {
                                return ids().input;
                            },
                            get children() {
                                return label();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return state().description;
                    },
                    children: (desc) =>
                        createComponent(P, {
                            get id() {
                                return ids().description;
                            },
                            get children() {
                                return desc();
                            },
                        }),
                }),
                createComponent(Input, {
                    get id() {
                        return ids().input;
                    },
                    ref: inputRef,
                    get type() {
                        return inputType();
                    },
                    get "data-testid"() {
                        return state().testId || undefined;
                    },
                    get value() {
                        return draft();
                    },
                    get disabled() {
                        return state().disabled;
                    },
                    get readOnly() {
                        return state().readOnly;
                    },
                    get required() {
                        return state().required;
                    },
                    get "aria-invalid"() {
                        return state().severity === "error"
                            ? "true"
                            : undefined;
                    },
                    get "aria-required"() {
                        return state().required ? "true" : undefined;
                    },
                    get "aria-describedby"() {
                        return describedBy();
                    },
                    onInput: (e: InputEvent) => {
                        const input = e.target as HTMLInputElement;
                        const raw = input.value;
                        lastDraft = raw;
                        setDraft(raw);
                        if (input.validity?.badInput) {
                            props.controller.setInputError(
                                "Invalid date or time value",
                            );
                            return;
                        }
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
                renderFeedback(
                    () => ids().feedback,
                    () => state().feedback,
                ),
            ];
        },
    });
}

// ─── GroupRenderer ───────────────────────────────────────────────────────────

export function GroupRenderer(props: GroupRendererProps): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const { state } = useScopeController(() => props.controller);
    const groupRef = useRegisterElement<HTMLFieldSetElement>(
        () => props.controller,
    );

    const label = createMemo(() =>
        props.node.label
            ? engineAccessor().resolveText(props.node.label, state().path)
            : undefined,
    );
    const description = createMemo(() =>
        props.node.description
            ? engineAccessor().resolveText(props.node.description, state().path)
            : undefined,
    );

    return createComponent(Fieldset, {
        ref: groupRef,
        tabindex: -1,
        get "data-testid"() {
            return state().testId || undefined;
        },
        get disabled() {
            return state().disabled;
        },
        get children() {
            return [
                createComponent(Show, {
                    get when() {
                        return label();
                    },
                    children: (l) =>
                        createComponent(Legend, {
                            get children() {
                                return l();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return description();
                    },
                    children: (d) =>
                        createComponent(P, {
                            get children() {
                                return d();
                            },
                        }),
                }),
                props.children,
                renderFeedback(
                    () => `${props.controller.path}-feedback`,
                    () => state().feedback,
                ),
            ];
        },
    });
}

// ─── ArrayRenderer ───────────────────────────────────────────────────────────

export function ArrayRenderer(props: ArrayRendererProps): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const { state, append, remove, move } = useArray(() => props.controller);
    const arrayRef = useRegisterElement<HTMLFieldSetElement>(
        () => props.controller,
    );

    const label = createMemo(() =>
        props.node.label
            ? engineAccessor().resolveText(props.node.label, state().path)
            : undefined,
    );
    const description = createMemo(() =>
        props.node.description
            ? engineAccessor().resolveText(props.node.description, state().path)
            : undefined,
    );

    return createComponent(Fieldset, {
        ref: arrayRef,
        tabindex: -1,
        get "data-testid"() {
            return state().testId || undefined;
        },
        get disabled() {
            return state().disabled;
        },
        get "aria-invalid"() {
            return state().severity === "error" ? "true" : undefined;
        },
        get children() {
            return [
                createComponent(Show, {
                    get when() {
                        return label();
                    },
                    children: (l) =>
                        createComponent(Legend, {
                            get children() {
                                return l();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return description();
                    },
                    children: (d) =>
                        createComponent(P, {
                            get children() {
                                return d();
                            },
                        }),
                }),
                createComponent(For, {
                    get each() {
                        return state().rows;
                    },
                    keyed: (row: { readonly key: string }) => row.key,
                    children: (rowAccessor, indexAccessor) => {
                        const rowContent = props.renderRow(indexAccessor);
                        return createComponent(Div, {
                            get "data-row-key"() {
                                return rowAccessor().key;
                            },
                            get "data-row-index"() {
                                return indexAccessor();
                            },
                            get children() {
                                return [
                                    rowContent,
                                    createComponent(Show, {
                                        get when() {
                                            return !state().readOnly;
                                        },
                                        children: (_shown) =>
                                            createComponent(Div, {
                                                get children() {
                                                    return [
                                                        createComponent(
                                                            Button,
                                                            {
                                                                type: "button",
                                                                get disabled() {
                                                                    return (
                                                                        state()
                                                                            .disabled ||
                                                                        indexAccessor() ===
                                                                            0
                                                                    );
                                                                },
                                                                onClick: () =>
                                                                    move(
                                                                        indexAccessor(),
                                                                        indexAccessor() -
                                                                            1,
                                                                    ),
                                                                children:
                                                                    "Move up",
                                                            },
                                                        ),
                                                        createComponent(
                                                            Button,
                                                            {
                                                                type: "button",
                                                                get disabled() {
                                                                    return (
                                                                        state()
                                                                            .disabled ||
                                                                        indexAccessor() >=
                                                                            state()
                                                                                .rows
                                                                                .length -
                                                                                1
                                                                    );
                                                                },
                                                                onClick: () =>
                                                                    move(
                                                                        indexAccessor(),
                                                                        indexAccessor() +
                                                                            1,
                                                                    ),
                                                                children:
                                                                    "Move down",
                                                            },
                                                        ),
                                                        createComponent(
                                                            Button,
                                                            {
                                                                type: "button",
                                                                get disabled() {
                                                                    return state()
                                                                        .disabled;
                                                                },
                                                                onClick: () =>
                                                                    remove(
                                                                        indexAccessor(),
                                                                    ),
                                                                children:
                                                                    "Remove",
                                                            },
                                                        ),
                                                    ];
                                                },
                                            }),
                                    }),
                                ];
                            },
                        });
                    },
                }),
                createComponent(Show, {
                    get when() {
                        return !state().readOnly;
                    },
                    children: (_shown) =>
                        createComponent(Button, {
                            type: "button",
                            get disabled() {
                                return state().disabled;
                            },
                            onClick: () => append(),
                            children: "Add",
                        }),
                }),
                renderFeedback(
                    () => `${props.controller.path}-feedback`,
                    () => state().feedback,
                ),
            ];
        },
    });
}

// ─── DynamicGroupRenderer ────────────────────────────────────────────────────

export function DynamicGroupRenderer(
    props: DynamicGroupRendererProps,
): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const { state: dynState } = useDynamicGroup(() => props.controller);
    const { state: scopeState, controller: scopeController } =
        useScopeController();
    const groupRef = useRegisterElement<HTMLFieldSetElement>(() =>
        scopeController(),
    );

    const label = createMemo(() =>
        props.node.label
            ? engineAccessor().resolveText(props.node.label, scopeState().path)
            : undefined,
    );
    const description = createMemo(() =>
        props.node.description
            ? engineAccessor().resolveText(
                  props.node.description,
                  scopeState().path,
              )
            : undefined,
    );

    return createComponent(Fieldset, {
        ref: groupRef,
        tabindex: -1,
        get "data-testid"() {
            return scopeState().testId || undefined;
        },
        get "data-status"() {
            return dynState().status;
        },
        get disabled() {
            return scopeState().disabled;
        },
        get children() {
            return [
                createComponent(Show, {
                    get when() {
                        return label();
                    },
                    children: (l) =>
                        createComponent(Legend, {
                            get children() {
                                return l();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return description();
                    },
                    children: (d) =>
                        createComponent(P, {
                            get children() {
                                return d();
                            },
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return dynState().status === "loading";
                    },
                    children: (_shown) =>
                        createComponent(P, {
                            role: "status",
                            children: "Loading...",
                        }),
                }),
                createComponent(Show, {
                    get when() {
                        return dynState().status === "error";
                    },
                    children: (_shown) =>
                        createComponent(Div, {
                            role: "alert",
                            get children() {
                                return [
                                    createComponent(P, {
                                        get children() {
                                            return (
                                                dynState().error?.message ??
                                                "Failed to load group"
                                            );
                                        },
                                    }),
                                    createComponent(Button, {
                                        type: "button",
                                        onClick: () => {
                                            void props.controller.retry();
                                        },
                                        children: "Retry",
                                    }),
                                ];
                            },
                        }),
                }),
                props.children,
                renderFeedback(
                    () => `${scopeState().path}-feedback`,
                    () => scopeState().feedback,
                ),
            ];
        },
    });
}

// ─── ContentRenderer ─────────────────────────────────────────────────────────

export function ContentRenderer(props: ContentRendererProps): SolidElement {
    const { state } = useContent(() => props.controller);
    const variant = createMemo(
        () =>
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant,
    );

    return createComponent(Show, {
        get when() {
            return variant() === "divider";
        },
        children: (_shown) => createComponent(Hr, {}),
        get fallback() {
            return createComponent(Show, {
                get when() {
                    return variant() === "heading";
                },
                children: (_shown) =>
                    createComponent(Div, {
                        get children() {
                            return [
                                createComponent(Show, {
                                    get when() {
                                        return state().label;
                                    },
                                    children: (l) =>
                                        createComponent(H3, {
                                            get children() {
                                                return l();
                                            },
                                        }),
                                }),
                                createComponent(Show, {
                                    get when() {
                                        return state().description;
                                    },
                                    children: (d) =>
                                        createComponent(P, {
                                            get children() {
                                                return d();
                                            },
                                        }),
                                }),
                            ];
                        },
                    }),
                get fallback() {
                    return createComponent(Show, {
                        get when() {
                            return variant() === "callout";
                        },
                        children: (_shown) =>
                            createComponent(Aside, {
                                role: "note",
                                get children() {
                                    return [
                                        createComponent(Show, {
                                            get when() {
                                                return state().label;
                                            },
                                            children: (l) =>
                                                createComponent(Strong, {
                                                    get children() {
                                                        return l();
                                                    },
                                                }),
                                        }),
                                        createComponent(Show, {
                                            get when() {
                                                return state().description;
                                            },
                                            children: (d) =>
                                                createComponent(P, {
                                                    get children() {
                                                        return d();
                                                    },
                                                }),
                                        }),
                                    ];
                                },
                            }),
                        get fallback() {
                            return createComponent(Div, {
                                get "data-variant"() {
                                    return variant();
                                },
                                get children() {
                                    return [
                                        createComponent(Show, {
                                            get when() {
                                                return state().label;
                                            },
                                            children: (l) =>
                                                createComponent(P, {
                                                    get children() {
                                                        return l();
                                                    },
                                                }),
                                        }),
                                        createComponent(Show, {
                                            get when() {
                                                return state().description;
                                            },
                                            children: (d) =>
                                                createComponent(P, {
                                                    get children() {
                                                        return d();
                                                    },
                                                }),
                                        }),
                                    ];
                                },
                            });
                        },
                    });
                },
            });
        },
    });
}

// ─── Default reference renderer registry ─────────────────────────────────────

/**
 * Unstyled, accessible HTML reference renderer set for `@formgraph/solid-web`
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
        "multi-choice": ChoiceFieldRenderer,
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
