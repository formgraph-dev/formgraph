import type {
    ContentController,
    FieldController,
    FieldState,
} from "@formgraph/engine/core";
import type { Field } from "@formgraph/schema";
import { Fragment } from "react";

import { useContent, useField, useRegisterElement } from "../hooks.js";
import type { FallbackRendererProps, FieldRendererProps } from "../registry.js";

function truncateJson(value: unknown, maxLen = 200): string {
    try {
        const json = JSON.stringify(value);
        if (json === undefined) return "undefined";
        return json.length > maxLen ? `${json.slice(0, maxLen)}…` : json;
    } catch {
        return String(value);
    }
}

function formatProdValue(state: FieldState): string {
    const val = state.value;
    if (val === null || val === undefined || val === "") {
        return "Not available on this device";
    }
    if (state.options && state.options.length > 0) {
        const match = state.options.find((opt) => Object.is(opt.value, val));
        if (match) return match.label;
    }
    if (
        typeof val === "string" ||
        typeof val === "number" ||
        typeof val === "boolean"
    ) {
        return String(val);
    }
    return "Not available on this device";
}

function describeBy(
    hasDescription: boolean,
    hasFeedback: boolean,
    ids: { description: string; feedback: string },
): string | undefined {
    const parts: string[] = [];
    if (hasDescription) parts.push(ids.description);
    if (hasFeedback) parts.push(ids.feedback);
    return parts.length > 0 ? parts.join(" ") : undefined;
}

/**
 * Built-in dev-mode field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 */
export function DevFallback({ controller, node }: FieldRendererProps) {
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
            data-formgraph-fallback="dev"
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
 * Built-in production-mode field fallback (`docs/design/11-rendering-and-adapters.md` §4.2).
 */
export function ProdFallback({ controller, node }: FieldRendererProps) {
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
            data-formgraph-fallback="prod"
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
                {formatProdValue(state)}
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

function isDevRuntime(): boolean {
    try {
        const g = globalThis as {
            __DEV__?: unknown;
            process?: { env?: { NODE_ENV?: string } };
        };
        if (g.__DEV__ === true) return true;
        if (g.process?.env?.NODE_ENV === "development") return true;
    } catch {
        // Unknown means production (§6).
    }
    return false;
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
            <DevFallback {...fieldProps} />
        ) : (
            <ProdFallback {...fieldProps} />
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
