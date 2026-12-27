import {
    createDevtoolsController,
    type DevtoolsController,
    type DevtoolsControllerOptions,
    type DevtoolsState,
    type DevtoolsTab,
    type FieldFilter,
} from "./controller.js";
import {
    classifyDebugValue,
    containsPrivacyMarker,
    formatJsonCompact,
    type DebugFieldDto,
    type DevtoolsValueClassification,
} from "./protocol.js";
import { DEVTOOLS_STYLES } from "./styles.js";

export type DevtoolsTheme = "dark" | "light";

export interface MountDevtoolsOptions extends DevtoolsControllerOptions {
    /** Visual theme (`"dark"` or `"light"`). Defaults to `"dark"`. */
    readonly theme?: DevtoolsTheme;
    /** Optional pre-created controller (if provided, `source` is ignored and caller owns disposal unless `disposeController: true`). */
    readonly controller?: DevtoolsController;
    /** Inject built-in scoped styles into `target` or its root. Defaults to `true`. */
    readonly injectStyles?: boolean;
}

export interface DevtoolsHandle {
    readonly controller: DevtoolsController;
    readonly root: HTMLElement;
    setTheme(theme: DevtoolsTheme): void;
    dispose(): void;
}

const STYLE_ATTR = "data-formgraph-devtools-styles";

const TABS: readonly { id: DevtoolsTab; label: string }[] = [
    { id: "state", label: "State & Fields" },
    { id: "graph", label: "Graph (DAG)" },
    { id: "timeline", label: "Timeline" },
    { id: "notices", label: "Notices" },
];

const FIELD_FILTERS: readonly { id: FieldFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "dirty", label: "Dirty" },
    { id: "notices", label: "Notices" },
    { id: "pending", label: "Pending" },
    { id: "conflicts", label: "Conflicts" },
    { id: "hidden", label: "Hidden" },
    { id: "disabled", label: "Disabled" },
    { id: "required", label: "Required" },
];

function el<K extends keyof HTMLElementTagNameMap>(
    doc: Document,
    tag: K,
    className?: string,
    text?: string,
): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function makeBadge(
    doc: Document,
    text: string,
    tone: "ok" | "warn" | "err" | "accent" | "muted" = "muted",
    testId?: string,
): HTMLSpanElement {
    const span = el(doc, "span", "fg-dt-badge", text);
    span.dataset.tone = tone;
    if (testId) span.dataset.testid = testId;
    return span;
}

function renderValueBox(
    doc: Document,
    label: string,
    classification: DevtoolsValueClassification,
    testIdPrefix: string,
): HTMLElement {
    const section = el(doc, "div", "fg-dt-section");
    const titleRow = el(doc, "div", "fg-dt-badges");
    titleRow.style.marginBottom = "4px";
    const heading = el(doc, "h4", "fg-dt-section-title", label);
    heading.style.margin = "0";
    titleRow.append(heading);

    if (classification.state === "captured") {
        const hasNestedRedaction = containsPrivacyMarker(classification.value);
        titleRow.append(
            makeBadge(
                doc,
                hasNestedRedaction
                    ? "CAPTURED (PARTIAL REDACTION)"
                    : "CAPTURED",
                hasNestedRedaction ? "warn" : "ok",
                `${testIdPrefix}-state`,
            ),
        );
        section.append(titleRow);
        const pre = el(
            doc,
            "pre",
            "fg-dt-pre",
            formatJsonCompact(classification.value),
        );
        pre.dataset.testid = `${testIdPrefix}-value`;
        section.append(pre);
    } else if (classification.state === "redacted") {
        titleRow.append(
            makeBadge(doc, "REDACTED", "warn", `${testIdPrefix}-state`),
        );
        section.append(titleRow);
        section.append(
            el(
                doc,
                "div",
                "fg-dt-empty",
                "Redacted by host debug policy before retention.",
            ),
        );
    } else if (classification.state === "truncated") {
        titleRow.append(
            makeBadge(doc, "TRUNCATED", "warn", `${testIdPrefix}-state`),
        );
        section.append(titleRow);
        section.append(
            el(
                doc,
                "div",
                "fg-dt-empty",
                "Truncated by debug maxDepth / maxValueBytes budget.",
            ),
        );
    } else if (classification.state === "unavailable") {
        titleRow.append(
            makeBadge(doc, "UNAVAILABLE", "muted", `${testIdPrefix}-state`),
        );
        section.append(titleRow);
        section.append(
            el(
                doc,
                "div",
                "fg-dt-empty",
                "Opaque or non-JSON value (not coerced by inspector).",
            ),
        );
    } else {
        titleRow.append(
            makeBadge(doc, "METADATA ONLY", "muted", `${testIdPrefix}-state`),
        );
        section.append(titleRow);
        section.append(
            el(
                doc,
                "div",
                "fg-dt-empty",
                "Not captured (enable capture.values in debug plugin options to inspect).",
            ),
        );
    }

    return section;
}

const styleRefs = new WeakMap<
    Node,
    { style: HTMLStyleElement; count: number }
>();

function acquireStyles(
    target: HTMLElement | ShadowRoot,
    doc: Document,
): () => void {
    const rootNode = target.getRootNode();
    const styleRoot: Node =
        rootNode instanceof ShadowRoot ? rootNode : (doc.head ?? target);
    const existing = styleRefs.get(styleRoot);
    if (existing) {
        existing.count += 1;
        return () => {
            existing.count -= 1;
            if (existing.count <= 0) {
                existing.style.remove();
                styleRefs.delete(styleRoot);
            }
        };
    }

    const domExisting = (
        styleRoot as Document | HTMLElement | ShadowRoot
    ).querySelector<HTMLStyleElement>(`style[${STYLE_ATTR}]`);
    if (domExisting) {
        return () => undefined;
    }

    const style = doc.createElement("style");
    style.setAttribute(STYLE_ATTR, "true");
    style.textContent = DEVTOOLS_STYLES;
    (styleRoot as HTMLElement | ShadowRoot).append(style);
    const entry = { style, count: 1 };
    styleRefs.set(styleRoot, entry);
    return () => {
        entry.count -= 1;
        if (entry.count <= 0) {
            entry.style.remove();
            styleRefs.delete(styleRoot);
        }
    };
}

export function mountDevtools(
    target: HTMLElement | ShadowRoot,
    options: MountDevtoolsOptions,
): DevtoolsHandle {
    const doc =
        target instanceof ShadowRoot
            ? target.ownerDocument
            : target.ownerDocument;
    const ownsController = !options.controller;
    const controller = options.controller ?? createDevtoolsController(options);
    const expandedEventSeqs = new Set<number>();

    const releaseStyles =
        options.injectStyles !== false ? acquireStyles(target, doc) : null;

    const root = el(doc, "section", "fg-devtools");
    root.dataset.theme = options.theme ?? "dark";
    root.dataset.testid = "fg-devtools";
    root.setAttribute("aria-label", "FormGraph Devtools Inspector");
    target.append(root);

    // Persistent shell: header, tablist, banner, body.
    const header = el(doc, "header", "fg-dt-header");
    header.dataset.testid = "fg-dt-header";
    const tablist = el(doc, "div", "fg-dt-tabs");
    tablist.setAttribute("role", "tablist");
    const bannerSlot = el(doc, "div");
    const body = el(doc, "div", "fg-dt-body");
    body.setAttribute("role", "tabpanel");
    root.append(header, tablist, bannerSlot, body);

    const renderHeader = (state: DevtoolsState): void => {
        header.replaceChildren();
        const titleGroup = el(doc, "div", "fg-dt-title-group");
        const form = state.snapshot?.form;
        titleGroup.append(
            el(
                doc,
                "span",
                "fg-dt-title",
                form ? `FormGraph · ${form.formId}` : "FormGraph Devtools",
            ),
        );

        const statusTone =
            state.status === "connected"
                ? "ok"
                : state.status === "disconnected"
                  ? "muted"
                  : "err";
        titleGroup.append(
            makeBadge(
                doc,
                state.status.toUpperCase(),
                statusTone,
                "fg-dt-status",
            ),
        );

        if (form) {
            titleGroup.append(
                el(
                    doc,
                    "span",
                    "fg-dt-meta",
                    `v${form.version} · rev ${String(form.revision)} · ${form.locale}`,
                ),
            );
            titleGroup.append(
                makeBadge(
                    doc,
                    form.valid ? "VALID" : "INVALID",
                    form.valid ? "ok" : "err",
                    "fg-dt-valid",
                ),
            );
            if (form.dirty) {
                titleGroup.append(
                    makeBadge(doc, "DIRTY", "warn", "fg-dt-dirty"),
                );
            }
            if (form.submitting) {
                titleGroup.append(
                    makeBadge(doc, "SUBMITTING", "accent", "fg-dt-submitting"),
                );
            }
            if (form.conflictCount > 0) {
                titleGroup.append(
                    makeBadge(
                        doc,
                        `CONFLICTS: ${String(form.conflictCount)}`,
                        "err",
                        "fg-dt-conflicts",
                    ),
                );
            }
            if (form.disposed) {
                titleGroup.append(makeBadge(doc, "DISPOSED", "muted"));
            }
        }

        const actions = el(doc, "div", "fg-dt-actions");
        const pauseBtn = el(
            doc,
            "button",
            "fg-dt-btn",
            state.paused ? "Resume" : "Pause",
        );
        pauseBtn.type = "button";
        pauseBtn.dataset.testid = "fg-dt-pause";
        pauseBtn.setAttribute("aria-pressed", String(state.paused));
        pauseBtn.addEventListener("click", () => {
            controller.setPaused(!controller.getState().paused);
        });

        const refreshBtn = el(doc, "button", "fg-dt-btn", "Refresh");
        refreshBtn.type = "button";
        refreshBtn.dataset.testid = "fg-dt-refresh";
        refreshBtn.addEventListener("click", () => {
            controller.refresh();
        });

        const clearBtn = el(doc, "button", "fg-dt-btn", "Clear Timeline");
        clearBtn.type = "button";
        clearBtn.dataset.testid = "fg-dt-clear";
        clearBtn.addEventListener("click", () => {
            controller.clearTimeline();
        });

        actions.append(pauseBtn, refreshBtn, clearBtn);
        header.append(titleGroup, actions);
    };

    const renderTabs = (state: DevtoolsState): void => {
        tablist.replaceChildren();
        const noticeTotal = Object.values(
            state.snapshot?.form.noticeCounts ?? {},
        ).reduce((sum, n) => sum + n, 0);

        for (const tab of TABS) {
            let countSuffix = "";
            if (tab.id === "state") {
                countSuffix = ` (${String(state.totalFields)})`;
            } else if (tab.id === "graph") {
                countSuffix = ` (${String(state.totalGraphNodes)})`;
            } else if (tab.id === "timeline") {
                countSuffix = ` (${String(state.events.length)})`;
            } else if (tab.id === "notices") {
                countSuffix = ` (${String(noticeTotal)})`;
            }

            const btn = el(
                doc,
                "button",
                "fg-dt-tab",
                `${tab.label}${countSuffix}`,
            );
            btn.type = "button";
            btn.setAttribute("role", "tab");
            btn.setAttribute(
                "aria-selected",
                String(state.activeTab === tab.id),
            );
            btn.dataset.testid = `fg-dt-tab-${tab.id}`;
            btn.addEventListener("click", () => {
                controller.setTab(tab.id);
            });
            tablist.append(btn);
        }
    };

    const renderBanners = (state: DevtoolsState): void => {
        bannerSlot.replaceChildren();
        if (state.status === "incompatible-protocol" && state.errorMessage) {
            const b = el(doc, "div", "fg-dt-banner", state.errorMessage);
            b.dataset.tone = "err";
            b.dataset.testid = "fg-dt-protocol-error";
            bannerSlot.append(b);
        } else if (state.status === "error" && state.errorMessage) {
            const b = el(doc, "div", "fg-dt-banner", state.errorMessage);
            b.dataset.tone = "err";
            b.dataset.testid = "fg-dt-error";
            bannerSlot.append(b);
        }
        if (state.droppedEvents > 0 || state.sequenceGaps > 0) {
            const b = el(
                doc,
                "div",
                "fg-dt-banner",
                `Retention notice: ${String(state.droppedEvents)} dropped by ring buffer, ${String(state.sequenceGaps)} sequence gap(s) observed.`,
            );
            b.dataset.tone = "warn";
            b.dataset.testid = "fg-dt-dropped-banner";
            bannerSlot.append(b);
        }
    };

    const renderFieldDetail = (
        container: HTMLElement,
        detail: DebugFieldDto | null,
    ): void => {
        container.replaceChildren();
        container.dataset.testid = "fg-dt-field-detail";
        if (!detail) {
            container.append(
                el(doc, "div", "fg-dt-empty", "Select a field to inspect."),
            );
            return;
        }

        // Identity & Jump to Graph
        const idSec = el(doc, "div", "fg-dt-section");
        const idHeader = el(doc, "div", "fg-dt-badges");
        idHeader.style.justifyContent = "space-between";
        idHeader.style.marginBottom = "6px";
        const idTitle = el(doc, "h4", "fg-dt-section-title", "Field Identity");
        idTitle.style.margin = "0";
        const jumpBtn = el(doc, "button", "fg-dt-btn", "View in Graph");
        jumpBtn.type = "button";
        jumpBtn.dataset.testid = "fg-dt-jump-graph";
        jumpBtn.addEventListener("click", () => {
            controller.jumpToGraphNode(detail.schemaPath);
        });
        idHeader.append(idTitle, jumpBtn);
        idSec.append(idHeader);

        const kv = el(doc, "dl", "fg-dt-kv");
        const pairs: readonly [string, string][] = [
            ["Data path", detail.path],
            ["Schema path", detail.schemaPath],
            ["Kind", detail.kind],
            ["Field type", detail.fieldType ?? "—"],
        ];
        for (const [k, v] of pairs) {
            kv.append(el(doc, "dt", undefined, k), el(doc, "dd", undefined, v));
        }
        idSec.append(kv);
        container.append(idSec);

        // Policy & State flags
        const flagsSec = el(doc, "div", "fg-dt-section");
        flagsSec.append(
            el(doc, "h4", "fg-dt-section-title", "Effective Flags & State"),
        );
        const badges = el(doc, "div", "fg-dt-badges");
        badges.append(
            makeBadge(
                doc,
                detail.visible ? "visible" : "hidden",
                detail.visible ? "ok" : "muted",
            ),
            makeBadge(
                doc,
                detail.enabled ? "enabled" : "disabled",
                detail.enabled ? "ok" : "muted",
            ),
        );
        if (detail.readonly) badges.append(makeBadge(doc, "readonly", "muted"));
        if (detail.required)
            badges.append(makeBadge(doc, "required", "accent"));
        if (detail.dirty) badges.append(makeBadge(doc, "dirty", "warn"));
        if (detail.touched) badges.append(makeBadge(doc, "touched", "accent"));
        if (detail.validating)
            badges.append(makeBadge(doc, "validating", "warn"));
        if (detail.pending) badges.append(makeBadge(doc, "pending", "warn"));
        if (detail.hasConflict)
            badges.append(makeBadge(doc, "conflict", "err"));
        flagsSec.append(badges);
        container.append(flagsSec);

        // Value & Baseline layers with privacy classification
        const hasValueKey = Object.prototype.hasOwnProperty.call(
            detail,
            "value",
        );
        const hasBaselineKey = Object.prototype.hasOwnProperty.call(
            detail,
            "baseline",
        );
        container.append(
            renderValueBox(
                doc,
                "Current Value",
                classifyDebugValue(hasValueKey, detail.value),
                "fg-dt-value",
            ),
            renderValueBox(
                doc,
                "Baseline Value",
                classifyDebugValue(hasBaselineKey, detail.baseline),
                "fg-dt-baseline",
            ),
        );

        // Options summary
        if (detail.options) {
            const optSec = el(doc, "div", "fg-dt-section");
            optSec.append(el(doc, "h4", "fg-dt-section-title", "Options"));
            const okv = el(doc, "dl", "fg-dt-kv");
            okv.append(
                el(doc, "dt", undefined, "Status"),
                el(doc, "dd", undefined, detail.options.status),
                el(doc, "dt", undefined, "Items"),
                el(doc, "dd", undefined, String(detail.options.itemCount)),
                el(doc, "dt", undefined, "Has more"),
                el(doc, "dd", undefined, String(detail.options.hasMore)),
            );
            optSec.append(okv);
            container.append(optSec);
        }

        // Field notices
        const nSec = el(doc, "div", "fg-dt-section");
        nSec.append(
            el(
                doc,
                "h4",
                "fg-dt-section-title",
                `Notices (${String(detail.noticeCount)})`,
            ),
        );
        if (detail.notices && detail.notices.length > 0) {
            nSec.append(
                el(doc, "pre", "fg-dt-pre", formatJsonCompact(detail.notices)),
            );
        } else if (detail.noticeCount > 0) {
            nSec.append(
                el(
                    doc,
                    "div",
                    "fg-dt-empty",
                    "Notice bodies not captured (enable capture.notices in debug plugin options).",
                ),
            );
        } else {
            nSec.append(el(doc, "div", "fg-dt-empty", "No notices."));
        }
        container.append(nSec);
    };

    const renderStateTab = (state: DevtoolsState): void => {
        const split = el(doc, "div", "fg-dt-split");
        const left = el(doc, "div", "fg-dt-pane");
        const right = el(doc, "div", "fg-dt-pane");

        const toolbar = el(doc, "div", "fg-dt-toolbar");
        const search = el(doc, "input", "fg-dt-input");
        search.type = "search";
        search.placeholder = "Filter fields by path or type...";
        search.value = state.fieldSearch;
        search.dataset.testid = "fg-dt-field-search";
        search.addEventListener("input", () => {
            controller.setFieldSearch(search.value);
        });

        const filterSelect = el(doc, "select", "fg-dt-select");
        filterSelect.dataset.testid = "fg-dt-field-filter";
        filterSelect.setAttribute("aria-label", "Filter fields");
        for (const f of FIELD_FILTERS) {
            const opt = el(doc, "option", undefined, f.label);
            opt.value = f.id;
            opt.selected = state.fieldFilter === f.id;
            filterSelect.append(opt);
        }
        filterSelect.addEventListener("change", () => {
            controller.setFieldFilter(filterSelect.value as FieldFilter);
        });
        toolbar.append(search, filterSelect);
        left.append(toolbar);

        const filtered = controller.getFilteredFields();
        if (filtered.length === 0) {
            left.append(el(doc, "div", "fg-dt-empty", "No matching fields."));
        } else {
            const list = el(doc, "ul", "fg-dt-list");
            for (const f of filtered) {
                const li = el(doc, "li");
                const row = el(doc, "button", "fg-dt-row");
                row.type = "button";
                row.dataset.selected = String(
                    state.selectedFieldPath === f.path,
                );
                row.dataset.testid = `fg-dt-field-row-${f.path}`;
                row.append(el(doc, "span", "fg-dt-path", f.path));
                const badges = el(doc, "span", "fg-dt-badges");
                if (f.fieldType) {
                    badges.append(makeBadge(doc, f.fieldType, "muted"));
                }
                if (f.dirty) badges.append(makeBadge(doc, "dirty", "warn"));
                if (f.noticeCount > 0) {
                    badges.append(
                        makeBadge(doc, `${String(f.noticeCount)}!`, "err"),
                    );
                }
                if (f.hasConflict) {
                    badges.append(makeBadge(doc, "conflict", "err"));
                }
                if (!f.visible) {
                    badges.append(makeBadge(doc, "hidden", "muted"));
                }
                row.append(badges);
                row.addEventListener("click", () => {
                    controller.selectField(f.path);
                });
                li.append(row);
                list.append(li);
            }
            left.append(list);
        }

        if (state.nextFieldCursor !== null) {
            const moreBtn = el(
                doc,
                "button",
                "fg-dt-btn",
                `Load more (${String(state.fields.length)} / ${String(state.totalFields)})`,
            );
            moreBtn.type = "button";
            moreBtn.style.marginTop = "8px";
            moreBtn.dataset.testid = "fg-dt-load-more-fields";
            moreBtn.addEventListener("click", () => {
                controller.loadMoreFields();
            });
            left.append(moreBtn);
        }

        // Context summary at bottom of left pane
        const hasContext =
            state.snapshot !== null &&
            Object.prototype.hasOwnProperty.call(state.snapshot, "context");
        const ctxSec = renderValueBox(
            doc,
            "Form Context",
            classifyDebugValue(hasContext, state.snapshot?.context),
            "fg-dt-context",
        );
        ctxSec.style.marginTop = "12px";
        left.append(ctxSec);

        renderFieldDetail(right, state.selectedFieldDetail);
        split.append(left, right);
        body.append(split);
    };

    const renderGraphTab = (state: DevtoolsState): void => {
        const split = el(doc, "div", "fg-dt-split");
        const left = el(doc, "div", "fg-dt-pane");
        const right = el(doc, "div", "fg-dt-pane");

        const toolbar = el(doc, "div", "fg-dt-toolbar");
        const search = el(doc, "input", "fg-dt-input");
        search.type = "search";
        search.placeholder = "Filter DAG nodes...";
        search.value = state.graphSearch;
        search.dataset.testid = "fg-dt-graph-search";
        search.addEventListener("input", () => {
            controller.setGraphSearch(search.value);
        });
        toolbar.append(search);
        left.append(toolbar);

        const nodes = controller.getFilteredGraphNodes();
        if (nodes.length === 0) {
            left.append(el(doc, "div", "fg-dt-empty", "No matching nodes."));
        } else {
            const list = el(doc, "ul", "fg-dt-list");
            for (const n of nodes) {
                const li = el(doc, "li");
                const row = el(doc, "button", "fg-dt-row");
                row.type = "button";
                row.dataset.selected = String(
                    state.selectedGraphNode === n.schemaPath,
                );
                row.dataset.testid = `fg-dt-graph-node-${n.schemaPath}`;
                row.append(el(doc, "span", "fg-dt-path", n.schemaPath));
                const badges = el(doc, "span", "fg-dt-badges");
                badges.append(makeBadge(doc, n.kind, "muted"));
                if (n.fieldType) {
                    badges.append(makeBadge(doc, n.fieldType, "accent"));
                }
                row.append(badges);
                row.addEventListener("click", () => {
                    controller.selectGraphNode(n.schemaPath);
                });
                li.append(row);
                list.append(li);
            }
            left.append(list);
        }

        // Right pane: upstream causes & downstream dependents
        right.dataset.testid = "fg-dt-graph-detail";
        const relations = state.selectedGraphNode
            ? controller.getGraphRelations(state.selectedGraphNode)
            : null;
        if (!relations) {
            right.append(
                el(doc, "div", "fg-dt-empty", "Select a DAG node to inspect."),
            );
        } else {
            const nodeSec = el(doc, "div", "fg-dt-section");
            nodeSec.append(
                el(doc, "h4", "fg-dt-section-title", "Selected Node"),
            );
            const kv = el(doc, "dl", "fg-dt-kv");
            kv.append(
                el(doc, "dt", undefined, "Schema path"),
                el(doc, "dd", undefined, relations.node.schemaPath),
                el(doc, "dt", undefined, "Kind"),
                el(doc, "dd", undefined, relations.node.kind),
                el(doc, "dt", undefined, "Data node"),
                el(doc, "dd", undefined, String(relations.node.isDataNode)),
            );
            nodeSec.append(kv);
            right.append(nodeSec);

            const upSec = el(doc, "div", "fg-dt-section");
            upSec.append(
                el(
                    doc,
                    "h4",
                    "fg-dt-section-title",
                    `Upstream Dependencies (${String(relations.upstream.length)})`,
                ),
            );
            if (relations.upstream.length === 0) {
                upSec.append(el(doc, "div", "fg-dt-empty", "None."));
            } else {
                const ul = el(doc, "ul", "fg-dt-list");
                for (const edge of relations.upstream) {
                    const li = el(doc, "li");
                    const row = el(doc, "button", "fg-dt-row");
                    row.type = "button";
                    row.dataset.testid = `fg-dt-edge-up-${edge.from}-${edge.facet}`;
                    row.append(
                        el(doc, "span", "fg-dt-path", `← ${edge.from}`),
                        makeBadge(doc, edge.facet, "accent"),
                    );
                    row.addEventListener("click", () => {
                        controller.selectGraphNode(
                            edge.from as typeof relations.node.schemaPath,
                        );
                    });
                    li.append(row);
                    ul.append(li);
                }
                upSec.append(ul);
            }
            right.append(upSec);

            const downSec = el(doc, "div", "fg-dt-section");
            downSec.append(
                el(
                    doc,
                    "h4",
                    "fg-dt-section-title",
                    `Downstream Dependents (${String(relations.downstream.length)})`,
                ),
            );
            if (relations.downstream.length === 0) {
                downSec.append(el(doc, "div", "fg-dt-empty", "None."));
            } else {
                const ul = el(doc, "ul", "fg-dt-list");
                for (const edge of relations.downstream) {
                    const li = el(doc, "li");
                    const row = el(doc, "button", "fg-dt-row");
                    row.type = "button";
                    row.dataset.testid = `fg-dt-edge-down-${edge.to}-${edge.facet}`;
                    row.append(
                        el(doc, "span", "fg-dt-path", `→ ${edge.to}`),
                        makeBadge(doc, edge.facet, "accent"),
                    );
                    row.addEventListener("click", () => {
                        controller.selectGraphNode(edge.to);
                    });
                    li.append(row);
                    ul.append(li);
                }
                downSec.append(ul);
            }
            right.append(downSec);
        }

        split.append(left, right);
        body.append(split);
    };

    const renderTimelineTab = (state: DevtoolsState): void => {
        const pane = el(doc, "div", "fg-dt-pane");
        const toolbar = el(doc, "div", "fg-dt-toolbar");

        const search = el(doc, "input", "fg-dt-input");
        search.type = "search";
        search.placeholder = "Search event type or detail...";
        search.value = state.eventSearch;
        search.dataset.testid = "fg-dt-event-search";
        search.addEventListener("input", () => {
            controller.setEventSearch(search.value);
        });

        const typeSelect = el(doc, "select", "fg-dt-select");
        typeSelect.dataset.testid = "fg-dt-event-type-filter";
        typeSelect.setAttribute("aria-label", "Filter event type");
        const allOpt = el(doc, "option", undefined, "All event types");
        allOpt.value = "";
        allOpt.selected = state.eventTypeFilter === "";
        typeSelect.append(allOpt);
        for (const t of controller.getEventTypes()) {
            const opt = el(doc, "option", undefined, t);
            opt.value = t;
            opt.selected = state.eventTypeFilter === t;
            typeSelect.append(opt);
        }
        typeSelect.addEventListener("change", () => {
            controller.setEventTypeFilter(typeSelect.value);
        });

        toolbar.append(search, typeSelect);
        pane.append(toolbar);

        const events = controller.getFilteredEvents();
        const activeSeqs = new Set(state.events.map((e) => e.seq));
        for (const seq of expandedEventSeqs) {
            if (!activeSeqs.has(seq)) {
                expandedEventSeqs.delete(seq);
            }
        }
        if (events.length === 0) {
            pane.append(
                el(
                    doc,
                    "div",
                    "fg-dt-empty",
                    state.paused
                        ? "Timeline paused (no matching events)."
                        : "No recorded events yet.",
                ),
            );
        } else {
            const list = el(doc, "ul", "fg-dt-list");
            // Show newest events first for fast debugging.
            for (let i = events.length - 1; i >= 0; i--) {
                const ev = events[i];
                if (!ev) continue;
                const li = el(doc, "li");
                const details = el(doc, "details", "fg-dt-event");
                details.dataset.testid = `fg-dt-event-${String(ev.seq)}`;
                details.dataset.eventSeq = String(ev.seq);
                details.open = expandedEventSeqs.has(ev.seq);
                details.addEventListener("toggle", () => {
                    if (details.open) {
                        expandedEventSeqs.add(ev.seq);
                    } else {
                        expandedEventSeqs.delete(ev.seq);
                    }
                });
                const summary = el(doc, "summary");
                const leftSpan = el(
                    doc,
                    "span",
                    undefined,
                    `#${String(ev.seq)} ${ev.type}`,
                );
                const rightBadges = el(doc, "span", "fg-dt-badges");
                if (containsPrivacyMarker(ev.detail)) {
                    rightBadges.append(makeBadge(doc, "REDACTED", "warn"));
                }
                rightBadges.append(
                    makeBadge(doc, `${String(ev.timestamp)}ms`, "muted"),
                );
                summary.append(leftSpan, rightBadges);
                details.append(
                    summary,
                    el(doc, "pre", "fg-dt-pre", formatJsonCompact(ev.detail)),
                );
                li.append(details);
                list.append(li);
            }
            pane.append(list);
        }

        body.append(pane);
    };

    const renderNoticesTab = (state: DevtoolsState): void => {
        const pane = el(doc, "div", "fg-dt-pane");
        const form = state.snapshot?.form;

        const summarySec = el(doc, "div", "fg-dt-section");
        summarySec.append(
            el(
                doc,
                "h4",
                "fg-dt-section-title",
                "Form Notice & Conflict Summary",
            ),
        );
        const badges = el(doc, "div", "fg-dt-badges");
        const counts = form?.noticeCounts ?? {};
        const entries = Object.entries(counts);
        if (entries.length === 0) {
            badges.append(makeBadge(doc, "No notices", "ok"));
        } else {
            for (const [sev, count] of entries) {
                const tone =
                    sev === "error"
                        ? "err"
                        : sev === "warning"
                          ? "warn"
                          : "accent";
                badges.append(makeBadge(doc, `${sev}: ${String(count)}`, tone));
            }
        }
        if (form && form.conflictCount > 0) {
            badges.append(
                makeBadge(
                    doc,
                    `conflicts: ${String(form.conflictCount)}`,
                    "err",
                ),
            );
        }
        summarySec.append(badges);
        pane.append(summarySec);

        const affected = state.fields.filter(
            (f) => f.noticeCount > 0 || f.hasConflict,
        );
        const listSec = el(doc, "div", "fg-dt-section");
        const hasMoreFields = state.nextFieldCursor !== null;
        const unloadedCount = Math.max(
            0,
            state.totalFields - state.fields.length,
        );
        listSec.append(
            el(
                doc,
                "h4",
                "fg-dt-section-title",
                hasMoreFields
                    ? `Affected Fields (${String(affected.length)} in ${String(state.fields.length)}/${String(state.totalFields)} loaded)`
                    : `Affected Fields (${String(affected.length)})`,
            ),
        );
        if (affected.length === 0) {
            listSec.append(
                el(
                    doc,
                    "div",
                    "fg-dt-empty",
                    hasMoreFields
                        ? `No notices or conflicts in the ${String(state.fields.length)} loaded field(s) (${String(unloadedCount)} unloaded).`
                        : "No fields with notices or conflicts.",
                ),
            );
        } else {
            const list = el(doc, "ul", "fg-dt-list");
            for (const f of affected) {
                const li = el(doc, "li");
                const row = el(doc, "button", "fg-dt-row");
                row.type = "button";
                row.dataset.testid = `fg-dt-notice-field-${f.path}`;
                row.append(el(doc, "span", "fg-dt-path", f.path));
                const rBadges = el(doc, "span", "fg-dt-badges");
                if (f.noticeCount > 0) {
                    rBadges.append(
                        makeBadge(
                            doc,
                            `${String(f.noticeCount)} notice(s)`,
                            "err",
                        ),
                    );
                }
                if (f.hasConflict) {
                    rBadges.append(makeBadge(doc, "conflict", "err"));
                }
                row.append(rBadges);
                row.addEventListener("click", () => {
                    controller.selectField(f.path);
                    controller.setTab("state");
                });
                li.append(row);
                list.append(li);
            }
            listSec.append(list);
        }
        if (hasMoreFields) {
            const moreBtn = el(
                doc,
                "button",
                "fg-dt-btn fg-dt-load-more",
                `Load more fields (${String(state.fields.length)} / ${String(state.totalFields)})`,
            );
            moreBtn.type = "button";
            moreBtn.dataset.testid = "fg-dt-notices-load-more";
            moreBtn.addEventListener("click", () => {
                controller.loadMoreFields();
            });
            listSec.append(moreBtn);
        }
        pane.append(listSec);

        // Installed plugins list
        if (form) {
            const plugSec = el(doc, "div", "fg-dt-section");
            plugSec.append(
                el(doc, "h4", "fg-dt-section-title", "Installed Plugins"),
            );
            const pBadges = el(doc, "div", "fg-dt-badges");
            for (const p of form.plugins) {
                pBadges.append(makeBadge(doc, p, "muted"));
            }
            plugSec.append(pBadges);
            pane.append(plugSec);
        }

        body.append(pane);
    };

    const render = (state: DevtoolsState): void => {
        // Capture focused control inside this panel so re-renders preserve typing focus
        // without stealing focus from another panel mounted in the same document.
        const rootNode = root.getRootNode() as Document | ShadowRoot;
        const rawActive = rootNode.activeElement as HTMLElement | null;
        const active = rawActive && root.contains(rawActive) ? rawActive : null;
        const activeTestId = active?.dataset?.testid ?? null;
        const selStart =
            active instanceof HTMLInputElement ? active.selectionStart : null;
        const selEnd =
            active instanceof HTMLInputElement ? active.selectionEnd : null;

        // Sync current DOM <details> open state before replacing children, because
        // browsers queue the `toggle` event as a task that may fire after a microtask re-render.
        for (const detailsEl of body.querySelectorAll<HTMLDetailsElement>(
            "details.fg-dt-event[data-event-seq]",
        )) {
            const seq = Number(detailsEl.dataset.eventSeq);
            if (!Number.isNaN(seq)) {
                if (detailsEl.open) {
                    expandedEventSeqs.add(seq);
                } else {
                    expandedEventSeqs.delete(seq);
                }
            }
        }

        renderHeader(state);
        renderTabs(state);
        renderBanners(state);
        body.replaceChildren();

        switch (state.activeTab) {
            case "state":
                renderStateTab(state);
                break;
            case "graph":
                renderGraphTab(state);
                break;
            case "timeline":
                renderTimelineTab(state);
                break;
            case "notices":
                renderNoticesTab(state);
                break;
        }

        if (activeTestId) {
            let nextActive: HTMLElement | null = null;
            for (const candidate of root.querySelectorAll<HTMLElement>(
                "[data-testid]",
            )) {
                if (candidate.dataset.testid === activeTestId) {
                    nextActive = candidate;
                    break;
                }
            }
            if (nextActive) {
                nextActive.focus();
                if (
                    nextActive instanceof HTMLInputElement &&
                    selStart !== null &&
                    selEnd !== null
                ) {
                    nextActive.setSelectionRange(selStart, selEnd);
                }
            }
        }
    };

    const unsubscribe = controller.subscribe(render);
    render(controller.getState());
    let disposed = false;

    return {
        controller,
        root,
        setTheme(theme) {
            root.dataset.theme = theme;
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            unsubscribe();
            if (ownsController) {
                controller.dispose();
            }
            root.remove();
            if (releaseStyles) {
                releaseStyles();
            }
        },
    };
}
