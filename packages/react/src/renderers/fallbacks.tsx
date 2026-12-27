import {
    formatReadOnlyFallbackValue,
    isDevRuntime,
    truncateJson,
} from "@formgraph/binding-core";
import { describeBy } from "@formgraph/binding-web";
import type {
    ContentController,
    FieldController,
} from "@formgraph/engine/core";
import type { Field } from "@formgraph/schema";
import { Fragment } from "react";

import { useContent, useField, useRegisterElement } from "../hooks.js";
import type { FallbackRendererProps, FieldRendererProps } from "../registry.js";

/**
 * Built-in diagnostic field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in development builds when no renderer matches a field.
 */
export function DiagnosticFallback({ controller, node }: FieldRendererProps) {
    const { state, ids, onFocus, onBlur } = useField(controller);
    const ref = useRegisterElement(controller);
    const hasFeedback = state.feedback.length > 0;
    const describedBy = describeBy(
        Boolean(state.description),
        hasFeedback,
        ids,
    );

    return (
        <div
            data-formgraph-fallback="diagnostic"
            data-testid={state.testId || undefined}
            style={{
                border: "1px dashed #d97706",
                padding: "0.5rem",
                backgroundColor: "#fffbeb",
            }}
        >
            <label id={ids.label} htmlFor={ids.input}>
                {state.label || node.id} ({node.fieldType})
            </label>
            {state.description ? (
                <p id={ids.description}>{state.description}</p>
            ) : null}
            <div
                id={ids.input}
                ref={ref}
                tabIndex={-1}
                role="textbox"
                aria-readonly="true"
                aria-labelledby={ids.label}
                aria-describedby={describedBy}
                aria-invalid={state.severity === "error" || undefined}
                aria-required={state.required || undefined}
                onFocus={onFocus}
                onBlur={onBlur}
            >
                <code>
                    {state.path}: {truncateJson(state.value)}
                </code>
                <p>
                    No renderer registered for fieldType &quot;{node.fieldType}
                    &quot;. Add a renderer or a contract fallback.
                </p>
            </div>
            {hasFeedback ? (
                <div id={ids.feedback} role="alert">
                    {state.feedback.map((n, i) => (
                        <p key={`${n.code}-${i}`}>{n.message}</p>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

/**
 * Built-in read-only field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 * Shown by default in production builds when no renderer matches a field.
 */
export function ReadOnlyFallback({ controller, node }: FieldRendererProps) {
    const { state, ids, onFocus, onBlur } = useField(controller);
    const ref = useRegisterElement(controller);
    const hasFeedback = state.feedback.length > 0;
    const describedBy = describeBy(
        Boolean(state.description),
        hasFeedback,
        ids,
    );

    return (
        <div
            data-formgraph-fallback="readonly"
            data-testid={state.testId || undefined}
        >
            <label id={ids.label} htmlFor={ids.input}>
                {state.label || node.id}
            </label>
            {state.description ? (
                <p id={ids.description}>{state.description}</p>
            ) : null}
            <div
                id={ids.input}
                ref={ref}
                tabIndex={-1}
                role="textbox"
                aria-readonly="true"
                aria-labelledby={ids.label}
                aria-describedby={describedBy}
                aria-invalid={state.severity === "error" || undefined}
                aria-required={state.required || undefined}
                onFocus={onFocus}
                onBlur={onBlur}
            >
                {formatReadOnlyFallbackValue(state)}
            </div>
            {hasFeedback ? (
                <div id={ids.feedback} role="alert">
                    {state.feedback.map((n, i) => (
                        <p key={`${n.code}-${i}`}>{n.message}</p>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

function BuiltInContentFallback({
    controller,
}: {
    readonly controller: ContentController;
}) {
    const { state } = useContent(controller);
    return (
        <div>
            {state.label ? <p>{state.label}</p> : null}
            {state.description ? <p>{state.description}</p> : null}
        </div>
    );
}

/**
 * Built-in fallback dispatcher for all node kinds (`11 §4.2`).
 */
export function BuiltInFallback(
    props: FallbackRendererProps & { readonly dev?: boolean | undefined },
) {
    const { compiled, controller, node, children, dev } = props;
    if (compiled.kind === "field") {
        const useDev = dev ?? isDevRuntime();
        const fieldProps: FieldRendererProps = {
            controller: controller as FieldController,
            node: node as Readonly<Field>,
            compiled: compiled as FieldRendererProps["compiled"],
        };
        return useDev ? (
            <DiagnosticFallback {...fieldProps} />
        ) : (
            <ReadOnlyFallback {...fieldProps} />
        );
    }
    if (compiled.kind === "content") {
        return (
            <BuiltInContentFallback
                controller={controller as ContentController}
            />
        );
    }
    // Groups, arrays, dynamic-groups: render children with no wrapper (§4.2).
    return <Fragment>{children}</Fragment>;
}
