import { css } from "$css";
import type { FormEngine } from "@formgraph/engine";
import type { DataPath } from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Text } from "@pureform/solid-web/text";
import { CircleAlert } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

const summaryCardStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    padding: "0.85rem 1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "error",
    backgroundColor: "errorContainer",
    color: "onErrorContainer",
});

const summaryHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.45rem",
});

const summaryListStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    margin: "0",
    paddingInlineStart: "1.25rem",
});

const summaryLinkStyles = css({
    color: "inherit",
    textDecoration: "underline",
    textUnderlineOffset: "2px",
    textStyle: "bodySmall",
    cursor: "pointer",
    _hover: {
        opacity: 0.85,
    },
});

const summaryLabelStyles = css({
    fontWeight: "600",
});

const toggleMoreBtnStyles = css({
    alignSelf: "flex-start",
    padding: "0",
    border: "none",
    background: "transparent",
    color: "inherit",
    textStyle: "labelMedium",
    textDecoration: "underline",
    textUnderlineOffset: "2px",
    cursor: "pointer",
    _hover: {
        opacity: 0.85,
    },
});

const DEFAULT_VISIBLE_ERRORS = 5;

interface FormErrorEntry {
    readonly key: string;
    readonly path: DataPath;
    readonly inputId: string;
    readonly fieldLabel: string;
    readonly message: string;
}

const FOCUSABLE_SELECTOR =
    'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), [data-part="trigger"]:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function resolveFocusableElement(el: HTMLElement): HTMLElement {
    const isDirectControl =
        (el instanceof HTMLInputElement && el.type !== "hidden") ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLButtonElement;
    if (isDirectControl && el.getClientRects().length > 0) {
        return el;
    }
    const root = el.closest<HTMLElement>("[data-part='root']") ?? el;
    const candidates = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    for (const candidate of candidates) {
        if (candidate.getClientRects().length > 0) {
            return candidate;
        }
    }
    return root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? el;
}

const ARRAY_INDEX_RE = /\[(\d+)\]/g;

function formatFieldLabel(engine: FormEngine, path: DataPath): string {
    const node = engine.resolveNode(path);
    const rawNodeLabel = node
        ? (node.node as { readonly label?: unknown }).label
        : undefined;
    const rawLabel =
        node?.kind === "field"
            ? engine.field(path).get().label
            : typeof rawNodeLabel === "string"
              ? rawNodeLabel
              : "";
    const base = rawLabel.trim() || String(path);
    const matches = [...String(path).matchAll(ARRAY_INDEX_RE)];
    if (matches.length === 0) return base;
    const rowSuffix = matches.map((m) => `Row ${Number(m[1]) + 1}`).join(" · ");
    return `${base} (${rowSuffix})`;
}

export interface FormErrorSummaryProps {
    readonly engine: FormEngine;
}

export function FormErrorSummary(props: FormErrorSummaryProps): SolidElement {
    const [tick, setTick] = createSignal(0);
    const [expanded, setExpanded] = createSignal(false);

    createEffect(
        () => props.engine,
        (eng) => {
            setExpanded(false);
            setTick((t) => t + 1);
            const bump = () => setTick((t) => t + 1);
            const unsubForm = eng.subscribeForm(bump);
            const unsubScope = eng.scope("/").subscribe(bump);
            return () => {
                unsubForm();
                unsubScope();
            };
        },
    );

    const visibleErrors = createMemo<readonly FormErrorEntry[]>(() => {
        tick();
        const eng = props.engine;
        const formState = eng.getFormState();
        const showAll = formState.submitted || formState.submitCount > 0;
        const all = eng.summary();
        const entries: FormErrorEntry[] = [];
        const seen = new Set<string>();

        for (const notice of all) {
            if (notice.severity !== "error") continue;
            const node = eng.resolveNode(notice.path);
            let inputId = "";
            if (node?.kind === "field") {
                const ctrl = eng.field(notice.path);
                const fieldState = ctrl.get();
                if (!showAll && fieldState.feedback.length === 0) {
                    continue;
                }
                inputId = ctrl.ids.input;
            } else if (node?.kind === "array") {
                const arrayState = eng.array(notice.path).get();
                if (!showAll && arrayState.feedback.length === 0) {
                    continue;
                }
            } else if (!showAll) {
                continue;
            }

            const dedupKey = `${notice.path}::${notice.message}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            entries.push({
                key: dedupKey,
                path: notice.path,
                inputId,
                fieldLabel: formatFieldLabel(eng, notice.path),
                message: notice.message,
            });
        }

        return entries;
    });

    const displayedErrors = createMemo(() => {
        const all = visibleErrors();
        if (expanded() || all.length <= DEFAULT_VISIBLE_ERRORS) return all;
        return all.slice(0, DEFAULT_VISIBLE_ERRORS);
    });

    const hiddenCount = createMemo(() =>
        Math.max(0, visibleErrors().length - DEFAULT_VISIBLE_ERRORS),
    );

    const focusField = async (entry: FormErrorEntry) => {
        if (typeof document === "undefined") return;
        const existing = entry.inputId
            ? document.getElementById(entry.inputId)
            : null;
        if (existing && existing.getClientRects().length > 0) {
            const scrollTarget =
                existing.closest<HTMLElement>("[data-part='root']") ?? existing;
            const focusTarget = resolveFocusableElement(existing);
            scrollTarget.scrollIntoView({
                behavior: "smooth",
                block: "center",
                inline: "nearest",
            });
            focusTarget.focus({ preventScroll: true });
            return;
        }

        const eng = props.engine;
        const node = eng.resolveNode(entry.path);
        if (node?.kind === "field") {
            await eng.field(entry.path).focus();
        }
        if (typeof requestAnimationFrame === "undefined") return;
        await new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => resolve());
            });
        });
        const byId = entry.inputId
            ? document.getElementById(entry.inputId)
            : null;
        const target =
            byId ??
            (document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null);
        if (!target) return;
        const scrollTarget =
            target.closest<HTMLElement>("[data-part='root']") ?? target;
        const focusTarget = resolveFocusableElement(target);
        scrollTarget.scrollIntoView({
            behavior: "smooth",
            block: "center",
            inline: "nearest",
        });
        focusTarget.focus({ preventScroll: true });
    };

    return (
        <Show when={visibleErrors().length > 0}>
            <div
                class={summaryCardStyles}
                role="alert"
                aria-labelledby="fg-error-summary-heading"
            >
                <div class={summaryHeaderStyles}>
                    <LucideIcon icon={CircleAlert} size={17} />
                    <Text
                        as="h2"
                        id="fg-error-summary-heading"
                        textStyle="titleSmall"
                    >
                        {visibleErrors().length === 1
                            ? "1 error needs attention"
                            : `${visibleErrors().length} errors need attention`}
                    </Text>
                </div>
                <ul class={summaryListStyles}>
                    <For each={displayedErrors()}>
                        {(entry) => (
                            <li>
                                <a
                                    href={
                                        entry.inputId
                                            ? `#${entry.inputId}`
                                            : "#"
                                    }
                                    class={summaryLinkStyles}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        void focusField(entry);
                                    }}
                                >
                                    <span class={summaryLabelStyles}>
                                        {entry.fieldLabel}:
                                    </span>{" "}
                                    {entry.message}
                                </a>
                            </li>
                        )}
                    </For>
                </ul>
                <Show when={hiddenCount() > 0}>
                    <button
                        type="button"
                        class={toggleMoreBtnStyles}
                        onClick={() => setExpanded((prev) => !prev)}
                    >
                        {expanded()
                            ? "Show fewer"
                            : `Show ${hiddenCount()} more`}
                    </button>
                </Show>
            </div>
        </Show>
    );
}
