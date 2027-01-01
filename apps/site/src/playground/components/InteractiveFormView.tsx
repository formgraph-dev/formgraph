import { css } from "$css";
import type { FormEngine, HistoryApi } from "@formgraph/engine";
import { resolveContainerColumnsStyle } from "@formgraph/layout-web";
import type { WizardController } from "@formgraph/plugins/wizard";
import {
    FormProvider,
    useFormState,
    useFormWizard,
    useReadable,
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

import type { SubmissionRecord } from "../dataSources";
import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";
import { FormErrorSummary } from "./FormErrorSummary";
import { ContainerTracksProvider } from "./formLayoutContext";
import { pureformRenderers } from "./pureformRenderers";

const containerQueryWrapStyles = css({
    containerType: "inline-size",
    containerName: "fg-form",
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    width: "100%",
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
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    padding: "0.75rem 1rem",
    borderRadius: "medium",
    backgroundColor: "surfaceContainerHigh",
});

const payloadPreStyles = css({
    margin: "0",
    padding: "0.75rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerLowest",
    color: "onSurface",
    fontSize: "0.75rem",
    lineHeight: "1.45",
    overflowX: "auto",
    maxHeight: "18rem",
});

const payloadSummaryStyles = css({
    cursor: "pointer",
    textStyle: "labelMedium",
    color: "primary",
});

export type InteractiveFormEngine = FormEngine & {
    readonly history: HistoryApi;
    wizard(): WizardController;
};

function InteractiveFormInner(props: {
    readonly engine: InteractiveFormEngine;
    readonly lastSubmission: SubmissionRecord | null;
}): SolidElement {
    const isValid = useFormState("valid");
    const isDirty = useFormState("dirty");
    const isSubmitting = useFormState("submitting");
    const wiz = useFormWizard();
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
            setSubmitStatus("Form submitted successfully.");
        } else {
            setSubmitStatus(
                `Submission blocked or rejected (${result.status}). Check highlighted field errors.`,
            );
        }
    };

    return (
        <div class={containerQueryWrapStyles}>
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
                        text={canUndo() ? "Undo form value" : "Nothing to undo"}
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
                        text={canRedo() ? "Redo form value" : "Nothing to redo"}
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

            <Card.Root variant="outlined">
                <form
                    class={formCardStyles}
                    novalidate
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
                            <FormRenderer renderers={pureformRenderers} />
                        </ContainerTracksProvider>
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
                                    disabled={isSubmitting() || !isDirty()}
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
                                                isSubmitting() || !wiz.canPrev()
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
                                                isSubmitting() || !wiz.canNext()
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
                                <Show when={props.lastSubmission}>
                                    {(rec) => (
                                        <details>
                                            <summary
                                                class={payloadSummaryStyles}
                                            >
                                                View submitted payload (
                                                {rec().status},{" "}
                                                {rec().durationMs}ms)
                                            </summary>
                                            <pre class={payloadPreStyles}>
                                                {JSON.stringify(
                                                    rec().payload,
                                                    null,
                                                    2,
                                                )}
                                            </pre>
                                        </details>
                                    )}
                                </Show>
                            </div>
                        )}
                    </Show>
                </form>
            </Card.Root>

            <FormErrorSummary engine={props.engine} />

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

export interface InteractiveFormViewProps {
    readonly engine: InteractiveFormEngine;
    readonly lastSubmission: SubmissionRecord | null;
}

export function InteractiveFormView(
    props: InteractiveFormViewProps,
): SolidElement {
    return (
        <FormProvider engine={props.engine}>
            <InteractiveFormInner
                engine={props.engine}
                lastSubmission={props.lastSubmission}
            />
        </FormProvider>
    );
}
