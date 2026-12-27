import { css } from "$css";
import type {
    FormEngine,
    HistoryApi,
    WizardController,
} from "@formgraph/engine";
import { FormProvider, useForm, useWizard } from "@formgraph/solid";
import { FormRenderer } from "@formgraph/solid-web";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Separator } from "@pureform/solid-web/separator";
import { Text } from "@pureform/solid-web/text";
import {
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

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
    padding: "0.65rem 0.9rem",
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
    padding: "1.25rem",
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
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
    paddingBlockEnd: "0.5rem",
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

function WizardControls(): SolidElement {
    const wiz = useWizard();
    const hasSteps = createMemo(() => wiz.steps().length > 1);
    const [stepMsg, setStepMsg] = createSignal<string | null>(null);

    return (
        <Show when={hasSteps()}>
            {(_shown) => (
                <>
                    <div class={wizardBarStyles}>
                        <For each={wiz.steps()} keyed={(s) => s.id}>
                            {(step) => (
                                <Button
                                    variant={
                                        step().active ? "filled" : "outlined"
                                    }
                                    label={step().label ?? step().id}
                                    onClick={() => {
                                        setStepMsg(null);
                                        wiz.goTo(step().index);
                                    }}
                                />
                            )}
                        </For>
                    </div>
                    <div class={buttonGroupStyles}>
                        <Button
                            variant="outlined"
                            label="Previous step"
                            disabled={!wiz.canPrev()}
                            onClick={() => {
                                setStepMsg(null);
                                wiz.prev();
                            }}
                        />
                        <Button
                            variant="tonal"
                            label="Next step"
                            disabled={!wiz.canNext()}
                            onClick={() => {
                                setStepMsg(null);
                                void wiz.next({ confirm: true }).then((res) => {
                                    if (!res.ok) {
                                        setStepMsg(
                                            `Step blocked (${res.reason ?? "invalid"}). Complete required fields to advance.`,
                                        );
                                    }
                                });
                            }}
                        />
                    </div>
                    <Show when={stepMsg()}>
                        {(msg) => (
                            <Text as="p" textStyle="bodySmall">
                                {msg()}
                            </Text>
                        )}
                    </Show>
                    <Separator />
                </>
            )}
        </Show>
    );
}

function PreviewInner(props: {
    readonly engine: PlaygroundEngine;
    readonly targetId: string;
}): SolidElement {
    const form = useForm();
    const [submitStatus, setSubmitStatus] = createSignal<string | null>(null);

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
                    <Button
                        variant="text"
                        label="Undo"
                        disabled={form().submitting}
                        onClick={() => props.engine.history.undo()}
                    />
                    <Button
                        variant="text"
                        label="Redo"
                        disabled={form().submitting}
                        onClick={() => props.engine.history.redo()}
                    />
                </div>
            </div>

            <Card.Root variant="outlined">
                <form
                    class={formCardStyles}
                    novalidate
                    onSubmit={(e) => void handleSubmit(e)}
                >
                    <WizardControls />

                    <FormRenderer renderers={playgroundRenderers} />

                    <Separator />

                    <div class={actionsRowStyles}>
                        <div class={buttonGroupStyles}>
                            <Button
                                type="submit"
                                variant="filled"
                                label={
                                    form().submitting ? "Submitting…" : "Submit"
                                }
                                disabled={form().submitting}
                            />
                            <Button
                                type="button"
                                variant="outlined"
                                label="Reset"
                                disabled={form().submitting}
                                onClick={() => {
                                    setSubmitStatus(null);
                                    props.engine.reset();
                                }}
                            />
                        </div>
                    </div>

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
        </div>
    );
}

export interface PreviewPaneProps {
    readonly engine: PlaygroundEngine | null;
    readonly targetId: string;
}

export function PreviewPane(props: PreviewPaneProps): SolidElement {
    return (
        <Show
            when={props.engine}
            fallback={
                <Card.Root variant="outlined">
                    <div class={formCardStyles}>
                        <Text as="p" textStyle="bodyMedium">
                            Enter a valid FormGraph 1.0 schema in the editor to
                            preview the live form.
                        </Text>
                    </div>
                </Card.Root>
            }
        >
            {(engine) => (
                <FormProvider engine={engine()}>
                    <PreviewInner engine={engine()} targetId={props.targetId} />
                </FormProvider>
            )}
        </Show>
    );
}
