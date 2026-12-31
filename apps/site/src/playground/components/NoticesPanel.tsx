import { css, cva } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { Card } from "@pureform/solid-web/card";
import { Select } from "@pureform/solid-web/select";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
    AlertTriangle,
    ArrowUpRight,
    CheckCircle2,
    CircleAlert,
    Code2,
    Info,
} from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import type { NoticeSeverity, SchemaNotice } from "../notices";
import { arraysShallowEqual } from "./InspectorSection";

const panelStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.85rem",
});

const filtersStackStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.55rem",
});

const filtersTopRowStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const filtersControlsRowStyles = css({
    display: "grid",
    gridTemplateColumns: { base: "1fr", sm: "1fr 13rem" },
    gap: "0.55rem",
    alignItems: "center",
});

const listStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
});

const noticeCardInnerStyles = cva({
    base: {
        display: "flex",
        flexDirection: "column",
        gap: "0.3rem",
        padding: "0.6rem 0.75rem",
        borderInlineStartWidth: "3px",
        borderInlineStartStyle: "solid",
    },
    variants: {
        severity: {
            error: {
                borderInlineStartColor: "error",
            },
            warning: {
                borderInlineStartColor: "warning",
            },
            info: {
                borderInlineStartColor: "info",
            },
        },
    },
});

const noticeHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    flexWrap: "wrap",
});

const noticeMetaStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.45rem",
    flexWrap: "wrap",
    minWidth: "0",
});

const noticeActionsStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.25rem",
    flexShrink: 0,
});

const severityBadgeStyles = cva({
    base: {
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        paddingBlock: "0.1rem",
        paddingInline: "0.45rem",
        borderRadius: "full",
        textStyle: "labelSmall",
        fontWeight: "600",
    },
    variants: {
        severity: {
            error: {
                backgroundColor: "errorContainer",
                color: "onErrorContainer",
            },
            warning: {
                backgroundColor: "warningContainer",
                color: "onWarningContainer",
            },
            info: {
                backgroundColor: "infoContainer",
                color: "onInfoContainer",
            },
        },
    },
});

const codeBadgeStyles = css({
    textStyle: "code",
    fontSize: "0.78rem",
    fontWeight: "600",
    color: "onSurface",
});

const pathBadgeStyles = css({
    textStyle: "code",
    fontSize: "0.75rem",
    color: "onSurfaceVariant",
    paddingBlock: "0.05rem",
    paddingInline: "0.4rem",
    borderRadius: "small",
    backgroundColor: "surfaceContainerHigh",
});

const hintTextStyles = css({
    color: "onSurfaceVariant",
});

const emptyStateStyles = css({
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.5rem",
    padding: "1.75rem 1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
    textAlign: "center",
    color: "onSurfaceVariant",
});

const cleanIconStyles = css({
    color: "primary",
});

type SeverityFilter = "all" | NoticeSeverity;

const ALL_FIELDS_VALUE = "all";
const FORM_LEVEL_VALUE = "form";
const FIELD_VALUE_PREFIX = "field:";

function encodeFieldFilterValue(
    nodePathKey: string | null | undefined,
): string {
    return nodePathKey
        ? `${FIELD_VALUE_PREFIX}${nodePathKey}`
        : ALL_FIELDS_VALUE;
}

function decodeFieldFilterValue(value: string): string | null {
    return value.startsWith(FIELD_VALUE_PREFIX)
        ? value.slice(FIELD_VALUE_PREFIX.length)
        : null;
}

function severityIcon(severity: NoticeSeverity) {
    if (severity === "error") return CircleAlert;
    if (severity === "warning") return AlertTriangle;
    return Info;
}

function severityLabel(severity: NoticeSeverity): string {
    if (severity === "error") return "Error";
    if (severity === "warning") return "Warning";
    return "Info";
}

export interface NoticesPanelProps {
    readonly notices: readonly SchemaNotice[];
    readonly initialNodePathKey?: string | null;
    readonly onSelectNode?: (path: readonly string[]) => void;
    readonly onOpenJson?: () => void;
}

export function NoticesPanel(props: NoticesPanelProps): SolidElement {
    const [severityFilter, setSeverityFilter] =
        createSignal<SeverityFilter>("all");
    const [fieldFilter, setFieldFilter] = createSignal<string>(
        encodeFieldFilterValue(props.initialNodePathKey),
    );
    const [searchQuery, setSearchQuery] = createSignal("");

    createEffect(
        () => props.initialNodePathKey,
        (nextKey) => {
            setFieldFilter(encodeFieldFilterValue(nextKey));
        },
    );

    const counts = createMemo(() => {
        let error = 0;
        let warning = 0;
        let info = 0;
        for (const n of props.notices) {
            if (n.severity === "error") error += 1;
            else if (n.severity === "warning") warning += 1;
            else info += 1;
        }
        return { total: props.notices.length, error, warning, info };
    });

    const fieldFilterItems = createMemo(() => {
        const items: { readonly value: string; readonly label: string }[] = [
            { value: ALL_FIELDS_VALUE, label: "All fields" },
        ];
        const hasFormLevel = props.notices.some((n) => n.nodePathKey === null);
        if (hasFormLevel) {
            items.push({ value: FORM_LEVEL_VALUE, label: "Form / JSON" });
        }
        const seen = new Set<string>();
        for (const n of props.notices) {
            if (n.nodePathKey && !seen.has(n.nodePathKey)) {
                seen.add(n.nodePathKey);
                items.push({
                    value: encodeFieldFilterValue(n.nodePathKey),
                    label: n.nodePathKey.replace(/\//g, " / "),
                });
            }
        }
        const activeKey = decodeFieldFilterValue(fieldFilter());
        if (activeKey !== null && !seen.has(activeKey)) {
            items.push({
                value: encodeFieldFilterValue(activeKey),
                label: activeKey.replace(/\//g, " / "),
            });
        }
        return items;
    });

    const filteredNotices = createMemo(() => {
        const sev = severityFilter();
        const fld = fieldFilter();
        const targetNodeKey = decodeFieldFilterValue(fld);
        const q = searchQuery().trim().toLowerCase();

        return props.notices.filter((n) => {
            if (sev !== "all" && n.severity !== sev) return false;
            if (fld === FORM_LEVEL_VALUE && n.nodePathKey !== null) {
                return false;
            }
            if (targetNodeKey !== null && n.nodePathKey !== targetNodeKey) {
                return false;
            }
            if (q.length > 0) {
                const hay = [
                    n.code,
                    n.message,
                    n.hint ?? "",
                    n.pointer ?? "",
                    n.schemaPath ?? "",
                    n.nodePathKey ?? "",
                ]
                    .join(" ")
                    .toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    });

    const hasActiveFilters = createMemo(
        () =>
            severityFilter() !== "all" ||
            fieldFilter() !== ALL_FIELDS_VALUE ||
            searchQuery().trim().length > 0,
    );

    const resetFilters = () => {
        setSeverityFilter("all");
        setFieldFilter(ALL_FIELDS_VALUE);
        setSearchQuery("");
    };

    const severityFilterValue = createMemo(() => [severityFilter()], {
        equals: arraysShallowEqual,
    });

    return (
        <div class={panelStyles}>
            <div class={filtersStackStyles}>
                <div class={filtersTopRowStyles}>
                    <ButtonGroup.Root
                        connected
                        selectable="single"
                        size="xsmall"
                        variant="outlined"
                        color="secondary"
                        aria-label="Filter notices by severity"
                        value={severityFilterValue()}
                        onValueChange={(d) => {
                            const next = d.value[0];
                            if (next) {
                                setSeverityFilter(next as SeverityFilter);
                            }
                        }}
                    >
                        <ButtonGroup.Button
                            value="all"
                            position="first"
                            label={`All (${counts().total})`}
                        />
                        <ButtonGroup.Button
                            value="error"
                            position="middle"
                            label={`Errors (${counts().error})`}
                        />
                        <ButtonGroup.Button
                            value="warning"
                            position={counts().info > 0 ? "middle" : "last"}
                            label={`Warnings (${counts().warning})`}
                        />
                        <Show when={counts().info > 0}>
                            <ButtonGroup.Button
                                value="info"
                                position="last"
                                label={`Info (${counts().info})`}
                            />
                        </Show>
                    </ButtonGroup.Root>

                    <Show when={hasActiveFilters()}>
                        <Button
                            type="button"
                            variant="text"
                            size="small"
                            label="Clear filters"
                            onClick={resetFilters}
                        />
                    </Show>
                </div>

                <div class={filtersControlsRowStyles}>
                    <TextField
                        variant="outlined"
                        aria-label="Search notices"
                        placeholder="Search code, message, or path…"
                        value={searchQuery()}
                        onValueChange={(d) => setSearchQuery(d.value)}
                    />
                    <Select
                        variant="outlined"
                        aria-label="Filter notices by field"
                        value={fieldFilter()}
                        items={fieldFilterItems()}
                        onValueChange={(d) => {
                            if (d.value) setFieldFilter(d.value);
                        }}
                    />
                </div>
            </div>

            <Show
                when={filteredNotices().length > 0}
                fallback={
                    <div class={emptyStateStyles}>
                        <Show when={props.notices.length === 0}>
                            <span class={cleanIconStyles}>
                                <LucideIcon icon={CheckCircle2} size={24} />
                            </span>
                        </Show>
                        <Text as="p" textStyle="bodyMedium">
                            {props.notices.length === 0
                                ? "Schema is clean — no notices."
                                : "No notices match the current filters."}
                        </Text>
                        <Show
                            when={
                                props.notices.length > 0 && hasActiveFilters()
                            }
                        >
                            <Button
                                type="button"
                                variant="tonal"
                                size="small"
                                label="Clear filters"
                                onClick={resetFilters}
                            />
                        </Show>
                    </div>
                }
            >
                <div class={listStyles}>
                    <For each={filteredNotices()} keyed={(notice) => notice.id}>
                        {(notice) => (
                            <Card.Root variant="outlined" padded={false}>
                                <div
                                    class={noticeCardInnerStyles({
                                        severity: notice().severity,
                                    })}
                                >
                                    <div class={noticeHeaderStyles}>
                                        <div class={noticeMetaStyles}>
                                            <span
                                                class={severityBadgeStyles({
                                                    severity: notice().severity,
                                                })}
                                            >
                                                <LucideIcon
                                                    icon={severityIcon(
                                                        notice().severity,
                                                    )}
                                                    size={12}
                                                />
                                                <span>
                                                    {severityLabel(
                                                        notice().severity,
                                                    )}
                                                </span>
                                            </span>
                                            <span class={codeBadgeStyles}>
                                                {notice().code}
                                            </span>
                                            <Show
                                                when={
                                                    notice().nodePathKey ??
                                                    notice().pointer ??
                                                    notice().schemaPath
                                                }
                                            >
                                                {(loc) => (
                                                    <span
                                                        class={pathBadgeStyles}
                                                    >
                                                        {loc()}
                                                    </span>
                                                )}
                                            </Show>
                                        </div>
                                        <div class={noticeActionsStyles}>
                                            <Show
                                                when={
                                                    notice().nodePath &&
                                                    props.onSelectNode
                                                }
                                            >
                                                <Button
                                                    type="button"
                                                    variant="text"
                                                    size="small"
                                                    label="Inspect field"
                                                    icon={
                                                        <LucideIcon
                                                            icon={ArrowUpRight}
                                                            size={14}
                                                        />
                                                    }
                                                    onClick={() => {
                                                        const p =
                                                            notice().nodePath;
                                                        if (p) {
                                                            props.onSelectNode?.(
                                                                p,
                                                            );
                                                        }
                                                    }}
                                                />
                                            </Show>
                                            <Show
                                                when={
                                                    !notice().nodePath &&
                                                    props.onOpenJson
                                                }
                                            >
                                                <Button
                                                    type="button"
                                                    variant="text"
                                                    size="small"
                                                    label="Open JSON"
                                                    icon={
                                                        <LucideIcon
                                                            icon={Code2}
                                                            size={14}
                                                        />
                                                    }
                                                    onClick={() =>
                                                        props.onOpenJson?.()
                                                    }
                                                />
                                            </Show>
                                        </div>
                                    </div>
                                    <Text as="p" textStyle="bodySmall">
                                        {notice().message}
                                    </Text>
                                    <Show when={notice().hint}>
                                        {(hint) => (
                                            <Text
                                                as="p"
                                                textStyle="bodySmall"
                                                class={hintTextStyles}
                                            >
                                                Hint: {hint()}
                                            </Text>
                                        )}
                                    </Show>
                                </div>
                            </Card.Root>
                        )}
                    </For>
                </div>
            </Show>
        </div>
    );
}
