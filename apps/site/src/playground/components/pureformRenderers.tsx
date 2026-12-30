import { css, cva, cx } from "$css";
import {
    CLEAR_OPTION_TOKEN,
    decodeSelectOptionToken,
    encodeSelectOptionToken,
    formatDateInputValue,
    parseDateInputValue,
    resolveDateInputType,
} from "@formgraph/binding-web";
import type { Notice, ResolvedOption } from "@formgraph/engine/core";
import {
    needsRowBreak,
    resolveContainerColumnsStyle,
    resolveNodeLayoutStyle,
} from "@formgraph/layout-web";
import type { Json, LayoutHints } from "@formgraph/schema";
import {
    isFieldType,
    isKind,
    rankWith,
    useFormArray,
    useFormContent,
    useFormField,
    useFormState,
    useFormWizard,
    type ArrayRendererProps,
    type ContentRendererProps,
    type FieldRendererProps,
    type GroupRendererProps,
} from "@formgraph/solid";
import { referenceRenderers } from "@formgraph/solid-web";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Checkbox } from "@pureform/solid-web/checkbox";
import { DockedDatePicker } from "@pureform/solid-web/docked-date-picker";
import { IconButton } from "@pureform/solid-web/icon-button";
import { NumberField } from "@pureform/solid-web/number-field";
import { Select } from "@pureform/solid-web/select";
import { Separator } from "@pureform/solid-web/separator";
import { Switch } from "@pureform/solid-web/switch";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide";
import {
    createContext,
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    untrack,
    useContext,
    type Element as SolidElement,
} from "solid-js";

import { isWizardStepNode } from "../builderModel";
import { ConfirmDialog } from "./ConfirmDialog";
import { createFlipAnimator } from "./flip";
import {
    CanvasDropZone,
    ContainerTracksProvider,
    PreviewNodePathProvider,
    PreviewNodeShell,
    TrackGuideOverlay,
    useBuilderEditMode,
    useContainerTracks,
} from "./PreviewLinkContext";

const layoutItemStyles = css({
    minWidth: "0",
    maxWidth: "100%",
    gridColumn:
        "var(--fg-start-xs, var(--fg-start-base, auto)) / span min(var(--fg-span-xs, var(--fg-default-span-xs, var(--fg-grid-columns, 12))), var(--fg-max-span-xs, var(--fg-grid-columns, 12)))",
    "@container fg-form (min-width: 640px)": {
        gridColumn:
            "var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto))) / span min(var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))), var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12))))",
    },
    "@container fg-form (min-width: 768px)": {
        gridColumn:
            "var(--fg-start-md, var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto)))) / span min(var(--fg-span-md, var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-md, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))))), var(--fg-max-span-md, var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12)))))",
    },
    "@container fg-form (min-width: 1024px)": {
        gridColumn:
            "var(--fg-start-lg, var(--fg-start-md, var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto))))) / span min(var(--fg-span-lg, var(--fg-span-md, var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-lg, var(--fg-default-span-md, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))))))), var(--fg-max-span-lg, var(--fg-max-span-md, var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12))))))",
    },
    "@container fg-form (min-width: 1280px)": {
        gridColumn:
            "var(--fg-start-xl, var(--fg-start-lg, var(--fg-start-md, var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto)))))) / span min(var(--fg-span-xl, var(--fg-span-lg, var(--fg-span-md, var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-xl, var(--fg-default-span-lg, var(--fg-default-span-md, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))))))))), var(--fg-max-span-xl, var(--fg-max-span-lg, var(--fg-max-span-md, var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12)))))))",
    },
});

const fieldWrapStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    maxWidth: "100%",
    minWidth: "0",
    gridColumn:
        "var(--fg-start-xs, var(--fg-start-base, auto)) / span min(var(--fg-span-xs, var(--fg-default-span-xs, var(--fg-grid-columns, 12))), var(--fg-max-span-xs, var(--fg-grid-columns, 12)))",
    "@container fg-form (min-width: 640px)": {
        gridColumn:
            "var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto))) / span min(var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))), var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12))))",
    },
    "@container fg-form (min-width: 768px)": {
        gridColumn:
            "var(--fg-start-md, var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto)))) / span min(var(--fg-span-md, var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-md, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))))), var(--fg-max-span-md, var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12)))))",
    },
    "@container fg-form (min-width: 1024px)": {
        gridColumn:
            "var(--fg-start-lg, var(--fg-start-md, var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto))))) / span min(var(--fg-span-lg, var(--fg-span-md, var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-lg, var(--fg-default-span-md, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))))))), var(--fg-max-span-lg, var(--fg-max-span-md, var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12))))))",
    },
    "@container fg-form (min-width: 1280px)": {
        gridColumn:
            "var(--fg-start-xl, var(--fg-start-lg, var(--fg-start-md, var(--fg-start-sm, var(--fg-start-xs, var(--fg-start-base, auto)))))) / span min(var(--fg-span-xl, var(--fg-span-lg, var(--fg-span-md, var(--fg-span-sm, var(--fg-span-xs, var(--fg-default-span-xl, var(--fg-default-span-lg, var(--fg-default-span-md, var(--fg-default-span-sm, var(--fg-default-span, var(--fg-default-span-xs, var(--fg-grid-columns, 12)))))))))))), var(--fg-max-span-xl, var(--fg-max-span-lg, var(--fg-max-span-md, var(--fg-max-span-sm, var(--fg-max-span-xs, var(--fg-grid-columns, 12)))))))",
    },
});

const groupGridStyles = css({
    "--fg-span-xs": "initial",
    "--fg-span-sm": "initial",
    "--fg-span-md": "initial",
    "--fg-span-lg": "initial",
    "--fg-span-xl": "initial",
    "--fg-start-base": "initial",
    "--fg-start-xs": "initial",
    "--fg-start-sm": "initial",
    "--fg-start-md": "initial",
    "--fg-start-lg": "initial",
    "--fg-start-xl": "initial",
    "--fg-max-span-xs": "initial",
    "--fg-max-span-sm": "initial",
    "--fg-max-span-md": "initial",
    "--fg-max-span-lg": "initial",
    "--fg-max-span-xl": "initial",
    "--fg-default-span": "initial",
    "--fg-default-span-xs": "initial",
    "--fg-default-span-sm": "initial",
    "--fg-default-span-md": "initial",
    "--fg-default-span-lg": "initial",
    "--fg-default-span-xl": "initial",
    "--fg-grid-columns": "initial",
    position: "relative",
    display: "grid",
    gridTemplateColumns: "repeat(var(--fg-grid-columns, 12), minmax(0, 1fr))",
    gap: "0.75rem",
    alignItems: "start",
});

function nodeLayoutStyle(
    node: { readonly layout?: LayoutHints },
    tracks?: number,
): Record<string, string | number> | undefined {
    const containerTracks = useContainerTracks();
    return resolveNodeLayoutStyle(node.layout, {
        tracks: tracks ?? containerTracks(),
    });
}

function nodeNeedsRowBreak(node: { readonly layout?: LayoutHints }): boolean {
    return needsRowBreak(node.layout);
}

function columnsGridStyle(
    columns: unknown,
    tracks?: number,
    fallbackDefaultSpan?: number,
): Record<string, string> | undefined {
    return resolveContainerColumnsStyle(columns, {
        tracks,
        fallbackDefaultSpan,
    });
}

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
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
});

const arrayCardStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
});

const arrayHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
});

const arrayTitleGroupStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
});

const arrayCountPillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: "1.5rem",
    padding: "0.1rem 0.5rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
    textStyle: "labelSmall",
});

const arrayEmptyStyles = css({
    padding: "1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    color: "onSurfaceVariant",
    textAlign: "center",
});

const arrayRowStyles = css({
    padding: "0.75rem 1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
});

const arrayRowHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    paddingBlockEnd: "0.5rem",
    borderBlockEndWidth: "1px",
    borderBlockEndStyle: "solid",
    borderBlockEndColor: "outlineVariant",
});

const arrayRowBadgeStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.35rem",
    color: "onSurfaceVariant",
});

const arrayRowActionsStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.15rem",
});

const arrayItemGridStyles = css({
    "--fg-span-xs": "initial",
    "--fg-span-sm": "initial",
    "--fg-span-md": "initial",
    "--fg-span-lg": "initial",
    "--fg-span-xl": "initial",
    "--fg-start-base": "initial",
    "--fg-start-xs": "initial",
    "--fg-start-sm": "initial",
    "--fg-start-md": "initial",
    "--fg-start-lg": "initial",
    "--fg-start-xl": "initial",
    "--fg-max-span-xs": "initial",
    "--fg-max-span-sm": "initial",
    "--fg-max-span-md": "initial",
    "--fg-max-span-lg": "initial",
    "--fg-max-span-xl": "initial",
    "--fg-default-span": "initial",
    "--fg-default-span-xs": "initial",
    "--fg-default-span-sm": "initial",
    "--fg-default-span-md": "initial",
    "--fg-default-span-lg": "initial",
    "--fg-default-span-xl": "initial",
    "--fg-grid-columns": "initial",
    position: "relative",
    display: "grid",
    gridTemplateColumns: "repeat(var(--fg-grid-columns, 12), minmax(0, 1fr))",
    gap: "0.75rem",
    alignItems: "start",
});

const bannerStyles = cva({
    base: {
        padding: "0.75rem 1rem",
        borderRadius: "medium",
        display: "flex",
        flexDirection: "column",
        gap: "0.25rem",
    },
    variants: {
        tone: {
            neutral: {
                backgroundColor: "surfaceContainerHigh",
                color: "onSurfaceVariant",
                borderInlineStartColor: "outlineVariant",
            },
            info: {
                backgroundColor: "infoContainer",
                color: "onInfoContainer",
                borderInlineStartColor: "info",
            },
            warning: {
                backgroundColor: "warningContainer",
                color: "onWarningContainer",
                borderInlineStartColor: "warning",
            },
            error: {
                backgroundColor: "errorContainer",
                color: "onErrorContainer",
                borderInlineStartColor: "error",
            },
            success: {
                backgroundColor: "successContainer",
                color: "onSuccessContainer",
                borderInlineStartColor: "success",
            },
        },
    },
    defaultVariants: {
        tone: "neutral",
    },
});

const bannerTextStyles = css({
    color: "inherit",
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
    const { state, setValue, onFocus, onBlur, registerElement, ids } =
        useFormField<string | null>(() => props.controller);
    const submitting = useFormState("submitting");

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
    const isDisabled = createMemo(() => state().disabled || submitting());

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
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
        </PreviewNodeShell>
    );
}

function PureformNumberRenderer(
    props: FieldRendererProps<number | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } =
        useFormField<number | null>(() => props.controller);
    const submitting = useFormState("submitting");

    const err = createMemo(() => firstErrorMessage(state().feedback));
    const supporting = createMemo(() =>
        firstSupportingMessage(state().description, state().feedback),
    );
    const numNode = createMemo(
        () =>
            props.node as {
                readonly min?: number;
                readonly max?: number;
                readonly step?: number;
                readonly precision?: number;
            },
    );
    const formatOptions = createMemo<Intl.NumberFormatOptions | undefined>(
        () => {
            const p = numNode().precision;
            return typeof p === "number"
                ? { maximumFractionDigits: p }
                : undefined;
        },
    );

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
            <NumberField
                variant="outlined"
                label={state().label}
                placeholder={state().placeholder}
                min={numNode().min}
                max={numNode().max}
                step={numNode().step}
                allowOverflow
                formatOptions={formatOptions()}
                value={
                    state().value === null || state().value === undefined
                        ? ""
                        : String(state().value)
                }
                disabled={state().disabled || submitting()}
                readOnly={state().readOnly}
                required={state().required}
                invalid={Boolean(err())}
                error={err()}
                supportingText={supporting()}
                onValueChange={(d) => {
                    if (d.value === "" || Number.isNaN(d.valueAsNumber)) {
                        setValue(null);
                    } else if (Number.isFinite(d.valueAsNumber)) {
                        setValue(d.valueAsNumber);
                    }
                }}
                slotProps={{
                    input: {
                        id: ids().input,
                        ref: registerElement,
                        onFocus,
                        onBlur,
                    },
                }}
            />
        </PreviewNodeShell>
    );
}

function PureformBooleanRenderer(
    props: FieldRendererProps<boolean | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } =
        useFormField<boolean | null>(() => props.controller);
    const submitting = useFormState("submitting");

    const variant = createMemo(
        () =>
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant,
    );
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const isDisabled = createMemo(() => state().disabled || submitting());

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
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
                        <Text
                            as="span"
                            textStyle="bodyMedium"
                            class={err() ? errorTextStyles : undefined}
                        >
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
        </PreviewNodeShell>
    );
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const StepActiveContext = createContext<() => boolean>(() => true);

function toIsoDateOrUndefined(raw: unknown): string | undefined {
    if (typeof raw !== "string") return undefined;
    const candidate = raw.slice(0, 10);
    return ISO_DATE_RE.test(candidate) ? candidate : undefined;
}

function PureformDateRenderer(
    props: FieldRendererProps<string | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } =
        useFormField<string | null>(() => props.controller);
    const submitting = useFormState("submitting");
    const isEditMode = useBuilderEditMode();
    const isStepActive = useContext(StepActiveContext);

    const inputType = createMemo(() => resolveDateInputType(props.node));
    const [mountDatePicker, setMountDatePicker] = createSignal(
        untrack(
            () => inputType() === "date" && !isEditMode() && isStepActive(),
        ),
    );

    createEffect(
        () => ({
            isDate: inputType() === "date",
            edit: isEditMode(),
            active: isStepActive(),
        }),
        ({ isDate, edit, active }) => {
            if (!isDate || edit) {
                setMountDatePicker(false);
            } else if (active) {
                setMountDatePicker(true);
            }
        },
    );
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const supporting = createMemo(() =>
        firstSupportingMessage(state().description, state().feedback),
    );
    const formattedValue = createMemo(() => {
        const val = state().value;
        return typeof val === "string"
            ? formatDateInputValue(val, props.node)
            : "";
    });
    const pickerValue = createMemo(() => {
        const iso = toIsoDateOrUndefined(formattedValue());
        return iso ? [iso] : [];
    });
    const minDate = createMemo(() =>
        toIsoDateOrUndefined((props.node as { readonly min?: unknown }).min),
    );
    const maxDate = createMemo(() =>
        toIsoDateOrUndefined((props.node as { readonly max?: unknown }).max),
    );

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
            <Show
                when={mountDatePicker()}
                fallback={
                    <TextField
                        variant="outlined"
                        id={ids().input}
                        type={inputType()}
                        label={state().label}
                        value={formattedValue()}
                        disabled={state().disabled || submitting()}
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
                            const parsed = parseDateInputValue(
                                d.value,
                                props.node,
                            );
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
                }
            >
                {(_shown) => (
                    <DockedDatePicker
                        variant="outlined"
                        label={
                            state().label
                                ? `${state().label}${state().required ? " *" : ""}`
                                : undefined
                        }
                        aria-label={state().label ?? props.node.id}
                        value={pickerValue()}
                        min={minDate()}
                        max={maxDate()}
                        disabled={state().disabled || submitting()}
                        readOnly={state().readOnly}
                        required={state().required}
                        invalid={Boolean(err())}
                        error={err()}
                        supportingText={supporting()}
                        onValueChange={(d) => {
                            const iso = d.value[0];
                            if (!iso) {
                                props.controller.setInputError(null);
                                setValue(null);
                                return;
                            }
                            const parsed = parseDateInputValue(iso, props.node);
                            if (parsed === null) {
                                props.controller.setInputError(
                                    "Invalid date value",
                                );
                                return;
                            }
                            props.controller.setInputError(null);
                            setValue(parsed);
                        }}
                        onInvalidInput={() => {
                            props.controller.setInputError(
                                "Invalid date value",
                            );
                        }}
                        slotProps={{
                            input: {
                                id: ids().input,
                                ref: registerElement,
                                onFocus,
                                onBlur,
                            },
                        }}
                    />
                )}
            </Show>
        </PreviewNodeShell>
    );
}

function PureformChoiceRenderer(
    props: FieldRendererProps<Json | null>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement, ids } =
        useFormField<Json | null>(() => props.controller);
    const submitting = useFormState("submitting");

    const options = createMemo<readonly ResolvedOption[]>(
        () => state().options ?? [],
    );
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const isLoading = createMemo(() => Boolean(state().validating));
    const isDisabled = createMemo(
        () => state().disabled || isLoading() || submitting(),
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
        return token === CLEAR_OPTION_TOKEN ? null : token;
    });

    const supporting = createMemo(() => {
        if (isLoading()) return "Loading options…";
        return state().description;
    });

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
            <Select
                variant="outlined"
                ids={{ input: ids().input }}
                label={
                    state().label
                        ? `${state().label}${state().required ? " *" : ""}`
                        : undefined
                }
                aria-label={state().label ?? props.node.id}
                value={currentToken()}
                disabled={isDisabled()}
                readOnly={state().readOnly}
                invalid={Boolean(err())}
                error={err()}
                required={state().required}
                supportingText={supporting()}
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
                    input: {
                        ref: registerElement,
                        onFocus,
                        onBlur,
                    },
                }}
            />
        </PreviewNodeShell>
    );
}

function PureformMultiChoiceRenderer(
    props: FieldRendererProps<Json>,
): SolidElement {
    const { state, setValue, onFocus, onBlur, registerElement } =
        useFormField<Json>(() => props.controller);
    const submitting = useFormState("submitting");

    const options = createMemo<readonly ResolvedOption[]>(
        () => state().options ?? [],
    );
    const selectedValues = createMemo<readonly Json[]>(() => {
        const val = state().value;
        return Array.isArray(val) ? (val as readonly Json[]) : [];
    });
    const err = createMemo(() => firstErrorMessage(state().feedback));
    const isDisabled = createMemo(() => state().disabled || submitting());

    const toggleOption = (optVal: Json, checked: boolean) => {
        if (state().readOnly || isDisabled()) return;
        const current = selectedValues();
        const next = checked
            ? [...current, optVal]
            : current.filter((v) => !Object.is(v, optVal));
        setValue(next);
    };

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
            <Show when={state().label}>
                {(label) => (
                    <Text
                        as="p"
                        textStyle="labelMedium"
                        class={err() ? errorTextStyles : undefined}
                    >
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
            <Show
                when={err()}
                fallback={
                    <Show when={state().description}>
                        {(desc) => (
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={supportingStyles}
                            >
                                {desc()}
                            </Text>
                        )}
                    </Show>
                }
            >
                {(msg) => (
                    <Text as="p" textStyle="bodySmall" class={errorTextStyles}>
                        {msg()}
                    </Text>
                )}
            </Show>
        </PreviewNodeShell>
    );
}

function PureformGroupCard(props: GroupRendererProps): SolidElement {
    const label = createMemo(() => {
        const raw = props.node.label;
        return typeof raw === "string" ? raw : undefined;
    });
    const gridStyle = createMemo(() =>
        columnsGridStyle(props.node.layout?.columns, props.node.layout?.tracks),
    );

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={layoutItemStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
            isContainer
        >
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
                    <PreviewNodePathProvider segment={props.node.id}>
                        <ContainerTracksProvider
                            tracks={() => props.node.layout?.tracks ?? 12}
                        >
                            <div class={groupGridStyles} style={gridStyle()}>
                                <TrackGuideOverlay
                                    tracks={props.node.layout?.tracks ?? 12}
                                    gap="0.75rem"
                                />
                                {props.children}
                                <CanvasDropZone
                                    empty={props.node.nodes.length === 0}
                                    label={`Drop into ${label() ?? props.node.id}`}
                                    nodes={props.node.nodes}
                                    tracks={props.node.layout?.tracks}
                                    columns={props.node.layout?.columns}
                                />
                            </div>
                        </ContainerTracksProvider>
                    </PreviewNodePathProvider>
                </div>
            </Card.Root>
        </PreviewNodeShell>
    );
}

function PureformStepGroupView(props: GroupRendererProps): SolidElement {
    const wiz = useFormWizard();
    const isActive = createMemo(() => {
        const steps = wiz.steps();
        if (steps.length === 0) return true;
        return steps.some(
            (s) => s.id === props.compiled.schemaPath && s.active,
        );
    });
    const [hasMounted, setHasMounted] = createSignal(untrack(isActive));

    createEffect(
        () => isActive(),
        (active) => {
            if (active) setHasMounted(true);
        },
    );

    return (
        <Show when={hasMounted()}>
            {(_mounted) => (
                <StepActiveContext value={isActive}>
                    <div style={{ display: isActive() ? "contents" : "none" }}>
                        <PureformGroupCard {...props} />
                    </div>
                </StepActiveContext>
            )}
        </Show>
    );
}

function PureformGroupRenderer(props: GroupRendererProps): SolidElement {
    return (
        <Show
            when={isWizardStepNode(props.node)}
            fallback={<PureformGroupCard {...props} />}
        >
            {(_shown) => <PureformStepGroupView {...props} />}
        </Show>
    );
}

function PureformArrayItemGroupRenderer(
    props: GroupRendererProps,
): SolidElement {
    const autoSpan = createMemo(() => {
        const tracks = props.node.layout?.tracks ?? 12;
        const childCount = props.node.nodes.length;
        return childCount > 1
            ? Math.max(1, Math.floor(tracks / Math.min(4, childCount)))
            : tracks;
    });
    const gridStyle = createMemo(() =>
        columnsGridStyle(
            props.node.layout?.columns,
            props.node.layout?.tracks,
            autoSpan(),
        ),
    );

    return (
        <ContainerTracksProvider tracks={() => props.node.layout?.tracks ?? 12}>
            <div class={arrayItemGridStyles} style={gridStyle()}>
                <TrackGuideOverlay
                    tracks={props.node.layout?.tracks ?? 12}
                    gap="0.75rem"
                />
                {props.children}
                <CanvasDropZone
                    empty={props.node.nodes.length === 0}
                    label="Drop field into item template"
                    nodes={props.node.nodes}
                    tracks={props.node.layout?.tracks}
                    columns={props.node.layout?.columns}
                    defaultSpan={autoSpan()}
                />
            </div>
        </ContainerTracksProvider>
    );
}

function PureformArrayRenderer(props: ArrayRendererProps): SolidElement {
    const { state, append, remove, move } = useFormArray(
        () => props.controller,
    );
    const submitting = useFormState("submitting");
    const isEditMode = useBuilderEditMode();
    const flip = createFlipAnimator();
    const [pendingRemove, setPendingRemove] = createSignal<{
        readonly index: number;
        readonly key: string;
    } | null>(null);
    const label = createMemo(() => {
        const raw = props.node.label;
        return typeof raw === "string" ? raw : props.node.id;
    });
    const err = createMemo(() => firstErrorMessage(state().feedback));

    const isLocked = createMemo(
        () =>
            isEditMode() ||
            state().disabled ||
            state().readOnly ||
            submitting(),
    );
    const minItems = createMemo(() => props.node.minItems ?? 0);
    const maxItems = createMemo(() => props.node.maxItems);
    const canAdd = createMemo(() => {
        if (isLocked()) return false;
        const max = maxItems();
        return max === undefined || state().rows.length < max;
    });
    const canRemove = createMemo(
        () => !isLocked() && state().rows.length > minItems(),
    );

    return (
        <PreviewNodeShell
            nodeId={props.node.id}
            class={layoutItemStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
            isContainer
        >
            <PreviewNodePathProvider segment={props.node.id}>
                <Card.Root variant="outlined">
                    <div class={arrayCardStyles}>
                        <div class={arrayHeaderStyles}>
                            <div class={arrayTitleGroupStyles}>
                                <Text as="h3" textStyle="titleSmall">
                                    {label()}
                                </Text>
                                <span class={arrayCountPillStyles}>
                                    {state().rows.length}
                                </span>
                            </div>
                            <Button
                                variant="tonal"
                                size="small"
                                label="Add item"
                                icon={<LucideIcon icon={Plus} size={16} />}
                                disabled={!canAdd()}
                                onClick={() =>
                                    flip.run(() => append(), {
                                        scrollToNew: true,
                                    })
                                }
                            />
                        </div>
                        <Show
                            when={state().rows.length > 0}
                            fallback={
                                <div class={arrayEmptyStyles}>
                                    <Text as="p" textStyle="bodySmall">
                                        No items yet. Click “Add item” to add
                                        one.
                                    </Text>
                                </div>
                            }
                        >
                            {(_hasRows) => (
                                <For
                                    each={state().rows}
                                    keyed={(row) => row.key}
                                >
                                    {(row, index) => (
                                        <div
                                            class={arrayRowStyles}
                                            ref={(el) =>
                                                flip.register(row().key, el)
                                            }
                                        >
                                            <div class={arrayRowHeaderStyles}>
                                                <span
                                                    class={arrayRowBadgeStyles}
                                                >
                                                    <Text
                                                        as="span"
                                                        textStyle="labelMedium"
                                                    >
                                                        #{index() + 1}
                                                    </Text>
                                                </span>
                                                <div
                                                    class={
                                                        arrayRowActionsStyles
                                                    }
                                                >
                                                    <IconButton
                                                        type="button"
                                                        size="small"
                                                        aria-label={`Move item ${index() + 1} up`}
                                                        disabled={
                                                            isLocked() ||
                                                            index() === 0
                                                        }
                                                        icon={
                                                            <LucideIcon
                                                                icon={ArrowUp}
                                                                size={16}
                                                            />
                                                        }
                                                        onClick={() =>
                                                            flip.run(() =>
                                                                move(
                                                                    index(),
                                                                    index() - 1,
                                                                ),
                                                            )
                                                        }
                                                    />
                                                    <IconButton
                                                        type="button"
                                                        size="small"
                                                        aria-label={`Move item ${index() + 1} down`}
                                                        disabled={
                                                            isLocked() ||
                                                            index() >=
                                                                state().rows
                                                                    .length -
                                                                    1
                                                        }
                                                        icon={
                                                            <LucideIcon
                                                                icon={ArrowDown}
                                                                size={16}
                                                            />
                                                        }
                                                        onClick={() =>
                                                            flip.run(() =>
                                                                move(
                                                                    index(),
                                                                    index() + 1,
                                                                ),
                                                            )
                                                        }
                                                    />
                                                    <IconButton
                                                        type="button"
                                                        size="small"
                                                        color="error"
                                                        aria-label={`Remove item ${index() + 1}`}
                                                        disabled={!canRemove()}
                                                        icon={
                                                            <LucideIcon
                                                                icon={Trash2}
                                                                size={16}
                                                            />
                                                        }
                                                        onClick={() =>
                                                            setPendingRemove({
                                                                index: index(),
                                                                key: row().key,
                                                            })
                                                        }
                                                    />
                                                </div>
                                            </div>
                                            {props.renderRow(index)}
                                        </div>
                                    )}
                                </For>
                            )}
                        </Show>
                        <Show when={err()}>
                            {(msg) => (
                                <Text
                                    as="p"
                                    textStyle="bodySmall"
                                    class={errorTextStyles}
                                >
                                    {msg()}
                                </Text>
                            )}
                        </Show>
                    </div>
                    <ConfirmDialog
                        open={pendingRemove() !== null}
                        headline="Remove item?"
                        body={`Remove item #${(pendingRemove()?.index ?? 0) + 1} from ${label()}?`}
                        confirmLabel="Remove"
                        onCancel={() => setPendingRemove(null)}
                        onConfirm={() => {
                            const target = pendingRemove();
                            setPendingRemove(null);
                            if (target) {
                                flip.remove(target.key, () =>
                                    remove(target.index),
                                );
                            }
                        }}
                    />
                </Card.Root>
            </PreviewNodePathProvider>
        </PreviewNodeShell>
    );
}

type CalloutTone = "neutral" | "info" | "warning" | "error" | "success";

function resolveCalloutTone(raw: unknown): CalloutTone {
    if (raw === "info") return "info";
    if (raw === "warning") return "warning";
    if (raw === "error" || raw === "danger") return "error";
    if (raw === "success") return "success";
    return "neutral";
}

function PureformContentRenderer(props: ContentRendererProps): SolidElement {
    const { state } = useFormContent(() => props.controller);
    const tone = createMemo<CalloutTone>(() =>
        resolveCalloutTone(
            (props.node.ui as { readonly tone?: unknown } | undefined)?.tone,
        ),
    );

    return (
        <Show when={state().visible}>
            {(_shown) => (
                <PreviewNodeShell
                    nodeId={props.node.id}
                    class={cx(layoutItemStyles, bannerStyles({ tone: tone() }))}
                    style={nodeLayoutStyle(props.node)}
                    newRow={nodeNeedsRowBreak(props.node)}
                >
                    <Show when={state().label}>
                        {(title) => (
                            <Text
                                as="p"
                                textStyle="titleSmall"
                                class={bannerTextStyles}
                            >
                                {title()}
                            </Text>
                        )}
                    </Show>
                    <Show when={state().description}>
                        {(body) => (
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={bannerTextStyles}
                            >
                                {body()}
                            </Text>
                        )}
                    </Show>
                </PreviewNodeShell>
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
    .register(
        PureformArrayItemGroupRenderer,
        rankWith(
            15,
            (node, ctx) =>
                node.kind === "group" && ctx.parent?.kind === "array",
        ),
    )
    .register(PureformGroupRenderer, rankWith(10, isKind("group")))
    .register(PureformArrayRenderer, rankWith(10, isKind("array")))
    .register(PureformContentRenderer, rankWith(10, isKind("content")));
