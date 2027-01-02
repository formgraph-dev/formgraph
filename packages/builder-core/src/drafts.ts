import { clampTrack, clampTracks } from "@formgraph/layout-core";
import type {
    LayoutAlignment,
    LayoutBreakpoint,
    Node,
    SpanValue,
} from "@formgraph/schema";

import type {
    ArrayNode,
    BuilderArrayDraft,
    BuilderContentDraft,
    BuilderFieldDraft,
    BuilderFieldType,
    BuilderGroupDraft,
    BuilderLayoutDraft,
    BuilderNodeDraft,
    BuilderOption,
    ContentNode,
    FieldNode,
    GroupNode,
    LayoutDraftScope,
} from "./types";
import {
    applyContainerColumns,
    applyContainerTracks,
    deepClone,
    extractContainerColumns,
    extractContainerTracks,
    isPlainObject,
    isWizardStepNode,
    LAYOUT_BREAKPOINT_KEYS,
} from "./utils";

function readLocalizedString(v: unknown): string {
    return typeof v === "string" ? v : "";
}

function writeLocalizedField(
    raw: Record<string, unknown>,
    key: string,
    text: string,
): void {
    if (text.length > 0) {
        raw[key] = text;
    } else if (!isPlainObject(raw[key])) {
        delete raw[key];
    }
}

export function hasComplexVisibleCondition(node: Node): boolean {
    const raw = node as unknown as Record<string, unknown>;
    const conditions = raw["conditions"];
    if (!isPlainObject(conditions) || conditions["visible"] === undefined) {
        return false;
    }
    return parseSimpleVisibleWhen(raw) === null;
}

function parseSimpleVisibleWhen(
    raw: Record<string, unknown>,
): { path: string; value: string; operand: unknown } | null {
    const conditions = raw["conditions"];
    if (!isPlainObject(conditions)) return null;
    const vis = conditions["visible"];
    if (!isPlainObject(vis) || vis["lang"] !== "json-logic") return null;
    const expr = vis["expr"];
    if (!isPlainObject(expr) || !Array.isArray(expr["=="])) return null;
    const args = expr["=="];
    if (args.length !== 2) return null;
    const [a, b] = args;
    if (!isPlainObject(a) || typeof a["var"] !== "string") return null;
    if (
        b !== null &&
        typeof b !== "string" &&
        typeof b !== "number" &&
        typeof b !== "boolean"
    ) {
        return null;
    }
    return {
        path: a["var"],
        value: b === null ? "" : String(b),
        operand: b,
    };
}

function parseLiteralValue(text: string): string | number | boolean {
    const trimmed = text.trim();
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    if (trimmed !== "" && !Number.isNaN(Number(trimmed))) {
        return Number(trimmed);
    }
    return trimmed;
}

function readSpanValue(v: unknown): SpanValue | undefined {
    if (v === "full") return "full";
    if (typeof v === "number" && Number.isFinite(v) && v >= 1) {
        return Math.round(v);
    }
    return undefined;
}

function readStartValue(v: unknown): number | undefined {
    if (typeof v === "number" && Number.isFinite(v) && v >= 1) {
        return Math.round(v);
    }
    return undefined;
}

function readAlignment(v: unknown): LayoutAlignment | undefined {
    if (v === "start" || v === "center" || v === "end" || v === "stretch") {
        return v;
    }
    return undefined;
}

const SPAN_FIELD_BY_BP: Record<
    LayoutBreakpoint,
    "spanXs" | "spanSm" | "spanMd" | "spanLg" | "spanXl"
> = {
    xs: "spanXs",
    sm: "spanSm",
    md: "spanMd",
    lg: "spanLg",
    xl: "spanXl",
};

const START_FIELD_BY_BP: Record<
    LayoutBreakpoint,
    "startXs" | "startSm" | "startMd" | "startLg" | "startXl"
> = {
    xs: "startXs",
    sm: "startSm",
    md: "startMd",
    lg: "startLg",
    xl: "startXl",
};

export function resolveLayoutDraftSpan(
    layout: BuilderLayoutDraft | undefined,
    scope: LayoutDraftScope,
    totalTracks: number,
): number {
    const total = clampTracks(totalTracks);
    const cur = layout ?? {};
    if (scope === "all") {
        return clampTrack(cur.spanAll, total) ?? total;
    }
    let resolved: SpanValue | undefined = cur.spanAll;
    for (const bp of LAYOUT_BREAKPOINT_KEYS) {
        const v = cur[SPAN_FIELD_BY_BP[bp]];
        if (v !== undefined) resolved = v;
        if (bp === scope) break;
    }
    return clampTrack(resolved, total) ?? total;
}

export function resolveLayoutDraftStart(
    layout: BuilderLayoutDraft | undefined,
    scope: LayoutDraftScope,
    totalTracks: number,
): number {
    const total = clampTracks(totalTracks);
    const cur = layout ?? {};
    if (scope === "all") {
        return clampTrack(cur.startAll, total) ?? 1;
    }
    let resolved: number | undefined = cur.startAll;
    for (const bp of LAYOUT_BREAKPOINT_KEYS) {
        const v = cur[START_FIELD_BY_BP[bp]];
        if (v !== undefined) resolved = v;
        if (bp === scope) break;
    }
    return clampTrack(resolved, total) ?? 1;
}

export function patchLayoutDraftSpan(
    layout: BuilderLayoutDraft | undefined,
    scope: LayoutDraftScope,
    span: SpanValue | undefined,
    totalTracks: number,
): BuilderLayoutDraft {
    const cur = layout ?? {};
    const total = clampTracks(totalTracks);
    const nextSpanCount =
        span !== undefined ? (clampTrack(span, total) ?? total) : undefined;
    if (scope === "all") {
        const curStart = cur.startAll;
        const clampedStart =
            nextSpanCount !== undefined && curStart !== undefined
                ? Math.min(curStart, Math.max(1, total + 1 - nextSpanCount))
                : curStart;
        return {
            ...cur,
            spanAll: span,
            spanXs: undefined,
            spanSm: undefined,
            spanMd: undefined,
            spanLg: undefined,
            spanXl: undefined,
            startAll: clampedStart,
        };
    }
    const spanField = SPAN_FIELD_BY_BP[scope];
    const startField = START_FIELD_BY_BP[scope];
    const explicitStart = cur[startField];
    const inheritedStart = resolveLayoutDraftStart(cur, scope, total);
    const maxAllowedStart =
        nextSpanCount !== undefined
            ? Math.max(1, total + 1 - nextSpanCount)
            : total;
    const nextStart =
        nextSpanCount !== undefined && inheritedStart > maxAllowedStart
            ? maxAllowedStart
            : explicitStart;
    const preserveSpanBaseline =
        cur.spanAll !== undefined && scope !== "xs"
            ? { spanXs: cur.spanXs ?? cur.spanAll }
            : {};
    const preserveStartBaseline =
        nextStart !== explicitStart &&
        cur.startAll !== undefined &&
        scope !== "xs"
            ? { startAll: undefined, startXs: cur.startXs ?? cur.startAll }
            : {};
    return {
        ...cur,
        ...preserveSpanBaseline,
        ...preserveStartBaseline,
        spanAll: undefined,
        [spanField]: span,
        [startField]: nextStart,
    };
}

export function patchLayoutDraftStart(
    layout: BuilderLayoutDraft | undefined,
    scope: LayoutDraftScope,
    start: number | undefined,
): BuilderLayoutDraft {
    const cur = layout ?? {};
    if (scope === "all") {
        return {
            ...cur,
            startAll: start,
            startXs: undefined,
            startSm: undefined,
            startMd: undefined,
            startLg: undefined,
            startXl: undefined,
        };
    }
    const startField = START_FIELD_BY_BP[scope];
    const preserveStartBaseline =
        cur.startAll !== undefined && scope !== "xs"
            ? { startXs: cur.startXs ?? cur.startAll }
            : {};
    return {
        ...cur,
        ...preserveStartBaseline,
        startAll: undefined,
        [startField]: start,
    };
}

export function extractLayoutDraft(
    rawLayout: unknown,
): BuilderLayoutDraft | undefined {
    if (!isPlainObject(rawLayout)) return undefined;
    const draft: Record<string, unknown> = {};
    let hasAny = false;

    const span = rawLayout["span"];
    if (isPlainObject(span)) {
        const bpToKey: Record<LayoutBreakpoint, keyof BuilderLayoutDraft> = {
            xs: "spanXs",
            sm: "spanSm",
            md: "spanMd",
            lg: "spanLg",
            xl: "spanXl",
        };
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = readSpanValue(span[bp]);
            if (v !== undefined) {
                draft[bpToKey[bp]] = v;
                hasAny = true;
            }
        }
    } else {
        const v = readSpanValue(span);
        if (v !== undefined) {
            draft["spanAll"] = v;
            hasAny = true;
        }
    }

    const start = rawLayout["start"];
    if (isPlainObject(start)) {
        const bpToKey: Record<LayoutBreakpoint, keyof BuilderLayoutDraft> = {
            xs: "startXs",
            sm: "startSm",
            md: "startMd",
            lg: "startLg",
            xl: "startXl",
        };
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = readStartValue(start[bp]);
            if (v !== undefined) {
                draft[bpToKey[bp]] = v;
                hasAny = true;
            }
        }
    } else {
        const v = readStartValue(start);
        if (v !== undefined) {
            draft["startAll"] = v;
            hasAny = true;
        }
    }

    if (rawLayout["newRow"] === true) {
        draft["newRow"] = true;
        hasAny = true;
    }

    const justify = readAlignment(rawLayout["justify"]);
    if (justify !== undefined) {
        draft["justify"] = justify;
        hasAny = true;
    }

    const align = readAlignment(rawLayout["align"]);
    if (align !== undefined) {
        draft["align"] = align;
        hasAny = true;
    }

    if (
        typeof rawLayout["order"] === "number" &&
        Number.isFinite(rawLayout["order"])
    ) {
        draft["order"] = rawLayout["order"];
        hasAny = true;
    }

    return hasAny ? (draft as BuilderLayoutDraft) : undefined;
}

function extractExtensionEntries(value: unknown): Record<string, unknown> {
    const ext: Record<string, unknown> = {};
    if (isPlainObject(value)) {
        for (const [k, v] of Object.entries(value)) {
            if (k.startsWith("x-")) ext[k] = v;
        }
    }
    return ext;
}

export function applyLayoutDraft(
    raw: Record<string, unknown>,
    draft: BuilderLayoutDraft | undefined,
): void {
    const existing = isPlainObject(raw["layout"])
        ? deepClone(raw["layout"])
        : {};
    const existingSpanExt = extractExtensionEntries(existing["span"]);
    const existingStartExt = extractExtensionEntries(existing["start"]);

    if (!draft) {
        if (Object.keys(existingSpanExt).length > 0) {
            existing["span"] = existingSpanExt;
        } else {
            delete existing["span"];
        }
        if (Object.keys(existingStartExt).length > 0) {
            existing["start"] = existingStartExt;
        } else {
            delete existing["start"];
        }
        delete existing["newRow"];
        delete existing["justify"];
        delete existing["align"];
        delete existing["order"];
        if (Object.keys(existing).length > 0) {
            raw["layout"] = existing;
        } else {
            delete raw["layout"];
        }
        return;
    }

    const bpSpan: Record<string, SpanValue> = {};
    if (draft.spanXs !== undefined) bpSpan["xs"] = draft.spanXs;
    if (draft.spanSm !== undefined) bpSpan["sm"] = draft.spanSm;
    if (draft.spanMd !== undefined) bpSpan["md"] = draft.spanMd;
    if (draft.spanLg !== undefined) bpSpan["lg"] = draft.spanLg;
    if (draft.spanXl !== undefined) bpSpan["xl"] = draft.spanXl;

    if (Object.keys(bpSpan).length > 0) {
        existing["span"] = { ...existingSpanExt, ...bpSpan };
    } else if (draft.spanAll !== undefined) {
        existing["span"] = draft.spanAll;
    } else if (Object.keys(existingSpanExt).length > 0) {
        existing["span"] = existingSpanExt;
    } else {
        delete existing["span"];
    }

    const bpStart: Record<string, number> = {};
    if (draft.startXs !== undefined) bpStart["xs"] = draft.startXs;
    if (draft.startSm !== undefined) bpStart["sm"] = draft.startSm;
    if (draft.startMd !== undefined) bpStart["md"] = draft.startMd;
    if (draft.startLg !== undefined) bpStart["lg"] = draft.startLg;
    if (draft.startXl !== undefined) bpStart["xl"] = draft.startXl;

    if (Object.keys(bpStart).length > 0) {
        existing["start"] = { ...existingStartExt, ...bpStart };
    } else if (draft.startAll !== undefined) {
        existing["start"] = draft.startAll;
    } else if (Object.keys(existingStartExt).length > 0) {
        existing["start"] = existingStartExt;
    } else {
        delete existing["start"];
    }

    if (draft.newRow) {
        existing["newRow"] = true;
    } else {
        delete existing["newRow"];
    }

    if (draft.justify !== undefined) {
        existing["justify"] = draft.justify;
    } else {
        delete existing["justify"];
    }

    if (draft.align !== undefined) {
        existing["align"] = draft.align;
    } else {
        delete existing["align"];
    }

    if (draft.order !== undefined && Number.isFinite(draft.order)) {
        existing["order"] = draft.order;
    } else {
        delete existing["order"];
    }

    if (Object.keys(existing).length > 0) {
        raw["layout"] = existing;
    } else {
        delete raw["layout"];
    }
}

function applySimpleVisibleWhen(
    raw: Record<string, unknown>,
    visibleWhenPath: string,
    visibleWhenValue: string,
): void {
    const prev = parseSimpleVisibleWhen(raw);
    const prevPath = prev ? prev.path : "";
    const prevVal = prev ? prev.value : "";
    if (visibleWhenPath === prevPath && visibleWhenValue === prevVal) return;

    const existingConditions = isPlainObject(raw["conditions"])
        ? { ...raw["conditions"] }
        : {};
    const condPath = visibleWhenPath.trim();
    if (condPath) {
        const operand =
            prev !== null && visibleWhenValue === prevVal
                ? prev.operand
                : parseLiteralValue(visibleWhenValue);
        existingConditions["visible"] = {
            lang: "json-logic",
            expr: {
                "==": [{ var: condPath }, operand],
            },
        };
    } else if (prev !== null) {
        delete existingConditions["visible"];
    }

    if (Object.keys(existingConditions).length > 0) {
        raw["conditions"] = existingConditions;
    } else {
        delete raw["conditions"];
    }
}

export function nodeToFieldDraft(node: FieldNode): BuilderFieldDraft {
    const raw = node as unknown as Record<string, unknown>;
    const ui = isPlainObject(raw["ui"]) ? raw["ui"] : undefined;
    const conds = isPlainObject(raw["conditions"])
        ? raw["conditions"]
        : undefined;
    const optionsObj = isPlainObject(raw["options"])
        ? raw["options"]
        : undefined;
    const options: BuilderOption[] = [];
    if (
        optionsObj?.["source"] === "static" &&
        Array.isArray(optionsObj["items"])
    ) {
        for (const item of optionsObj["items"]) {
            if (!isPlainObject(item)) continue;
            const value =
                typeof item["value"] === "string" ||
                typeof item["value"] === "number" ||
                typeof item["value"] === "boolean"
                    ? String(item["value"])
                    : "";
            const label =
                typeof item["label"] === "string" ? item["label"] : value;
            options.push({ value, label });
        }
    }

    const vis = parseSimpleVisibleWhen(raw);
    const rawGranularity = raw["granularity"];
    const granularity =
        rawGranularity === "date" ||
        rawGranularity === "time" ||
        rawGranularity === "date-time"
            ? rawGranularity
            : undefined;

    return {
        id: node.id,
        fieldType: (node.fieldType as BuilderFieldType) ?? "text",
        label: readLocalizedString(raw["label"]),
        description: readLocalizedString(raw["description"]),
        placeholder: readLocalizedString(raw["placeholder"]),
        required: conds?.["required"] === true,
        readOnly: conds?.["readOnly"] === true,
        disabled: conds?.["disabled"] === true,
        variant: typeof ui?.["variant"] === "string" ? ui["variant"] : "",
        options,
        visibleWhenPath: vis?.path ?? "",
        visibleWhenValue: vis?.value ?? "",
        min: typeof raw["min"] === "number" ? raw["min"] : undefined,
        max: typeof raw["max"] === "number" ? raw["max"] : undefined,
        step: typeof raw["step"] === "number" ? raw["step"] : undefined,
        precision:
            typeof raw["precision"] === "number" ? raw["precision"] : undefined,
        minLength:
            typeof raw["minLength"] === "number" ? raw["minLength"] : undefined,
        maxLength:
            typeof raw["maxLength"] === "number" ? raw["maxLength"] : undefined,
        granularity,
        layout: extractLayoutDraft(raw["layout"]),
    };
}

export function fieldDraftToNode(
    draft: BuilderFieldDraft,
    existing?: FieldNode,
): FieldNode {
    const prevType = existing?.fieldType;
    const prevDraft = existing ? nodeToFieldDraft(existing) : null;
    const typeChanged =
        existing !== undefined &&
        prevType !== undefined &&
        prevType !== draft.fieldType;
    const raw: Record<string, unknown> = existing
        ? deepClone(existing as unknown as Record<string, unknown>)
        : {};

    raw["kind"] = "field";
    raw["id"] = draft.id;
    raw["fieldType"] = draft.fieldType;

    if (typeChanged) {
        delete raw["defaultValue"];
        delete raw["format"];
        delete raw["pattern"];
        delete raw["computed"];
        delete raw["granularity"];
        if (
            draft.fieldType !== "choice" &&
            draft.fieldType !== "multi-choice"
        ) {
            delete raw["options"];
        }
    }

    writeLocalizedField(raw, "label", draft.label);
    writeLocalizedField(raw, "description", draft.description);

    const existingConditions: Record<string, unknown> = isPlainObject(
        raw["conditions"],
    )
        ? { ...raw["conditions"] }
        : {};
    if (draft.required) {
        existingConditions["required"] = true;
    } else if (typeof existingConditions["required"] === "boolean") {
        delete existingConditions["required"];
    }
    if (draft.readOnly !== undefined) {
        if (draft.readOnly) {
            existingConditions["readOnly"] = true;
        } else if (typeof existingConditions["readOnly"] === "boolean") {
            delete existingConditions["readOnly"];
        }
    }
    if (draft.disabled !== undefined) {
        if (draft.disabled) {
            existingConditions["disabled"] = true;
        } else if (typeof existingConditions["disabled"] === "boolean") {
            delete existingConditions["disabled"];
        }
    }
    if (Object.keys(existingConditions).length > 0) {
        raw["conditions"] = existingConditions;
    } else {
        delete raw["conditions"];
    }

    if (draft.fieldType === "text") {
        writeLocalizedField(raw, "placeholder", draft.placeholder);
        if (draft.minLength !== undefined && Number.isFinite(draft.minLength)) {
            raw["minLength"] = draft.minLength;
        } else if (prevDraft?.minLength !== undefined) {
            delete raw["minLength"];
        }
        if (draft.maxLength !== undefined && Number.isFinite(draft.maxLength)) {
            raw["maxLength"] = draft.maxLength;
        } else if (prevDraft?.maxLength !== undefined) {
            delete raw["maxLength"];
        }
    } else {
        delete raw["placeholder"];
        delete raw["minLength"];
        delete raw["maxLength"];
    }

    if (draft.fieldType === "number") {
        if (draft.min !== undefined && Number.isFinite(draft.min)) {
            raw["min"] = draft.min;
        } else if (prevDraft?.min !== undefined) {
            delete raw["min"];
        }
        if (draft.max !== undefined && Number.isFinite(draft.max)) {
            raw["max"] = draft.max;
        } else if (prevDraft?.max !== undefined) {
            delete raw["max"];
        }
        if (draft.step !== undefined && Number.isFinite(draft.step)) {
            raw["step"] = draft.step;
        } else if (prevDraft?.step !== undefined) {
            delete raw["step"];
        }
        if (draft.precision !== undefined && Number.isFinite(draft.precision)) {
            raw["precision"] = draft.precision;
        } else if (prevDraft?.precision !== undefined) {
            delete raw["precision"];
        }
    } else {
        delete raw["min"];
        delete raw["max"];
        delete raw["step"];
        delete raw["precision"];
    }

    const ui: Record<string, unknown> = isPlainObject(raw["ui"])
        ? { ...raw["ui"] }
        : {};
    const nextVariant = typeChanged ? "" : draft.variant.trim();
    if (nextVariant) {
        ui["variant"] = nextVariant;
    } else {
        delete ui["variant"];
    }
    if (Object.keys(ui).length > 0) {
        raw["ui"] = ui;
    } else {
        delete raw["ui"];
    }

    if (draft.fieldType === "date-time") {
        if (draft.granularity) {
            raw["granularity"] = draft.granularity;
        } else if (!raw["granularity"]) {
            raw["granularity"] = "date";
        }
    } else {
        delete raw["granularity"];
    }

    if (draft.fieldType === "asset" || draft.fieldType === "multi-asset") {
        if (typeof raw["storeId"] !== "string" || !raw["storeId"].trim()) {
            raw["storeId"] = "default";
        }
        if (draft.fieldType !== "multi-asset") {
            delete raw["maxFiles"];
        }
    } else {
        delete raw["storeId"];
        delete raw["accept"];
        delete raw["maxBytes"];
        delete raw["maxFiles"];
        delete raw["concurrency"];
    }

    if (draft.fieldType === "choice" || draft.fieldType === "multi-choice") {
        const existingOpts = isPlainObject(raw["options"])
            ? raw["options"]
            : undefined;
        if (!existingOpts) {
            const items = draft.options
                .filter((o) => o.value.trim().length > 0)
                .map((o) => ({
                    value: o.value.trim(),
                    label: o.label.trim() || o.value.trim(),
                }));
            raw["options"] = {
                source: "static",
                items:
                    items.length > 0
                        ? items
                        : [
                              { value: "option-1", label: "Option 1" },
                              { value: "option-2", label: "Option 2" },
                          ],
            };
        } else if (existingOpts["source"] === "static") {
            const prevDraftOptions = existing
                ? nodeToFieldDraft(existing).options
                : null;
            const optionsUnchanged =
                prevDraftOptions !== null &&
                prevDraftOptions.length === draft.options.length &&
                prevDraftOptions.every(
                    (o, i) =>
                        o.value === draft.options[i]?.value &&
                        o.label === draft.options[i]?.label,
                );
            if (!optionsUnchanged) {
                const existingItems = Array.isArray(existingOpts["items"])
                    ? existingOpts["items"].filter(isPlainObject)
                    : [];
                const stringifyOptionValue = (v: unknown): string =>
                    typeof v === "string"
                        ? v
                        : typeof v === "number" || typeof v === "boolean"
                          ? String(v)
                          : "";
                let mergedItems: Record<string, unknown>[];
                if (draft.options.length > 0) {
                    const usedExisting = new Set<number>();
                    const matchedIndices: (number | null)[] = draft.options.map(
                        () => null,
                    );
                    const claim = (
                        draftIdx: number,
                        existingIdx: number,
                    ): void => {
                        usedExisting.add(existingIdx);
                        matchedIndices[draftIdx] = existingIdx;
                    };

                    // Pass 1: exact (value, label) matches.
                    draft.options.forEach((opt, idx) => {
                        const label = opt.label || opt.value.trim() || "Option";
                        const trimmedValue = opt.value.trim();
                        const found = existingItems.findIndex(
                            (item, eIdx) =>
                                !usedExisting.has(eIdx) &&
                                stringifyOptionValue(item["value"]) ===
                                    trimmedValue &&
                                item["label"] === label,
                        );
                        if (found !== -1) claim(idx, found);
                    });

                    // Pass 2: exact label matches (preserves untouched items even on slug collision).
                    draft.options.forEach((opt, idx) => {
                        if (matchedIndices[idx] !== null) return;
                        const label = opt.label || opt.value.trim() || "Option";
                        const found = existingItems.findIndex(
                            (item, eIdx) =>
                                !usedExisting.has(eIdx) &&
                                item["label"] === label,
                        );
                        if (found !== -1) claim(idx, found);
                    });

                    // Pass 3: same-index positional match for in-place label renames.
                    draft.options.forEach((_opt, idx) => {
                        if (matchedIndices[idx] !== null) return;
                        if (
                            idx < existingItems.length &&
                            !usedExisting.has(idx)
                        ) {
                            claim(idx, idx);
                        }
                    });

                    // Pass 4: remaining exact value matches.
                    draft.options.forEach((opt, idx) => {
                        if (matchedIndices[idx] !== null) return;
                        const trimmedValue = opt.value.trim();
                        const found = existingItems.findIndex(
                            (item, eIdx) =>
                                !usedExisting.has(eIdx) &&
                                stringifyOptionValue(item["value"]) ===
                                    trimmedValue,
                        );
                        if (found !== -1) claim(idx, found);
                    });

                    mergedItems = draft.options.map((opt, idx) => {
                        const label = opt.label || opt.value.trim() || "Option";
                        const trimmedValue = opt.value.trim();
                        const matchIdx = matchedIndices[idx] ?? null;
                        if (matchIdx !== null) {
                            const existingItem = existingItems[matchIdx];
                            const existingValue = existingItem?.["value"];
                            const nextValue =
                                trimmedValue ===
                                stringifyOptionValue(existingValue)
                                    ? existingValue
                                    : trimmedValue || "option";
                            return {
                                ...existingItem,
                                value: nextValue,
                                label,
                            };
                        }
                        return {
                            value: trimmedValue || "option",
                            label,
                        };
                    });
                } else {
                    mergedItems = [
                        { value: "option-1", label: "Option 1" },
                        { value: "option-2", label: "Option 2" },
                    ];
                }
                raw["options"] = {
                    ...existingOpts,
                    source: "static",
                    items: mergedItems,
                };
            }
        }
    }

    applySimpleVisibleWhen(raw, draft.visibleWhenPath, draft.visibleWhenValue);
    applyLayoutDraft(raw, draft.layout);

    return raw as unknown as FieldNode;
}

export function nodeToGroupDraft(node: GroupNode): BuilderGroupDraft {
    const raw = node as unknown as Record<string, unknown>;
    const vis = parseSimpleVisibleWhen(raw);
    const isStep = isWizardStepNode(node);
    const dataScope = raw["dataScope"] === true;
    return {
        id: node.id,
        label: readLocalizedString(raw["label"]),
        step: isStep,
        dataScope,
        tracks: extractContainerTracks(raw["layout"]),
        columns: extractContainerColumns(raw["layout"]),
        visibleWhenPath: vis?.path ?? "",
        visibleWhenValue: vis?.value ?? "",
        layout: extractLayoutDraft(raw["layout"]),
    };
}

export function groupDraftToNode(
    draft: BuilderGroupDraft,
    existing?: GroupNode,
): GroupNode {
    const raw: Record<string, unknown> = existing
        ? deepClone(existing as unknown as Record<string, unknown>)
        : { kind: "group", nodes: [] };
    raw["kind"] = "group";
    raw["id"] = draft.id;
    writeLocalizedField(raw, "label", draft.label);

    if (draft.dataScope) {
        raw["dataScope"] = true;
    } else {
        delete raw["dataScope"];
    }

    const pluginOptions = isPlainObject(raw["pluginOptions"])
        ? { ...raw["pluginOptions"] }
        : {};
    if (draft.step) {
        const existingWiz = isPlainObject(pluginOptions["wizard@1"])
            ? { ...pluginOptions["wizard@1"] }
            : {};
        pluginOptions["wizard@1"] = { ...existingWiz, step: true };
        raw["pluginOptions"] = pluginOptions;
    } else if (isPlainObject(pluginOptions["wizard@1"])) {
        const nextWiz = { ...pluginOptions["wizard@1"] };
        delete nextWiz["step"];
        if (Object.keys(nextWiz).length > 0) {
            pluginOptions["wizard@1"] = nextWiz;
        } else {
            delete pluginOptions["wizard@1"];
        }
        if (Object.keys(pluginOptions).length > 0) {
            raw["pluginOptions"] = pluginOptions;
        } else {
            delete raw["pluginOptions"];
        }
    }

    applySimpleVisibleWhen(raw, draft.visibleWhenPath, draft.visibleWhenValue);
    applyLayoutDraft(raw, draft.layout);
    applyContainerColumns(raw, draft.columns);
    applyContainerTracks(raw, draft.tracks);

    if (!Array.isArray(raw["nodes"])) {
        raw["nodes"] = [];
    }
    return raw as unknown as GroupNode;
}

export function nodeToContentDraft(node: ContentNode): BuilderContentDraft {
    const raw = node as unknown as Record<string, unknown>;
    const vis = parseSimpleVisibleWhen(raw);
    const ui = isPlainObject(raw["ui"]) ? raw["ui"] : undefined;
    const rawTone = ui?.["tone"] ?? raw["tone"];
    const tone: BuilderContentDraft["tone"] =
        rawTone === "info" ||
        rawTone === "warning" ||
        rawTone === "error" ||
        rawTone === "success"
            ? rawTone
            : rawTone === "danger"
              ? "error"
              : "neutral";
    return {
        id: node.id,
        label: readLocalizedString(raw["label"]),
        description: readLocalizedString(raw["description"]),
        tone,
        visibleWhenPath: vis?.path ?? "",
        visibleWhenValue: vis?.value ?? "",
        layout: extractLayoutDraft(raw["layout"]),
    };
}

export function contentDraftToNode(
    draft: BuilderContentDraft,
    existing?: ContentNode,
): ContentNode {
    const raw: Record<string, unknown> = existing
        ? deepClone(existing as unknown as Record<string, unknown>)
        : { kind: "content" };
    raw["kind"] = "content";
    raw["id"] = draft.id;
    writeLocalizedField(raw, "label", draft.label);
    writeLocalizedField(raw, "description", draft.description);
    delete raw["tone"];

    const ui = isPlainObject(raw["ui"]) ? { ...raw["ui"] } : {};
    ui["variant"] =
        typeof ui["variant"] === "string" ? ui["variant"] : "callout";
    if (draft.tone !== "neutral") {
        ui["tone"] = draft.tone;
    } else {
        delete ui["tone"];
    }
    raw["ui"] = ui;

    applySimpleVisibleWhen(raw, draft.visibleWhenPath, draft.visibleWhenValue);
    applyLayoutDraft(raw, draft.layout);
    return raw as unknown as ContentNode;
}

export function nodeToArrayDraft(node: ArrayNode): BuilderArrayDraft {
    const raw = node as unknown as Record<string, unknown>;
    const vis = parseSimpleVisibleWhen(raw);
    const constraints = isPlainObject(raw["constraints"])
        ? raw["constraints"]
        : undefined;
    const item = isPlainObject(raw["item"]) ? raw["item"] : undefined;
    const itemIsGroup = item?.["kind"] === "group";
    const minItems =
        typeof raw["minItems"] === "number"
            ? raw["minItems"]
            : typeof constraints?.["minItems"] === "number"
              ? constraints["minItems"]
              : undefined;
    const maxItems =
        typeof raw["maxItems"] === "number"
            ? raw["maxItems"]
            : typeof constraints?.["maxItems"] === "number"
              ? constraints["maxItems"]
              : undefined;
    return {
        id: node.id,
        label: readLocalizedString(raw["label"]),
        minItems,
        maxItems,
        itemIsGroup,
        itemTracks: itemIsGroup
            ? extractContainerTracks(item?.["layout"])
            : undefined,
        itemColumns: itemIsGroup
            ? extractContainerColumns(item?.["layout"])
            : undefined,
        visibleWhenPath: vis?.path ?? "",
        visibleWhenValue: vis?.value ?? "",
        layout: extractLayoutDraft(raw["layout"]),
    };
}

export function arrayDraftToNode(
    draft: BuilderArrayDraft,
    existing?: ArrayNode,
): ArrayNode {
    const raw: Record<string, unknown> = existing
        ? deepClone(existing as unknown as Record<string, unknown>)
        : {
              kind: "array",
              item: {
                  kind: "group",
                  id: "item",
                  nodes: [],
              },
          };
    raw["kind"] = "array";
    raw["id"] = draft.id;
    writeLocalizedField(raw, "label", draft.label);

    if (draft.minItems !== undefined && Number.isFinite(draft.minItems)) {
        raw["minItems"] = Math.max(0, Math.round(draft.minItems));
    } else {
        delete raw["minItems"];
    }
    if (draft.maxItems !== undefined && Number.isFinite(draft.maxItems)) {
        raw["maxItems"] = Math.max(0, Math.round(draft.maxItems));
    } else {
        delete raw["maxItems"];
    }
    if (isPlainObject(raw["constraints"])) {
        const constraints = { ...raw["constraints"] };
        delete constraints["minItems"];
        delete constraints["maxItems"];
        if (Object.keys(constraints).length > 0) {
            raw["constraints"] = constraints;
        } else {
            delete raw["constraints"];
        }
    }

    if (isPlainObject(raw["item"]) && raw["item"]["kind"] === "group") {
        const nextItem: Record<string, unknown> = { ...raw["item"] };
        applyContainerColumns(nextItem, draft.itemColumns);
        applyContainerTracks(nextItem, draft.itemTracks);
        raw["item"] = nextItem;
    }

    applySimpleVisibleWhen(raw, draft.visibleWhenPath, draft.visibleWhenValue);
    applyLayoutDraft(raw, draft.layout);
    return raw as unknown as ArrayNode;
}

const BUILTIN_BUILDER_FIELD_TYPES = new Set<string>([
    "text",
    "number",
    "boolean",
    "date-time",
    "choice",
    "multi-choice",
    "asset",
    "multi-asset",
]);

export function nodeToDraft(node: Node): BuilderNodeDraft | null {
    switch (node.kind) {
        case "field":
            if (!BUILTIN_BUILDER_FIELD_TYPES.has(node.fieldType)) {
                return null;
            }
            return { kind: "field", draft: nodeToFieldDraft(node) };
        case "group":
            return { kind: "group", draft: nodeToGroupDraft(node) };
        case "array":
            return { kind: "array", draft: nodeToArrayDraft(node) };
        case "content":
            return { kind: "content", draft: nodeToContentDraft(node) };
        default:
            return null;
    }
}

export function draftToNode(draft: BuilderNodeDraft, existing?: Node): Node {
    switch (draft.kind) {
        case "field":
            return fieldDraftToNode(
                draft.draft,
                existing?.kind === "field" ? existing : undefined,
            );
        case "group":
            return groupDraftToNode(
                draft.draft,
                existing?.kind === "group" ? existing : undefined,
            );
        case "array":
            return arrayDraftToNode(
                draft.draft,
                existing?.kind === "array" ? existing : undefined,
            );
        case "content":
            return contentDraftToNode(
                draft.draft,
                existing?.kind === "content" ? existing : undefined,
            );
    }
}
