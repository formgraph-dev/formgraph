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
    useFormContent,
    useFormField,
    useRegisterElement,
    type FallbackRendererProps,
    type FieldRendererProps,
} from "@formgraph/solid";
import { For, Show, createMemo, type Element as SolidElement } from "solid-js";

/**
 * Built-in diagnostic field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in development builds when no renderer matches a field.
 */
export function DiagnosticFallback(props: FieldRendererProps): SolidElement {
    const { state, ids, onFocus, onBlur } = useFormField(
        () => props.controller,
    );
    const ref = useRegisterElement<HTMLElement>(() => props.controller);

    const describedBy = createMemo(() =>
        describeBy(
            Boolean(state().description),
            state().feedback.length > 0,
            ids(),
        ),
    );

    return (
        <div
            data-formgraph-fallback="diagnostic"
            data-testid={state().testId || undefined}
            style={{
                border: "1px dashed #d97706",
                padding: "0.5rem",
                "background-color": "#fffbeb",
            }}
        >
            <label id={ids().label} for={ids().input}>
                {`${state().label || props.node.id} (${props.node.fieldType})`}
            </label>
            <Show when={state().description}>
                {(desc) => <p id={ids().description}>{desc()}</p>}
            </Show>
            <div
                id={ids().input}
                ref={ref}
                tabindex={-1}
                role="textbox"
                aria-readonly="true"
                aria-labelledby={ids().label}
                aria-describedby={describedBy()}
                aria-invalid={state().severity === "error" ? "true" : undefined}
                aria-required={state().required ? "true" : undefined}
                onFocus={onFocus}
                onBlur={onBlur}
            >
                <code>{`${state().path}: ${truncateJson(state().value)}`}</code>
                <p>
                    {`No renderer registered for fieldType "${props.node.fieldType}". Add a renderer or a contract fallback.`}
                </p>
            </div>
            <Show when={state().feedback.length > 0}>
                {(_shown) => (
                    <div id={ids().feedback} role="alert">
                        <For
                            each={state().feedback}
                            keyed={(n) => `${n.code}:${n.message}`}
                        >
                            {(notice) => <p>{notice().message}</p>}
                        </For>
                    </div>
                )}
            </Show>
        </div>
    );
}

/**
 * Built-in read-only field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in production builds when no renderer matches a field.
 */
export function ReadOnlyFallback(props: FieldRendererProps): SolidElement {
    const { state, ids, onFocus, onBlur } = useFormField(
        () => props.controller,
    );
    const ref = useRegisterElement<HTMLElement>(() => props.controller);

    const describedBy = createMemo(() =>
        describeBy(
            Boolean(state().description),
            state().feedback.length > 0,
            ids(),
        ),
    );

    return (
        <div
            data-formgraph-fallback="readonly"
            data-testid={state().testId || undefined}
        >
            <label id={ids().label} for={ids().input}>
                {state().label || props.node.id}
            </label>
            <Show when={state().description}>
                {(desc) => <p id={ids().description}>{desc()}</p>}
            </Show>
            <div
                id={ids().input}
                ref={ref}
                tabindex={-1}
                role="textbox"
                aria-readonly="true"
                aria-labelledby={ids().label}
                aria-describedby={describedBy()}
                aria-invalid={state().severity === "error" ? "true" : undefined}
                aria-required={state().required ? "true" : undefined}
                onFocus={onFocus}
                onBlur={onBlur}
            >
                {formatReadOnlyFallbackValue(state())}
            </div>
            <Show when={state().feedback.length > 0}>
                {(_shown) => (
                    <div id={ids().feedback} role="alert">
                        <For
                            each={state().feedback}
                            keyed={(n) => `${n.code}:${n.message}`}
                        >
                            {(notice) => <p>{notice().message}</p>}
                        </For>
                    </div>
                )}
            </Show>
        </div>
    );
}

function BuiltInContentFallback(props: {
    readonly controller: ContentController;
}): SolidElement {
    const { state } = useFormContent(() => props.controller);
    return (
        <div>
            <Show when={state().label}>{(label) => <p>{label()}</p>}</Show>
            <Show when={state().description}>{(desc) => <p>{desc()}</p>}</Show>
        </div>
    );
}

/**
 * Built-in fallback dispatcher for all node kinds (`11 §4.2`).
 */
export function BuiltInFallback(
    props: FallbackRendererProps & { readonly dev?: boolean | undefined },
): SolidElement {
    if (props.compiled.kind === "field") {
        return (
            <Show
                when={props.dev ?? isDevRuntime()}
                fallback={
                    <ReadOnlyFallback
                        controller={props.controller as FieldController}
                        node={props.node as Readonly<Field>}
                        compiled={
                            props.compiled as FieldRendererProps["compiled"]
                        }
                    />
                }
            >
                {(_shown) => (
                    <DiagnosticFallback
                        controller={props.controller as FieldController}
                        node={props.node as Readonly<Field>}
                        compiled={
                            props.compiled as FieldRendererProps["compiled"]
                        }
                    />
                )}
            </Show>
        );
    }
    if (props.compiled.kind === "content") {
        return (
            <BuiltInContentFallback
                controller={props.controller as ContentController}
            />
        );
    }
    return props.children ?? null;
}
