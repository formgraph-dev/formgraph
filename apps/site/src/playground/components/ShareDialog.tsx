import { css } from "$css";
import type { FormSchema } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Dialog } from "@pureform/solid-web/dialog";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Text } from "@pureform/solid-web/text";
import {
    AlertTriangle,
    Check,
    Copy,
    ExternalLink,
    PencilRuler,
    Play,
} from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    Show,
    type Element as SolidElement,
} from "solid-js";

import type {
    MockProviderConfig,
    MockSubmitConfig,
    MockValidationSourceConfig,
} from "../dataSources";
import {
    buildShareUrl,
    encodeShareState,
    type EncodedShareState,
} from "../shareState";
import { ActionTooltip } from "./ActionTooltip";

const bodyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    width: "100%",
    minWidth: "0",
    maxWidth: "100%",
    overflowX: "hidden",
});

const introStyles = css({
    color: "onSurfaceVariant",
});

const optionCardStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    minWidth: "0",
    maxWidth: "100%",
    padding: "0.85rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
});

const optionHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.45rem",
});

const optionDescStyles = css({
    color: "onSurfaceVariant",
});

const urlRowStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.35rem",
    minWidth: "0",
});

const urlInputStyles = css({
    flex: "1 1 0",
    minWidth: "0",
    height: "2.1rem",
    paddingInline: "0.6rem",
    borderRadius: "small",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    color: "onSurface",
    fontFamily: "monospace",
    fontSize: "0.75rem",
    outline: "none",
    _focus: {
        borderColor: "primary",
    },
});

const metaRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    color: "onSurfaceVariant",
});

const warningBannerStyles = css({
    display: "flex",
    alignItems: "flex-start",
    gap: "0.5rem",
    padding: "0.65rem 0.75rem",
    borderRadius: "small",
    backgroundColor: "warningContainer",
    color: "onWarningContainer",
});

const errorTextStyles = css({
    color: "error",
});

const openLinkStyles = css({
    display: "inline-flex",
    textDecoration: "none",
});

export interface ShareDialogProps {
    readonly open: boolean;
    readonly schema: FormSchema;
    readonly providers: readonly MockProviderConfig[];
    readonly validationSources: readonly MockValidationSourceConfig[];
    readonly submitConfig: MockSubmitConfig;
    readonly onClose: () => void;
}

const LONG_URL_WARNING_THRESHOLD = 4000;

export function ShareDialog(props: ShareDialogProps): SolidElement {
    const [result, setResult] = createSignal<EncodedShareState | null>(null);
    const [encodeError, setEncodeError] = createSignal<string | null>(null);
    const [copiedTarget, setCopiedTarget] = createSignal<
        "builder" | "form" | null
    >(null);
    let copiedTimer: ReturnType<typeof setTimeout> | undefined;

    onCleanup(() => {
        if (copiedTimer !== undefined) {
            clearTimeout(copiedTimer);
        }
    });

    createEffect(
        () => ({
            open: props.open,
            schema: props.schema,
            providers: props.providers,
            validationSources: props.validationSources,
            submitConfig: props.submitConfig,
        }),
        ({ open, schema, providers, validationSources, submitConfig }) => {
            if (!open) {
                setCopiedTarget(null);
                return;
            }
            let cancelled = false;
            setEncodeError(null);
            void encodeShareState({
                schema,
                providers,
                validationSources,
                submitConfig,
            })
                .then((encoded) => {
                    if (!cancelled) setResult(encoded);
                })
                .catch((err) => {
                    if (!cancelled) {
                        setResult(null);
                        setEncodeError(
                            err instanceof Error
                                ? err.message
                                : "Failed to encode shareable link.",
                        );
                    }
                });
            return () => {
                cancelled = true;
            };
        },
    );

    const baseUrl = () => {
        const configured = import.meta.env.VITE_SITE_URL?.trim();
        if (configured) return configured;
        return typeof window !== "undefined" ? window.location.origin : "";
    };

    const builderUrl = createMemo(() => {
        const res = result();
        return res ? buildShareUrl("builder", res.encoded, baseUrl()) : "";
    });

    const formUrl = createMemo(() => {
        const res = result();
        return res ? buildShareUrl("form", res.encoded, baseUrl()) : "";
    });

    const savingsPercent = createMemo(() => {
        const res = result();
        if (!res || res.rawJsonLength === 0) return 0;
        return Math.round(
            ((res.rawJsonLength - res.encodedLength) / res.rawJsonLength) * 100,
        );
    });

    const copyUrl = async (target: "builder" | "form", url: string) => {
        if (!url) return;
        try {
            await navigator.clipboard.writeText(url);
            setCopiedTarget(target);
            if (copiedTimer !== undefined) clearTimeout(copiedTimer);
            copiedTimer = setTimeout(() => {
                setCopiedTarget(null);
                copiedTimer = undefined;
            }, 2000);
        } catch {
            // Fallback: user can still copy directly from the readonly input.
        }
    };

    return (
        <Dialog
            open={props.open}
            onOpenChange={(d) => {
                if (!d.open) props.onClose();
            }}
            headline="Share form"
            body={
                <div class={bodyStyles}>
                    <Text as="p" textStyle="bodySmall" class={introStyles}>
                        Links encode the current schema, options providers,
                        async validators, and submit configuration directly in
                        the URL. Builder links clear the <code>s</code> query
                        parameter after loading; Interactive Form links keep it
                        so the page stays reloadable.
                    </Text>

                    <Show when={encodeError()}>
                        {(err) => (
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={errorTextStyles}
                            >
                                {err()}
                            </Text>
                        )}
                    </Show>

                    <Show when={result()}>
                        {(res) => (
                            <>
                                <div class={optionCardStyles}>
                                    <div class={optionHeaderStyles}>
                                        <LucideIcon
                                            icon={PencilRuler}
                                            size={16}
                                        />
                                        <Text as="h3" textStyle="titleSmall">
                                            Form Builder link
                                        </Text>
                                    </div>
                                    <Text
                                        as="p"
                                        textStyle="bodySmall"
                                        class={optionDescStyles}
                                    >
                                        Opens this schema and its data sources
                                        in the Form Builder for editing.
                                    </Text>
                                    <div class={urlRowStyles}>
                                        <input
                                            type="text"
                                            readonly
                                            aria-label="Form Builder share URL"
                                            class={urlInputStyles}
                                            value={builderUrl()}
                                            onFocus={(e) =>
                                                e.currentTarget.select()
                                            }
                                        />
                                        <ActionTooltip
                                            text={
                                                copiedTarget() === "builder"
                                                    ? "Copied!"
                                                    : "Copy Builder link"
                                            }
                                        >
                                            <IconButton
                                                type="button"
                                                size="xsmall"
                                                variant="tonal"
                                                aria-label={
                                                    copiedTarget() === "builder"
                                                        ? "Copied Form Builder link"
                                                        : "Copy Form Builder link"
                                                }
                                                icon={
                                                    <LucideIcon
                                                        icon={
                                                            copiedTarget() ===
                                                            "builder"
                                                                ? Check
                                                                : Copy
                                                        }
                                                        size={15}
                                                    />
                                                }
                                                onClick={() =>
                                                    void copyUrl(
                                                        "builder",
                                                        builderUrl(),
                                                    )
                                                }
                                            />
                                        </ActionTooltip>
                                        <ActionTooltip text="Open Builder link in new tab">
                                            <a
                                                href={builderUrl()}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                class={openLinkStyles}
                                            >
                                                <IconButton
                                                    type="button"
                                                    size="xsmall"
                                                    variant="standard"
                                                    aria-label="Open Form Builder link in new tab"
                                                    icon={
                                                        <LucideIcon
                                                            icon={ExternalLink}
                                                            size={15}
                                                        />
                                                    }
                                                />
                                            </a>
                                        </ActionTooltip>
                                    </div>
                                </div>

                                <div class={optionCardStyles}>
                                    <div class={optionHeaderStyles}>
                                        <LucideIcon icon={Play} size={16} />
                                        <Text as="h3" textStyle="titleSmall">
                                            Interactive Form link
                                        </Text>
                                    </div>
                                    <Text
                                        as="p"
                                        textStyle="bodySmall"
                                        class={optionDescStyles}
                                    >
                                        Opens only the standalone interactive
                                        form with no builder chrome or edit-mode
                                        overhead.
                                    </Text>
                                    <div class={urlRowStyles}>
                                        <input
                                            type="text"
                                            readonly
                                            aria-label="Interactive Form share URL"
                                            class={urlInputStyles}
                                            value={formUrl()}
                                            onFocus={(e) =>
                                                e.currentTarget.select()
                                            }
                                        />
                                        <ActionTooltip
                                            text={
                                                copiedTarget() === "form"
                                                    ? "Copied!"
                                                    : "Copy Interactive Form link"
                                            }
                                        >
                                            <IconButton
                                                type="button"
                                                size="xsmall"
                                                variant="filled"
                                                aria-label={
                                                    copiedTarget() === "form"
                                                        ? "Copied Interactive Form link"
                                                        : "Copy Interactive Form link"
                                                }
                                                icon={
                                                    <LucideIcon
                                                        icon={
                                                            copiedTarget() ===
                                                            "form"
                                                                ? Check
                                                                : Copy
                                                        }
                                                        size={15}
                                                    />
                                                }
                                                onClick={() =>
                                                    void copyUrl(
                                                        "form",
                                                        formUrl(),
                                                    )
                                                }
                                            />
                                        </ActionTooltip>
                                        <ActionTooltip text="Open Interactive Form link in new tab">
                                            <a
                                                href={formUrl()}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                class={openLinkStyles}
                                            >
                                                <IconButton
                                                    type="button"
                                                    size="xsmall"
                                                    variant="standard"
                                                    aria-label="Open Interactive Form link in new tab"
                                                    icon={
                                                        <LucideIcon
                                                            icon={ExternalLink}
                                                            size={15}
                                                        />
                                                    }
                                                />
                                            </a>
                                        </ActionTooltip>
                                    </div>
                                </div>

                                <div class={metaRowStyles}>
                                    <Text as="span" textStyle="labelSmall">
                                        Payload: {res().encodedLength} chars (
                                        {res().codec} + base64url
                                        {savingsPercent() > 0
                                            ? `, ${savingsPercent()}% smaller than JSON`
                                            : ""}
                                        )
                                    </Text>
                                </div>

                                <Show
                                    when={
                                        builderUrl().length >
                                        LONG_URL_WARNING_THRESHOLD
                                    }
                                >
                                    <div class={warningBannerStyles}>
                                        <LucideIcon
                                            icon={AlertTriangle}
                                            size={16}
                                        />
                                        <Text as="p" textStyle="bodySmall">
                                            This link is {builderUrl().length}{" "}
                                            characters long. Some messaging apps
                                            may truncate very long URLs.
                                        </Text>
                                    </div>
                                </Show>
                            </>
                        )}
                    </Show>
                </div>
            }
            actions={
                <Button
                    type="button"
                    variant="text"
                    label="Close"
                    onClick={() => props.onClose()}
                />
            }
        />
    );
}
