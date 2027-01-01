import { css } from "$css";
import { createSolidWebFormEngine } from "@formgraph/solid-web";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Text } from "@pureform/solid-web/text";
import { createFileRoute, Link } from "@tanstack/solid-router";
import { PencilRuler } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    Match,
    onCleanup,
    Show,
    Switch,
    type Element as SolidElement,
} from "solid-js";

import { SiteAppBar } from "../components/SiteAppBar";
import {
    InteractiveFormView,
    type InteractiveFormEngine,
} from "../playground/components/InteractiveFormView";
import {
    buildPlaygroundRegistry,
    type SubmissionRecord,
} from "../playground/dataSources";
import {
    buildShareUrl,
    clearShareQueryParam,
    decodeShareState,
    readShareQueryParam,
    type RestoredShareState,
} from "../playground/shareState";
import { extractSubmitTargetId } from "../playground/validateSchema";

const pageShellStyles = css({
    display: "flex",
    flexDirection: "column",
    minHeight: "100dvh",
    backgroundColor: "surface",
});

const mainStyles = css({
    flex: "1 1 0",
    width: "100%",
    maxWidth: "56rem",
    marginInline: "auto",
    paddingBlock: { base: "1.25rem", md: "2rem" },
    paddingInline: { base: "1rem", md: "1.5rem" },
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
});

const headerStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
});

const descriptionStyles = css({
    color: "onSurfaceVariant",
});

const emptyCardStyles = css({
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "0.75rem",
    padding: "1.25rem",
});

const linkWrapStyles = css({
    display: "inline-flex",
    textDecoration: "none",
});

export const Route = createFileRoute("/form")({
    head: () => ({
        meta: [{ title: "Interactive Form — FormGraph" }],
    }),
    component: InteractiveFormPage,
});

type LoadState =
    | { readonly kind: "idle" }
    | { readonly kind: "loading" }
    | {
          readonly kind: "ready";
          readonly data: RestoredShareState;
          readonly encoded: string;
      }
    | { readonly kind: "error"; readonly message: string };

function InteractiveFormPage(): SolidElement {
    const [loadState, setLoadState] = createSignal<LoadState>({ kind: "idle" });
    const [lastSubmission, setLastSubmission] =
        createSignal<SubmissionRecord | null>(null);

    createEffect(
        () => undefined,
        () => {
            const encoded = readShareQueryParam();
            if (!encoded) return;
            let cancelled = false;
            setLoadState({ kind: "loading" });
            void decodeShareState(encoded)
                .then((restored) => {
                    if (cancelled) return;
                    clearShareQueryParam();
                    setLoadState({ kind: "ready", data: restored, encoded });
                })
                .catch((err) => {
                    if (cancelled) return;
                    clearShareQueryParam();
                    setLoadState({
                        kind: "error",
                        message:
                            err instanceof Error
                                ? err.message
                                : "Unable to decode shared form link.",
                    });
                });
            return () => {
                cancelled = true;
            };
        },
    );

    let prevEngine: InteractiveFormEngine | null = null;
    const engineResult = createMemo<{
        readonly engine: InteractiveFormEngine | null;
        readonly error: string | null;
    }>(() => {
        const state = loadState();
        if (state.kind !== "ready") {
            prevEngine?.dispose();
            prevEngine = null;
            return { engine: null, error: null };
        }
        const { schema, providers, validationSources, submitConfig } =
            state.data;
        const targetId = extractSubmitTargetId(schema) ?? "playground-submit";
        const registry = buildPlaygroundRegistry({
            providers,
            validationSources,
            getSubmitConfig: () => submitConfig,
            onSubmission: (record) => {
                setLastSubmission(record);
            },
            submitTargetIds: [targetId],
        });
        try {
            const next = createSolidWebFormEngine({
                schema,
                registry,
            }) as unknown as InteractiveFormEngine;
            prevEngine?.dispose();
            prevEngine = next;
            return { engine: next, error: null };
        } catch (err) {
            prevEngine?.dispose();
            prevEngine = null;
            return {
                engine: null,
                error:
                    err instanceof Error
                        ? err.message
                        : "Failed to initialize form engine from shared schema.",
            };
        }
    });

    onCleanup(() => {
        prevEngine?.dispose();
        prevEngine = null;
    });

    const formTitle = createMemo(() => {
        const state = loadState();
        if (state.kind !== "ready") return undefined;
        const raw = state.data.schema.title;
        return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
    });

    const editInBuilderHref = createMemo(() => {
        const state = loadState();
        if (state.kind !== "ready") return "/builder";
        return buildShareUrl("builder", state.encoded);
    });

    return (
        <div class={pageShellStyles}>
            <SiteAppBar showNav />
            <main class={mainStyles}>
                <Switch>
                    <Match when={loadState().kind === "loading"}>
                        <Card.Root variant="outlined">
                            <div class={emptyCardStyles}>
                                <Text as="p" textStyle="bodyMedium">
                                    Loading shared form…
                                </Text>
                            </div>
                        </Card.Root>
                    </Match>

                    <Match when={loadState().kind === "error"}>
                        <Card.Root variant="outlined">
                            <div class={emptyCardStyles}>
                                <Text as="h1" textStyle="titleMedium">
                                    Could not load shared form
                                </Text>
                                <Text
                                    as="p"
                                    textStyle="bodyMedium"
                                    class={descriptionStyles}
                                >
                                    {
                                        (
                                            loadState() as {
                                                readonly message: string;
                                            }
                                        ).message
                                    }
                                </Text>
                                <Link to="/builder" class={linkWrapStyles}>
                                    <Button
                                        variant="filled"
                                        label="Open Form Builder"
                                    />
                                </Link>
                            </div>
                        </Card.Root>
                    </Match>

                    <Match when={loadState().kind === "ready"}>
                        <header class={headerStyles}>
                            <Show when={formTitle()} fallback={<span />}>
                                {(title) => (
                                    <Text as="h1" textStyle="headlineSmall">
                                        {title()}
                                    </Text>
                                )}
                            </Show>
                            <a
                                href={editInBuilderHref()}
                                class={linkWrapStyles}
                            >
                                <Button
                                    type="button"
                                    variant="outlined"
                                    size="small"
                                    icon={
                                        <LucideIcon
                                            icon={PencilRuler}
                                            size={15}
                                        />
                                    }
                                    label="Edit in Form Builder"
                                />
                            </a>
                        </header>

                        <Show
                            when={engineResult().engine}
                            fallback={
                                <Card.Root variant="outlined">
                                    <div class={emptyCardStyles}>
                                        <Text as="h2" textStyle="titleMedium">
                                            Invalid shared schema
                                        </Text>
                                        <Text
                                            as="p"
                                            textStyle="bodyMedium"
                                            class={descriptionStyles}
                                        >
                                            {engineResult().error ??
                                                "The shared schema could not be compiled."}
                                        </Text>
                                        <a
                                            href={editInBuilderHref()}
                                            class={linkWrapStyles}
                                        >
                                            <Button
                                                variant="filled"
                                                label="Edit in Form Builder"
                                            />
                                        </a>
                                    </div>
                                </Card.Root>
                            }
                        >
                            {(engine) => (
                                <InteractiveFormView
                                    engine={engine()}
                                    lastSubmission={lastSubmission()}
                                />
                            )}
                        </Show>
                    </Match>

                    <Match when={loadState().kind === "idle"}>
                        <Card.Root variant="outlined">
                            <div class={emptyCardStyles}>
                                <Text as="h1" textStyle="titleMedium">
                                    No shared form loaded
                                </Text>
                                <Text
                                    as="p"
                                    textStyle="bodyMedium"
                                    class={descriptionStyles}
                                >
                                    Open a link created with the Form Builder’s
                                    Share dialog (for example{" "}
                                    <code>/form?s=…</code>) to interact with a
                                    standalone form.
                                </Text>
                                <Link to="/builder" class={linkWrapStyles}>
                                    <Button
                                        variant="filled"
                                        label="Open Form Builder"
                                    />
                                </Link>
                            </div>
                        </Card.Root>
                    </Match>
                </Switch>
            </main>
        </div>
    );
}
