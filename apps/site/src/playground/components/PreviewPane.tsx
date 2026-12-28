import { css } from "$css";
import type {
    FormEngine,
    HistoryApi,
    WizardController,
} from "@formgraph/engine";
import { resolveContainerColumnsStyle } from "@formgraph/layout-web";
import {
    FormProvider,
    useForm,
    useReadable,
    useWizard,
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

import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";
import { PreviewLinkProvider, usePreviewSnapshot } from "./PreviewLinkContext";
import { playgroundRenderers } from "./pureformRenderers";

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
    containerName: "fg-form",
    containerType: "inline-size",
});

const formGridStyles = css({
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
    display: "grid",
    gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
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
}): SolidElement {
    const form = useForm();
    const wiz = useWizard();
    const snapshotRects = usePreviewSnapshot();
    const canUndo = useReadable(() => props.engine.history.canUndo);
    const canRedo = useReadable(() => props.engine.history.canRedo);
    const hasSteps = createMemo(() => wiz.steps().length > 1);
    const [submitStatus, setSubmitStatus] = createSignal<string | null>(null);
    const [stepMsg, setStepMsg] = createSignal<string | null>(null);
    const [errorStep, setErrorStep] = createSignal<number | null>(null);
    const [confirmResetOpen, setConfirmResetOpen] = createSignal(false);

    const advanceNext = (targetStep?: number) => {
        setStepMsg(null);
        setErrorStep(null);
        const fromStep = wiz.current();
        void wiz.next({ confirm: true }).then((res) => {
            if (!res.ok) {
                setErrorStep(fromStep);
                setStepMsg(
                    `Step blocked (${res.reason ?? "invalid"}). Complete required fields to advance.`,
                );
                return;
            }
            if (targetStep !== undefined && targetStep > wiz.current()) {
                wiz.goTo(targetStep);
            }
        });
    };

    const stepperItems = createMemo(() =>
        wiz.steps().map((step) => ({
            label: step.label ?? step.id,
            disabled: !step.visited && !step.active,
            error: errorStep() === step.index,
        })),
    );

    const handleSubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        setSubmitStatus(null);
        const result = await props.engine.submit();
        if (result.status === "ok") {
            setSubmitStatus(
                "Submitted! Open the Submissions tab to inspect the recorded payload and response.",
            );
        } else {
            setSubmitStatus(
                `Submission blocked or rejected (${result.status}). Check field errors or the Submissions tab.`,
            );
        }
    };

    return (
        <div class={previewWrapStyles}>
            <div class={statusBarStyles}>
                <div class={badgeGroupStyles}>
                    <span class={pillStyles}>
                        {form().valid ? "Valid" : "Has errors"}
                    </span>
                    <span class={pillStyles}>
                        {form().dirty ? "Dirty" : "Clean"}
                    </span>
                    <Show when={form().submitting}>
                        {(_shown) => (
                            <span class={pillStyles}>Submitting…</span>
                        )}
                    </Show>
                </div>
                <div class={buttonGroupStyles}>
                    <ActionTooltip
                        text={canUndo() ? "Undo" : "Nothing to undo"}
                    >
                        <IconButton
                            type="button"
                            size="small"
                            aria-label="Undo"
                            disabled={form().submitting || !canUndo()}
                            icon={<LucideIcon icon={Undo2} size={18} />}
                            onClick={() => props.engine.history.undo()}
                        />
                    </ActionTooltip>
                    <ActionTooltip
                        text={canRedo() ? "Redo" : "Nothing to redo"}
                    >
                        <IconButton
                            type="button"
                            size="small"
                            aria-label="Redo"
                            disabled={form().submitting || !canRedo()}
                            icon={<LucideIcon icon={Redo2} size={18} />}
                            onClick={() => props.engine.history.redo()}
                        />
                    </ActionTooltip>
                </div>
            </div>

            <Card.Root variant="outlined">
                <form
                    class={formCardStyles}
                    novalidate
                    onPointerDown={snapshotRects}
                    onKeyDown={snapshotRects}
                    onSubmit={(e) => void handleSubmit(e)}
                >
                    <Show when={hasSteps()}>
                        {(_shown) => (
                            <>
                                <div class={wizardBarStyles}>
                                    <Stepper
                                        aria-label="Wizard steps"
                                        step={wiz.current()}
                                        items={stepperItems()}
                                        onStepChange={(d) => {
                                            const current = wiz.current();
                                            if (d.step === current) return;
                                            if (d.step < current) {
                                                setStepMsg(null);
                                                setErrorStep(null);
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
                        )}
                    >
                        <FormRenderer renderers={playgroundRenderers} />
                    </div>

                    <Separator />

                    <div class={actionsRowStyles}>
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
                                        form().submitting
                                            ? "Submitting…"
                                            : "Submit"
                                    }
                                    disabled={
                                        form().submitting ||
                                        (hasSteps() && wiz.canNext())
                                    }
                                />
                            </ActionTooltip>
                            <ActionTooltip
                                text={
                                    form().dirty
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
                                        form().submitting || !form().dirty
                                    }
                                    onClick={() => setConfirmResetOpen(true)}
                                />
                            </ActionTooltip>
                        </div>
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
                                                form().submitting ||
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
                                                form().submitting ||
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

                    <Show when={stepMsg()}>
                        {(msg) => (
                            <Text as="p" textStyle="bodySmall">
                                {msg()}
                            </Text>
                        )}
                    </Show>

                    <Show when={submitStatus()}>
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
    readonly presetId?: string;
    readonly activeNodePath?: readonly string[] | null;
    readonly onEditNode?: (path: readonly string[]) => void;
    readonly onExitEdit?: () => void;
    readonly onReorderNode?: (
        parentPath: readonly string[],
        fromId: string,
        toId: string,
    ) => void;
    readonly onResizeNode?: (nodePath: readonly string[], span: number) => void;
}

export function PreviewPane(props: PreviewPaneProps): SolidElement {
    return (
        <PreviewLinkProvider
            resetKey={props.presetId}
            engineKey={props.engine}
            activePath={() => props.activeNodePath ?? null}
            onEditNode={(path) => props.onEditNode?.(path)}
            onExitEdit={props.onExitEdit}
            onReorderNode={props.onReorderNode}
            onResizeNode={props.onResizeNode}
        >
            <Show
                when={props.engine}
                fallback={
                    <Card.Root variant="outlined">
                        <div class={formCardStyles}>
                            <Text as="p" textStyle="bodyMedium">
                                Enter a valid FormGraph 1.0 schema in the editor
                                to preview the live form.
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
                        />
                    </FormProvider>
                )}
            </Show>
        </PreviewLinkProvider>
    );
}
