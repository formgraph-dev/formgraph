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
import type { Field } from "@formgraph/schema";
import {
    useContent,
    useField,
    useRegisterElement,
    type FallbackRendererProps,
    type FieldRendererProps,
} from "@formgraph/solid";
import {
    For,
    Show,
    createComponent,
    createMemo,
    type Element as SolidElement,
} from "solid-js";

import { Code, Div, Label, P } from "./dom.js";

/**
 * Built-in diagnostic field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in development builds when no renderer matches a field.
 */
export function DiagnosticFallback(props: FieldRendererProps): SolidElement {
    const { state, ids, onFocus, onBlur } = useField(() => props.controller);
    const ref = useRegisterElement<HTMLElement>(() => props.controller);

    const describedBy = createMemo(() =>
        describeBy(
            Boolean(state().description),
            state().feedback.length > 0,
            ids(),
        ),
    );

    return createComponent(Div, {
        "data-formgraph-fallback": "diagnostic",
        get "data-testid"() {
            return state().testId || undefined;
        },
        style: {
            border: "1px dashed #d97706",
            padding: "0.5rem",
            "background-color": "#fffbeb",
        },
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
                        return `${state().label || props.node.id} (${props.node.fieldType})`;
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
                createComponent(Div, {
                    get id() {
                        return ids().input;
                    },
                    ref,
                    tabindex: -1,
                    role: "textbox",
                    "aria-readonly": "true",
                    get "aria-labelledby"() {
                        return ids().label;
                    },
                    get "aria-describedby"() {
                        return describedBy();
                    },
                    get "aria-invalid"() {
                        return state().severity === "error"
                            ? "true"
                            : undefined;
                    },
                    get "aria-required"() {
                        return state().required ? "true" : undefined;
                    },
                    onFocus,
                    onBlur,
                    get children() {
                        return [
                            createComponent(Code, {
                                get children() {
                                    return `${state().path}: ${truncateJson(state().value)}`;
                                },
                            }),
                            createComponent(P, {
                                get children() {
                                    return `No renderer registered for fieldType "${props.node.fieldType}". Add a renderer or a contract fallback.`;
                                },
                            }),
                        ];
                    },
                }),
                createComponent(Show, {
                    get when() {
                        return state().feedback.length > 0;
                    },
                    children: (_shown) =>
                        createComponent(Div, {
                            get id() {
                                return ids().feedback;
                            },
                            role: "alert",
                            get children() {
                                return createComponent(For, {
                                    get each() {
                                        return state().feedback;
                                    },
                                    keyed: (n: {
                                        readonly code: string;
                                        readonly message: string;
                                    }) => `${n.code}:${n.message}`,
                                    children: (notice) =>
                                        createComponent(P, {
                                            get children() {
                                                return notice().message;
                                            },
                                        }),
                                });
                            },
                        }),
                }),
            ];
        },
    });
}

/**
 * Built-in read-only field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in production builds when no renderer matches a field.
 */
export function ReadOnlyFallback(props: FieldRendererProps): SolidElement {
    const { state, ids, onFocus, onBlur } = useField(() => props.controller);
    const ref = useRegisterElement<HTMLElement>(() => props.controller);

    const describedBy = createMemo(() =>
        describeBy(
            Boolean(state().description),
            state().feedback.length > 0,
            ids(),
        ),
    );

    return createComponent(Div, {
        "data-formgraph-fallback": "readonly",
        get "data-testid"() {
            return state().testId || undefined;
        },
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
                        return state().label || props.node.id;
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
                createComponent(Div, {
                    get id() {
                        return ids().input;
                    },
                    ref,
                    tabindex: -1,
                    role: "textbox",
                    "aria-readonly": "true",
                    get "aria-labelledby"() {
                        return ids().label;
                    },
                    get "aria-describedby"() {
                        return describedBy();
                    },
                    get "aria-invalid"() {
                        return state().severity === "error"
                            ? "true"
                            : undefined;
                    },
                    get "aria-required"() {
                        return state().required ? "true" : undefined;
                    },
                    onFocus,
                    onBlur,
                    get children() {
                        return formatReadOnlyFallbackValue(state());
                    },
                }),
                createComponent(Show, {
                    get when() {
                        return state().feedback.length > 0;
                    },
                    children: (_shown) =>
                        createComponent(Div, {
                            get id() {
                                return ids().feedback;
                            },
                            role: "alert",
                            get children() {
                                return createComponent(For, {
                                    get each() {
                                        return state().feedback;
                                    },
                                    keyed: (n: {
                                        readonly code: string;
                                        readonly message: string;
                                    }) => `${n.code}:${n.message}`,
                                    children: (notice) =>
                                        createComponent(P, {
                                            get children() {
                                                return notice().message;
                                            },
                                        }),
                                });
                            },
                        }),
                }),
            ];
        },
    });
}

function BuiltInContentFallback(props: {
    readonly controller: ContentController;
}): SolidElement {
    const { state } = useContent(() => props.controller);
    return createComponent(Div, {
        get children() {
            return [
                createComponent(Show, {
                    get when() {
                        return state().label;
                    },
                    children: (label) =>
                        createComponent(P, {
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
                            get children() {
                                return desc();
                            },
                        }),
                }),
            ];
        },
    });
}

/**
 * Built-in fallback dispatcher for all node kinds (`11 §4.2`).
 */
export function BuiltInFallback(
    props: FallbackRendererProps & { readonly dev?: boolean | undefined },
): SolidElement {
    if (props.compiled.kind === "field") {
        return createComponent(Show, {
            get when() {
                return props.dev ?? isDevRuntime();
            },
            get fallback() {
                return createComponent(ReadOnlyFallback, {
                    get controller() {
                        return props.controller as FieldController;
                    },
                    get node() {
                        return props.node as Readonly<Field>;
                    },
                    get compiled() {
                        return props.compiled as FieldRendererProps["compiled"];
                    },
                });
            },
            children: (_shown) =>
                createComponent(DiagnosticFallback, {
                    get controller() {
                        return props.controller as FieldController;
                    },
                    get node() {
                        return props.node as Readonly<Field>;
                    },
                    get compiled() {
                        return props.compiled as FieldRendererProps["compiled"];
                    },
                }),
        });
    }
    if (props.compiled.kind === "content") {
        return createComponent(BuiltInContentFallback, {
            get controller() {
                return props.controller as ContentController;
            },
        });
    }
    return props.children ?? null;
}
