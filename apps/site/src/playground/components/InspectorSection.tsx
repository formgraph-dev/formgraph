import { css, cva } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Chip } from "@pureform/solid-web/chip";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Slider } from "@pureform/solid-web/slider";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
    ChevronDown,
    ChevronUp,
    Eye,
    type IconNode,
    LayoutGrid,
    Minus,
    Plus,
    RotateCcw,
    X,
} from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import type { BuilderLayoutDraft } from "../builderModel";
import { ActionTooltip } from "./ActionTooltip";

const sectionRootStyles = css({
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
});

const sectionHeaderRowStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.25rem",
    paddingInlineEnd: "0.25rem",
});

const sectionTriggerStyles = css({
    flex: "1 1 auto",
    minWidth: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    padding: "0.5rem 0.75rem",
    background: "transparent",
    border: "none",
    cursor: "pointer",
    color: "onSurface",
    textAlign: "start",
    borderRadius: "medium",
    _hover: {
        backgroundColor: "surfaceContainerLow",
    },
});

const sectionTriggerLeftStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.45rem",
    minWidth: "0",
    flexWrap: "wrap",
});

const sectionIconStyles = css({
    display: "inline-flex",
    color: "onSurfaceVariant",
    flexShrink: 0,
});

const summaryPillStyles = css({
    display: "inline-flex",
    alignItems: "center",
    padding: "0.08rem 0.45rem",
    borderRadius: "full",
    backgroundColor: "secondaryContainer",
    color: "onSecondaryContainer",
    textStyle: "labelSmall",
});

const disclosureStyles = cva({
    base: {
        transition:
            "height 220ms cubic-bezier(0.2, 0, 0, 1), opacity 180ms cubic-bezier(0.2, 0, 0, 1), overflow 220ms allow-discrete",
        "@media (prefers-reduced-motion: reduce)": {
            transitionDuration: "0ms",
        },
    },
    variants: {
        open: {
            true: {
                height: "auto",
                opacity: 1,
                overflow: "visible",
            },
            false: {
                height: "0",
                opacity: 0,
                overflow: "hidden",
            },
        },
    },
});

const disclosureBodyStyles = css({
    padding: "0.25rem 0.75rem 0.75rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.65rem",
});

const chipRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.35rem",
});

const rowBetweenStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const visualGridBarStyles = css({
    display: "grid",
    gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
    gap: "0.2rem",
    padding: "0.3rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerLow",
});

const gridCellStyles = cva({
    base: {
        height: "0.6rem",
        borderRadius: "2px",
        transition: "background-color 140ms ease",
    },
    variants: {
        filled: {
            true: {
                backgroundColor: "primary",
            },
            false: {
                backgroundColor: "surfaceContainerHighest",
            },
        },
    },
});

const orderControlStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.25rem",
});

const gridTwoStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 1fr" },
    gap: "0.6rem",
});

const mutedLabelStyles = css({
    color: "onSurfaceVariant",
});

const DEFAULT_COLLAPSE_MS = 240;

function prefersReducedMotion(): boolean {
    return (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
}

export interface CollapsibleProps {
    readonly open: boolean;
    readonly durationMs?: number;
    readonly children: SolidElement;
}

export function Collapsible(props: CollapsibleProps): SolidElement {
    const [mounted, setMounted] = createSignal(props.open);
    const [visible, setVisible] = createSignal(props.open);

    createEffect(
        () => props.open,
        (isOpen) => {
            if (isOpen) {
                setMounted(true);
                if (prefersReducedMotion()) {
                    setVisible(true);
                    return;
                }
                let innerRaf = 0;
                const outerRaf = requestAnimationFrame(() => {
                    innerRaf = requestAnimationFrame(() => {
                        setVisible(true);
                    });
                });
                return () => {
                    cancelAnimationFrame(outerRaf);
                    if (innerRaf) cancelAnimationFrame(innerRaf);
                };
            }

            setVisible(false);
            if (!mounted()) return;
            const delay = prefersReducedMotion()
                ? 0
                : (props.durationMs ?? DEFAULT_COLLAPSE_MS) + 40;
            const timer = setTimeout(() => {
                setMounted(false);
            }, delay);
            return () => {
                clearTimeout(timer);
            };
        },
    );

    return (
        <div
            class={disclosureStyles({ open: visible() })}
            inert={!visible() || undefined}
            aria-hidden={!visible() ? "true" : undefined}
        >
            <Show when={mounted()}>{(_isMounted) => props.children}</Show>
        </div>
    );
}

export interface InspectorSectionProps {
    readonly title: string;
    readonly icon?: IconNode;
    readonly summary?: string;
    readonly defaultOpen?: boolean;
    readonly onReset?: () => void;
    readonly resetLabel?: string;
    readonly children: SolidElement;
}

export function InspectorSection(props: InspectorSectionProps): SolidElement {
    const [open, setOpen] = createSignal(props.defaultOpen ?? false);

    return (
        <div class={sectionRootStyles}>
            <div class={sectionHeaderRowStyles}>
                <button
                    type="button"
                    class={sectionTriggerStyles}
                    aria-expanded={open() ? "true" : "false"}
                    onClick={() => setOpen((v) => !v)}
                >
                    <span class={sectionTriggerLeftStyles}>
                        <Show when={props.icon}>
                            {(ic) => (
                                <span class={sectionIconStyles}>
                                    <LucideIcon icon={ic()} size={14} />
                                </span>
                            )}
                        </Show>
                        <Text as="span" textStyle="labelMedium">
                            {props.title}
                        </Text>
                        <Show when={props.summary}>
                            {(sum) => (
                                <span class={summaryPillStyles}>{sum()}</span>
                            )}
                        </Show>
                    </span>
                    <span class={sectionIconStyles}>
                        <LucideIcon
                            icon={open() ? ChevronUp : ChevronDown}
                            size={15}
                        />
                    </span>
                </button>
                <Show when={Boolean(props.onReset && props.summary)}>
                    {(_canReset) => (
                        <ActionTooltip
                            text={props.resetLabel ?? `Reset ${props.title.toLowerCase()}`}
                        >
                            <IconButton
                                type="button"
                                size="xsmall"
                                color="error"
                                aria-label={
                                    props.resetLabel ??
                                    `Reset ${props.title.toLowerCase()}`
                                }
                                icon={<LucideIcon icon={RotateCcw} size={14} />}
                                onClick={() => props.onReset?.()}
                            />
                        </ActionTooltip>
                    )}
                </Show>
            </div>
            <Collapsible open={open()}>
                <div class={disclosureBodyStyles}>{props.children}</div>
            </Collapsible>
        </div>
    );
}

type BreakpointKey = "xs" | "sm" | "md" | "lg" | "xl";

const BREAKPOINTS: readonly {
    readonly key: BreakpointKey;
    readonly field: keyof BuilderLayoutDraft;
}[] = [
    { key: "xs", field: "spanXs" },
    { key: "sm", field: "spanSm" },
    { key: "md", field: "spanMd" },
    { key: "lg", field: "spanLg" },
    { key: "xl", field: "spanXl" },
];

const SPAN_PRESETS: readonly { readonly value: number | undefined; readonly label: string }[] = [
    { value: undefined, label: "Auto" },
    { value: 12, label: "Full" },
    { value: 8, label: "⅔" },
    { value: 6, label: "½" },
    { value: 4, label: "⅓" },
    { value: 3, label: "¼" },
];

const TWELVE_CELLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export function LayoutSection(props: {
    readonly layout: BuilderLayoutDraft | undefined;
    readonly onChange: (next: BuilderLayoutDraft) => void;
    readonly columns?: number | undefined;
    readonly onChangeColumns?: (cols: number | undefined) => void;
}): SolidElement {
    const [activeBp, setActiveBp] = createSignal<BreakpointKey>("sm");
    const current = () => props.layout ?? {};

    const bpField = (bp: BreakpointKey): keyof BuilderLayoutDraft =>
        BREAKPOINTS.find((b) => b.key === bp)!.field;

    const currentSpan = createMemo<number | undefined>(
        () => current()[bpField(activeBp())],
    );

    const effectiveSpan = createMemo(() => currentSpan() ?? 12);

    const setSpan = (val: number | undefined) => {
        props.onChange({
            ...current(),
            [bpField(activeBp())]: val,
        });
    };

    const setOrder = (val: number | undefined) => {
        props.onChange({
            ...current(),
            order: val,
        });
    };

    const summary = createMemo(() => {
        const parts: string[] = [];
        if (props.columns !== undefined) parts.push(`${props.columns} cols`);
        for (const bp of BREAKPOINTS) {
            const v = current()[bp.field];
            if (typeof v === "number") parts.push(`${bp.key}:${v}/12`);
        }
        if (typeof current().order === "number") {
            parts.push(`#${current().order}`);
        }
        return parts.length > 0 ? parts.join(" · ") : undefined;
    });

    const resetLayout = () => {
        props.onChange({
            spanXs: undefined,
            spanSm: undefined,
            spanMd: undefined,
            spanLg: undefined,
            spanXl: undefined,
            order: undefined,
        });
        props.onChangeColumns?.(undefined);
    };

    return (
        <InspectorSection
            title="Layout"
            icon={LayoutGrid}
            summary={summary()}
            onReset={resetLayout}
            resetLabel="Reset layout"
        >
            <Show when={props.onChangeColumns}>
                {(onCols) => (
                    <div class={rowBetweenStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Child columns
                        </Text>
                        <div class={chipRowStyles}>
                            <For
                                each={[undefined, 1, 2, 3, 4] as const}
                                keyed={false}
                            >
                                {(col) => (
                                    <Chip
                                        type="button"
                                        density="-2"
                                        label={
                                            col() === undefined
                                                ? "Auto"
                                                : `${col()}`
                                        }
                                        selected={props.columns === col()}
                                        onSelectedChange={() => onCols()(col())}
                                    />
                                )}
                            </For>
                        </div>
                    </div>
                )}
            </Show>

            <div class={rowBetweenStyles}>
                <Text
                    as="span"
                    textStyle="labelSmall"
                    class={mutedLabelStyles}
                >
                    Breakpoint
                </Text>
                <div class={chipRowStyles}>
                    <For each={BREAKPOINTS} keyed={(b) => b.key}>
                        {(bp) => {
                            const val = () => current()[bp().field];
                            return (
                                <Chip
                                    type="button"
                                    density="-2"
                                    label={
                                        val() !== undefined
                                            ? `${bp().key} · ${val()}`
                                            : bp().key
                                    }
                                    selected={activeBp() === bp().key}
                                    onSelectedChange={() =>
                                        setActiveBp(bp().key)
                                    }
                                />
                            );
                        }}
                    </For>
                </div>
            </div>

            <div class={rowBetweenStyles}>
                <Text
                    as="span"
                    textStyle="labelSmall"
                    class={mutedLabelStyles}
                >
                    Width ({activeBp()}:{" "}
                    {currentSpan() !== undefined
                        ? `${currentSpan()}/12`
                        : "auto"}
                    )
                </Text>
                <div class={chipRowStyles}>
                    <For each={SPAN_PRESETS} keyed={(p) => p.label}>
                        {(preset) => (
                            <Chip
                                type="button"
                                density="-2"
                                label={preset().label}
                                selected={currentSpan() === preset().value}
                                onSelectedChange={() =>
                                    setSpan(preset().value)
                                }
                            />
                        )}
                    </For>
                </div>
            </div>

            <div class={visualGridBarStyles} aria-hidden="true">
                <For each={TWELVE_CELLS} keyed={false}>
                    {(cell) => (
                        <div
                            class={gridCellStyles({
                                filled: cell() <= effectiveSpan(),
                            })}
                        />
                    )}
                </For>
            </div>

            <Slider
                aria-label={`Column span for ${activeBp()}`}
                min={1}
                max={12}
                step={1}
                value={effectiveSpan()}
                onValueChange={(ev) => {
                    const n = Array.isArray(ev.value)
                        ? ev.value[0]
                        : ev.value;
                    if (typeof n === "number" && Number.isFinite(n)) {
                        setSpan(Math.min(12, Math.max(1, Math.round(n))));
                    }
                }}
            />

            <div class={rowBetweenStyles}>
                <Text
                    as="span"
                    textStyle="labelSmall"
                    class={mutedLabelStyles}
                >
                    Order
                </Text>
                <div class={orderControlStyles}>
                    <IconButton
                        type="button"
                        size="xsmall"
                        aria-label="Decrease order"
                        icon={<LucideIcon icon={Minus} size={14} />}
                        onClick={() => setOrder((current().order ?? 0) - 1)}
                    />
                    <Text as="span" textStyle="labelMedium">
                        {current().order !== undefined
                            ? String(current().order)
                            : "Auto"}
                    </Text>
                    <IconButton
                        type="button"
                        size="xsmall"
                        aria-label="Increase order"
                        icon={<LucideIcon icon={Plus} size={14} />}
                        onClick={() => setOrder((current().order ?? 0) + 1)}
                    />
                    <Show when={current().order !== undefined}>
                        {(_hasOrder) => (
                            <IconButton
                                type="button"
                                size="xsmall"
                                aria-label="Reset order to auto"
                                icon={<LucideIcon icon={X} size={14} />}
                                onClick={() => setOrder(undefined)}
                            />
                        )}
                    </Show>
                </div>
            </div>
        </InspectorSection>
    );
}

export function VisibilitySection(props: {
    readonly path: string;
    readonly value: string;
    readonly onChange: (path: string, value: string) => void;
}): SolidElement {
    const summary = createMemo(() => {
        const p = props.path.trim();
        if (!p) return undefined;
        return props.value.trim() ? `${p} == ${props.value.trim()}` : p;
    });

    return (
        <InspectorSection
            title="Conditional visibility"
            icon={Eye}
            summary={summary()}
            onReset={() => props.onChange("", "")}
            resetLabel="Clear condition"
        >
            <div class={gridTwoStyles}>
                <TextField
                    variant="outlined"
                    label="When path"
                    placeholder="/needsShipping"
                    value={props.path}
                    onValueChange={(d) => props.onChange(d.value, props.value)}
                />
                <TextField
                    variant="outlined"
                    label="Equals"
                    placeholder="true"
                    value={props.value}
                    onValueChange={(d) => props.onChange(props.path, d.value)}
                />
            </div>
        </InspectorSection>
    );
}
