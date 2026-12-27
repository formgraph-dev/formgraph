import { describeBy } from "@formgraph/binding-core";
import type { FieldState, Notice } from "@formgraph/engine/core";
import type { Json } from "@formgraph/schema";
import { useEffect, useRef, useState } from "react";

import { useFormEngine } from "../context.js";
import {
    useArray,
    useContent,
    useDynamicGroup,
    useField,
    useRegisterElement,
    useScopeController,
} from "../hooks.js";
import {
    defineRenderers,
    type ArrayRendererProps,
    type ContentRendererProps,
    type DynamicGroupRendererProps,
    type FieldRendererProps,
    type GroupRendererProps,
    type RendererRegistry,
} from "../registry.js";

function getDescribedBy(
    description: string,
    feedback: readonly Notice[],
    ids: { readonly description: string; readonly feedback: string },
): string | undefined {
    return describeBy(Boolean(description), feedback.length > 0, ids);
}

function FeedbackList({
    id,
    feedback,
}: {
    readonly id: string;
    readonly feedback: readonly Notice[];
}) {
    if (feedback.length === 0) return null;
    return (
        <div id={id} role="alert">
            {feedback.map((notice, i) => (
                <p key={`${notice.code}-${i}`} data-severity={notice.severity}>
                    {notice.message}
                </p>
            ))}
        </div>
    );
}

// ─── Text / String Field Renderer ────────────────────────────────────────────

export function TextFieldRenderer({
    controller,
    node,
}: FieldRendererProps<string>) {
    const { state, setValue, onFocus, onBlur, ids } =
        useField<string>(controller);
    const ref = useRegisterElement(controller);
    const describedBy = getDescribedBy(state.description, state.feedback, ids);
    const variant = (node.ui as { readonly variant?: string } | undefined)
        ?.variant;
    const isTextarea = variant === "textarea";
    const inputType =
        variant === "password"
            ? "password"
            : variant === "email"
              ? "email"
              : variant === "url"
                ? "url"
                : "text";

    return (
        <div>
            {state.label ? (
                <label id={ids.label} htmlFor={ids.input}>
                    {state.label}
                </label>
            ) : null}
            {state.description ? (
                <p id={ids.description}>{state.description}</p>
            ) : null}
            {isTextarea ? (
                <textarea
                    id={ids.input}
                    ref={ref}
                    data-testid={state.testId || undefined}
                    value={state.value ?? ""}
                    placeholder={state.placeholder || undefined}
                    disabled={state.disabled}
                    readOnly={state.readOnly}
                    required={state.required}
                    aria-invalid={state.severity === "error" || undefined}
                    aria-required={state.required || undefined}
                    aria-describedby={describedBy}
                    onChange={(e) => setValue(e.target.value)}
                    onFocus={onFocus}
                    onBlur={onBlur}
                />
            ) : (
                <input
                    id={ids.input}
                    ref={ref}
                    type={inputType}
                    data-testid={state.testId || undefined}
                    value={state.value ?? ""}
                    placeholder={state.placeholder || undefined}
                    disabled={state.disabled}
                    readOnly={state.readOnly}
                    required={state.required}
                    aria-invalid={state.severity === "error" || undefined}
                    aria-required={state.required || undefined}
                    aria-describedby={describedBy}
                    onChange={(e) => setValue(e.target.value)}
                    onFocus={onFocus}
                    onBlur={onBlur}
                />
            )}
            <FeedbackList id={ids.feedback} feedback={state.feedback} />
        </div>
    );
}

// ─── Number / Integer Field Renderer (keeps raw text local per §2.1) ─────────

export function NumberFieldRenderer({
    controller,
    node,
}: FieldRendererProps<number | null>) {
    const { state, setValue, onFocus, onBlur, ids } = useField<number | null>(
        controller,
    );
    const ref = useRegisterElement(controller);
    const [raw, setRaw] = useState<string>(() =>
        state.value === null || state.value === undefined
            ? ""
            : String(state.value),
    );
    const prevValueRef = useRef<number | null | undefined>(state.value);
    const lastCommittedRef = useRef<{
        readonly value: number | null;
        readonly raw: string;
    } | null>(null);
    const hasInputError = state.feedback.some((n) => n.source === "input");
    const prevInputErrorRef = useRef<boolean>(hasInputError);

    // Sync local raw text when the engine value changes externally or an active
    // input error is cleared externally (e.g. engine.reset()), while preserving
    // raw text for our own writes (e.g. "-0") and keeping invalid unparsed text
    // across blur while inputError remains active.
    useEffect(() => {
        const valueChanged = !Object.is(prevValueRef.current, state.value);
        const inputErrorCleared = prevInputErrorRef.current && !hasInputError;
        prevValueRef.current = state.value;
        prevInputErrorRef.current = hasInputError;

        if (!valueChanged && !inputErrorCleared) {
            return;
        }

        const committed = lastCommittedRef.current;
        if (committed !== null && Object.is(committed.value, state.value)) {
            lastCommittedRef.current = null;
            return;
        }

        lastCommittedRef.current = null;
        setRaw(
            state.value === null || state.value === undefined
                ? ""
                : String(state.value),
        );
    }, [state.value, hasInputError]);

    const describedBy = getDescribedBy(state.description, state.feedback, ids);
    const variant = (node.ui as { readonly variant?: string } | undefined)
        ?.variant;
    const isInteger = variant === "x-integer";

    const handleChange = (text: string) => {
        setRaw(text);
        const trimmed = text.trim();
        if (trimmed === "") {
            lastCommittedRef.current = { value: null, raw: text };
            controller.setInputError(null);
            setValue(null);
            return;
        }
        const parsed = Number(trimmed);
        if (
            !Number.isFinite(parsed) ||
            (isInteger && !Number.isInteger(parsed))
        ) {
            lastCommittedRef.current = null;
            controller.setInputError(
                isInteger
                    ? "Enter a valid whole number"
                    : "Enter a valid number",
            );
            return;
        }
        lastCommittedRef.current = { value: parsed, raw: text };
        controller.setInputError(null);
        setValue(parsed);
    };

    return (
        <div>
            {state.label ? (
                <label id={ids.label} htmlFor={ids.input}>
                    {state.label}
                </label>
            ) : null}
            {state.description ? (
                <p id={ids.description}>{state.description}</p>
            ) : null}
            <input
                id={ids.input}
                ref={ref}
                type="text"
                inputMode={isInteger ? "numeric" : "decimal"}
                data-testid={state.testId || undefined}
                value={raw}
                placeholder={state.placeholder || undefined}
                disabled={state.disabled}
                readOnly={state.readOnly}
                required={state.required}
                aria-invalid={state.severity === "error" || undefined}
                aria-required={state.required || undefined}
                aria-describedby={describedBy}
                onChange={(e) => handleChange(e.target.value)}
                onFocus={onFocus}
                onBlur={onBlur}
            />
            <FeedbackList id={ids.feedback} feedback={state.feedback} />
        </div>
    );
}

// ─── Boolean Field Renderer ──────────────────────────────────────────────────

export function BooleanFieldRenderer({
    controller,
}: FieldRendererProps<boolean>) {
    const { state, setValue, onFocus, onBlur, ids } =
        useField<boolean>(controller);
    const ref = useRegisterElement(controller);
    const describedBy = getDescribedBy(state.description, state.feedback, ids);

    return (
        <div>
            <label id={ids.label} htmlFor={ids.input}>
                <input
                    id={ids.input}
                    ref={ref}
                    type="checkbox"
                    data-testid={state.testId || undefined}
                    checked={Boolean(state.value)}
                    disabled={state.disabled}
                    readOnly={state.readOnly}
                    required={state.required}
                    aria-readonly={state.readOnly || undefined}
                    aria-invalid={state.severity === "error" || undefined}
                    aria-required={state.required || undefined}
                    aria-describedby={describedBy}
                    onChange={(e) => {
                        if (state.readOnly) return;
                        setValue(e.target.checked);
                    }}
                    onFocus={onFocus}
                    onBlur={onBlur}
                />
                {state.label}
            </label>
            {state.description ? (
                <p id={ids.description}>{state.description}</p>
            ) : null}
            <FeedbackList id={ids.feedback} feedback={state.feedback} />
        </div>
    );
}

// ─── Choice Field Renderer ───────────────────────────────────────────────────

export function ChoiceFieldRenderer({
    controller,
    node,
}: FieldRendererProps<Json>) {
    const { state, setValue, onFocus, onBlur, ids } =
        useField<Json>(controller);
    const ref = useRegisterElement(controller);
    const describedBy = getDescribedBy(state.description, state.feedback, ids);
    const options = state.options ?? [];
    const variant = (node.ui as { readonly variant?: string } | undefined)
        ?.variant;

    if (variant === "radio") {
        return (
            <fieldset
                id={ids.input}
                ref={ref}
                tabIndex={-1}
                data-testid={state.testId || undefined}
                disabled={state.disabled}
                aria-invalid={state.severity === "error" || undefined}
                aria-required={state.required || undefined}
                aria-describedby={describedBy}
            >
                {state.label ? (
                    <legend id={ids.label}>{state.label}</legend>
                ) : null}
                {state.description ? (
                    <p id={ids.description}>{state.description}</p>
                ) : null}
                {options.map((opt, idx) => {
                    const optVal = String(opt.value);
                    return (
                        <label key={`${optVal}-${idx}`}>
                            <input
                                type="radio"
                                name={ids.input}
                                value={optVal}
                                checked={Object.is(state.value, opt.value)}
                                disabled={state.disabled || opt.disabled}
                                aria-readonly={state.readOnly || undefined}
                                onChange={() => {
                                    if (state.readOnly) return;
                                    setValue(opt.value);
                                }}
                                onFocus={onFocus}
                                onBlur={onBlur}
                            />
                            {opt.label}
                        </label>
                    );
                })}
                <FeedbackList id={ids.feedback} feedback={state.feedback} />
            </fieldset>
        );
    }

    const CLEAR_OPTION_TOKEN = "__fg_clear__";
    const selectedIdx = options.findIndex((opt) =>
        Object.is(state.value, opt.value),
    );
    const selectedToken =
        selectedIdx >= 0 ? String(selectedIdx) : CLEAR_OPTION_TOKEN;

    return (
        <div>
            {state.label ? (
                <label id={ids.label} htmlFor={ids.input}>
                    {state.label}
                </label>
            ) : null}
            {state.description ? (
                <p id={ids.description}>{state.description}</p>
            ) : null}
            <select
                id={ids.input}
                ref={ref}
                data-testid={state.testId || undefined}
                value={selectedToken}
                disabled={state.disabled}
                required={state.required}
                aria-readonly={state.readOnly || undefined}
                aria-invalid={state.severity === "error" || undefined}
                aria-required={state.required || undefined}
                aria-describedby={describedBy}
                onChange={(e) => {
                    if (state.readOnly) return;
                    const token = e.target.value;
                    if (token === CLEAR_OPTION_TOKEN) {
                        setValue(null);
                        return;
                    }
                    const found = options[Number(token)];
                    if (found) {
                        setValue(found.value);
                    }
                }}
                onFocus={onFocus}
                onBlur={onBlur}
            >
                <option value={CLEAR_OPTION_TOKEN}>
                    {state.placeholder || "Select…"}
                </option>
                {options.map((opt, idx) => (
                    <option
                        key={idx}
                        value={String(idx)}
                        disabled={opt.disabled}
                    >
                        {opt.label}
                    </option>
                ))}
            </select>
            <FeedbackList id={ids.feedback} feedback={state.feedback} />
        </div>
    );
}

// ─── Date / Time Field Renderer ──────────────────────────────────────────────

export function DateFieldRenderer({
    controller,
    node,
}: FieldRendererProps<string>) {
    const { state, setValue, onFocus, onBlur, ids } =
        useField<string>(controller);
    const ref = useRegisterElement(controller);
    const describedBy = getDescribedBy(state.description, state.feedback, ids);
    const granularity = (node as { readonly granularity?: string }).granularity;
    const variant = (node.ui as { readonly variant?: string } | undefined)
        ?.variant;
    const inputType =
        granularity === "date-time"
            ? "datetime-local"
            : granularity === "time"
              ? "time"
              : granularity === "date"
                ? "date"
                : variant === "datetime" || variant === "date-time"
                  ? "datetime-local"
                  : variant === "time"
                    ? "time"
                    : "date";

    return (
        <div>
            {state.label ? (
                <label id={ids.label} htmlFor={ids.input}>
                    {state.label}
                </label>
            ) : null}
            {state.description ? (
                <p id={ids.description}>{state.description}</p>
            ) : null}
            <input
                id={ids.input}
                ref={ref}
                type={inputType}
                data-testid={state.testId || undefined}
                value={state.value ?? ""}
                disabled={state.disabled}
                readOnly={state.readOnly}
                required={state.required}
                aria-invalid={state.severity === "error" || undefined}
                aria-required={state.required || undefined}
                aria-describedby={describedBy}
                onChange={(e) => setValue(e.target.value)}
                onFocus={onFocus}
                onBlur={onBlur}
            />
            <FeedbackList id={ids.feedback} feedback={state.feedback} />
        </div>
    );
}

// ─── Container & Content Renderers ───────────────────────────────────────────

export function GroupRenderer({
    controller,
    node,
    children,
}: GroupRendererProps) {
    const engine = useFormEngine();
    const { state } = useScopeController(controller);
    const ref = useRegisterElement(controller);
    const label = node.label
        ? engine.resolveText(node.label, state.path)
        : undefined;

    return (
        <fieldset
            ref={ref}
            tabIndex={-1}
            data-testid={state.testId || undefined}
            disabled={state.disabled}
            aria-invalid={state.severity === "error" || undefined}
        >
            {label ? <legend>{label}</legend> : null}
            {children}
            {state.feedback.length > 0 ? (
                <div role="alert">
                    {state.feedback.map((n, i) => (
                        <p key={`${n.code}-${i}`}>{n.message}</p>
                    ))}
                </div>
            ) : null}
        </fieldset>
    );
}

export function ArrayRenderer({
    controller,
    node,
    renderRow,
}: ArrayRendererProps) {
    const engine = useFormEngine();
    const { state, append, remove, move } = useArray(controller);
    const ref = useRegisterElement(controller);
    const label = node.label
        ? engine.resolveText(node.label, state.path)
        : undefined;

    return (
        <fieldset
            ref={ref}
            tabIndex={-1}
            data-testid={state.testId || undefined}
            disabled={state.disabled}
            aria-invalid={state.severity === "error" || undefined}
        >
            {label ? <legend>{label}</legend> : null}
            {state.rows.map((row) => (
                <div key={row.key} data-row-key={row.key}>
                    {renderRow(row.index)}
                    {!state.readOnly ? (
                        <div>
                            <button
                                type="button"
                                disabled={state.disabled || row.index === 0}
                                onClick={() => move(row.index, row.index - 1)}
                            >
                                Move up
                            </button>
                            <button
                                type="button"
                                disabled={
                                    state.disabled ||
                                    row.index >= state.rows.length - 1
                                }
                                onClick={() => move(row.index, row.index + 1)}
                            >
                                Move down
                            </button>
                            <button
                                type="button"
                                disabled={state.disabled}
                                onClick={() => remove(row.index)}
                            >
                                Remove
                            </button>
                        </div>
                    ) : null}
                </div>
            ))}
            {!state.readOnly ? (
                <button
                    type="button"
                    disabled={state.disabled}
                    onClick={() => append()}
                >
                    Add
                </button>
            ) : null}
            {state.feedback.length > 0 ? (
                <div role="alert">
                    {state.feedback.map((n, i) => (
                        <p key={`${n.code}-${i}`}>{n.message}</p>
                    ))}
                </div>
            ) : null}
        </fieldset>
    );
}

export function DynamicGroupRenderer({
    controller,
    children,
}: DynamicGroupRendererProps) {
    const { state } = useDynamicGroup(controller);
    const { state: scopeState, controller: scopeController } =
        useScopeController();
    const ref = useRegisterElement(scopeController);

    return (
        <div
            ref={ref}
            tabIndex={-1}
            data-testid={scopeState.testId || undefined}
            data-status={state.status}
        >
            {state.status === "loading" ? <p>Loading…</p> : null}
            {state.status === "error" ? (
                <div role="alert">
                    <p>{state.error?.message ?? "Failed to load group"}</p>
                    <button
                        type="button"
                        onClick={() => void controller.retry()}
                    >
                        Retry
                    </button>
                </div>
            ) : null}
            {children}
        </div>
    );
}

export function ContentRenderer({ controller, node }: ContentRendererProps) {
    const { state } = useContent(controller);
    const variant = (node.ui as { readonly variant?: string } | undefined)
        ?.variant;

    if (variant === "divider") {
        return <hr />;
    }
    if (variant === "heading") {
        return (
            <div>
                {state.label ? <h3>{state.label}</h3> : null}
                {state.description ? <p>{state.description}</p> : null}
            </div>
        );
    }
    return (
        <div data-variant={variant}>
            {state.label ? <p>{state.label}</p> : null}
            {state.description ? <p>{state.description}</p> : null}
        </div>
    );
}

/**
 * Default unstyled, accessible reference renderer registry (`docs/design/11-rendering-and-adapters.md` §8).
 */
export const referenceRenderers: RendererRegistry = defineRenderers({
    field: {
        text: TextFieldRenderer,
        string: TextFieldRenderer,
        email: TextFieldRenderer,
        url: TextFieldRenderer,
        number: NumberFieldRenderer,
        integer: NumberFieldRenderer,
        boolean: BooleanFieldRenderer,
        choice: ChoiceFieldRenderer,
        date: DateFieldRenderer,
        "date-time": DateFieldRenderer,
        datetime: DateFieldRenderer,
        time: DateFieldRenderer,
    },
    group: {
        default: GroupRenderer,
        step: GroupRenderer,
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

export type { FieldState };
