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
    FieldIds,
    FormEngine,
    Notice,
    ResolvedOption,
} from "@formgraph/engine/core";
import type { DataPath, Json } from "@formgraph/schema";
import {
    defineRenderers,
    useFormArray,
    useFormContent,
    useFormDynamicGroup,
    useFormField,
    useFormEngineAccessor,
    useRegisterElement,
    useFormScopeController,
    type ArrayRendererProps,
    type ContentRendererProps,
    type DynamicGroupRendererProps,
    type FieldRendererProps,
    type GroupRendererProps,
    type RendererRegistry,
} from "@formgraph/solid";
import {
    For,
    Match,
    Show,
    Switch,
    createEffect,
    createMemo,
    createSignal,
    type Element as SolidElement,
} from "solid-js";

function FeedbackList(props: {
    readonly feedbackId: string | undefined;
    readonly notices: readonly Notice[];
}): SolidElement {
    return (
        <Show when={props.notices.length > 0}>
            {(_shown) => (
                <div id={props.feedbackId} role="alert" aria-live="polite">
                    <For
                        each={props.notices}
                        keyed={(n: Notice) => `${n.code}:${n.message}`}
                    >
                        {(notice) => (
                            <p data-severity={notice().severity}>
                                {notice().message}
                            </p>
                        )}
                    </For>
                </div>
            )}
        </Show>
    );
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
    const { state, setValue, onFocus, onBlur, ids } = useFormField<
        string | null
    >(() => props.controller);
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

    return (
        <div>
            <Show when={state().label}>
                {(label) => (
                    <label id={ids().label} for={ids().input}>
                        {label()}
                    </label>
                )}
            </Show>
            <Show when={state().description}>
                {(desc) => <p id={ids().description}>{desc()}</p>}
            </Show>
            <Show
                when={isMultiline()}
                fallback={
                    <input
                        id={ids().input}
                        ref={inputRef}
                        type={inputType()}
                        data-testid={state().testId || undefined}
                        value={state().value ?? ""}
                        placeholder={state().placeholder}
                        disabled={state().disabled}
                        readonly={state().readOnly}
                        required={state().required}
                        aria-invalid={
                            state().severity === "error" ? "true" : undefined
                        }
                        aria-required={state().required ? "true" : undefined}
                        aria-describedby={describedBy()}
                        onInput={(e) => {
                            const raw = e.currentTarget.value;
                            setValue(raw === "" ? null : raw);
                        }}
                        onFocus={onFocus}
                        onBlur={onBlur}
                    />
                }
            >
                {(_shown) => (
                    <textarea
                        id={ids().input}
                        ref={inputRef}
                        data-testid={state().testId || undefined}
                        value={state().value ?? ""}
                        placeholder={state().placeholder}
                        disabled={state().disabled}
                        readonly={state().readOnly}
                        required={state().required}
                        aria-invalid={
                            state().severity === "error" ? "true" : undefined
                        }
                        aria-required={state().required ? "true" : undefined}
                        aria-describedby={describedBy()}
                        onInput={(e) => {
                            const raw = e.currentTarget.value;
                            setValue(raw === "" ? null : raw);
                        }}
                        onFocus={onFocus}
                        onBlur={onBlur}
                    />
                )}
            </Show>
            <FeedbackList
                feedbackId={ids().feedback}
                notices={state().feedback}
            />
        </div>
    );
}

// ─── NumberFieldRenderer ─────────────────────────────────────────────────────

export function NumberFieldRenderer(
    props: FieldRendererProps<number | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useFormField<
        number | null
    >(() => props.controller);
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

    return (
        <div>
            <Show when={state().label}>
                {(label) => (
                    <label id={ids().label} for={ids().input}>
                        {label()}
                    </label>
                )}
            </Show>
            <Show when={state().description}>
                {(desc) => <p id={ids().description}>{desc()}</p>}
            </Show>
            <input
                id={ids().input}
                ref={inputRef}
                type="text"
                inputmode={isInteger() ? "numeric" : "decimal"}
                data-testid={state().testId || undefined}
                value={draft()}
                placeholder={state().placeholder}
                disabled={state().disabled}
                readonly={state().readOnly}
                required={state().required}
                aria-invalid={state().severity === "error" ? "true" : undefined}
                aria-required={state().required ? "true" : undefined}
                aria-describedby={describedBy()}
                onInput={(e) => {
                    const raw = e.currentTarget.value;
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
                }}
                onFocus={onFocus}
                onBlur={() => {
                    onBlur();
                    if (!hasInputError()) {
                        const val = state().value;
                        const formatted = val == null ? "" : String(val);
                        lastDraft = formatted;
                        setDraft(formatted);
                    }
                }}
            />
            <FeedbackList
                feedbackId={ids().feedback}
                notices={state().feedback}
            />
        </div>
    );
}

// ─── BooleanFieldRenderer ────────────────────────────────────────────────────

export function BooleanFieldRenderer(
    props: FieldRendererProps<boolean | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useFormField<
        boolean | null
    >(() => props.controller);
    const inputRef = useRegisterElement<HTMLInputElement>(
        () => props.controller,
    );

    const describedBy = createMemo(() =>
        getDescribedBy(state().description, state().feedback, ids()),
    );

    return (
        <div>
            <label id={ids().label} for={ids().input}>
                <input
                    id={ids().input}
                    ref={inputRef}
                    type="checkbox"
                    data-testid={state().testId || undefined}
                    checked={Boolean(state().value)}
                    disabled={state().disabled}
                    required={state().required}
                    aria-readonly={state().readOnly ? "true" : undefined}
                    aria-invalid={
                        state().severity === "error" ? "true" : undefined
                    }
                    aria-required={state().required ? "true" : undefined}
                    aria-describedby={describedBy()}
                    onChange={(e) => {
                        const target = e.currentTarget;
                        if (state().readOnly) {
                            target.checked = Boolean(state().value);
                            return;
                        }
                        setValue(target.checked);
                    }}
                    onFocus={onFocus}
                    onBlur={onBlur}
                />
                <Show when={state().label}>
                    {(label) => <span>{label()}</span>}
                </Show>
            </label>
            <Show when={state().description}>
                {(desc) => <p id={ids().description}>{desc()}</p>}
            </Show>
            <FeedbackList
                feedbackId={ids().feedback}
                notices={state().feedback}
            />
        </div>
    );
}

// ─── ChoiceFieldRenderer ─────────────────────────────────────────────────────

export function ChoiceFieldRenderer(
    props: FieldRendererProps<Json>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useFormField<Json>(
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

    const selectedList = createMemo<readonly Json[]>(() => {
        const v = state().value;
        return Array.isArray(v) ? (v as readonly Json[]) : [];
    });

    return (
        <Switch
            fallback={
                <div>
                    <Show when={state().label}>
                        {(label) => (
                            <label id={ids().label} for={ids().input}>
                                {label()}
                            </label>
                        )}
                    </Show>
                    <Show when={state().description}>
                        {(desc) => <p id={ids().description}>{desc()}</p>}
                    </Show>
                    <select
                        id={ids().input}
                        ref={(el) => {
                            selectEl = el;
                            inputRef(el);
                        }}
                        data-testid={state().testId || undefined}
                        value={selectedToken()}
                        disabled={state().disabled}
                        required={state().required}
                        aria-readonly={state().readOnly ? "true" : undefined}
                        aria-invalid={
                            state().severity === "error" ? "true" : undefined
                        }
                        aria-required={state().required ? "true" : undefined}
                        aria-describedby={describedBy()}
                        onChange={(e) => {
                            const target = e.currentTarget;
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
                        }}
                        onFocus={onFocus}
                        onBlur={onBlur}
                    >
                        <option
                            value={CLEAR_OPTION_TOKEN}
                            selected={selectedToken() === CLEAR_OPTION_TOKEN}
                        >
                            {state().placeholder ?? ""}
                        </option>
                        <For
                            each={options()}
                            keyed={(o: ResolvedOption) =>
                                `${String(o.value)}:${o.label}`
                            }
                        >
                            {(opt, idx) => (
                                <option
                                    value={String(idx())}
                                    selected={selectedToken() === String(idx())}
                                    disabled={opt().disabled}
                                >
                                    {opt().label}
                                </option>
                            )}
                        </For>
                    </select>
                    <FeedbackList
                        feedbackId={ids().feedback}
                        notices={state().feedback}
                    />
                </div>
            }
        >
            <Match when={isMulti()}>
                {(_shown) => (
                    <fieldset
                        id={ids().input}
                        ref={inputRef}
                        tabindex={-1}
                        data-testid={state().testId || undefined}
                        disabled={state().disabled}
                        aria-invalid={
                            state().severity === "error" ? "true" : undefined
                        }
                        aria-required={state().required ? "true" : undefined}
                        aria-readonly={state().readOnly ? "true" : undefined}
                        aria-describedby={describedBy()}
                    >
                        <Show when={state().label}>
                            {(label) => (
                                <legend id={ids().label}>{label()}</legend>
                            )}
                        </Show>
                        <Show when={state().description}>
                            {(desc) => <p id={ids().description}>{desc()}</p>}
                        </Show>
                        <For
                            each={options()}
                            keyed={(o: ResolvedOption) =>
                                `${String(o.value)}:${o.label}`
                            }
                        >
                            {(opt) => (
                                <label>
                                    <input
                                        type="checkbox"
                                        checked={selectedList().some((v) =>
                                            Object.is(v, opt().value),
                                        )}
                                        disabled={
                                            state().disabled ||
                                            Boolean(opt().disabled)
                                        }
                                        onChange={(e) => {
                                            const target = e.currentTarget;
                                            const wasChecked =
                                                selectedList().some((v) =>
                                                    Object.is(v, opt().value),
                                                );
                                            if (state().readOnly) {
                                                target.checked = wasChecked;
                                                return;
                                            }
                                            if (target.checked) {
                                                setValue([
                                                    ...selectedList(),
                                                    opt().value,
                                                ]);
                                            } else {
                                                setValue(
                                                    selectedList().filter(
                                                        (v) =>
                                                            !Object.is(
                                                                v,
                                                                opt().value,
                                                            ),
                                                    ),
                                                );
                                            }
                                        }}
                                        onFocus={onFocus}
                                        onBlur={onBlur}
                                    />
                                    {opt().label}
                                </label>
                            )}
                        </For>
                        <FeedbackList
                            feedbackId={ids().feedback}
                            notices={state().feedback}
                        />
                    </fieldset>
                )}
            </Match>
            <Match when={isRadio()}>
                {(_shown) => (
                    <fieldset
                        id={ids().input}
                        ref={inputRef}
                        tabindex={-1}
                        data-testid={state().testId || undefined}
                        disabled={state().disabled}
                        aria-invalid={
                            state().severity === "error" ? "true" : undefined
                        }
                        aria-required={state().required ? "true" : undefined}
                        aria-readonly={state().readOnly ? "true" : undefined}
                        aria-describedby={describedBy()}
                    >
                        <Show when={state().label}>
                            {(label) => (
                                <legend id={ids().label}>{label()}</legend>
                            )}
                        </Show>
                        <Show when={state().description}>
                            {(desc) => <p id={ids().description}>{desc()}</p>}
                        </Show>
                        <For
                            each={options()}
                            keyed={(o: ResolvedOption) =>
                                `${String(o.value)}:${o.label}`
                            }
                        >
                            {(opt) => (
                                <label>
                                    <input
                                        type="radio"
                                        name={ids().input}
                                        checked={Object.is(
                                            state().value,
                                            opt().value,
                                        )}
                                        disabled={
                                            state().disabled ||
                                            Boolean(opt().disabled)
                                        }
                                        onChange={(e) => {
                                            const target = e.currentTarget;
                                            if (state().readOnly) {
                                                target.checked = Object.is(
                                                    state().value,
                                                    opt().value,
                                                );
                                                return;
                                            }
                                            setValue(opt().value);
                                        }}
                                        onFocus={onFocus}
                                        onBlur={onBlur}
                                    />
                                    {opt().label}
                                </label>
                            )}
                        </For>
                        <FeedbackList
                            feedbackId={ids().feedback}
                            notices={state().feedback}
                        />
                    </fieldset>
                )}
            </Match>
        </Switch>
    );
}

// ─── DateFieldRenderer ───────────────────────────────────────────────────────

export function DateFieldRenderer(
    props: FieldRendererProps<string | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, ids } = useFormField<
        string | null
    >(() => props.controller);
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

    return (
        <div>
            <Show when={state().label}>
                {(label) => (
                    <label id={ids().label} for={ids().input}>
                        {label()}
                    </label>
                )}
            </Show>
            <Show when={state().description}>
                {(desc) => <p id={ids().description}>{desc()}</p>}
            </Show>
            <input
                id={ids().input}
                ref={inputRef}
                type={inputType()}
                data-testid={state().testId || undefined}
                value={draft()}
                disabled={state().disabled}
                readonly={state().readOnly}
                required={state().required}
                aria-invalid={state().severity === "error" ? "true" : undefined}
                aria-required={state().required ? "true" : undefined}
                aria-describedby={describedBy()}
                onInput={(e) => {
                    const input = e.currentTarget;
                    if (input.validity?.badInput) {
                        props.controller.setInputError(
                            "Invalid date or time value",
                        );
                        return;
                    }
                    const raw = input.value;
                    lastDraft = raw;
                    setDraft(raw);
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
                }}
                onFocus={onFocus}
                onBlur={onBlur}
            />
            <FeedbackList
                feedbackId={ids().feedback}
                notices={state().feedback}
            />
        </div>
    );
}

// ─── GroupRenderer ───────────────────────────────────────────────────────────

function useContainerIds(
    engineAccessor: () => FormEngine,
    pathAccessor: () => string,
    nodeId: () => string,
    isDataScope: () => boolean,
): () => FieldIds {
    return createMemo(() => {
        const dp = pathAccessor();
        const id = nodeId();
        const key = isDataScope() && dp ? dp : dp ? `${dp}/${id}` : id;
        return engineAccessor().field(key as DataPath).ids;
    });
}

export function GroupRenderer(props: GroupRendererProps): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const { state } = useFormScopeController(() => props.controller);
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

    const ids = useContainerIds(
        engineAccessor,
        () => state().path,
        () => props.node.id,
        () => Boolean(props.node.dataScope),
    );
    const describedBy = createMemo(() => {
        const parts: string[] = [];
        if (description()) parts.push(ids().description);
        if (state().feedback.length > 0) parts.push(ids().feedback);
        return parts.length > 0 ? parts.join(" ") : undefined;
    });

    return (
        <fieldset
            ref={groupRef}
            tabindex={-1}
            data-testid={state().testId || undefined}
            disabled={state().disabled}
            aria-invalid={state().severity === "error" ? "true" : undefined}
            aria-describedby={describedBy()}
        >
            <Show when={label()}>{(l) => <legend>{l()}</legend>}</Show>
            <Show when={description()}>
                {(d) => <p id={ids().description}>{d()}</p>}
            </Show>
            {props.children}
            <FeedbackList
                feedbackId={ids().feedback}
                notices={state().feedback}
            />
        </fieldset>
    );
}

// ─── ArrayRenderer ───────────────────────────────────────────────────────────

export function ArrayRenderer(props: ArrayRendererProps): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const { state, append, remove, move } = useFormArray(
        () => props.controller,
    );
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
    const ids = useContainerIds(
        engineAccessor,
        () => state().path,
        () => props.node.id,
        () => true,
    );
    const describedBy = createMemo(() => {
        const parts: string[] = [];
        if (description()) parts.push(ids().description);
        if (state().feedback.length > 0) parts.push(ids().feedback);
        return parts.length > 0 ? parts.join(" ") : undefined;
    });

    return (
        <fieldset
            ref={arrayRef}
            tabindex={-1}
            data-testid={state().testId || undefined}
            disabled={state().disabled}
            aria-invalid={state().severity === "error" ? "true" : undefined}
            aria-describedby={describedBy()}
        >
            <Show when={label()}>{(l) => <legend>{l()}</legend>}</Show>
            <Show when={description()}>
                {(d) => <p id={ids().description}>{d()}</p>}
            </Show>
            <For
                each={state().rows}
                keyed={(row: { readonly key: string }) => row.key}
            >
                {(rowAccessor, indexAccessor) => {
                    const rowContent = props.renderRow(indexAccessor);
                    return (
                        <div
                            data-row-key={rowAccessor().key}
                            data-row-index={indexAccessor()}
                        >
                            {rowContent}
                            <Show when={!state().readOnly}>
                                {(_shown) => (
                                    <div>
                                        <button
                                            type="button"
                                            disabled={
                                                state().disabled ||
                                                indexAccessor() === 0
                                            }
                                            onClick={() =>
                                                move(
                                                    indexAccessor(),
                                                    indexAccessor() - 1,
                                                )
                                            }
                                        >
                                            Move up
                                        </button>
                                        <button
                                            type="button"
                                            disabled={
                                                state().disabled ||
                                                indexAccessor() >=
                                                    state().rows.length - 1
                                            }
                                            onClick={() =>
                                                move(
                                                    indexAccessor(),
                                                    indexAccessor() + 1,
                                                )
                                            }
                                        >
                                            Move down
                                        </button>
                                        <button
                                            type="button"
                                            disabled={state().disabled}
                                            onClick={() =>
                                                remove(indexAccessor())
                                            }
                                        >
                                            Remove
                                        </button>
                                    </div>
                                )}
                            </Show>
                        </div>
                    );
                }}
            </For>
            <Show when={!state().readOnly}>
                {(_shown) => (
                    <button
                        type="button"
                        disabled={state().disabled}
                        onClick={() => append()}
                    >
                        Add
                    </button>
                )}
            </Show>
            <FeedbackList
                feedbackId={ids().feedback}
                notices={state().feedback}
            />
        </fieldset>
    );
}

// ─── DynamicGroupRenderer ────────────────────────────────────────────────────

export function DynamicGroupRenderer(
    props: DynamicGroupRendererProps,
): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const { state: dynState } = useFormDynamicGroup(() => props.controller);
    const { state: scopeState, controller: scopeController } =
        useFormScopeController();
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
    const ids = useContainerIds(
        engineAccessor,
        () => scopeState().path,
        () => props.node.id,
        () => Boolean(props.node.dataScope),
    );
    const describedBy = createMemo(() => {
        const parts: string[] = [];
        if (description()) parts.push(ids().description);
        if (scopeState().feedback.length > 0) parts.push(ids().feedback);
        return parts.length > 0 ? parts.join(" ") : undefined;
    });

    return (
        <fieldset
            ref={groupRef}
            tabindex={-1}
            data-testid={scopeState().testId || undefined}
            data-status={dynState().status}
            disabled={scopeState().disabled}
            aria-invalid={
                scopeState().severity === "error" ? "true" : undefined
            }
            aria-describedby={describedBy()}
        >
            <Show when={label()}>{(l) => <legend>{l()}</legend>}</Show>
            <Show when={description()}>
                {(d) => <p id={ids().description}>{d()}</p>}
            </Show>
            <Show when={dynState().status === "loading"}>
                {(_shown) => <p role="status">Loading...</p>}
            </Show>
            <Show when={dynState().status === "error"}>
                {(_shown) => (
                    <div role="alert">
                        <p>
                            {dynState().error?.message ??
                                "Failed to load group"}
                        </p>
                        <button
                            type="button"
                            onClick={() => {
                                void props.controller.retry();
                            }}
                        >
                            Retry
                        </button>
                    </div>
                )}
            </Show>
            {props.children}
            <FeedbackList
                feedbackId={ids().feedback}
                notices={scopeState().feedback}
            />
        </fieldset>
    );
}

// ─── ContentRenderer ─────────────────────────────────────────────────────────

export function ContentRenderer(props: ContentRendererProps): SolidElement {
    const { state } = useFormContent(() => props.controller);
    const variant = createMemo(
        () =>
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant,
    );

    return (
        <Switch
            fallback={
                <div data-variant={variant()}>
                    <Show when={state().label}>{(l) => <p>{l()}</p>}</Show>
                    <Show when={state().description}>
                        {(d) => <p>{d()}</p>}
                    </Show>
                </div>
            }
        >
            <Match when={variant() === "divider"}>{(_shown) => <hr />}</Match>
            <Match when={variant() === "heading"}>
                {(_shown) => (
                    <div>
                        <Show when={state().label}>
                            {(l) => <h3>{l()}</h3>}
                        </Show>
                        <Show when={state().description}>
                            {(d) => <p>{d()}</p>}
                        </Show>
                    </div>
                )}
            </Match>
            <Match when={variant() === "callout"}>
                {(_shown) => (
                    <aside role="note">
                        <Show when={state().label}>
                            {(l) => <strong>{l()}</strong>}
                        </Show>
                        <Show when={state().description}>
                            {(d) => <p>{d()}</p>}
                        </Show>
                    </aside>
                )}
            </Match>
        </Switch>
    );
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
