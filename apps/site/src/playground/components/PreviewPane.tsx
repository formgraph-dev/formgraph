import { css } from "$css";
import type { FormEngine, HistoryApi } from "@formgraph/engine";
import { resolveContainerColumnsStyle } from "@formgraph/layout-web";
import type { WizardController } from "@formgraph/plugins/wizard";
import type { LayoutBreakpoint } from "@formgraph/schema";
import {
    FormProvider,
    useFormState,
    useReadable,
    useFormWizard,
} from "@formgraph/solid";
import { FormRenderer } from "@formgraph/solid-web";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Separator } from "@pureform/solid-web/separator";
import { Stepper } from "@pureform/solid-web/stepper";
import { Text } from "@pureform/solid-web/text";
import { ArrowLeft, ArrowRight, Redo2, Undo2 } from "lucide";
import {
    createMemo,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

import {
    isWizardStepNode,
    type ContainerDropOptions,
    type NodeDropEdge,
} from "../builderModel";
import type { NodeNoticeSummary } from "../notices";
import { ActionTooltip } from "./ActionTooltip";
import { builderRenderers } from "./builderRenderers";
import { ConfirmDialog } from "./ConfirmDialog";
import { FormErrorSummary } from "./FormErrorSummary";
import {
    CanvasDropZone,
    ContainerTracksProvider,
    PreviewLinkProvider,
    TrackGuideOverlay,
    useSuppressPreviewTransition,
    type BuilderMode,
    type NodeMoveCapabilities,
    type PreviewDragState,
} from "./PreviewLinkContext";
import { pureformRenderers } from "./pureformRenderers";

const previewWrapStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
});

const statusBarStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    padding: "0.75rem 1rem",
    borderRadius: "medium",
    backgroundColor: "surfaceContainerLow",
});

const badgeGroupStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.5rem",
});

const pillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    padding: "0.2rem 0.6rem",
    borderRadius: "full",
    backgroundColor: "surfaceContainerHigh",
    color: "onSurfaceVariant",
    textStyle: "labelSmall",
});

const formCardStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
});

const formGridStyles = css({
    "--fg-grid-columns": "initial",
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
    position: "relative",
    display: "grid",
    gridTemplateColumns: "repeat(var(--fg-grid-columns, 12), minmax(0, 1fr))",
    gap: "1rem",
    alignItems: "start",
});

const actionsRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const buttonGroupStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.5rem",
});

const wizardBarStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.5rem",
});

const feedbackBannerStyles = css({
    padding: "0.75rem 1rem",
    borderRadius: "medium",
    backgroundColor: "surfaceContainerHigh",
});

type PlaygroundEngine = FormEngine & {
    readonly history: HistoryApi;
    wizard(): WizardController;
};

function PreviewInner(props: {
    readonly engine: PlaygroundEngine;
    readonly targetId: string;
    readonly mode: BuilderMode;
    readonly compact?: boolean;
    readonly onClearSelection?: () => void;
}): SolidElement {
    const isValid = useFormState("valid");
    const isDirty = useFormState("dirty");
    const isSubmitting = useFormState("submitting");
    const wiz = useFormWizard();
    const suppressTransition = useSuppressPreviewTransition();
    const isEditMode = () => props.mode === "edit";
    const canUndo = useReadable(() => props.engine.history.canUndo);
    const canRedo = useReadable(() => props.engine.history.canRedo);
    const hasSteps = createMemo(() => wiz.steps().length > 1);
    const isEmptyStructure = createMemo(
        () => props.engine.schema.schema.nodes.length === 0,
    );
    const visibleRootNodes = createMemo(() => {
        const allNodes = props.engine.schema.schema.nodes;
        const steps = wiz.steps();
        if (steps.length === 0) return allNodes;
        const activeStepIds = new Set(
            steps.filter((s) => s.active).map((s) => s.id),
        );
        return allNodes.filter((node, i) => {
            if (!isWizardStepNode(node)) return true;
            const stepId =
                node.kind === "group" && node.dataScope === true
                    ? node.id
                    : `__group__:/nodes/${i}`;
            return activeStepIds.has(stepId);
        });
    });
    const [submitStatus, setSubmitStatus] = createSignal<string | null>(null);
    const [stepMsg, setStepMsg] = createSignal<string | null>(null);
    const [errorStep, setErrorStep] = createSignal<number | null>(null);
    const [confirmResetOpen, setConfirmResetOpen] = createSignal(false);

    const advanceNext = (targetStep?: number) => {
        setStepMsg(null);
        setErrorStep(null);
        if (isEditMode()) {
            suppressTransition();
            const nextStep =
                targetStep !== undefined ? targetStep : wiz.current() + 1;
            wiz.goTo(nextStep);
            return;
        }
        const fromStep = wiz.current();
        suppressTransition();
        void wiz.next({ confirm: true }).then((res) => {
            if (!res.ok) {
                setErrorStep(fromStep);
                setStepMsg(
                    `Step blocked (${res.reason ?? "invalid"}). Complete required fields to advance.`,
                );
                return;
            }
            if (targetStep !== undefined && targetStep > wiz.current()) {
                suppressTransition();
                wiz.goTo(targetStep);
            }
        });
    };

    const stepperItems = createMemo(() =>
        wiz.steps().map((step) => ({
            label: step.label ?? step.id,
            disabled: isEditMode() ? false : !step.visited && !step.active,
            error: isEditMode() ? false : errorStep() === step.index,
        })),
    );

    const handleSubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        if (isEditMode()) return;
        setSubmitStatus(null);
        const result = await props.engine.submit();
        if (result.status === "ok") {
            setSubmitStatus(
                "Submitted! Open the Submits window to inspect the recorded payload and response.",
            );
        } else {
            setSubmitStatus(
                `Submission blocked or rejected (${result.status}). Check field errors or the Submits window.`,
            );
        }
    };

    return (
        <div class={previewWrapStyles}>
            <Show when={!isEditMode()}>
                {(_active) => (
                    <div class={statusBarStyles}>
                        <div class={badgeGroupStyles}>
                            <span class={pillStyles}>
                                {isValid() ? "Valid" : "Has errors"}
                            </span>
                            <span class={pillStyles}>
                                {isDirty() ? "Dirty" : "Clean"}
                            </span>
                            <Show when={isSubmitting()}>
                                {(_shown) => (
                                    <span class={pillStyles}>Submitting…</span>
                                )}
                            </Show>
                        </div>
                        <div class={buttonGroupStyles}>
                            <ActionTooltip
                                text={
                                    canUndo()
                                        ? "Undo form value"
                                        : "Nothing to undo"
                                }
                            >
                                <IconButton
                                    type="button"
                                    size="small"
                                    aria-label="Undo form value"
                                    disabled={isSubmitting() || !canUndo()}
                                    icon={<LucideIcon icon={Undo2} size={18} />}
                                    onClick={() => props.engine.history.undo()}
                                />
                            </ActionTooltip>
                            <ActionTooltip
                                text={
                                    canRedo()
                                        ? "Redo form value"
                                        : "Nothing to redo"
                                }
                            >
                                <IconButton
                                    type="button"
                                    size="small"
                                    aria-label="Redo form value"
                                    disabled={isSubmitting() || !canRedo()}
                                    icon={<LucideIcon icon={Redo2} size={18} />}
                                    onClick={() => props.engine.history.redo()}
                                />
                            </ActionTooltip>
                        </div>
                    </div>
                )}
            </Show>

            <Card.Root variant="outlined">
                <form
                    class={formCardStyles}
                    novalidate
                    onClick={() => {
                        if (isEditMode()) props.onClearSelection?.();
                    }}
                    onSubmit={(e) => void handleSubmit(e)}
                >
                    <Show when={hasSteps()}>
                        {(_shown) => (
                            <>
                                <div
                                    class={wizardBarStyles}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <Stepper
                                        aria-label="Wizard steps"
                                        step={wiz.current()}
                                        items={stepperItems()}
                                        onStepChange={(d) => {
                                            const current = wiz.current();
                                            if (d.step === current) return;
                                            if (
                                                isEditMode() ||
                                                d.step < current
                                            ) {
                                                setStepMsg(null);
                                                setErrorStep(null);
                                                suppressTransition();
                                                wiz.goTo(d.step);
                                            } else {
                                                advanceNext(d.step);
                                            }
                                        }}
                                    />
                                </div>
                                <Separator />
                            </>
                        )}
                    </Show>

                    <div
                        class={formGridStyles}
                        style={resolveContainerColumnsStyle(
                            props.engine.schema.schema.layout?.columns,
                            {
                                tracks: props.engine.schema.schema.layout
                                    ?.tracks,
                            },
                        )}
                    >
                        <ContainerTracksProvider
                            tracks={() =>
                                props.engine.schema.schema.layout?.tracks ?? 12
                            }
                        >
                            <TrackGuideOverlay
                                tracks={
                                    props.engine.schema.schema.layout?.tracks ??
                                    12
                                }
                                gap="1rem"
                            />
                            <FormRenderer
                                renderers={
                                    isEditMode()
                                        ? builderRenderers
                                        : pureformRenderers
                                }
                            />
                        </ContainerTracksProvider>
                        <CanvasDropZone
                            parentPath={[]}
                            empty={isEmptyStructure()}
                            label={
                                props.compact
                                    ? "Tap to add a block or drag components here"
                                    : "Drag components from the palette here"
                            }
                            nodes={visibleRootNodes()}
                            tracks={props.engine.schema.schema.layout?.tracks}
                            columns={props.engine.schema.schema.layout?.columns}
                        />
                    </div>

                    <Show when={!isEditMode() || hasSteps()}>
                        <Separator />

                        <div
                            class={actionsRowStyles}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <Show when={!isEditMode()} fallback={<span />}>
                                <div class={buttonGroupStyles}>
                                    <ActionTooltip
                                        text={
                                            hasSteps() && wiz.canNext()
                                                ? "Advance to the last step to submit"
                                                : "Submit form"
                                        }
                                    >
                                        <Button
                                            type="submit"
                                            variant="filled"
                                            label={
                                                isSubmitting()
                                                    ? "Submitting…"
                                                    : "Submit"
                                            }
                                            disabled={
                                                isSubmitting() ||
                                                (hasSteps() && wiz.canNext())
                                            }
                                        />
                                    </ActionTooltip>
                                    <ActionTooltip
                                        text={
                                            isDirty()
                                                ? "Reset form"
                                                : "Nothing to reset"
                                        }
                                    >
                                        <Button
                                            type="button"
                                            variant="outlined"
                                            color="error"
                                            label="Reset"
                                            disabled={
                                                isSubmitting() || !isDirty()
                                            }
                                            onClick={() =>
                                                setConfirmResetOpen(true)
                                            }
                                        />
                                    </ActionTooltip>
                                </div>
                            </Show>
                            <Show when={hasSteps()}>
                                {(_shown) => (
                                    <div class={buttonGroupStyles}>
                                        <ActionTooltip
                                            text={
                                                wiz.canPrev()
                                                    ? "Previous step"
                                                    : "Already on the first step"
                                            }
                                        >
                                            <IconButton
                                                type="button"
                                                variant="outlined"
                                                aria-label="Previous step"
                                                disabled={
                                                    isSubmitting() ||
                                                    !wiz.canPrev()
                                                }
                                                icon={
                                                    <LucideIcon
                                                        icon={ArrowLeft}
                                                        size={18}
                                                    />
                                                }
                                                onClick={() => {
                                                    setStepMsg(null);
                                                    setErrorStep(null);
                                                    suppressTransition();
                                                    wiz.prev();
                                                }}
                                            />
                                        </ActionTooltip>
                                        <ActionTooltip
                                            text={
                                                wiz.canNext()
                                                    ? "Next step"
                                                    : "Already on the last step"
                                            }
                                        >
                                            <IconButton
                                                type="button"
                                                variant="tonal"
                                                aria-label="Next step"
                                                disabled={
                                                    isSubmitting() ||
                                                    !wiz.canNext()
                                                }
                                                icon={
                                                    <LucideIcon
                                                        icon={ArrowRight}
                                                        size={18}
                                                    />
                                                }
                                                onClick={() => advanceNext()}
                                            />
                                        </ActionTooltip>
                                    </div>
                                )}
                            </Show>
                        </div>
                    </Show>

                    <Show when={!isEditMode() && stepMsg()}>
                        {(msg) => (
                            <Text as="p" textStyle="bodySmall">
                                {msg()}
                            </Text>
                        )}
                    </Show>

                    <Show when={!isEditMode() && submitStatus()}>
                        {(msg) => (
                            <div
                                class={feedbackBannerStyles}
                                role="status"
                                aria-live="polite"
                            >
                                <Text as="p" textStyle="bodySmall">
                                    {msg()}
                                </Text>
                            </div>
                        )}
                    </Show>
                </form>
            </Card.Root>

            <Show when={!isEditMode()}>
                <FormErrorSummary engine={props.engine} />
            </Show>

            <ConfirmDialog
                open={confirmResetOpen()}
                headline="Reset form?"
                body="This will discard your current edits and restore the form's initial values."
                confirmLabel="Reset"
                onCancel={() => setConfirmResetOpen(false)}
                onConfirm={() => {
                    setConfirmResetOpen(false);
                    setSubmitStatus(null);
                    setStepMsg(null);
                    setErrorStep(null);
                    props.engine.reset();
                }}
            />
        </div>
    );
}

export interface PreviewPaneProps {
    readonly engine: PlaygroundEngine | null;
    readonly targetId: string;
    readonly mode?: BuilderMode;
    readonly compact?: boolean;
    readonly activeBreakpoint?: () => LayoutBreakpoint;
    readonly conditionalPaths?: ReadonlySet<string>;
    readonly dragging?: () => PreviewDragState | null;
    readonly setDragging?: (next: PreviewDragState | null) => void;
    readonly presetId?: string;
    readonly activeNodePath?: readonly string[] | null;
    readonly onEditNode?: (path: readonly string[]) => void;
    readonly onExitEdit?: () => void;
    readonly getNodeMoveCapabilities?: (
        path: readonly string[],
    ) => NodeMoveCapabilities;
    readonly onMoveNode?: (
        path: readonly string[],
        direction: "up" | "down",
    ) => void;
    readonly onDuplicateNode?: (path: readonly string[]) => void;
    readonly onDeleteNode?: (path: readonly string[]) => void;
    readonly onDropOnNode?: (
        targetParentPath: readonly string[],
        targetNodeId: string,
        edge: NodeDropEdge,
        payload: PreviewDragState,
    ) => void;
    readonly onDropOnContainer?: (
        targetParentPath: readonly string[],
        payload: PreviewDragState,
        options?: ContainerDropOptions,
    ) => void;
    readonly onReorderNode?: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onResizeNode?: (nodePath: readonly string[], span: number) => void;
    readonly onRequestAdd?: (parentPath: readonly string[]) => void;
    readonly trackGuidePath?: () => readonly string[] | null;
    readonly nodeNotices?: ReadonlyMap<string, NodeNoticeSummary>;
}

export function PreviewPane(props: PreviewPaneProps): SolidElement {
    return (
        <PreviewLinkProvider
            resetKey={props.presetId}
            engineKey={props.engine}
            mode={() => props.mode ?? "live"}
            compact={() => Boolean(props.compact)}
            activeBreakpoint={props.activeBreakpoint}
            conditionalPaths={() => props.conditionalPaths ?? new Set<string>()}
            nodeNotices={() => props.nodeNotices ?? new Map()}
            dragging={props.dragging}
            setDragging={props.setDragging}
            activePath={() => props.activeNodePath ?? null}
            onEditNode={(path) => props.onEditNode?.(path)}
            onExitEdit={props.onExitEdit}
            getNodeMoveCapabilities={props.getNodeMoveCapabilities}
            onMoveNode={props.onMoveNode}
            onDuplicateNode={props.onDuplicateNode}
            onDeleteNode={props.onDeleteNode}
            onDropOnNode={props.onDropOnNode}
            onDropOnContainer={props.onDropOnContainer}
            onReorderNode={props.onReorderNode}
            onResizeNode={props.onResizeNode}
            onRequestAdd={props.onRequestAdd}
            trackGuidePath={props.trackGuidePath}
        >
            <Show
                when={props.engine}
                fallback={
                    <Card.Root variant="outlined">
                        <div class={formCardStyles}>
                            <Text as="p" textStyle="bodyMedium">
                                Enter a valid FormGraph 1.0 schema in the JSON
                                Schema inspector to render the form.
                            </Text>
                        </div>
                    </Card.Root>
                }
            >
                {(engine) => (
                    <FormProvider engine={engine()}>
                        <PreviewInner
                            engine={engine()}
                            targetId={props.targetId}
                            mode={props.mode ?? "live"}
                            compact={props.compact}
                            onClearSelection={props.onExitEdit}
                        />
                    </FormProvider>
                )}
            </Show>
        </PreviewLinkProvider>
    );
}
