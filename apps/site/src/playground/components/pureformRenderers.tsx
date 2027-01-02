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
import type {
    DraftRowHandle,
    DraftRowsMembers,
} from "@formgraph/plugins/draft-rows";
import type {
    ContainerColumns,
    DataPath,
    Field,
    Json,
    LayoutHints,
    Node,
} from "@formgraph/schema";
import {
    and,
    FormProvider,
    FormRenderer,
    hasPluginOption,
    hasVariant,
    isFieldType,
    isKind,
    rankWith,
    useFormArray,
    useFormContent,
    useFormEngineAccessor,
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
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { Card } from "@pureform/solid-web/card";
import { Checkbox } from "@pureform/solid-web/checkbox";
import { Dialog } from "@pureform/solid-web/dialog";
import { DockedDatePicker } from "@pureform/solid-web/docked-date-picker";
import { IconButton } from "@pureform/solid-web/icon-button";
import { NumberField } from "@pureform/solid-web/number-field";
import { RadioGroup } from "@pureform/solid-web/radio-group";
import { Select } from "@pureform/solid-web/select";
import { Separator } from "@pureform/solid-web/separator";
import { SideSheet } from "@pureform/solid-web/side-sheet";
import { Slider } from "@pureform/solid-web/slider";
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
    Match,
    Show,
    Switch as SolidSwitch,
    untrack,
    useContext,
    type Element as SolidElement,
} from "solid-js";

import { extractArrayDataGridFields } from "../dataGrid";
import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";
import {
    dataGridCellCheckboxWrapStyles,
    dataGridCellInputStyles,
    dataGridCellReadonlyStyles,
    dataGridCellSelectStyles,
    EditableDataGrid,
    type DataGridColumn,
    type DataGridCustomCellContext,
} from "./EditableDataGrid";
import { createFlipAnimator } from "./flip";
import {
    ContainerTracksProvider,
    useContainerTracks,
} from "./formLayoutContext";

export interface PureformNodeShellProps {
    readonly nodeId: string;
    readonly class?: string;
    readonly style?: Record<string, string | number>;
    readonly newRow?: boolean;
    readonly isContainer?: boolean;
    readonly children: SolidElement;
}

export interface PureformContainerOverlayProps {
    readonly empty: boolean;
    readonly label: string;
    readonly nodes: readonly Node[];
    readonly tracks?: number;
    readonly columns?: ContainerColumns;
    readonly defaultSpan?: number;
    readonly gap: string;
    readonly children: SolidElement;
}

export interface PureformRendererDecorator {
    readonly NodeShell?: (props: PureformNodeShellProps) => SolidElement;
    readonly NodePathProvider?: (props: {
        readonly segment: string;
        readonly children: SolidElement;
    }) => SolidElement;
    readonly ContainerOverlay?: (
        props: PureformContainerOverlayProps,
    ) => SolidElement;
    readonly useIsEditMode?: () => () => boolean;
}

interface ResolvedRendererDecorator {
    readonly NodeShell: (props: PureformNodeShellProps) => SolidElement;
    readonly NodePathProvider: (props: {
        readonly segment: string;
        readonly children: SolidElement;
    }) => SolidElement;
    readonly ContainerOverlay: (
        props: PureformContainerOverlayProps,
    ) => SolidElement;
    readonly useIsEditMode: () => () => boolean;
}

const rowBreakStyles = css({
    gridColumn: "1 / -1",
    height: "0",
    overflow: "hidden",
    pointerEvents: "none",
});

function ProductionNodeShell(props: PureformNodeShellProps): SolidElement {
    return (
        <>
            <Show when={props.newRow}>
                <div
                    class={rowBreakStyles}
                    style={
                        props.style?.["order"] !== undefined
                            ? { order: props.style["order"] }
                            : undefined
                    }
                    aria-hidden="true"
                    data-fg-row-break=""
                />
            </Show>
            <div class={props.class} style={props.style}>
                {props.children}
            </div>
        </>
    );
}

function PassthroughPathProvider(props: {
    readonly segment: string;
    readonly children: SolidElement;
}): SolidElement {
    return props.children;
}

function PassthroughContainerOverlay(
    props: PureformContainerOverlayProps,
): SolidElement {
    return props.children;
}

const NEVER_EDIT_MODE = () => false;

function useNeverEditMode(): () => boolean {
    return NEVER_EDIT_MODE;
}

const PRODUCTION_DECORATOR: ResolvedRendererDecorator = {
    NodeShell: ProductionNodeShell,
    NodePathProvider: PassthroughPathProvider,
    ContainerOverlay: PassthroughContainerOverlay,
    useIsEditMode: useNeverEditMode,
};

function isWizardStepNode(node: Node): boolean {
    if (node.kind !== "group") return false;
    const raw = (node.pluginOptions as Record<string, unknown> | undefined)?.[
        "wizard@1"
    ];
    return (
        typeof raw === "object" &&
        raw !== null &&
        (raw as Record<string, unknown>)["step"] === true
    );
}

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
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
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

    const isPassword = createMemo(() => {
        const ft = props.node.fieldType as string;
        return ft === "password" || variant() === "password";
    });

    const inputType = createMemo(() => {
        const ft = props.node.fieldType as string;
        if (ft === "email" || variant() === "email") return "email";
        if (ft === "url" || variant() === "url") return "url";
        if (ft === "phone" || variant() === "phone") return "tel";
        return "text";
    });

    const err = createMemo(() => firstErrorMessage(state().feedback));
    const supporting = createMemo(() =>
        firstSupportingMessage(state().description, state().feedback),
    );
    const isDisabled = createMemo(() => state().disabled || submitting());

    return (
        <NodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
            <SolidSwitch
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
                <Match when={isMultiline()}>
                    {(_shown) => (
                        <TextArea
                            variant="outlined"
                            autoGrow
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
                </Match>
                <Match when={isPassword()}>
                    {(_shown) => (
                        <TextField
                            variant="outlined"
                            secure
                            id={ids().input}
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
                </Match>
            </SolidSwitch>
        </NodeShell>
    );
}

function PureformNumberRenderer(
    props: FieldRendererProps<number | null>,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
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
    const variant = createMemo(
        () =>
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant,
    );
    const formatOptions = createMemo<Intl.NumberFormatOptions | undefined>(
        () => {
            const p = numNode().precision;
            return typeof p === "number"
                ? { maximumFractionDigits: p }
                : undefined;
        },
    );
    const sliderMin = createMemo(() => numNode().min ?? 0);
    const sliderMax = createMemo(() => numNode().max ?? 100);
    const sliderStep = createMemo(() => numNode().step ?? 1);
    const sliderValue = createMemo(() => {
        const v = state().value;
        return typeof v === "number" && Number.isFinite(v) ? v : sliderMin();
    });

    return (
        <NodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
            <Show
                when={variant() === "slider"}
                fallback={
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
                            state().value === null ||
                            state().value === undefined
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
                            if (
                                d.value === "" ||
                                Number.isNaN(d.valueAsNumber)
                            ) {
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
                }
            >
                <div class={fieldWrapStyles}>
                    <div class={toggleRowStyles}>
                        <Text as="span" textStyle="labelMedium">
                            {state().label ?? props.node.id}
                            {state().required ? " *" : ""}
                        </Text>
                        <Text as="span" textStyle="labelMedium">
                            {sliderValue()}
                        </Text>
                    </div>
                    <Slider
                        aria-label={state().label ?? props.node.id}
                        min={sliderMin()}
                        max={sliderMax()}
                        step={sliderStep()}
                        value={sliderValue()}
                        disabled={state().disabled || submitting()}
                        readOnly={state().readOnly}
                        onValueChange={(d) => {
                            if (state().readOnly || state().disabled) return;
                            const next = Array.isArray(d.value)
                                ? d.value[0]
                                : d.value;
                            if (
                                typeof next === "number" &&
                                Number.isFinite(next)
                            ) {
                                setValue(next);
                            }
                        }}
                    />
                    <Show when={err() ?? supporting()}>
                        {(msg) => (
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={
                                    err() ? errorTextStyles : supportingStyles
                                }
                            >
                                {msg()}
                            </Text>
                        )}
                    </Show>
                </div>
            </Show>
        </NodeShell>
    );
}

function PureformBooleanRenderer(
    props: FieldRendererProps<boolean | null>,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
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
        <NodeShell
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
        </NodeShell>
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
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
    const { state, setValue, onFocus, onBlur, registerElement, ids } =
        useFormField<string | null>(() => props.controller);
    const submitting = useFormState("submitting");
    const isEditMode = decorator.useIsEditMode();
    const isStepActive = useContext(StepActiveContext);

    const inputType = createMemo(() => resolveDateInputType(props.node));
    const useCalendar = createMemo(
        () =>
            inputType() === "date" &&
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant !== "input",
    );
    const [mountDatePicker, setMountDatePicker] = createSignal(
        untrack(() => useCalendar() && !isEditMode() && isStepActive()),
    );

    createEffect(
        () => ({
            isDate: useCalendar(),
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
        <NodeShell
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
        </NodeShell>
    );
}

function PureformChoiceRenderer(
    props: FieldRendererProps<Json | null>,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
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

    const variant = createMemo(
        () =>
            (props.node.ui as { readonly variant?: string } | undefined)
                ?.variant,
    );
    const supporting = createMemo(() => {
        if (isLoading()) return "Loading options…";
        return state().description;
    });

    const selectByToken = (token: string | null | undefined) => {
        if (state().readOnly || isDisabled()) return;
        if (!token || token === CLEAR_OPTION_TOKEN) {
            setValue(null);
            return;
        }
        const decoded = decodeSelectOptionToken(token, options());
        setValue(decoded.matched ? decoded.value : null);
    };

    return (
        <NodeShell
            nodeId={props.node.id}
            class={fieldWrapStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
        >
            <Show
                when={variant() === "radio" || variant() === "buttons"}
                fallback={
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
                        onValueChange={(d) => selectByToken(d.value)}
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
                <div class={fieldWrapStyles}>
                    <Show when={state().label}>
                        {(lbl) => (
                            <Text as="span" textStyle="labelMedium">
                                {lbl()}
                                {state().required ? " *" : ""}
                            </Text>
                        )}
                    </Show>
                    <Show
                        when={variant() === "radio"}
                        fallback={
                            <ButtonGroup.Root
                                connected
                                selectable="single"
                                size="small"
                                variant="outlined"
                                color="secondary"
                                aria-label={state().label ?? props.node.id}
                                value={
                                    currentToken()
                                        ? [currentToken() as string]
                                        : []
                                }
                                onValueChange={(d) =>
                                    selectByToken(d.value[0] ?? null)
                                }
                            >
                                <For each={selectItems()}>
                                    {(item, idx) => (
                                        <ButtonGroup.Button
                                            value={item.value}
                                            label={item.label}
                                            disabled={
                                                isDisabled() || item.disabled
                                            }
                                            position={
                                                selectItems().length === 1
                                                    ? undefined
                                                    : idx() === 0
                                                      ? "first"
                                                      : idx() ===
                                                          selectItems().length -
                                                              1
                                                        ? "last"
                                                        : "middle"
                                            }
                                        />
                                    )}
                                </For>
                            </ButtonGroup.Root>
                        }
                    >
                        <RadioGroup
                            aria-label={state().label ?? props.node.id}
                            value={currentToken() ?? ""}
                            disabled={isDisabled()}
                            readOnly={state().readOnly}
                            items={selectItems()}
                            onValueChange={(d) => selectByToken(d.value)}
                        />
                    </Show>
                    <Show when={err() ?? supporting()}>
                        {(msg) => (
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={
                                    err() ? errorTextStyles : supportingStyles
                                }
                            >
                                {msg()}
                            </Text>
                        )}
                    </Show>
                </div>
            </Show>
        </NodeShell>
    );
}

function PureformMultiChoiceRenderer(
    props: FieldRendererProps<Json>,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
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
        <NodeShell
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
        </NodeShell>
    );
}

function PureformGroupCard(
    props: GroupRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
    const NodePathProvider = decorator.NodePathProvider;
    const ContainerOverlay = decorator.ContainerOverlay;
    const label = createMemo(() => {
        const raw = props.node.label;
        return typeof raw === "string" ? raw : undefined;
    });
    const gridStyle = createMemo(() =>
        columnsGridStyle(props.node.layout?.columns, props.node.layout?.tracks),
    );

    return (
        <NodeShell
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
                    <NodePathProvider segment={props.node.id}>
                        <ContainerTracksProvider
                            tracks={() => props.node.layout?.tracks ?? 12}
                        >
                            <div class={groupGridStyles} style={gridStyle()}>
                                <ContainerOverlay
                                    empty={props.node.nodes.length === 0}
                                    label={`Drop into ${label() ?? props.node.id}`}
                                    nodes={props.node.nodes}
                                    tracks={props.node.layout?.tracks}
                                    columns={props.node.layout?.columns}
                                    gap="0.75rem"
                                >
                                    {props.children}
                                </ContainerOverlay>
                            </div>
                        </ContainerTracksProvider>
                    </NodePathProvider>
                </div>
            </Card.Root>
        </NodeShell>
    );
}

function PureformStepGroupView(
    props: GroupRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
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
                        {PureformGroupCard(props, decorator)}
                    </div>
                </StepActiveContext>
            )}
        </Show>
    );
}

function PureformGroupRenderer(
    props: GroupRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    return (
        <Show
            when={isWizardStepNode(props.node)}
            fallback={PureformGroupCard(props, decorator)}
        >
            {(_shown) => PureformStepGroupView(props, decorator)}
        </Show>
    );
}

function PureformArrayItemGroupRenderer(
    props: GroupRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const ContainerOverlay = decorator.ContainerOverlay;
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
                <ContainerOverlay
                    empty={props.node.nodes.length === 0}
                    label="Drop field into item template"
                    nodes={props.node.nodes}
                    tracks={props.node.layout?.tracks}
                    columns={props.node.layout?.columns}
                    defaultSpan={autoSpan()}
                    gap="0.75rem"
                >
                    {props.children}
                </ContainerOverlay>
            </div>
        </ContainerTracksProvider>
    );
}

function PureformArrayRenderer(
    props: ArrayRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
    const NodePathProvider = decorator.NodePathProvider;
    const { state, append, remove, move } = useFormArray(
        () => props.controller,
    );
    const submitting = useFormState("submitting");
    const isEditMode = decorator.useIsEditMode();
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
        <NodeShell
            nodeId={props.node.id}
            class={layoutItemStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
            isContainer
        >
            <NodePathProvider segment={props.node.id}>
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
            </NodePathProvider>
        </NodeShell>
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

function PureformContentRenderer(
    props: ContentRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
    const { state } = useFormContent(() => props.controller);
    const tone = createMemo<CalloutTone>(() =>
        resolveCalloutTone(
            (props.node.ui as { readonly tone?: unknown } | undefined)?.tone,
        ),
    );

    return (
        <Show when={state().visible}>
            {(_shown) => (
                <NodeShell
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
                </NodeShell>
            )}
        </Show>
    );
}

function formatReadonlyCellValue(value: unknown): string {
    if (value == null) return "";
    if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    ) {
        return String(value);
    }
    return JSON.stringify(value);
}

function FormGridFieldCell(props: {
    readonly field: Field;
    readonly dataPath: DataPath;
    readonly rowNumber: number;
    readonly locked: boolean;
    readonly registerCell: (el: HTMLElement | null) => void;
    readonly onKeyDown: (event: KeyboardEvent) => void;
}): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const { state, controller, setValue, onFocus, onBlur, registerElement } =
        useFormField(() => engineAccessor().field(props.dataPath));
    const submitting = useFormState("submitting");

    const err = createMemo(() => firstErrorMessage(state().feedback));
    const isInvalid = createMemo(() => Boolean(err()));
    const isDisabled = createMemo(
        () => props.locked || state().disabled || submitting(),
    );
    const isReadOnly = createMemo(() => state().readOnly);
    const ariaLabel = createMemo(
        () => `${state().label ?? props.field.id}, row ${props.rowNumber}`,
    );

    const bindRef = (el: HTMLElement | null) => {
        props.registerCell(el);
        if (el) registerElement(el);
    };

    return (
        <Show
            when={state().visible}
            fallback={
                <span
                    class={dataGridCellReadonlyStyles({
                        density: "comfortable",
                        align: "start",
                    })}
                    aria-hidden="true"
                >
                    —
                </span>
            }
        >
            <ActionTooltip text={err() ?? ""} disabled={!err()} fullWidth>
                <SolidSwitch
                    fallback={
                        <span
                            class={dataGridCellReadonlyStyles({
                                density: "comfortable",
                                align: "start",
                            })}
                        >
                            {formatReadonlyCellValue(state().value)}
                        </span>
                    }
                >
                    <Match when={props.field.fieldType === "text"}>
                        <input
                            type="text"
                            ref={bindRef}
                            class={dataGridCellInputStyles({
                                density: "comfortable",
                                align: "start",
                                invalid: isInvalid(),
                            })}
                            aria-label={ariaLabel()}
                            aria-invalid={isInvalid() ? "true" : undefined}
                            title={err()}
                            placeholder={state().placeholder}
                            disabled={isDisabled()}
                            readonly={isReadOnly()}
                            required={state().required}
                            value={
                                typeof state().value === "string"
                                    ? (state().value as string)
                                    : ""
                            }
                            onInput={(e) => {
                                if (isReadOnly() || isDisabled()) return;
                                setValue(e.currentTarget.value);
                            }}
                            onFocus={onFocus}
                            onBlur={onBlur}
                            onKeyDown={props.onKeyDown}
                        />
                    </Match>

                    <Match when={props.field.fieldType === "number"}>
                        <input
                            type="number"
                            ref={bindRef}
                            class={dataGridCellInputStyles({
                                density: "comfortable",
                                align: "end",
                                invalid: isInvalid(),
                            })}
                            aria-label={ariaLabel()}
                            aria-invalid={isInvalid() ? "true" : undefined}
                            title={err()}
                            placeholder={state().placeholder}
                            disabled={isDisabled()}
                            readonly={isReadOnly()}
                            required={state().required}
                            value={
                                typeof state().value === "number"
                                    ? String(state().value as number)
                                    : ""
                            }
                            onInput={(e) => {
                                if (isReadOnly() || isDisabled()) return;
                                const raw = e.currentTarget.value.trim();
                                if (raw === "") {
                                    setValue(null);
                                    return;
                                }
                                const parsed = Number(raw);
                                if (Number.isFinite(parsed)) {
                                    setValue(parsed);
                                }
                            }}
                            onFocus={onFocus}
                            onBlur={onBlur}
                            onKeyDown={props.onKeyDown}
                        />
                    </Match>

                    <Match when={props.field.fieldType === "boolean"}>
                        <div
                            class={dataGridCellCheckboxWrapStyles({
                                density: "comfortable",
                            })}
                        >
                            <Checkbox
                                checked={Boolean(state().value)}
                                disabled={isDisabled()}
                                readOnly={isReadOnly()}
                                required={state().required}
                                invalid={isInvalid()}
                                aria-label={ariaLabel()}
                                onCheckedChange={(d) => {
                                    if (isReadOnly() || isDisabled()) return;
                                    setValue(d.checked === true);
                                }}
                                slotProps={{
                                    input: {
                                        ref: bindRef,
                                        onFocus,
                                        onBlur,
                                    },
                                }}
                            />
                        </div>
                    </Match>

                    <Match when={props.field.fieldType === "date-time"}>
                        <input
                            type={resolveDateInputType(props.field)}
                            ref={bindRef}
                            class={dataGridCellInputStyles({
                                density: "comfortable",
                                align: "start",
                                invalid: isInvalid(),
                            })}
                            aria-label={ariaLabel()}
                            aria-invalid={isInvalid() ? "true" : undefined}
                            title={err()}
                            disabled={isDisabled()}
                            readonly={isReadOnly()}
                            required={state().required}
                            value={
                                typeof state().value === "string"
                                    ? formatDateInputValue(
                                          state().value as string,
                                          props.field,
                                      )
                                    : ""
                            }
                            onInput={(e) => {
                                if (isReadOnly() || isDisabled()) return;
                                const raw = e.currentTarget.value;
                                if (raw === "") {
                                    controller().setInputError(null);
                                    setValue(null);
                                    return;
                                }
                                const parsed = parseDateInputValue(
                                    raw,
                                    props.field,
                                );
                                if (parsed === null) {
                                    controller().setInputError(
                                        "Invalid date or time value",
                                    );
                                    return;
                                }
                                controller().setInputError(null);
                                setValue(parsed);
                            }}
                            onFocus={onFocus}
                            onBlur={onBlur}
                            onKeyDown={props.onKeyDown}
                        />
                    </Match>

                    <Match when={props.field.fieldType === "choice"}>
                        {(_isChoice) => {
                            const options = createMemo<
                                readonly ResolvedOption[]
                            >(() => state().options ?? []);
                            const currentToken = createMemo(() => {
                                const token = encodeSelectOptionToken(
                                    state().value as Json,
                                    options(),
                                );
                                return token === CLEAR_OPTION_TOKEN
                                    ? ""
                                    : token;
                            });
                            return (
                                <select
                                    ref={bindRef}
                                    class={dataGridCellSelectStyles({
                                        density: "comfortable",
                                        invalid: isInvalid(),
                                    })}
                                    aria-label={ariaLabel()}
                                    aria-invalid={
                                        isInvalid() ? "true" : undefined
                                    }
                                    title={err()}
                                    disabled={isDisabled() || isReadOnly()}
                                    value={currentToken()}
                                    onChange={(e) => {
                                        if (isReadOnly() || isDisabled())
                                            return;
                                        const token = e.currentTarget.value;
                                        if (!token) {
                                            setValue(null);
                                            return;
                                        }
                                        const decoded = decodeSelectOptionToken(
                                            token,
                                            options(),
                                        );
                                        setValue(
                                            decoded.matched
                                                ? decoded.value
                                                : null,
                                        );
                                    }}
                                    onFocus={onFocus}
                                    onBlur={onBlur}
                                >
                                    <option value="">—</option>
                                    <For
                                        each={options()}
                                        keyed={(opt) =>
                                            `${String(opt.value)}:${opt.label}`
                                        }
                                    >
                                        {(opt, optIdx) => (
                                            <option
                                                value={String(optIdx())}
                                                disabled={opt().disabled}
                                            >
                                                {opt().label}
                                            </option>
                                        )}
                                    </For>
                                </select>
                            );
                        }}
                    </Match>
                </SolidSwitch>
            </ActionTooltip>
        </Show>
    );
}

const gridNoticeListStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "{spacing.1}",
    "&:empty": {
        display: "none",
    },
});

const gridNoticeBtnStyles = css({
    display: "inline-flex",
    alignItems: "baseline",
    gap: "0.375rem",
    padding: "0",
    border: "none",
    background: "transparent",
    color: "{colors.error}",
    fontSize: "0.75rem",
    lineHeight: 1.4,
    textAlign: "start",
    cursor: "pointer",
    _hover: {
        textDecoration: "underline",
    },
});

const gridNoticeLocStyles = css({
    fontWeight: 600,
    whiteSpace: "nowrap",
});

function DataGridCellNoticeItem(props: {
    readonly dataPath: DataPath;
    readonly rowNumber: number;
    readonly columnLabel: string;
}): SolidElement {
    const { state, controller } = useFormField(() => props.dataPath);
    const msg = createMemo(() => firstErrorMessage(state().feedback));
    return (
        <Show when={msg()}>
            {(text) => (
                <button
                    type="button"
                    class={gridNoticeBtnStyles}
                    onClick={() => {
                        void controller().focus();
                    }}
                >
                    <span class={gridNoticeLocStyles}>
                        Row {props.rowNumber} · {props.columnLabel}:
                    </span>
                    <span>{text()}</span>
                </button>
            )}
        </Show>
    );
}

interface ArrayGridRowItem {
    readonly key: string;
}

const INLINE_TABLE_FIELD_TYPES = new Set<Field["fieldType"]>([
    "text",
    "number",
    "boolean",
    "date-time",
    "choice",
]);

function PureformArrayDataGridRenderer(
    props: ArrayRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
    const NodePathProvider = decorator.NodePathProvider;
    const fieldColumns = createMemo(() =>
        extractArrayDataGridFields(props.node),
    );

    const canRenderGrid = createMemo(() => {
        const cols = fieldColumns();
        return (
            cols !== null &&
            cols.length > 0 &&
            cols.every((c) => INLINE_TABLE_FIELD_TYPES.has(c.field.fieldType))
        );
    });

    return (
        <Show
            when={canRenderGrid()}
            fallback={PureformArrayRenderer(props, decorator)}
        >
            {(_gridReady) => {
                const { state, append, remove, move } = useFormArray(
                    () => props.controller,
                );
                const submitting = useFormState("submitting");
                const isEditMode = decorator.useIsEditMode();
                const [pendingRemove, setPendingRemove] = createSignal<{
                    readonly index: number;
                } | null>(null);

                const label = createMemo(() => {
                    const raw = props.node.label;
                    return typeof raw === "string" ? raw : props.node.id;
                });
                const err = createMemo(() =>
                    firstErrorMessage(state().feedback),
                );
                const isLocked = createMemo(
                    () =>
                        isEditMode() ||
                        state().disabled ||
                        state().readOnly ||
                        submitting(),
                );
                const minItems = createMemo(() => props.node.minItems ?? 0);
                const maxItems = createMemo(() => props.node.maxItems);

                const gridColumns = createMemo<
                    readonly DataGridColumn<ArrayGridRowItem>[]
                >(() => {
                    const cols = fieldColumns() ?? [];
                    return cols.map((col) => {
                        const headerLabel =
                            typeof col.field.label === "string" &&
                            col.field.label.trim()
                                ? col.field.label
                                : col.field.id;
                        return {
                            id: col.field.id,
                            header: headerLabel,
                            kind: "custom" as const,
                            align:
                                col.field.fieldType === "number"
                                    ? ("end" as const)
                                    : col.field.fieldType === "boolean"
                                      ? ("center" as const)
                                      : ("start" as const),
                            renderCell: (
                                ctx: DataGridCustomCellContext<ArrayGridRowItem>,
                            ) => (
                                <FormGridFieldCell
                                    field={col.field}
                                    dataPath={
                                        `${props.controller.row(ctx.index()).path}${col.pathSuffix}` as DataPath
                                    }
                                    rowNumber={ctx.index() + 1}
                                    locked={isLocked()}
                                    registerCell={ctx.registerCell}
                                    onKeyDown={ctx.onKeyDown}
                                />
                            ),
                        };
                    });
                });

                const gridRows = createMemo<readonly ArrayGridRowItem[]>(() =>
                    state().rows.map((r) => ({ key: r.key })),
                );

                return (
                    <NodeShell
                        nodeId={props.node.id}
                        class={layoutItemStyles}
                        style={nodeLayoutStyle(props.node)}
                        newRow={nodeNeedsRowBreak(props.node)}
                        isContainer
                    >
                        <NodePathProvider segment={props.node.id}>
                            <Card.Root variant="outlined">
                                <div class={arrayCardStyles}>
                                    <div class={arrayHeaderStyles}>
                                        <div class={arrayTitleGroupStyles}>
                                            <Text
                                                as="h3"
                                                textStyle="titleSmall"
                                            >
                                                {label()}
                                            </Text>
                                            <span class={arrayCountPillStyles}>
                                                {state().rows.length}
                                            </span>
                                        </div>
                                    </div>
                                    <EditableDataGrid
                                        ariaLabel={label()}
                                        columns={gridColumns()}
                                        rows={gridRows()}
                                        getRowKey={(row) => row.key}
                                        showRowNumbers
                                        density="comfortable"
                                        disabled={isLocked()}
                                        minRows={minItems()}
                                        maxRows={maxItems()}
                                        addLabel="Add item"
                                        emptyText="No items yet. Click “Add item” to add one."
                                        onAddRow={() => append()}
                                        onMoveRow={(from, to) => move(from, to)}
                                        onRemoveRow={(idx) =>
                                            setPendingRemove({ index: idx })
                                        }
                                    />
                                    <div
                                        class={gridNoticeListStyles}
                                        role="status"
                                        aria-live="polite"
                                    >
                                        <For
                                            each={state().rows}
                                            keyed={(r) => r.key}
                                        >
                                            {(_row, rowIdx) => (
                                                <For
                                                    each={fieldColumns() ?? []}
                                                >
                                                    {(col) => (
                                                        <DataGridCellNoticeItem
                                                            dataPath={
                                                                `${props.controller.row(rowIdx()).path}${col.pathSuffix}` as DataPath
                                                            }
                                                            rowNumber={
                                                                rowIdx() + 1
                                                            }
                                                            columnLabel={
                                                                typeof col.field
                                                                    .label ===
                                                                    "string" &&
                                                                col.field.label.trim()
                                                                    ? col.field
                                                                          .label
                                                                    : col.field
                                                                          .id
                                                            }
                                                        />
                                                    )}
                                                </For>
                                            )}
                                        </For>
                                    </div>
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
                                            remove(target.index);
                                        }
                                    }}
                                />
                            </Card.Root>
                        </NodePathProvider>
                    </NodeShell>
                );
            }}
        </Show>
    );
}

const draftCellValueStyles = css({
    display: "flex",
    alignItems: "center",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    _hover: {
        backgroundColor: "transparent",
    },
});

const draftDialogBodyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "{spacing.3}",
    width: "100%",
    minWidth: "min(28rem, 80vw)",
    paddingBlock: "{spacing.1}",
});

const draftSideSheetBodyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "{spacing.3}",
    width: "100%",
    minWidth: 0,
    paddingBlock: "{spacing.1}",
});

function DraftSummaryCellValue(props: {
    readonly dataPath: DataPath;
    readonly align: "start" | "center" | "end";
}): SolidElement {
    const { state } = useFormField(() => props.dataPath);
    const formatted = createMemo(() => {
        if (!state().visible) return "—";
        const val = state().value;
        if (val === null || val === undefined || val === "") return "—";
        if (typeof val === "boolean") return val ? "Yes" : "No";
        if (Array.isArray(val)) return val.map(String).join(", ");
        if (typeof val === "object") return JSON.stringify(val);
        return String(val);
    });
    return (
        <span
            class={cx(
                dataGridCellInputStyles({
                    density: "comfortable",
                    align: props.align,
                }),
                draftCellValueStyles,
            )}
            style={{
                "justify-content":
                    props.align === "end"
                        ? "flex-end"
                        : props.align === "center"
                          ? "center"
                          : "flex-start",
            }}
        >
            {formatted()}
        </span>
    );
}

function PureformArrayDraftRowsRenderer(
    props: ArrayRendererProps,
    decorator: ResolvedRendererDecorator,
): SolidElement {
    const NodeShell = decorator.NodeShell;
    const NodePathProvider = decorator.NodePathProvider;
    const engineAccessor = useFormEngineAccessor();
    const draftCtrl = createMemo(() => {
        const eng = engineAccessor();
        return (
            (eng as unknown as Partial<DraftRowsMembers>).draftRows?.() ?? null
        );
    });

    const { state, remove, move } = useFormArray(() => props.controller);
    const submitting = useFormState("submitting");
    const isEditMode = decorator.useIsEditMode();
    const [activeDraft, setActiveDraft] = createSignal<DraftRowHandle | null>(
        null,
    );
    const [commitError, setCommitError] = createSignal<string | null>(null);
    const [saving, setSaving] = createSignal(false);
    const [pendingRemove, setPendingRemove] = createSignal<{
        readonly index: number;
    } | null>(null);

    createEffect(
        () => draftCtrl(),
        (ctrl) => {
            if (!ctrl) {
                setActiveDraft(null);
                return;
            }
            setActiveDraft(ctrl.active.get());
            const unsub = ctrl.active.subscribe(() => {
                setActiveDraft(ctrl.active.get());
                setCommitError(null);
            });
            return unsub;
        },
    );

    const myDraft = createMemo(() => {
        const d = activeDraft();
        return d && d.arrayPath === props.controller.path ? d : null;
    });

    const summaryCols = createMemo(() => {
        const extracted = extractArrayDataGridFields(props.node);
        if (!extracted || extracted.length === 0) return [];
        const rawOpts = (
            props.node.pluginOptions as
                | Readonly<Record<string, unknown>>
                | undefined
        )?.["draft-rows@1"] as
            | { readonly summaryFields?: readonly string[] }
            | undefined;
        if (rawOpts?.summaryFields && rawOpts.summaryFields.length > 0) {
            const picked = rawOpts.summaryFields
                .map((id) => extracted.find((c) => c.field.id === id))
                .filter((c): c is NonNullable<typeof c> => c !== undefined);
            if (picked.length > 0) return picked;
        }
        return extracted.slice(0, 4);
    });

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

    const gridColumns = createMemo<readonly DataGridColumn<ArrayGridRowItem>[]>(
        () =>
            summaryCols().map((col) => {
                const headerLabel =
                    typeof col.field.label === "string" &&
                    col.field.label.trim()
                        ? col.field.label
                        : col.field.id;
                const align =
                    col.field.fieldType === "number"
                        ? ("end" as const)
                        : col.field.fieldType === "boolean"
                          ? ("center" as const)
                          : ("start" as const);
                return {
                    id: col.field.id,
                    header: headerLabel,
                    kind: "custom" as const,
                    align,
                    renderCell: (
                        ctx: DataGridCustomCellContext<ArrayGridRowItem>,
                    ) => (
                        <DraftSummaryCellValue
                            dataPath={
                                `${props.controller.row(ctx.index()).path}${col.pathSuffix}` as DataPath
                            }
                            align={align}
                        />
                    ),
                };
            }),
    );

    const gridRows = createMemo<readonly ArrayGridRowItem[]>(() =>
        state().rows.map((r) => ({ key: r.key })),
    );

    const openDraft = async (editIndex: number | null) => {
        const ctrl = draftCtrl();
        if (!ctrl) return;
        setCommitError(null);
        try {
            await ctrl.open(props.controller.path, editIndex);
        } catch (err) {
            setCommitError(
                err instanceof Error
                    ? err.message
                    : "Failed to open draft row.",
            );
        }
    };

    const handleCommit = async () => {
        const d = myDraft();
        if (!d || saving()) return;
        setSaving(true);
        setCommitError(null);
        try {
            const res = await d.commit();
            if (!res.ok) {
                if (res.reason === "conflict") {
                    setCommitError(
                        "This row was modified elsewhere while editing. Cancel and reopen to get the latest values.",
                    );
                } else if (res.reason === "removed") {
                    setCommitError(
                        "This row was removed while editing and can no longer be saved.",
                    );
                } else if (res.reason === "invalid") {
                    setCommitError(
                        "Fix the highlighted validation errors before saving.",
                    );
                }
            }
        } finally {
            setSaving(false);
        }
    };

    return (
        <NodeShell
            nodeId={props.node.id}
            class={layoutItemStyles}
            style={nodeLayoutStyle(props.node)}
            newRow={nodeNeedsRowBreak(props.node)}
            isContainer
        >
            <NodePathProvider segment={props.node.id}>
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
                        </div>

                        <EditableDataGrid
                            ariaLabel={label()}
                            columns={gridColumns()}
                            rows={gridRows()}
                            getRowKey={(row) => row.key}
                            showRowNumbers
                            density="comfortable"
                            disabled={isLocked()}
                            minRows={minItems()}
                            maxRows={maxItems()}
                            addLabel="Add item"
                            emptyText="No items yet. Click “Add item” to add one."
                            onAddRow={() => {
                                void openDraft(null);
                            }}
                            onEditRow={(idx) => {
                                void openDraft(idx);
                            }}
                            onMoveRow={(from, to) => move(from, to)}
                            onRemoveRow={(idx) =>
                                setPendingRemove({ index: idx })
                            }
                        />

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

                    <Show when={myDraft()}>
                        {(draft) => {
                            const title = () =>
                                draft().isNew
                                    ? `Add ${label()} item`
                                    : `Edit ${label()} item`;
                            const bodyContent = (
                                <div
                                    class={
                                        draft().surface === "sidesheet"
                                            ? draftSideSheetBodyStyles
                                            : draftDialogBodyStyles
                                    }
                                >
                                    <FormProvider engine={draft().engine}>
                                        <FormRenderer
                                            renderers={pureformRenderers}
                                        />
                                    </FormProvider>
                                    <Show when={commitError()}>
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
                            );
                            const actionButtons = (
                                <>
                                    <Button
                                        type="button"
                                        variant="text"
                                        color="error"
                                        label="Cancel"
                                        onClick={() => draft().cancel()}
                                    />
                                    <Button
                                        type="button"
                                        variant="filled"
                                        label={saving() ? "Saving…" : "Save"}
                                        disabled={saving()}
                                        onClick={() => {
                                            void handleCommit();
                                        }}
                                    />
                                </>
                            );
                            return (
                                <Show
                                    when={draft().surface === "sidesheet"}
                                    fallback={
                                        <Dialog
                                            defaultOpen
                                            onOpenChange={(d) => {
                                                if (!d.open) draft().cancel();
                                            }}
                                            headline={title()}
                                            body={bodyContent}
                                            actions={actionButtons}
                                        />
                                    }
                                >
                                    <SideSheet
                                        defaultOpen
                                        onOpenChange={(d) => {
                                            if (!d.open) draft().cancel();
                                        }}
                                        headline={title()}
                                        body={bodyContent}
                                        actions={actionButtons}
                                    />
                                </Show>
                            );
                        }}
                    </Show>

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
                                remove(target.index);
                            }
                        }}
                    />
                </Card.Root>
            </NodePathProvider>
        </NodeShell>
    );
}

export function createPureformRenderers(decorator?: PureformRendererDecorator) {
    const resolved: ResolvedRendererDecorator = {
        NodeShell: decorator?.NodeShell ?? PRODUCTION_DECORATOR.NodeShell,
        NodePathProvider:
            decorator?.NodePathProvider ??
            PRODUCTION_DECORATOR.NodePathProvider,
        ContainerOverlay:
            decorator?.ContainerOverlay ??
            PRODUCTION_DECORATOR.ContainerOverlay,
        useIsEditMode:
            decorator?.useIsEditMode ?? PRODUCTION_DECORATOR.useIsEditMode,
    };

    return referenceRenderers
        .extend({})
        .register(
            (props) => PureformTextRenderer(props, resolved),
            rankWith(10, isFieldType("text")),
        )
        .register(
            (props) => PureformNumberRenderer(props, resolved),
            rankWith(10, isFieldType("number")),
        )
        .register(
            (props) => PureformBooleanRenderer(props, resolved),
            rankWith(10, isFieldType("boolean")),
        )
        .register(
            (props) => PureformDateRenderer(props, resolved),
            rankWith(10, isFieldType("date-time")),
        )
        .register(
            (props) => PureformChoiceRenderer(props, resolved),
            rankWith(10, isFieldType("choice")),
        )
        .register(
            (props) => PureformMultiChoiceRenderer(props, resolved),
            rankWith(10, isFieldType("multi-choice")),
        )
        .register(
            (props) => PureformArrayItemGroupRenderer(props, resolved),
            rankWith(
                15,
                (node, ctx) =>
                    node.kind === "group" && ctx.parent?.kind === "array",
            ),
        )
        .register(
            (props) => PureformArrayDraftRowsRenderer(props, resolved),
            rankWith(
                20,
                and(
                    isKind("array"),
                    hasVariant("table"),
                    hasPluginOption("draft-rows@1"),
                ),
            ),
        )
        .register(
            (props) => PureformArrayDataGridRenderer(props, resolved),
            rankWith(15, and(isKind("array"), hasVariant("table"))),
        )
        .register(
            (props) => PureformGroupRenderer(props, resolved),
            rankWith(10, isKind("group")),
        )
        .register(
            (props) => PureformArrayRenderer(props, resolved),
            rankWith(10, isKind("array")),
        )
        .register(
            (props) => PureformContentRenderer(props, resolved),
            rankWith(10, isKind("content")),
        );
}

/**
 * Shared production Pureform renderers with zero Form Builder edit-mode overhead.
 */
export const pureformRenderers = createPureformRenderers();
