import { css } from "$css";
import {
    CLEAR_OPTION_TOKEN,
    decodeSelectOptionToken,
    encodeSelectOptionToken,
    formatDateInputValue,
    parseDateInputValue,
    parseNumberInput,
    resolveDateInputType,
} from "@formgraph/binding-web";
import type { Notice, ResolvedOption } from "@formgraph/engine/core";
import type { Json } from "@formgraph/schema";
import {
    isFieldType,
    isKind,
    rankWith,
    useArray,
    useContent,
    useField,
    useForm,
    type ArrayRendererProps,
    type ContentRendererProps,
    type FieldRendererProps,
    type GroupRendererProps,
} from "@formgraph/solid";
import { referenceRenderers } from "@formgraph/solid-web";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Checkbox } from "@pureform/solid-web/checkbox";
import { NativeSelect } from "@pureform/solid-web/native-select";
import { Separator } from "@pureform/solid-web/separator";
import { Switch } from "@pureform/solid-web/switch";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { createMemo, For, Show, type Element as SolidElement } from "solid-js";

const fieldWrapStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    width: "100%",
});

const toggleRowStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    paddingBlock: "0.35rem",
});

const toggleLeftStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.65rem",
    minWidth: "0",
});

const labelStackStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.15rem",
});

const supportingStyles = css({
    color: "onSurfaceVariant",
});

const errorTextStyles = css({
    color: "error",
});

const groupCardStyles = css({
    padding: "1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.9rem",
});

const arrayHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
});

const arrayRowStyles = css({
    padding: "0.85rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
});

const arrayRowHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const arrayRowActionsStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.25rem",
});

const bannerStyles = css({
    padding: "0.75rem 1rem",
    borderRadius: "medium",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
});

const multiChoiceListStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    paddingBlockStart: "0.25rem",
});

function firstErrorMessage(notices: readonly Notice[]): string | undefined {
    const err = notices.find((n) => n.severity === "error");
    return err?.message;
}

function firstSupportingMessage(
    description: string | undefined,
    notices: readonly Notice[],
): string | undefined {
    const nonError = notices.find((n) => n.severity !== "error");
    return nonError?.message ?? description;
}

function PureformTextRenderer(
    props: FieldRendererProps<string | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } = useField<
        string | null
    >(() => props.controller);
    const form = useForm();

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

    const err = createMemo(() => firstErrorMessage(state().feedback));
    const supporting = createMemo(() =>
        firstSupportingMessage(state().description, state().feedback),
    );
    const isDisabled = createMemo(() => state().disabled || form().submitting);

    return (
        <div class={fieldWrapStyles}>
            <Show
                when={isMultiline()}
                fallback={
                    <TextField
                        variant="outlined"
                        id={ids().input}
                        type={inputType()}
                        label={state().label}
                        placeholder={state().placeholder}
                        value={state().value ?? ""}
                        disabled={isDisabled()}
                        readOnly={state().readOnly}
                        required={state().required}
                        error={err()}
                        supportingText={supporting()}
                        onValueChange={(d) => {
                            setValue(d.value === "" ? null : d.value);
                        }}
                        slotProps={{
                            input: {
                                ref: registerElement,
                                onFocus,
                                onBlur,
                            },
                        }}
                    />
                }
            >
                {(_shown) => (
                    <TextArea
                        variant="outlined"
                        id={ids().input}
                        rows={3}
                        label={state().label}
                        placeholder={state().placeholder}
                        value={state().value ?? ""}
                        disabled={isDisabled()}
                        readOnly={state().readOnly}
                        required={state().required}
                        error={err()}
                        supportingText={supporting()}
                        onValueChange={(d) => {
                            setValue(d.value === "" ? null : d.value);
                        }}
                        slotProps={{
                            input: {
                                ref: registerElement,
                                onFocus,
                                onBlur,
                            },
                        }}
                    />
                )}
            </Show>
        </div>
    );
}

function PureformNumberRenderer(
    props: FieldRendererProps<number | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } = useField<
        number | null
    >(() => props.controller);
    const form = useForm();

    const err = createMemo(() => firstErrorMessage(state().feedback));
    const supporting = createMemo(() =>
        firstSupportingMessage(state().description, state().feedback),
    );

    return (
        <div class={fieldWrapStyles}>
            <TextField
                variant="outlined"
                id={ids().input}
                type="number"
                label={state().label}
                placeholder={state().placeholder}
                value={
                    state().value === null || state().value === undefined
                        ? ""
                        : String(state().value)
                }
                disabled={state().disabled || form().submitting}
                readOnly={state().readOnly}
                required={state().required}
                error={err()}
                supportingText={supporting()}
                onValueChange={(d) => {
                    const parsed = parseNumberInput(d.value);
                    if (parsed.kind === "empty") {
                        setValue(null);
                    } else if (parsed.kind === "valid") {
                        setValue(parsed.value);
                    }
                }}
                slotProps={{
                    input: {
                        ref: registerElement,
                        onFocus,
                        onBlur,
                    },
                }}
            />
        </div>
    );
}

function PureformBooleanRenderer(
    props: FieldRendererProps<boolean | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } = useField<
        boolean | null
    >(() => props.controller);
    const form = useForm();

    const variant = createMemo(
        () =>
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant,
    );
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const isDisabled = createMemo(() => state().disabled || form().submitting);

    return (
        <div class={fieldWrapStyles}>
            <div class={toggleRowStyles}>
                <div class={toggleLeftStyles}>
                    <Show
                        when={variant() === "switch"}
                        fallback={
                            <Checkbox
                                id={ids().input}
                                checked={Boolean(state().value)}
                                disabled={isDisabled()}
                                readOnly={state().readOnly}
                                required={state().required}
                                invalid={Boolean(err())}
                                aria-label={state().label ?? props.node.id}
                                onCheckedChange={(d) => {
                                    if (state().readOnly || isDisabled())
                                        return;
                                    setValue(d.checked === true);
                                }}
                                slotProps={{
                                    input: {
                                        ref: registerElement,
                                        onFocus,
                                        onBlur,
                                    },
                                }}
                            />
                        }
                    >
                        {(_shown) => (
                            <Switch
                                id={ids().input}
                                checked={Boolean(state().value)}
                                disabled={isDisabled()}
                                readOnly={state().readOnly}
                                required={state().required}
                                invalid={Boolean(err())}
                                aria-label={state().label ?? props.node.id}
                                onCheckedChange={(d) => {
                                    if (state().readOnly || isDisabled())
                                        return;
                                    setValue(d.checked === true);
                                }}
                                slotProps={{
                                    input: {
                                        ref: registerElement,
                                        onFocus,
                                        onBlur,
                                    },
                                }}
                            />
                        )}
                    </Show>
                    <div class={labelStackStyles}>
                        <Text as="span" textStyle="bodyMedium">
                            {state().label ?? props.node.id}
                        </Text>
                        <Show when={state().description}>
                            {(desc) => (
                                <Text
                                    as="span"
                                    textStyle="bodySmall"
                                    class={supportingStyles}
                                >
                                    {desc()}
                                </Text>
                            )}
                        </Show>
                    </div>
                </div>
            </div>
            <Show when={err()}>
                {(msg) => (
                    <Text as="p" textStyle="bodySmall" class={errorTextStyles}>
                        {msg()}
                    </Text>
                )}
            </Show>
        </div>
    );
}

function PureformDateRenderer(
    props: FieldRendererProps<string | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } = useField<
        string | null
    >(() => props.controller);
    const form = useForm();

    const inputType = createMemo(() => resolveDateInputType(props.node));
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const supporting = createMemo(() =>
        firstSupportingMessage(state().description, state().feedback),
    );

    return (
        <div class={fieldWrapStyles}>
            <TextField
                variant="outlined"
                id={ids().input}
                type={inputType()}
                label={state().label}
                value={formatDateInputValue(state().value, props.node)}
                disabled={state().disabled || form().submitting}
                readOnly={state().readOnly}
                required={state().required}
                error={err()}
                supportingText={supporting()}
                onValueChange={(d) => {
                    if (d.value === "") {
                        props.controller.setInputError(null);
                        setValue(null);
                        return;
                    }
                    const parsed = parseDateInputValue(d.value, props.node);
                    if (parsed === null) {
                        props.controller.setInputError(
                            "Invalid date or time value",
                        );
                        return;
                    }
                    props.controller.setInputError(null);
                    setValue(parsed);
                }}
                slotProps={{
                    input: {
                        ref: registerElement,
                        onFocus,
                        onBlur,
                    },
                }}
            />
        </div>
    );
}

function PureformChoiceRenderer(
    props: FieldRendererProps<Json | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } =
        useField<Json | null>(() => props.controller);
    const form = useForm();

    const options = createMemo<readonly ResolvedOption[]>(
        () => state().options ?? [],
    );
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const isLoading = createMemo(() => Boolean(state().validating));
    const isDisabled = createMemo(
        () => state().disabled || isLoading() || form().submitting,
    );

    const selectItems = createMemo(() =>
        options().map((opt, idx) => ({
            value: String(idx),
            label: opt.label,
            disabled: opt.disabled,
        })),
    );

    const currentToken = createMemo(() => {
        const token = encodeSelectOptionToken(state().value, options());
        return token === CLEAR_OPTION_TOKEN ? "" : token;
    });

    return (
        <div class={fieldWrapStyles}>
            <Show when={state().label}>
                {(label) => (
                    <Text as="label" textStyle="labelMedium">
                        {label()}
                        {state().required ? " *" : ""}
                    </Text>
                )}
            </Show>
            <NativeSelect
                id={ids().input}
                aria-label={state().label ?? props.node.id}
                value={currentToken()}
                disabled={isDisabled() || state().readOnly}
                invalid={Boolean(err())}
                required={state().required}
                placeholder={
                    isLoading() ? "Loading options…" : "Select an option…"
                }
                items={selectItems()}
                onValueChange={(d) => {
                    if (state().readOnly || isDisabled()) return;
                    if (!d.value || d.value === CLEAR_OPTION_TOKEN) {
                        setValue(null);
                        return;
                    }
                    const decoded = decodeSelectOptionToken(d.value, options());
                    setValue(decoded.matched ? decoded.value : null);
                }}
                slotProps={{
                    select: {
                        ref: registerElement,
                        onFocus,
                        onBlur,
                        "aria-readonly": state().readOnly ? "true" : undefined,
                    },
                }}
            />
            <Show when={Boolean(state().description && !err())}>
                {(_shown) => (
                    <Text
                        as="span"
                        textStyle="bodySmall"
                        class={supportingStyles}
                    >
                        {state().description}
                    </Text>
                )}
            </Show>
            <Show when={err()}>
                {(msg) => (
                    <Text
                        as="span"
                        textStyle="bodySmall"
                        class={errorTextStyles}
                    >
                        {msg()}
                    </Text>
                )}
            </Show>
        </div>
    );
}

function PureformMultiChoiceRenderer(
    props: FieldRendererProps<Json>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement } =
        useField<Json>(() => props.controller);
    const form = useForm();

    const options = createMemo<readonly ResolvedOption[]>(
        () => state().options ?? [],
    );
    const selectedValues = createMemo<readonly Json[]>(() => {
        const val = state().value;
        return Array.isArray(val) ? (val as readonly Json[]) : [];
    });
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const isDisabled = createMemo(() => state().disabled || form().submitting);

    const toggleOption = (optVal: Json, checked: boolean) => {
        if (state().readOnly || isDisabled()) return;
        const current = selectedValues();
        const next = checked
            ? [...current, optVal]
            : current.filter((v) => !Object.is(v, optVal));
        setValue(next);
    };

    return (
        <div class={fieldWrapStyles}>
            <Show when={state().label}>
                {(label) => (
                    <Text as="span" textStyle="labelMedium">
                        {label()}
                        {state().required ? " *" : ""}
                    </Text>
                )}
            </Show>
            <div class={multiChoiceListStyles}>
                <For
                    each={options()}
                    keyed={(opt: ResolvedOption) =>
                        `${String(opt.value)}:${opt.label}`
                    }
                >
                    {(opt, idx) => (
                        <div class={toggleLeftStyles}>
                            <Checkbox
                                checked={selectedValues().some((v) =>
                                    Object.is(v, opt().value),
                                )}
                                disabled={isDisabled() || opt().disabled}
                                readOnly={state().readOnly}
                                aria-label={opt().label}
                                onCheckedChange={(d) => {
                                    toggleOption(
                                        opt().value,
                                        d.checked === true,
                                    );
                                }}
                                slotProps={{
                                    input: {
                                        ref: (el: HTMLElement) => {
                                            if (idx() === 0) {
                                                registerElement(el);
                                            }
                                        },
                                        onFocus,
                                        onBlur,
                                    },
                                }}
                            />
                            <Text as="span" textStyle="bodyMedium">
                                {opt().label}
                            </Text>
                        </div>
                    )}
                </For>
            </div>
            <Show when={err()}>
                {(msg) => (
                    <Text
                        as="span"
                        textStyle="bodySmall"
                        class={errorTextStyles}
                    >
                        {msg()}
                    </Text>
                )}
            </Show>
        </div>
    );
}

function PureformGroupRenderer(props: GroupRendererProps): SolidElement {
    const label = createMemo(() => {
        const raw = props.node.label;
        return typeof raw === "string" ? raw : undefined;
    });

    return (
        <Card.Root variant="outlined">
            <div class={groupCardStyles}>
                <Show when={label()}>
                    {(title) => (
                        <>
                            <Text as="h3" textStyle="titleSmall">
                                {title()}
                            </Text>
                            <Separator />
                        </>
                    )}
                </Show>
                {props.children}
            </div>
        </Card.Root>
    );
}

function PureformArrayRenderer(props: ArrayRendererProps): SolidElement {
    const { state, append, remove } = useArray(() => props.controller);
    const form = useForm();
    const label = createMemo(() => {
        const raw = props.node.label;
        return typeof raw === "string" ? raw : props.node.id;
    });
    const isLocked = createMemo(
        () => state().disabled || state().readOnly || form().submitting,
    );

    return (
        <Card.Root variant="outlined">
            <div class={groupCardStyles}>
                <div class={arrayHeaderStyles}>
                    <Text as="h3" textStyle="titleSmall">
                        {label()} ({state().rows.length})
                    </Text>
                    <Button
                        variant="tonal"
                        label="Add item"
                        disabled={isLocked()}
                        onClick={() => append()}
                    />
                </div>
                <For each={state().rows} keyed={(row) => row.key}>
                    {(_row, index) => (
                        <Card.Root variant="filled">
                            <div class={arrayRowStyles}>
                                <div class={arrayRowHeaderStyles}>
                                    <Text as="span" textStyle="labelMedium">
                                        Item #{index() + 1}
                                    </Text>
                                    <div class={arrayRowActionsStyles}>
                                        <Button
                                            variant="text"
                                            label="Remove"
                                            disabled={isLocked()}
                                            onClick={() => remove(index())}
                                        />
                                    </div>
                                </div>
                                {props.renderRow(index)}
                            </div>
                        </Card.Root>
                    )}
                </For>
            </div>
        </Card.Root>
    );
}

function PureformContentRenderer(props: ContentRendererProps): SolidElement {
    const { state } = useContent(() => props.controller);

    return (
        <Show when={state().visible}>
            {(_shown) => (
                <div class={bannerStyles}>
                    <Show when={state().label}>
                        {(title) => (
                            <Text as="p" textStyle="titleSmall">
                                {title()}
                            </Text>
                        )}
                    </Show>
                    <Show when={state().description}>
                        {(body) => (
                            <Text as="p" textStyle="bodySmall">
                                {body()}
                            </Text>
                        )}
                    </Show>
                </div>
            )}
        </Show>
    );
}

export const playgroundRenderers = referenceRenderers
    .extend({})
    .register(PureformTextRenderer, rankWith(10, isFieldType("text")))
    .register(PureformNumberRenderer, rankWith(10, isFieldType("number")))
    .register(PureformBooleanRenderer, rankWith(10, isFieldType("boolean")))
    .register(PureformDateRenderer, rankWith(10, isFieldType("date-time")))
    .register(PureformChoiceRenderer, rankWith(10, isFieldType("choice")))
    .register(
        PureformMultiChoiceRenderer,
        rankWith(10, isFieldType("multi-choice")),
    )
    .register(PureformGroupRenderer, rankWith(10, isKind("group")))
    .register(PureformArrayRenderer, rankWith(10, isKind("array")))
    .register(PureformContentRenderer, rankWith(10, isKind("content")));
