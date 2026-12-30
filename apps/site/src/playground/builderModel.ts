import { needsRowBreak, solveGridLayout } from "@formgraph/layout-web";
import type {
    ContainerColumns,
    FormSchema,
    LayoutAlignment,
    LayoutBreakpoint,
    LayoutHints,
    Node,
    SpanValue,
} from "@formgraph/schema";

export type BuilderFieldType =
    | "text"
    | "number"
    | "boolean"
    | "date-time"
    | "choice"
    | "multi-choice";

export type BuilderAddKind =
    | BuilderFieldType
    | "group"
    | "step"
    | "array"
    | "content";

export interface BuilderOption {
    readonly value: string;
    readonly label: string;
}

export interface BuilderLayoutDraft {
    readonly spanAll?: SpanValue | undefined;
    readonly spanXs?: SpanValue | undefined;
    readonly spanSm?: SpanValue | undefined;
    readonly spanMd?: SpanValue | undefined;
    readonly spanLg?: SpanValue | undefined;
    readonly spanXl?: SpanValue | undefined;
    readonly startAll?: number | undefined;
    readonly startXs?: number | undefined;
    readonly startSm?: number | undefined;
    readonly startMd?: number | undefined;
    readonly startLg?: number | undefined;
    readonly startXl?: number | undefined;
    readonly newRow?: boolean | undefined;
    readonly justify?: LayoutAlignment | undefined;
    readonly align?: LayoutAlignment | undefined;
    readonly order?: number | undefined;
}

export interface BuilderFieldDraft {
    readonly id: string;
    readonly fieldType: BuilderFieldType;
    readonly label: string;
    readonly description: string;
    readonly placeholder: string;
    readonly required: boolean;
    readonly readOnly?: boolean;
    readonly disabled?: boolean;
    readonly variant: string;
    readonly options: readonly BuilderOption[];
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly min?: number | undefined;
    readonly max?: number | undefined;
    readonly step?: number | undefined;
    readonly precision?: number | undefined;
    readonly minLength?: number | undefined;
    readonly maxLength?: number | undefined;
    readonly granularity?: "date" | "time" | "date-time" | undefined;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderGroupDraft {
    readonly id: string;
    readonly label: string;
    readonly step: boolean;
    readonly dataScope: boolean;
    readonly tracks?: number | undefined;
    readonly columns?: ContainerColumns | undefined;
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderContentDraft {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly tone: "neutral" | "info" | "warning" | "error" | "success";
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderArrayDraft {
    readonly id: string;
    readonly label: string;
    readonly minItems?: number | undefined;
    readonly maxItems?: number | undefined;
    readonly itemIsGroup: boolean;
    readonly itemTracks?: number | undefined;
    readonly itemColumns?: ContainerColumns | undefined;
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderSchemaState {
    readonly formId: string;
    readonly title: string;
    readonly tracks?: number | undefined;
    readonly columns?: ContainerColumns | undefined;
    readonly nodes: readonly Node[];
}

const LAYOUT_BREAKPOINT_KEYS: readonly LayoutBreakpoint[] = [
    "xs",
    "sm",
    "md",
    "lg",
    "xl",
];

function clampLayoutTrackValue(value: unknown, maxTracks: number): unknown {
    if (value === "full") return "full";
    if (typeof value === "number" && Number.isFinite(value)) {
        return Math.min(maxTracks, Math.max(1, Math.round(value)));
    }
    if (isPlainObject(value)) {
        const next: Record<string, unknown> = { ...value };
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = next[bp];
            if (typeof v === "number" && Number.isFinite(v)) {
                next[bp] = Math.min(maxTracks, Math.max(1, Math.round(v)));
            }
        }
        return next;
    }
    return value;
}

function clampNodeLayoutToTracks(node: Node, maxTracks: number): Node {
    const raw = node as unknown as Record<string, unknown>;
    if (!isPlainObject(raw["layout"])) return node;
    const prevLayout = raw["layout"];
    if (prevLayout["span"] === undefined && prevLayout["start"] === undefined) {
        return node;
    }
    const nextLayout: Record<string, unknown> = { ...prevLayout };
    if (prevLayout["span"] !== undefined) {
        nextLayout["span"] = clampLayoutTrackValue(
            prevLayout["span"],
            maxTracks,
        );
    }
    if (prevLayout["start"] !== undefined) {
        nextLayout["start"] = clampLayoutTrackValue(
            prevLayout["start"],
            maxTracks,
        );
    }
    return { ...raw, layout: nextLayout } as unknown as Node;
}

export function extractContainerTracks(rawLayout: unknown): number | undefined {
    if (!isPlainObject(rawLayout)) return undefined;
    const t = rawLayout["tracks"];
    if (typeof t === "number" && Number.isFinite(t) && t >= 1) {
        return Math.max(1, Math.round(t));
    }
    return undefined;
}

export function applyContainerTracks(
    target: Record<string, unknown>,
    tracks: number | undefined,
): void {
    const existingLayout = isPlainObject(target["layout"])
        ? { ...target["layout"] }
        : {};
    const prevEffectiveTracks = extractContainerTracks(existingLayout) ?? 12;
    const effectiveTracks =
        typeof tracks === "number" && Number.isFinite(tracks) && tracks >= 1
            ? Math.max(1, Math.round(tracks))
            : 12;

    if (typeof tracks === "number" && Number.isFinite(tracks) && tracks >= 1) {
        existingLayout["tracks"] = effectiveTracks;
    } else {
        delete existingLayout["tracks"];
    }

    const effectiveTracksChanged = effectiveTracks !== prevEffectiveTracks;

    if (effectiveTracksChanged && existingLayout["columns"] !== undefined) {
        existingLayout["columns"] = clampLayoutTrackValue(
            existingLayout["columns"],
            effectiveTracks,
        );
    }

    if (Object.keys(existingLayout).length > 0) {
        target["layout"] = existingLayout;
    } else {
        delete target["layout"];
    }

    if (effectiveTracksChanged && Array.isArray(target["nodes"])) {
        target["nodes"] = (target["nodes"] as Node[]).map((child) =>
            clampNodeLayoutToTracks(child, effectiveTracks),
        );
    }
}

export function extractContainerColumns(
    rawLayout: unknown,
): ContainerColumns | undefined {
    if (!isPlainObject(rawLayout)) return undefined;
    const cols = rawLayout["columns"];
    if (typeof cols === "number" && Number.isFinite(cols) && cols >= 1) {
        return Math.round(cols);
    }
    if (isPlainObject(cols)) {
        const result: Record<string, unknown> = {};
        let hasAny = false;
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = cols[bp];
            if (typeof v === "number" && Number.isFinite(v) && v >= 1) {
                result[bp] = Math.round(v);
                hasAny = true;
            }
        }
        for (const [k, v] of Object.entries(cols)) {
            if (k.startsWith("x-")) {
                result[k] = v;
                hasAny = true;
            }
        }
        return hasAny ? (result as ContainerColumns) : undefined;
    }
    return undefined;
}

export function applyContainerColumns(
    target: Record<string, unknown>,
    columns: ContainerColumns | undefined,
): void {
    const existingLayout = isPlainObject(target["layout"])
        ? { ...target["layout"] }
        : {};
    const existingExtensions: Record<string, unknown> = {};
    if (isPlainObject(existingLayout["columns"])) {
        for (const [k, v] of Object.entries(existingLayout["columns"])) {
            if (k.startsWith("x-")) {
                existingExtensions[k] = v;
            }
        }
    }
    if (
        typeof columns === "number" &&
        Number.isFinite(columns) &&
        columns >= 1
    ) {
        existingLayout["columns"] = Math.round(columns);
        target["layout"] = existingLayout;
        return;
    }
    if (isPlainObject(columns)) {
        const normalized: Record<string, unknown> = { ...existingExtensions };
        let hasAny = false;
        for (const bp of LAYOUT_BREAKPOINT_KEYS) {
            const v = (columns as Record<string, unknown>)[bp];
            if (typeof v === "number" && Number.isFinite(v) && v >= 1) {
                normalized[bp] = Math.round(v);
                hasAny = true;
            }
        }
        for (const [k, v] of Object.entries(columns)) {
            if (k.startsWith("x-")) {
                normalized[k] = v;
                hasAny = true;
            }
        }
        if (hasAny) {
            existingLayout["columns"] = normalized;
            target["layout"] = existingLayout;
            return;
        }
    }
    delete existingLayout["columns"];
    if (Object.keys(existingLayout).length > 0) {
        target["layout"] = existingLayout;
    } else {
        delete target["layout"];
    }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isValidBuilderNode(entry: unknown): entry is Node {
    if (!isPlainObject(entry)) return false;
    if (typeof entry["kind"] !== "string" || typeof entry["id"] !== "string") {
        return false;
    }
    if (entry["kind"] === "field") {
        const opts = entry["options"];
        if (
            isPlainObject(opts) &&
            opts["source"] === "static" &&
            Array.isArray(opts["items"])
        ) {
            for (const item of opts["items"]) {
                if (!isPlainObject(item) || !("value" in item)) return false;
            }
        }
    }
    return true;
}

function isScalarVisibleOperand(
    v: unknown,
): v is string | number | boolean | null {
    return (
        v === null ||
        typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "boolean"
    );
}

const VALID_ID_PATTERN = /^[A-Za-z0-9_.-]+$/;

export function validateBuilderId(
    id: string,
    options?: {
        readonly siblingIds?: readonly string[];
        readonly label?: string;
    },
): string | undefined {
    const label = options?.label ?? "ID";
    if (id.trim().length === 0) {
        return `${label} is required`;
    }
    if (/[\s/]/.test(id)) {
        return `${label} cannot contain spaces or "/"`;
    }
    if (!VALID_ID_PATTERN.test(id)) {
        return `${label} may only use letters, numbers, "_", "-", or "."`;
    }
    if (options?.siblingIds?.includes(id)) {
        return `Duplicate ID "${id}"`;
    }
    return undefined;
}

export function parseSchemaForBuilder(
    schemaText: string,
): BuilderSchemaState | null {
    try {
        const parsed = JSON.parse(schemaText) as Partial<FormSchema>;
        if (
            !isPlainObject(parsed) ||
            !Array.isArray(parsed.nodes) ||
            !parsed.nodes.every(isValidBuilderNode)
        ) {
            return null;
        }
        return {
            formId: typeof parsed.formId === "string" ? parsed.formId : "",
            title: typeof parsed.title === "string" ? parsed.title : "",
            tracks: extractContainerTracks(parsed.layout),
            columns: extractContainerColumns(parsed.layout),
            nodes: parsed.nodes as readonly Node[],
        };
    } catch {
        return null;
    }
}

function stringifyOptionValue(v: unknown): string {
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    return "";
}

export function isEditableFieldNode(node: Node): boolean {
    if (!node || typeof node !== "object" || node.kind !== "field") {
        return false;
    }
    return (
        node.fieldType === "text" ||
        node.fieldType === "number" ||
        node.fieldType === "boolean" ||
        node.fieldType === "date-time" ||
        node.fieldType === "choice" ||
        node.fieldType === "multi-choice"
    );
}

function extractSimpleVisibleCondition(
    raw: Record<string, unknown> | undefined,
): { path: string; operand: string | number | boolean | null } | null {
    const conds =
        raw && isPlainObject(raw["conditions"]) ? raw["conditions"] : undefined;
    const visible =
        conds && isPlainObject(conds["visible"]) ? conds["visible"] : undefined;
    if (visible?.["lang"] === "json-logic" && isPlainObject(visible["expr"])) {
        const eq = visible["expr"]["=="];
        if (Array.isArray(eq) && eq.length === 2) {
            const left = eq[0];
            const right = eq[1];
            if (
                isPlainObject(left) &&
                typeof left["var"] === "string" &&
                isScalarVisibleOperand(right)
            ) {
                return { path: left["var"], operand: right };
            }
        }
    }
    return null;
}

function asLayoutAlignment(v: unknown): LayoutAlignment | undefined {
    return v === "start" || v === "center" || v === "end" || v === "stretch"
        ? v
        : undefined;
}

function extractLayoutDraft(raw: Record<string, unknown>): BuilderLayoutDraft {
    const layout = isPlainObject(raw["layout"]) ? raw["layout"] : undefined;
    const rawSpan = layout?.["span"];
    const rawStart = layout?.["start"];
    const span = isPlainObject(rawSpan) ? rawSpan : undefined;
    const start = isPlainObject(rawStart) ? rawStart : undefined;
    const asCol = (v: unknown): number | undefined =>
        typeof v === "number" && Number.isFinite(v) && v >= 1
            ? Math.max(1, Math.round(v))
            : undefined;
    const asSpan = (v: unknown): SpanValue | undefined =>
        v === "full" ? "full" : asCol(v);
    return {
        spanAll: asSpan(rawSpan),
        spanXs: asSpan(span?.["xs"]),
        spanSm: asSpan(span?.["sm"]),
        spanMd: asSpan(span?.["md"]),
        spanLg: asSpan(span?.["lg"]),
        spanXl: asSpan(span?.["xl"]),
        startAll: asCol(rawStart),
        startXs: asCol(start?.["xs"]),
        startSm: asCol(start?.["sm"]),
        startMd: asCol(start?.["md"]),
        startLg: asCol(start?.["lg"]),
        startXl: asCol(start?.["xl"]),
        newRow: layout?.["newRow"] === true ? true : undefined,
        justify: asLayoutAlignment(layout?.["justify"]),
        align: asLayoutAlignment(layout?.["align"]),
        order:
            typeof layout?.["order"] === "number" &&
            Number.isFinite(layout["order"])
                ? layout["order"]
                : undefined,
    };
}

function applyLayoutDraft(
    base: Record<string, unknown>,
    draft: BuilderLayoutDraft | undefined,
): void {
    if (!draft) return;
    const existingLayout = isPlainObject(base["layout"])
        ? { ...base["layout"] }
        : {};
    const existingSpan = isPlainObject(existingLayout["span"])
        ? { ...existingLayout["span"] }
        : {};
    const existingStart = isPlainObject(existingLayout["start"])
        ? { ...existingLayout["start"] }
        : {};

    const setColKey = (
        target: Record<string, unknown>,
        key: "xs" | "sm" | "md" | "lg" | "xl",
        val: number | undefined,
    ) => {
        if (typeof val === "number" && Number.isFinite(val) && val >= 1) {
            target[key] = Math.max(1, Math.round(val));
        } else {
            delete target[key];
        }
    };

    const setSpanKey = (
        target: Record<string, unknown>,
        key: "xs" | "sm" | "md" | "lg" | "xl",
        val: SpanValue | undefined,
    ) => {
        if (val === "full") {
            target[key] = "full";
        } else if (
            typeof val === "number" &&
            Number.isFinite(val) &&
            val >= 1
        ) {
            target[key] = Math.max(1, Math.round(val));
        } else {
            delete target[key];
        }
    };

    if (draft.spanAll === "full") {
        existingLayout["span"] = "full";
    } else if (
        typeof draft.spanAll === "number" &&
        Number.isFinite(draft.spanAll) &&
        draft.spanAll >= 1
    ) {
        existingLayout["span"] = Math.max(1, Math.round(draft.spanAll));
    } else {
        setSpanKey(existingSpan, "xs", draft.spanXs);
        setSpanKey(existingSpan, "sm", draft.spanSm);
        setSpanKey(existingSpan, "md", draft.spanMd);
        setSpanKey(existingSpan, "lg", draft.spanLg);
        setSpanKey(existingSpan, "xl", draft.spanXl);

        if (Object.keys(existingSpan).length > 0) {
            existingLayout["span"] = existingSpan;
        } else {
            delete existingLayout["span"];
        }
    }

    if (
        typeof draft.startAll === "number" &&
        Number.isFinite(draft.startAll) &&
        draft.startAll >= 1
    ) {
        existingLayout["start"] = Math.max(1, Math.round(draft.startAll));
    } else {
        setColKey(existingStart, "xs", draft.startXs);
        setColKey(existingStart, "sm", draft.startSm);
        setColKey(existingStart, "md", draft.startMd);
        setColKey(existingStart, "lg", draft.startLg);
        setColKey(existingStart, "xl", draft.startXl);

        if (Object.keys(existingStart).length > 0) {
            existingLayout["start"] = existingStart;
        } else {
            delete existingLayout["start"];
        }
    }

    if (draft.newRow === true) {
        existingLayout["newRow"] = true;
    } else {
        delete existingLayout["newRow"];
    }

    if (asLayoutAlignment(draft.justify)) {
        existingLayout["justify"] = draft.justify;
    } else {
        delete existingLayout["justify"];
    }

    if (asLayoutAlignment(draft.align)) {
        existingLayout["align"] = draft.align;
    } else {
        delete existingLayout["align"];
    }

    if (typeof draft.order === "number" && Number.isFinite(draft.order)) {
        existingLayout["order"] = draft.order;
    } else {
        delete existingLayout["order"];
    }

    if (Object.keys(existingLayout).length > 0) {
        base["layout"] = existingLayout;
    } else {
        delete base["layout"];
    }
}

export function nodeToBuilderDraft(node: Node): BuilderFieldDraft | null {
    if (!isEditableFieldNode(node) || node.kind !== "field") return null;
    const raw = node as Record<string, unknown>;
    const ui = isPlainObject(raw["ui"]) ? raw["ui"] : undefined;
    const rawOptions = isPlainObject(raw["options"])
        ? raw["options"]
        : undefined;
    const options: BuilderOption[] =
        rawOptions?.["source"] === "static" &&
        Array.isArray(rawOptions["items"])
            ? rawOptions["items"].filter(isPlainObject).map((item) => ({
                  value: stringifyOptionValue(item["value"]),
                  label:
                      typeof item["label"] === "string"
                          ? item["label"]
                          : stringifyOptionValue(item["value"]),
              }))
            : [];

    const conds = isPlainObject(raw["conditions"])
        ? raw["conditions"]
        : undefined;
    const simpleVisible = extractSimpleVisibleCondition(raw);
    const visibleWhenPath = simpleVisible ? simpleVisible.path : "";
    const visibleWhenValue = simpleVisible
        ? simpleVisible.operand === null
            ? ""
            : String(simpleVisible.operand)
        : "";

    return {
        id: node.id,
        fieldType: node.fieldType as BuilderFieldType,
        label: typeof raw["label"] === "string" ? raw["label"] : "",
        description:
            typeof raw["description"] === "string" ? raw["description"] : "",
        placeholder:
            typeof raw["placeholder"] === "string" ? raw["placeholder"] : "",
        required: conds?.["required"] === true,
        readOnly: conds?.["readOnly"] === true,
        disabled: conds?.["disabled"] === true,
        variant: typeof ui?.["variant"] === "string" ? ui["variant"] : "",
        options,
        visibleWhenPath,
        visibleWhenValue,
        min: typeof raw["min"] === "number" ? raw["min"] : undefined,
        max: typeof raw["max"] === "number" ? raw["max"] : undefined,
        step: typeof raw["step"] === "number" ? raw["step"] : undefined,
        precision:
            typeof raw["precision"] === "number" ? raw["precision"] : undefined,
        minLength:
            typeof raw["minLength"] === "number" ? raw["minLength"] : undefined,
        maxLength:
            typeof raw["maxLength"] === "number" ? raw["maxLength"] : undefined,
        granularity:
            raw["granularity"] === "date" ||
            raw["granularity"] === "time" ||
            raw["granularity"] === "date-time"
                ? raw["granularity"]
                : undefined,
        layout: extractLayoutDraft(raw),
    };
}

function parseConditionValue(raw: string): string | number | boolean {
    if (raw === "true") return true;
    if (raw === "false") return false;
    if (raw !== "" && !Number.isNaN(Number(raw))) return Number(raw);
    return raw;
}

function optionsEqual(
    a: readonly BuilderOption[],
    b: readonly BuilderOption[],
): boolean {
    if (a.length !== b.length) return false;
    return a.every(
        (opt, i) => opt.value === b[i]?.value && opt.label === b[i]?.label,
    );
}

function applyTextProperty(
    base: Record<string, unknown>,
    key: "label" | "description" | "placeholder",
    draftValue: string,
    existingRaw: Record<string, unknown> | undefined,
): void {
    if (draftValue.length > 0) {
        base[key] = draftValue;
    } else if (existingRaw && isPlainObject(existingRaw[key])) {
        // Preserve localized text object when the user did not enter a string override.
        base[key] = existingRaw[key];
    } else {
        delete base[key];
    }
}

export function builderDraftToNode(
    draft: BuilderFieldDraft,
    existing?: Node,
): Node {
    const existingRaw =
        existing && existing.kind === "field"
            ? (existing as unknown as Record<string, unknown>)
            : undefined;
    const prevDraft = existing ? nodeToBuilderDraft(existing) : null;
    const fieldTypeChanged =
        existingRaw !== undefined &&
        existingRaw["fieldType"] !== draft.fieldType;
    const base: Record<string, unknown> = existingRaw
        ? { ...existingRaw }
        : { kind: "field" };

    base["kind"] = "field";
    base["id"] = draft.id;
    base["fieldType"] = draft.fieldType;

    if (fieldTypeChanged) {
        delete base["defaultValue"];
        delete base["format"];
        delete base["pattern"];
        delete base["computed"];
    }

    applyTextProperty(base, "label", draft.label, existingRaw);
    applyTextProperty(base, "description", draft.description, existingRaw);

    if (draft.fieldType === "text") {
        applyTextProperty(base, "placeholder", draft.placeholder, existingRaw);
        if (typeof draft.minLength === "number") {
            base["minLength"] = draft.minLength;
        } else if (prevDraft?.minLength !== undefined) {
            delete base["minLength"];
        }
        if (typeof draft.maxLength === "number") {
            base["maxLength"] = draft.maxLength;
        } else if (prevDraft?.maxLength !== undefined) {
            delete base["maxLength"];
        }
    } else {
        delete base["placeholder"];
        delete base["minLength"];
        delete base["maxLength"];
    }

    if (draft.fieldType === "number") {
        if (typeof draft.min === "number") base["min"] = draft.min;
        else if (prevDraft?.min !== undefined) delete base["min"];
        if (typeof draft.max === "number") base["max"] = draft.max;
        else if (prevDraft?.max !== undefined) delete base["max"];
        if (typeof draft.step === "number") base["step"] = draft.step;
        else if (prevDraft?.step !== undefined) delete base["step"];
        if (typeof draft.precision === "number") {
            base["precision"] = draft.precision;
        } else if (prevDraft?.precision !== undefined) {
            delete base["precision"];
        }
    } else {
        delete base["min"];
        delete base["max"];
        delete base["step"];
        delete base["precision"];
    }

    const existingUi = isPlainObject(base["ui"]) ? { ...base["ui"] } : {};
    const nextVariant = fieldTypeChanged ? "" : draft.variant.trim();
    if (nextVariant) {
        existingUi["variant"] = nextVariant;
        base["ui"] = existingUi;
    } else {
        delete existingUi["variant"];
        if (Object.keys(existingUi).length > 0) base["ui"] = existingUi;
        else delete base["ui"];
    }

    if (draft.fieldType === "date-time") {
        if (draft.granularity) base["granularity"] = draft.granularity;
        else if (!base["granularity"]) base["granularity"] = "date";
    } else {
        delete base["granularity"];
    }

    if (draft.fieldType === "choice" || draft.fieldType === "multi-choice") {
        const existingOptions = isPlainObject(base["options"])
            ? base["options"]
            : undefined;
        // Preserve non-static options and unedited static options (including
        // filter, disableWhen, item disabled/meta/group, and typed values).
        if (!existingOptions) {
            base["options"] = {
                source: "static",
                items:
                    draft.options.length > 0
                        ? draft.options.map((opt) => ({
                              value: opt.value.trim() || "option",
                              label: opt.label || opt.value.trim() || "Option",
                          }))
                        : [
                              { value: "option-1", label: "Option 1" },
                              { value: "option-2", label: "Option 2" },
                          ],
            };
        } else if (
            existingOptions["source"] === "static" &&
            (!prevDraft || !optionsEqual(draft.options, prevDraft.options))
        ) {
            const existingItems = Array.isArray(existingOptions["items"])
                ? existingOptions["items"].filter(isPlainObject)
                : [];
            let mergedItems: Record<string, unknown>[];
            if (draft.options.length > 0) {
                const usedExisting = new Set<number>();
                const matchedIndices: (number | null)[] = draft.options.map(
                    () => null,
                );
                const claim = (draftIdx: number, existingIdx: number): void => {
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

                // Pass 2: exact label matches (preserves untouched items even
                // if another renamed item's synthesized slug collides with their value).
                draft.options.forEach((opt, idx) => {
                    if (matchedIndices[idx] !== null) return;
                    const label = opt.label || opt.value.trim() || "Option";
                    const found = existingItems.findIndex(
                        (item, eIdx) =>
                            !usedExisting.has(eIdx) && item["label"] === label,
                    );
                    if (found !== -1) claim(idx, found);
                });

                // Pass 3: same-index positional match for in-place label renames.
                draft.options.forEach((_opt, idx) => {
                    if (matchedIndices[idx] !== null) return;
                    if (idx < existingItems.length && !usedExisting.has(idx)) {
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
                    const matchIdx = matchedIndices[idx] ?? null;
                    if (matchIdx !== null) {
                        return { ...existingItems[matchIdx], label };
                    }
                    return {
                        value: opt.value.trim() || "option",
                        label,
                    };
                });
            } else {
                mergedItems = [
                    { value: "option-1", label: "Option 1" },
                    { value: "option-2", label: "Option 2" },
                ];
            }
            base["options"] = {
                ...existingOptions,
                source: "static",
                items: mergedItems,
            };
        }
    } else {
        delete base["options"];
    }

    const existingConditions = isPlainObject(base["conditions"])
        ? { ...base["conditions"] }
        : {};
    const existingRequired = existingConditions["required"];
    if (draft.required) {
        existingConditions["required"] = true;
    } else if (
        existingRequired === undefined ||
        typeof existingRequired === "boolean"
    ) {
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

    const prevVisible = extractSimpleVisibleCondition(existingRaw);
    const visibleUnchanged =
        prevDraft !== null &&
        draft.visibleWhenPath === prevDraft.visibleWhenPath &&
        draft.visibleWhenValue === prevDraft.visibleWhenValue;
    if (!visibleUnchanged) {
        if (draft.visibleWhenPath.trim()) {
            const operand =
                prevDraft !== null &&
                prevVisible !== null &&
                draft.visibleWhenValue === prevDraft.visibleWhenValue
                    ? prevVisible.operand
                    : parseConditionValue(draft.visibleWhenValue.trim());
            existingConditions["visible"] = {
                lang: "json-logic",
                expr: {
                    "==": [{ var: draft.visibleWhenPath.trim() }, operand],
                },
            };
        } else if (prevDraft !== null && prevDraft.visibleWhenPath !== "") {
            delete existingConditions["visible"];
        }
    }

    if (Object.keys(existingConditions).length > 0) {
        base["conditions"] = existingConditions;
    } else {
        delete base["conditions"];
    }

    applyLayoutDraft(base, draft.layout);

    return base as unknown as Node;
}

export function createNewFieldDraft(
    fieldType: BuilderFieldType,
    existingIds: readonly string[],
): BuilderFieldDraft {
    const prefix = fieldType.replace(/[^a-z]/g, "");
    let index = 1;
    let id = `${prefix}${index}`;
    const used = new Set(existingIds);
    while (used.has(id)) {
        index += 1;
        id = `${prefix}${index}`;
    }

    return {
        id,
        fieldType,
        label: `New ${fieldType} field`,
        description: "",
        placeholder: "",
        required: false,
        variant: fieldType === "boolean" ? "switch" : "",
        options:
            fieldType === "choice" || fieldType === "multi-choice"
                ? [
                      { value: "a", label: "Option A" },
                      { value: "b", label: "Option B" },
                  ]
                : [],
        visibleWhenPath: "",
        visibleWhenValue: "",
    };
}

export function updateSchemaJsonWithNodes(
    schemaText: string,
    updater: (schema: Record<string, unknown>, structure: Node[]) => void,
): string | null {
    try {
        const parsed = JSON.parse(schemaText) as Record<string, unknown>;
        if (!parsed || typeof parsed !== "object") return null;
        const structure = Array.isArray(parsed["nodes"])
            ? ([...(parsed["nodes"] as Node[])] as Node[])
            : [];
        updater(parsed, structure);
        parsed["nodes"] = structure;
        return `${JSON.stringify(parsed, null, 2)}\n`;
    } catch {
        return null;
    }
}

function makeUniqueId(prefix: string, existingIds: readonly string[]): string {
    const clean = prefix.replace(/[^a-zA-Z0-9_-]/g, "") || "node";
    const used = new Set(existingIds);
    let idx = 1;
    let candidate = `${clean}${idx}`;
    while (used.has(candidate)) {
        idx += 1;
        candidate = `${clean}${idx}`;
    }
    return candidate;
}

export function isWizardStepNode(node: unknown): boolean {
    if (!isPlainObject(node)) return false;
    const pluginOptions = node["pluginOptions"];
    if (!isPlainObject(pluginOptions)) return false;
    const wiz = pluginOptions["wizard@1"];
    return isPlainObject(wiz) && wiz["step"] === true;
}

export function createNewNode(
    kind: BuilderAddKind,
    existingIds: readonly string[],
): Node {
    if (kind === "group" || kind === "step") {
        const id = makeUniqueId(
            kind === "step" ? "step" : "section",
            existingIds,
        );
        return {
            kind: "group",
            id,
            label: kind === "step" ? "New Step" : "New Section",
            dataScope: true,
            ...(kind === "step"
                ? { pluginOptions: { "wizard@1": { step: true } } }
                : {}),
            nodes: [builderDraftToNode(createNewFieldDraft("text", []))],
        } as unknown as Node;
    }
    if (kind === "content") {
        const id = makeUniqueId("callout", existingIds);
        return {
            kind: "content",
            id,
            label: "Note",
            description: "Helpful context for the user.",
            ui: { variant: "callout", tone: "info" },
        } as unknown as Node;
    }
    if (kind === "array") {
        const id = makeUniqueId("items", existingIds);
        return {
            kind: "array",
            id,
            label: "Items",
            minItems: 0,
            item: {
                kind: "group",
                id: "item",
                nodes: [builderDraftToNode(createNewFieldDraft("text", []))],
            },
        } as unknown as Node;
    }
    return builderDraftToNode(createNewFieldDraft(kind, existingIds));
}

export function duplicateNode(
    node: Node,
    existingIds: readonly string[],
): Node {
    const copy = structuredClone(node) as unknown as Record<string, unknown>;
    const baseId =
        typeof copy["id"] === "string" ? `${copy["id"]}Copy` : "copy";
    const used = new Set(existingIds);
    let candidate = baseId;
    let idx = 2;
    while (used.has(candidate)) {
        candidate = `${baseId}${idx}`;
        idx += 1;
    }
    copy["id"] = candidate;
    return copy as unknown as Node;
}

function applySimpleVisibility(
    base: Record<string, unknown>,
    existingRaw: Record<string, unknown>,
    visibleWhenPath: string,
    visibleWhenValue: string,
): void {
    const prev = extractSimpleVisibleCondition(existingRaw);
    const prevPath = prev ? prev.path : "";
    const prevVal = prev
        ? prev.operand === null
            ? ""
            : String(prev.operand)
        : "";
    if (visibleWhenPath === prevPath && visibleWhenValue === prevVal) return;

    const existingConditions = isPlainObject(base["conditions"])
        ? { ...base["conditions"] }
        : {};
    if (visibleWhenPath.trim()) {
        const operand =
            prev !== null && visibleWhenValue === prevVal
                ? prev.operand
                : parseConditionValue(visibleWhenValue.trim());
        existingConditions["visible"] = {
            lang: "json-logic",
            expr: {
                "==": [{ var: visibleWhenPath.trim() }, operand],
            },
        };
    } else if (prevPath !== "") {
        delete existingConditions["visible"];
    }
    if (Object.keys(existingConditions).length > 0) {
        base["conditions"] = existingConditions;
    } else {
        delete base["conditions"];
    }
}

export function nodeToGroupDraft(node: Node): BuilderGroupDraft | null {
    if (node.kind !== "group") return null;
    const raw = node as unknown as Record<string, unknown>;
    const simpleVisible = extractSimpleVisibleCondition(raw);
    return {
        id: node.id,
        label: typeof raw["label"] === "string" ? raw["label"] : "",
        step: isWizardStepNode(raw),
        dataScope: raw["dataScope"] === true,
        tracks: extractContainerTracks(raw["layout"]),
        columns: extractContainerColumns(raw["layout"]),
        visibleWhenPath: simpleVisible ? simpleVisible.path : "",
        visibleWhenValue: simpleVisible
            ? simpleVisible.operand === null
                ? ""
                : String(simpleVisible.operand)
            : "",
        layout: extractLayoutDraft(raw),
    };
}

export function groupDraftToNode(
    draft: BuilderGroupDraft,
    existing: Node,
): Node {
    const existingRaw = existing as unknown as Record<string, unknown>;
    const base: Record<string, unknown> = { ...existingRaw };
    base["id"] = draft.id;
    applyTextProperty(base, "label", draft.label, existingRaw);
    const nextPluginOptions = isPlainObject(base["pluginOptions"])
        ? { ...base["pluginOptions"] }
        : {};
    if (draft.step) {
        nextPluginOptions["wizard@1"] = { step: true };
        base["pluginOptions"] = nextPluginOptions;
    } else {
        delete nextPluginOptions["wizard@1"];
        if (Object.keys(nextPluginOptions).length > 0) {
            base["pluginOptions"] = nextPluginOptions;
        } else {
            delete base["pluginOptions"];
        }
    }
    delete base["step"];
    if (draft.dataScope) base["dataScope"] = true;
    else delete base["dataScope"];
    applySimpleVisibility(
        base,
        existingRaw,
        draft.visibleWhenPath,
        draft.visibleWhenValue,
    );
    applyLayoutDraft(base, draft.layout);
    applyContainerColumns(base, draft.columns);
    applyContainerTracks(base, draft.tracks);
    return base as unknown as Node;
}

export function nodeToContentDraft(node: Node): BuilderContentDraft | null {
    if (node.kind !== "content") return null;
    const raw = node as unknown as Record<string, unknown>;
    const ui = isPlainObject(raw["ui"]) ? raw["ui"] : undefined;
    const rawTone = ui?.["tone"];
    const tone: BuilderContentDraft["tone"] =
        rawTone === "info" ||
        rawTone === "warning" ||
        rawTone === "error" ||
        rawTone === "success"
            ? rawTone
            : rawTone === "danger"
              ? "error"
              : "neutral";
    const simpleVisible = extractSimpleVisibleCondition(raw);
    return {
        id: node.id,
        label: typeof raw["label"] === "string" ? raw["label"] : "",
        description:
            typeof raw["description"] === "string" ? raw["description"] : "",
        tone,
        visibleWhenPath: simpleVisible ? simpleVisible.path : "",
        visibleWhenValue: simpleVisible
            ? simpleVisible.operand === null
                ? ""
                : String(simpleVisible.operand)
            : "",
        layout: extractLayoutDraft(raw),
    };
}

export function contentDraftToNode(
    draft: BuilderContentDraft,
    existing: Node,
): Node {
    const existingRaw = existing as unknown as Record<string, unknown>;
    const base: Record<string, unknown> = { ...existingRaw };
    base["id"] = draft.id;
    applyTextProperty(base, "label", draft.label, existingRaw);
    applyTextProperty(base, "description", draft.description, existingRaw);
    const ui = isPlainObject(base["ui"]) ? { ...base["ui"] } : {};
    ui["variant"] =
        typeof ui["variant"] === "string" ? ui["variant"] : "callout";
    if (draft.tone === "neutral") delete ui["tone"];
    else ui["tone"] = draft.tone;
    base["ui"] = ui;
    applySimpleVisibility(
        base,
        existingRaw,
        draft.visibleWhenPath,
        draft.visibleWhenValue,
    );
    applyLayoutDraft(base, draft.layout);
    return base as unknown as Node;
}

export function nodeToArrayDraft(node: Node): BuilderArrayDraft | null {
    if (node.kind !== "array") return null;
    const raw = node as unknown as Record<string, unknown>;
    const simpleVisible = extractSimpleVisibleCondition(raw);
    const rawItem = isPlainObject(raw["item"]) ? raw["item"] : null;
    const itemIsGroup = rawItem !== null && rawItem["kind"] === "group";
    return {
        id: node.id,
        label: typeof raw["label"] === "string" ? raw["label"] : "",
        minItems:
            typeof raw["minItems"] === "number" ? raw["minItems"] : undefined,
        maxItems:
            typeof raw["maxItems"] === "number" ? raw["maxItems"] : undefined,
        itemIsGroup,
        itemTracks: itemIsGroup
            ? extractContainerTracks(rawItem["layout"])
            : undefined,
        itemColumns: itemIsGroup
            ? extractContainerColumns(rawItem["layout"])
            : undefined,
        visibleWhenPath: simpleVisible ? simpleVisible.path : "",
        visibleWhenValue: simpleVisible
            ? simpleVisible.operand === null
                ? ""
                : String(simpleVisible.operand)
            : "",
        layout: extractLayoutDraft(raw),
    };
}

export function arrayDraftToNode(
    draft: BuilderArrayDraft,
    existing: Node,
): Node {
    const existingRaw = existing as unknown as Record<string, unknown>;
    const base: Record<string, unknown> = { ...existingRaw };
    base["id"] = draft.id;
    applyTextProperty(base, "label", draft.label, existingRaw);
    if (typeof draft.minItems === "number") base["minItems"] = draft.minItems;
    else delete base["minItems"];
    if (typeof draft.maxItems === "number") base["maxItems"] = draft.maxItems;
    else delete base["maxItems"];
    applySimpleVisibility(
        base,
        existingRaw,
        draft.visibleWhenPath,
        draft.visibleWhenValue,
    );
    applyLayoutDraft(base, draft.layout);
    if (
        draft.itemIsGroup &&
        isPlainObject(existingRaw["item"]) &&
        existingRaw["item"]["kind"] === "group"
    ) {
        const itemClone: Record<string, unknown> = structuredClone(
            existingRaw["item"],
        );
        applyContainerColumns(itemClone, draft.itemColumns);
        applyContainerTracks(itemClone, draft.itemTracks);
        base["item"] = itemClone;
    }
    return base as unknown as Node;
}

export function isProviderBackedChoice(node: Node): string | null {
    if (node.kind !== "field") return null;
    const raw = node as unknown as Record<string, unknown>;
    const opts = isPlainObject(raw["options"]) ? raw["options"] : undefined;
    if (
        opts?.["source"] === "provider" &&
        typeof opts["providerId"] === "string"
    ) {
        return opts["providerId"];
    }
    return null;
}

function findChildArrayAtPath(
    structure: Node[],
    parentPath: readonly string[],
): Node[] | null {
    let currentList: Node[] = structure;
    for (const seg of parentPath) {
        const container = currentList.find((n) => n.id === seg) as
            | Record<string, unknown>
            | undefined;
        if (!container) return null;
        if (
            container["kind"] === "group" &&
            Array.isArray(container["nodes"])
        ) {
            currentList = container["nodes"] as Node[];
        } else if (
            container["kind"] === "array" &&
            isPlainObject(container["item"]) &&
            Array.isArray(container["item"]["nodes"])
        ) {
            currentList = container["item"]["nodes"] as Node[];
        } else {
            return null;
        }
    }
    return currentList;
}

export function reorderSchemaNode(
    schemaText: string,
    parentPath: readonly string[],
    fromId: string,
    toId: string,
): string | null {
    if (fromId === toId) return null;
    return updateSchemaJsonWithNodes(schemaText, (_schema, structure) => {
        const list = findChildArrayAtPath(structure, parentPath);
        if (!list) return;
        const fromIdx = list.findIndex((n) => n.id === fromId);
        const toIdx = list.findIndex((n) => n.id === toId);
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
        const [moved] = list.splice(fromIdx, 1);
        if (moved) list.splice(toIdx, 0, moved);
    });
}

export function resolveContainerTracksAtPath(
    state: BuilderSchemaState,
    parentPath: readonly string[],
): number {
    if (parentPath.length === 0) {
        return state.tracks ?? 12;
    }
    const parentInfo = findNodeAtPath(state.nodes, parentPath);
    if (!parentInfo) return 12;
    const raw = parentInfo.node as unknown as Record<string, unknown>;
    if (raw["kind"] === "group") {
        return extractContainerTracks(raw["layout"]) ?? 12;
    }
    if (raw["kind"] === "array" && isPlainObject(raw["item"])) {
        return extractContainerTracks(raw["item"]["layout"]) ?? 12;
    }
    return 12;
}

export function resizeSchemaNodeSpan(
    schemaText: string,
    nodePath: readonly string[],
    span: number,
    breakpoint?: LayoutBreakpoint,
): string | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    return updateSchemaJsonWithNodes(schemaText, (schema, structure) => {
        let maxTracks = 12;
        if (parentPath.length === 0) {
            maxTracks = extractContainerTracks(schema["layout"]) ?? 12;
        } else {
            const parentInfo = findNodeAtPath(structure, parentPath);
            if (parentInfo) {
                const pRaw = parentInfo.node as unknown as Record<
                    string,
                    unknown
                >;
                if (pRaw["kind"] === "group") {
                    maxTracks = extractContainerTracks(pRaw["layout"]) ?? 12;
                } else if (
                    pRaw["kind"] === "array" &&
                    isPlainObject(pRaw["item"])
                ) {
                    maxTracks =
                        extractContainerTracks(pRaw["item"]["layout"]) ?? 12;
                }
            }
        }
        const clamped = Math.min(maxTracks, Math.max(1, Math.round(span)));
        const list = findChildArrayAtPath(structure, parentPath);
        if (!list) return;
        const idx = list.findIndex((n) => n.id === targetId);
        if (idx === -1) return;
        const raw = { ...(list[idx] as unknown as Record<string, unknown>) };
        const prevLayout = isPlainObject(raw["layout"])
            ? { ...raw["layout"] }
            : {};
        if (breakpoint) {
            if (
                typeof prevLayout["span"] === "number" ||
                prevLayout["span"] === "full"
            ) {
                if (breakpoint === "xs") {
                    prevLayout["span"] = clamped;
                } else {
                    prevLayout["span"] = {
                        xs: prevLayout["span"],
                        [breakpoint]: clamped,
                    };
                }
            } else {
                const prevSpan = isPlainObject(prevLayout["span"])
                    ? { ...prevLayout["span"] }
                    : {};
                prevSpan[breakpoint] = clamped;
                prevLayout["span"] = prevSpan;
            }
        } else if (
            typeof prevLayout["span"] === "number" ||
            prevLayout["span"] === "full"
        ) {
            prevLayout["span"] = clamped;
        } else {
            const prevSpan = isPlainObject(prevLayout["span"])
                ? { ...prevLayout["span"] }
                : {};
            prevSpan["sm"] = clamped;
            if (typeof prevSpan["md"] === "number" || prevSpan["md"] === "full")
                prevSpan["md"] = clamped;
            if (typeof prevSpan["lg"] === "number" || prevSpan["lg"] === "full")
                prevSpan["lg"] = clamped;
            if (typeof prevSpan["xl"] === "number" || prevSpan["xl"] === "full")
                prevSpan["xl"] = clamped;
            prevLayout["span"] = prevSpan;
        }
        raw["layout"] = prevLayout;
        list[idx] = raw as unknown as Node;
    });
}

export interface FoundNodeInfo {
    readonly node: Node;
    readonly siblings: readonly Node[];
    readonly parentPath: readonly string[];
    readonly index: number;
}

export function findNodeAtPath(
    nodes: readonly Node[],
    path: readonly string[],
): FoundNodeInfo | null {
    if (path.length === 0) return null;
    let currentList: readonly Node[] = nodes;
    for (let i = 0; i < path.length; i += 1) {
        const seg = path[i]!;
        const idx = currentList.findIndex((n) => n.id === seg);
        if (idx === -1) return null;
        const found = currentList[idx]!;
        if (i === path.length - 1) {
            return {
                node: found,
                siblings: currentList,
                parentPath: path.slice(0, -1),
                index: idx,
            };
        }
        const raw = found as unknown as Record<string, unknown>;
        if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
            currentList = raw["nodes"] as Node[];
        } else if (
            raw["kind"] === "array" &&
            isPlainObject(raw["item"]) &&
            Array.isArray(raw["item"]["nodes"])
        ) {
            currentList = raw["item"]["nodes"] as Node[];
        } else {
            return null;
        }
    }
    return null;
}

export function insertSchemaNode(
    schemaText: string,
    parentPath: readonly string[],
    index: number | null,
    kind: BuilderAddKind,
): {
    readonly schemaText: string;
    readonly insertedPath: readonly string[];
} | null {
    let insertedId: string | null = null;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (_schema, structure) => {
            const list = findChildArrayAtPath(structure, parentPath);
            if (!list) return;
            const created = createNewNode(
                kind,
                list.map((n) => n.id),
            );
            insertedId = created.id;
            const pos =
                index === null
                    ? list.length
                    : Math.max(0, Math.min(list.length, index));
            list.splice(pos, 0, created);
        },
    );
    if (!nextText || !insertedId) return null;
    return {
        schemaText: nextText,
        insertedPath: [...parentPath, insertedId],
    };
}

function isDescendantOrSelfPath(
    candidatePath: readonly string[],
    ancestorPath: readonly string[],
): boolean {
    if (candidatePath.length < ancestorPath.length) return false;
    for (let i = 0; i < ancestorPath.length; i += 1) {
        if (candidatePath[i] !== ancestorPath[i]) return false;
    }
    return true;
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

function isDataNodeInScope(node: Node): boolean {
    if (node.kind === "content") return false;
    if (node.kind === "group") return node.dataScope === true;
    return true;
}

function findDataScopeNodes(
    structure: readonly Node[],
    targetParentPath: readonly string[],
): readonly Node[] {
    let scopeNodes: readonly Node[] = structure;
    let currentList: readonly Node[] = structure;
    for (const seg of targetParentPath) {
        const node = currentList.find((n) => n.id === seg);
        if (!node) return scopeNodes;
        if (node.kind === "group") {
            if (node.dataScope === true) {
                scopeNodes = node.nodes;
            }
            currentList = node.nodes;
        } else if (node.kind === "array") {
            if (node.item.kind === "group") {
                scopeNodes = node.item.nodes;
                currentList = node.item.nodes;
            } else {
                scopeNodes = [node.item];
                currentList = [];
            }
        } else {
            return scopeNodes;
        }
    }
    return scopeNodes;
}

function collectDirectScopeDataKeys(
    nodes: readonly Node[],
    out: Set<string>,
    exclude?: ReadonlySet<Node>,
): void {
    for (const node of nodes) {
        if (exclude?.has(node)) continue;
        if (node.kind === "content") continue;
        if (node.kind === "group" && node.dataScope !== true) {
            collectDirectScopeDataKeys(node.nodes, out, exclude);
        } else {
            out.add(node.id);
        }
    }
}

function resolveMovedNodeCollisions(
    node: Node,
    siblingIds: readonly string[],
    scopeDataKeys: Set<string>,
): Node {
    const isData = isDataNodeInScope(node);
    const forbidden = isData ? [...siblingIds, ...scopeDataKeys] : siblingIds;
    let nextId = node.id;
    if (forbidden.includes(nextId)) {
        nextId = makeUniqueId(nextId, forbidden);
    }
    if (isData) {
        scopeDataKeys.add(nextId);
        if (nextId === node.id) return node;
        return {
            ...(node as unknown as Record<string, unknown>),
            id: nextId,
        } as unknown as Node;
    }
    if (node.kind === "group" && node.dataScope !== true) {
        const childSiblingIds = node.nodes.map((c) => c.id);
        let childrenChanged = false;
        const nextChildren = node.nodes.map((child, idx) => {
            const otherSiblings = childSiblingIds.filter((_, i) => i !== idx);
            const resolved = resolveMovedNodeCollisions(
                child,
                otherSiblings,
                scopeDataKeys,
            );
            if (resolved !== child) {
                childrenChanged = true;
                childSiblingIds[idx] = resolved.id;
            }
            return resolved;
        });
        if (nextId === node.id && !childrenChanged) return node;
        return {
            ...(node as unknown as Record<string, unknown>),
            id: nextId,
            nodes: nextChildren,
        } as unknown as Node;
    }
    if (nextId === node.id) return node;
    return {
        ...(node as unknown as Record<string, unknown>),
        id: nextId,
    } as unknown as Node;
}

export function moveSchemaNode(
    schemaText: string,
    sourceParentPath: readonly string[],
    nodeId: string,
    targetParentPath: readonly string[],
    targetIndex: number,
): {
    readonly schemaText: string;
    readonly movedPath: readonly string[];
} | null {
    const sourceNodePath = [...sourceParentPath, nodeId];
    if (isDescendantOrSelfPath(targetParentPath, sourceNodePath)) {
        return null;
    }
    let movedId: string | null = null;
    let changed = false;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (schema, structure) => {
            const sourceList = findChildArrayAtPath(
                structure,
                sourceParentPath,
            );
            const targetList = findChildArrayAtPath(
                structure,
                targetParentPath,
            );
            if (!sourceList || !targetList) return;
            const fromIdx = sourceList.findIndex((n) => n.id === nodeId);
            if (fromIdx === -1) return;

            const isSameContainer = samePath(
                sourceParentPath,
                targetParentPath,
            );
            const clampedRawTarget = Math.max(
                0,
                Math.min(targetList.length, targetIndex),
            );
            if (
                isSameContainer &&
                (clampedRawTarget === fromIdx ||
                    clampedRawTarget === fromIdx + 1)
            ) {
                return;
            }

            const [moved] = sourceList.splice(fromIdx, 1);
            if (!moved) return;

            let nodeToInsert = moved;
            if (!isSameContainer) {
                const targetIds = targetList.map((n) => n.id);
                const scopeNodes = findDataScopeNodes(
                    structure,
                    targetParentPath,
                );
                const scopeDataKeys = new Set<string>();
                collectDirectScopeDataKeys(scopeNodes, scopeDataKeys);
                nodeToInsert = resolveMovedNodeCollisions(
                    moved,
                    targetIds,
                    scopeDataKeys,
                );
                let targetTracks = 12;
                if (targetParentPath.length === 0) {
                    targetTracks =
                        extractContainerTracks(schema["layout"]) ?? 12;
                } else {
                    const targetParentInfo = findNodeAtPath(
                        structure,
                        targetParentPath,
                    );
                    if (targetParentInfo) {
                        const pRaw = targetParentInfo.node as unknown as Record<
                            string,
                            unknown
                        >;
                        if (pRaw["kind"] === "group") {
                            targetTracks =
                                extractContainerTracks(pRaw["layout"]) ?? 12;
                        } else if (
                            pRaw["kind"] === "array" &&
                            isPlainObject(pRaw["item"])
                        ) {
                            targetTracks =
                                extractContainerTracks(
                                    pRaw["item"]["layout"],
                                ) ?? 12;
                        }
                    }
                }
                nodeToInsert = clampNodeLayoutToTracks(
                    nodeToInsert,
                    targetTracks,
                );
            }

            const adjustedIndex =
                isSameContainer && fromIdx < clampedRawTarget
                    ? clampedRawTarget - 1
                    : clampedRawTarget;
            targetList.splice(
                Math.max(0, Math.min(targetList.length, adjustedIndex)),
                0,
                nodeToInsert,
            );
            movedId = nodeToInsert.id;
            changed = true;
        },
    );
    if (!nextText || !changed || !movedId) return null;
    return {
        schemaText: nextText,
        movedPath: [...targetParentPath, movedId],
    };
}

export function deleteSchemaNode(
    schemaText: string,
    nodePath: readonly string[],
): string | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    let removed = false;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (_schema, structure) => {
            const list = findChildArrayAtPath(structure, parentPath);
            if (!list) return;
            const idx = list.findIndex((n) => n.id === targetId);
            if (idx === -1) return;
            list.splice(idx, 1);
            removed = true;
        },
    );
    return removed ? nextText : null;
}

export function duplicateSchemaNode(
    schemaText: string,
    nodePath: readonly string[],
): {
    readonly schemaText: string;
    readonly duplicatedPath: readonly string[];
} | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    let createdId: string | null = null;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (_schema, structure) => {
            const list = findChildArrayAtPath(structure, parentPath);
            if (!list) return;
            const idx = list.findIndex((n) => n.id === targetId);
            if (idx === -1) return;
            const copy = duplicateNode(
                list[idx]!,
                list.map((n) => n.id),
            );
            createdId = copy.id;
            list.splice(idx + 1, 0, copy);
        },
    );
    if (!nextText || !createdId) return null;
    return {
        schemaText: nextText,
        duplicatedPath: [...parentPath, createdId],
    };
}

export function updateSchemaNodeAtPath(
    schemaText: string,
    nodePath: readonly string[],
    updater: (node: Node) => Node,
): {
    readonly schemaText: string;
    readonly nextPath: readonly string[];
} | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    let updatedId: string | null = null;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (_schema, structure) => {
            const list = findChildArrayAtPath(structure, parentPath);
            if (!list) return;
            const idx = list.findIndex((n) => n.id === targetId);
            if (idx === -1) return;
            const nextNode = updater(list[idx]!);
            if (
                nextNode.id !== targetId &&
                (!nextNode.id.trim() ||
                    list.some(
                        (sibling, sIdx) =>
                            sIdx !== idx && sibling.id === nextNode.id,
                    ))
            ) {
                return;
            }
            list[idx] = nextNode;
            updatedId = nextNode.id;
        },
    );
    if (!nextText || !updatedId) return null;
    return {
        schemaText: nextText,
        nextPath: [...parentPath, updatedId],
    };
}

export interface DesignSchemaResult {
    readonly schema: FormSchema;
    readonly conditionalPaths: ReadonlySet<string>;
}

function isExpressionObject(value: unknown): boolean {
    return (
        isPlainObject(value) &&
        typeof value["lang"] === "string" &&
        "expr" in value
    );
}

function stripLocalizableExpressions(raw: Record<string, unknown>): void {
    for (const key of [
        "label",
        "description",
        "placeholder",
        "helperText",
        "addLabel",
        "removeLabel",
        "emptyMessage",
    ]) {
        const val = raw[key];
        if (isPlainObject(val) && isPlainObject(val["params"])) {
            const hasExpr = Object.values(val["params"]).some(
                isExpressionObject,
            );
            if (hasExpr) {
                if (typeof val["default"] === "string") {
                    raw[key] = val["default"];
                } else {
                    delete val["params"];
                }
            }
        }
    }
}

function createDesignPlaceholderItem(item: unknown): unknown {
    if (!isPlainObject(item)) return {};
    if (item["kind"] === "group") return {};
    if (item["kind"] === "array") {
        return [createDesignPlaceholderItem(item["item"])];
    }
    if (item["kind"] === "field") {
        const dv = item["defaultValue"];
        if (dv !== undefined && !isExpressionObject(dv)) {
            return structuredClone(dv);
        }
        switch (item["fieldType"]) {
            case "text":
                return "";
            case "boolean":
                return false;
            case "multi-choice":
            case "multi-asset":
                return [];
            default:
                return null;
        }
    }
    return null;
}

function stripLogicFromNode(
    raw: Record<string, unknown>,
    parentPath: readonly string[],
    conditionalPaths: Set<string>,
    options?: { readonly preserveParentPath?: boolean },
): void {
    const id = typeof raw["id"] === "string" ? raw["id"] : "";
    const currentPath =
        options?.preserveParentPath || !id ? parentPath : [...parentPath, id];

    if (isPlainObject(raw["conditions"])) {
        if ("visible" in raw["conditions"]) {
            conditionalPaths.add(currentPath.join("/"));
        }
        delete raw["conditions"];
    }

    delete raw["rules"];
    delete raw["validations"];
    delete raw["validators"];
    delete raw["asyncValidations"];
    delete raw["asyncValidators"];
    delete raw["computed"];
    delete raw["compute"];
    delete raw["derive"];
    delete raw["effects"];
    delete raw["onSelect"];
    delete raw["onChange"];
    delete raw["selectedResolverId"];
    delete raw["cascade"];

    if (isExpressionObject(raw["min"])) delete raw["min"];
    if (isExpressionObject(raw["max"])) delete raw["max"];
    stripLocalizableExpressions(raw);

    if (raw["kind"] === "field" && isPlainObject(raw["options"])) {
        const opts = raw["options"];
        if (opts["source"] === "provider") {
            const providerId =
                typeof opts["providerId"] === "string"
                    ? opts["providerId"]
                    : "provider";
            raw["options"] = {
                source: "static",
                items: [
                    {
                        value: "__preview__",
                        label: `Dynamic options (${providerId})`,
                    },
                ],
            };
        } else {
            delete opts["disableWhen"];
            delete opts["filterWhen"];
        }
    }

    if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
        for (const child of raw["nodes"]) {
            if (isPlainObject(child)) {
                stripLogicFromNode(child, currentPath, conditionalPaths);
            }
        }
    } else if (raw["kind"] === "array") {
        const minItems =
            typeof raw["minItems"] === "number" ? raw["minItems"] : 0;
        if (minItems < 1) {
            raw["minItems"] = 1;
        }
        if (typeof raw["maxItems"] === "number" && raw["maxItems"] < 1) {
            delete raw["maxItems"];
        }
        if (isPlainObject(raw["item"])) {
            stripLogicFromNode(raw["item"], currentPath, conditionalPaths, {
                preserveParentPath: true,
            });
        }
        if (
            !Array.isArray(raw["defaultValue"]) ||
            raw["defaultValue"].length === 0
        ) {
            raw["defaultValue"] = [createDesignPlaceholderItem(raw["item"])];
        }
    }
}

export type CanvasDropPayload =
    | {
          readonly kind: "node";
          readonly parentPath: readonly string[];
          readonly nodeId: string;
      }
    | {
          readonly kind: "palette";
          readonly addKind: BuilderAddKind;
      };

export type NodeDropEdge = "before" | "after" | "swap";

const ITEM_LAYOUT_KEYS = [
    "span",
    "start",
    "newRow",
    "justify",
    "align",
    "order",
] as const;

function extractItemLayout(node: Node): Record<string, unknown> {
    const raw = node as unknown as Record<string, unknown>;
    const layout = isPlainObject(raw["layout"]) ? raw["layout"] : null;
    const out: Record<string, unknown> = {};
    if (!layout) return out;
    for (const key of ITEM_LAYOUT_KEYS) {
        if (layout[key] !== undefined) {
            out[key] = structuredClone(layout[key]);
        }
    }
    return out;
}

function applyItemLayout(
    node: Node,
    itemLayout: Record<string, unknown>,
): Node {
    const raw = { ...(node as unknown as Record<string, unknown>) };
    const nextLayout: Record<string, unknown> = {};
    if (isPlainObject(raw["layout"])) {
        for (const [k, v] of Object.entries(raw["layout"])) {
            if (!(ITEM_LAYOUT_KEYS as readonly string[]).includes(k)) {
                nextLayout[k] = structuredClone(v);
            }
        }
    }
    for (const key of ITEM_LAYOUT_KEYS) {
        if (itemLayout[key] !== undefined) {
            nextLayout[key] = structuredClone(itemLayout[key]);
        }
    }
    if (Object.keys(nextLayout).length > 0) {
        raw["layout"] = nextLayout;
    } else {
        delete raw["layout"];
    }
    return raw as unknown as Node;
}

function resolveContainerTracksFromSchema(
    schema: Record<string, unknown>,
    structure: readonly Node[],
    parentPath: readonly string[],
): number {
    if (parentPath.length === 0) {
        return extractContainerTracks(schema["layout"]) ?? 12;
    }
    const parentInfo = findNodeAtPath(structure, parentPath);
    if (!parentInfo) return 12;
    const pRaw = parentInfo.node as unknown as Record<string, unknown>;
    if (pRaw["kind"] === "group") {
        return extractContainerTracks(pRaw["layout"]) ?? 12;
    }
    if (pRaw["kind"] === "array" && isPlainObject(pRaw["item"])) {
        return extractContainerTracks(pRaw["item"]["layout"]) ?? 12;
    }
    return 12;
}

export function swapSchemaNodes(
    schemaText: string,
    sourceParentPath: readonly string[],
    sourceNodeId: string,
    targetParentPath: readonly string[],
    targetNodeId: string,
): {
    readonly schemaText: string;
    readonly activePath: readonly string[];
} | null {
    const sourcePath = [...sourceParentPath, sourceNodeId];
    const targetPath = [...targetParentPath, targetNodeId];
    if (samePath(sourcePath, targetPath)) return null;
    if (
        isDescendantOrSelfPath(targetParentPath, sourcePath) ||
        isDescendantOrSelfPath(sourceParentPath, targetPath)
    ) {
        return null;
    }

    let swappedSourceId: string | null = null;
    let changed = false;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (schema, structure) => {
            const sourceList = findChildArrayAtPath(
                structure,
                sourceParentPath,
            );
            const targetList = findChildArrayAtPath(
                structure,
                targetParentPath,
            );
            if (!sourceList || !targetList) return;
            const sourceIdx = sourceList.findIndex(
                (n) => n.id === sourceNodeId,
            );
            const targetIdx = targetList.findIndex(
                (n) => n.id === targetNodeId,
            );
            if (sourceIdx === -1 || targetIdx === -1) return;

            const sourceNode = sourceList[sourceIdx]!;
            const targetNode = targetList[targetIdx]!;
            const sourceItemLayout = extractItemLayout(sourceNode);
            const targetItemLayout = extractItemLayout(targetNode);

            let nextSource = applyItemLayout(sourceNode, targetItemLayout);
            let nextTarget = applyItemLayout(targetNode, sourceItemLayout);

            if (samePath(sourceParentPath, targetParentPath)) {
                sourceList[sourceIdx] = nextTarget;
                sourceList[targetIdx] = nextSource;
            } else {
                const targetSiblings = targetList
                    .filter((_, i) => i !== targetIdx)
                    .map((n) => n.id);
                const sourceSiblings = sourceList
                    .filter((_, i) => i !== sourceIdx)
                    .map((n) => n.id);

                const outgoing = new Set<Node>([sourceNode, targetNode]);
                const targetScopeNodes = findDataScopeNodes(
                    structure,
                    targetParentPath,
                );
                const targetScopeKeys = new Set<string>();
                collectDirectScopeDataKeys(
                    targetScopeNodes,
                    targetScopeKeys,
                    outgoing,
                );
                nextSource = resolveMovedNodeCollisions(
                    nextSource,
                    targetSiblings,
                    targetScopeKeys,
                );
                nextSource = clampNodeLayoutToTracks(
                    nextSource,
                    resolveContainerTracksFromSchema(
                        schema,
                        structure,
                        targetParentPath,
                    ),
                );

                const sourceScopeNodes = findDataScopeNodes(
                    structure,
                    sourceParentPath,
                );
                const sourceScopeKeys = new Set<string>();
                collectDirectScopeDataKeys(
                    sourceScopeNodes,
                    sourceScopeKeys,
                    outgoing,
                );
                if (sourceScopeNodes === targetScopeNodes) {
                    collectDirectScopeDataKeys([nextSource], sourceScopeKeys);
                }
                nextTarget = resolveMovedNodeCollisions(
                    nextTarget,
                    sourceSiblings,
                    sourceScopeKeys,
                );
                nextTarget = clampNodeLayoutToTracks(
                    nextTarget,
                    resolveContainerTracksFromSchema(
                        schema,
                        structure,
                        sourceParentPath,
                    ),
                );

                targetList[targetIdx] = nextSource;
                sourceList[sourceIdx] = nextTarget;
            }

            swappedSourceId = nextSource.id;
            changed = true;
        },
    );
    if (!nextText || !changed || !swappedSourceId) return null;
    return {
        schemaText: nextText,
        activePath: [...targetParentPath, swappedSourceId],
    };
}

export function applyDropOnNode(
    schemaText: string,
    targetParentPath: readonly string[],
    targetNodeId: string,
    edge: NodeDropEdge,
    payload: CanvasDropPayload,
): {
    readonly schemaText: string;
    readonly activePath: readonly string[];
} | null {
    if (edge === "swap" && payload.kind === "node") {
        return swapSchemaNodes(
            schemaText,
            payload.parentPath,
            payload.nodeId,
            targetParentPath,
            targetNodeId,
        );
    }

    const parsed = parseSchemaForBuilder(schemaText);
    if (!parsed) return null;
    const found = findNodeAtPath(parsed.nodes, [
        ...targetParentPath,
        targetNodeId,
    ]);
    if (!found) return null;
    const targetIndex = edge === "before" ? found.index : found.index + 1;

    if (payload.kind === "palette") {
        const res = insertSchemaNode(
            schemaText,
            targetParentPath,
            targetIndex,
            payload.addKind,
        );
        return res
            ? { schemaText: res.schemaText, activePath: res.insertedPath }
            : null;
    }

    const res = moveSchemaNode(
        schemaText,
        payload.parentPath,
        payload.nodeId,
        targetParentPath,
        targetIndex,
    );
    return res
        ? { schemaText: res.schemaText, activePath: res.movedPath }
        : null;
}

export interface ContainerDropOptions {
    readonly newRow?: boolean;
    readonly afterNodeId?: string;
    readonly span?: number;
    readonly maxSpan?: number;
    readonly breakpoint?: LayoutBreakpoint;
}

export interface RowTrailingSpace {
    readonly row: number;
    readonly cssRow: number;
    readonly startCol: number;
    readonly remainingTracks: number;
    readonly defaultSpan: number;
    readonly gridColumns: number;
    readonly afterNodeId: string;
    readonly isLastRow: boolean;
    readonly maxOrder: number;
}

export interface ContainerDropGeometry {
    readonly gridColumns: number;
    readonly defaultSpan: number;
    readonly maxOrder: number;
    readonly lastNodeId: string | null;
    readonly lastRowItemCount: number;
    readonly itemSpans: ReadonlyMap<string, number>;
    readonly trailingSpaces: readonly RowTrailingSpace[];
}

export function computeContainerDropGeometry(
    nodes: readonly { readonly id: string; readonly layout?: LayoutHints }[],
    options: {
        readonly tracks?: number;
        readonly columns?: ContainerColumns;
        readonly defaultSpan?: number;
        readonly breakpoint: LayoutBreakpoint;
    },
): ContainerDropGeometry {
    const solved = solveGridLayout(nodes, {
        tracks: options.tracks,
        columns: options.columns,
        defaultSpan: options.defaultSpan,
        breakpoint: options.breakpoint,
    });
    const itemSpans = new Map<string, number>();
    for (const placed of solved.items) {
        itemSpans.set(placed.id, placed.colSpan);
    }
    if (solved.gridColumns <= 1 || solved.items.length === 0) {
        const lastItem = solved.items[solved.items.length - 1] ?? null;
        return {
            gridColumns: solved.gridColumns,
            defaultSpan: solved.defaultSpan,
            maxOrder: lastItem?.order ?? 0,
            lastNodeId: lastItem?.id ?? null,
            lastRowItemCount: lastItem ? 1 : 0,
            itemSpans,
            trailingSpaces: [],
        };
    }

    const lastPlaced = solved.items[solved.items.length - 1]!;
    const maxOrder = lastPlaced.order;
    let lastRowItemCount = 0;
    const rowLastItem = new Map<
        number,
        {
            readonly cssRow: number;
            readonly colEnd: number;
            readonly id: string;
        }
    >();

    let extraBreakRows = 0;
    for (const placed of solved.items) {
        if (placed.row === solved.rowCount) {
            lastRowItemCount += 1;
        }
        if (needsRowBreak(placed.item.layout)) {
            extraBreakRows += 1;
        }
        const cssRow = placed.row + extraBreakRows;
        const existing = rowLastItem.get(placed.row);
        if (!existing || placed.colEnd >= existing.colEnd) {
            rowLastItem.set(placed.row, {
                cssRow,
                colEnd: placed.colEnd,
                id: placed.id,
            });
        }
    }

    const trailingSpaces: RowTrailingSpace[] = [];
    for (const [row, info] of rowLastItem) {
        const remainingTracks = solved.gridColumns - info.colEnd;
        if (remainingTracks > 0) {
            trailingSpaces.push({
                row,
                cssRow: info.cssRow,
                startCol: info.colEnd + 1,
                remainingTracks,
                defaultSpan: solved.defaultSpan,
                gridColumns: solved.gridColumns,
                afterNodeId: info.id,
                isLastRow: row === solved.rowCount,
                maxOrder,
            });
        }
    }
    return {
        gridColumns: solved.gridColumns,
        defaultSpan: solved.defaultSpan,
        maxOrder,
        lastNodeId: lastPlaced.id,
        lastRowItemCount,
        itemSpans,
        trailingSpaces,
    };
}

export function computeRowTrailingSpaces(
    nodes: readonly { readonly id: string; readonly layout?: LayoutHints }[],
    options: {
        readonly tracks?: number;
        readonly columns?: ContainerColumns;
        readonly defaultSpan?: number;
        readonly breakpoint: LayoutBreakpoint;
    },
): readonly RowTrailingSpace[] {
    return computeContainerDropGeometry(nodes, options).trailingSpaces;
}

function applyNodeNewRowFlag(
    schemaText: string,
    nodePath: readonly string[],
    newRow: boolean,
): string | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    let changed = false;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (_schema, structure) => {
            const list = findChildArrayAtPath(structure, parentPath);
            if (!list) return;
            const idx = list.findIndex((n) => n.id === targetId);
            if (idx === -1) return;
            const raw = {
                ...(list[idx] as unknown as Record<string, unknown>),
            };
            const prevLayout = isPlainObject(raw["layout"])
                ? { ...raw["layout"] }
                : {};
            const hadNewRow = prevLayout["newRow"] === true;
            if (newRow === hadNewRow) return;
            if (newRow) {
                prevLayout["newRow"] = true;
                raw["layout"] = prevLayout;
            } else {
                delete prevLayout["newRow"];
                if (Object.keys(prevLayout).length > 0) {
                    raw["layout"] = prevLayout;
                } else {
                    delete raw["layout"];
                }
            }
            list[idx] = raw as unknown as Node;
            changed = true;
        },
    );
    return changed ? nextText : null;
}

function readRawNodeOrder(node: Node): number {
    const raw = node as unknown as Record<string, unknown>;
    const layout = isPlainObject(raw["layout"]) ? raw["layout"] : undefined;
    return typeof layout?.["order"] === "number" &&
        Number.isFinite(layout["order"])
        ? layout["order"]
        : 0;
}

function applyDestinationOrder(
    schemaText: string,
    nodePath: readonly string[],
    afterNodeId?: string,
): string | null {
    if (nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    let changed = false;
    const nextText = updateSchemaJsonWithNodes(
        schemaText,
        (_schema, structure) => {
            const list = findChildArrayAtPath(structure, parentPath);
            if (!list) return;
            const idx = list.findIndex((n) => n.id === targetId);
            if (idx === -1) return;

            let desiredOrder: number | undefined;
            if (afterNodeId !== undefined) {
                const afterNode = list.find((n) => n.id === afterNodeId);
                if (!afterNode) return;
                const afterOrder = readRawNodeOrder(afterNode);
                desiredOrder = afterOrder === 0 ? undefined : afterOrder;
            } else {
                let maxSiblingOrder = Number.NEGATIVE_INFINITY;
                for (let i = 0; i < list.length; i++) {
                    if (i === idx) continue;
                    const ord = readRawNodeOrder(list[i]!);
                    if (ord > maxSiblingOrder) maxSiblingOrder = ord;
                }
                desiredOrder =
                    maxSiblingOrder > 0 ? maxSiblingOrder : undefined;
            }

            const raw = {
                ...(list[idx] as unknown as Record<string, unknown>),
            };
            const prevLayout = isPlainObject(raw["layout"])
                ? { ...raw["layout"] }
                : {};
            const prevOrder =
                typeof prevLayout["order"] === "number" &&
                Number.isFinite(prevLayout["order"])
                    ? prevLayout["order"]
                    : undefined;
            if (prevOrder === desiredOrder) return;
            if (desiredOrder !== undefined) {
                prevLayout["order"] = desiredOrder;
                raw["layout"] = prevLayout;
            } else {
                delete prevLayout["order"];
                if (Object.keys(prevLayout).length > 0) {
                    raw["layout"] = prevLayout;
                } else {
                    delete raw["layout"];
                }
            }
            list[idx] = raw as unknown as Node;
            changed = true;
        },
    );
    return changed ? nextText : null;
}

function fitNodeSpanToMax(
    schemaText: string,
    nodePath: readonly string[],
    maxSpan: number,
    breakpoint?: LayoutBreakpoint,
): string | null {
    const parsed = parseSchemaForBuilder(schemaText);
    if (!parsed || nodePath.length === 0) return null;
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    let containerLayout: Record<string, unknown> | undefined;
    let siblingNodes: readonly Node[] = parsed.nodes;
    if (parentPath.length === 0) {
        let rawRoot: unknown;
        try {
            rawRoot = JSON.parse(schemaText);
        } catch {
            return null;
        }
        containerLayout =
            isPlainObject(rawRoot) && isPlainObject(rawRoot["layout"])
                ? rawRoot["layout"]
                : undefined;
    } else {
        const parentInfo = findNodeAtPath(parsed.nodes, parentPath);
        if (!parentInfo) return null;
        const pRaw = parentInfo.node as unknown as Record<string, unknown>;
        if (pRaw["kind"] === "group" && Array.isArray(pRaw["nodes"])) {
            containerLayout = isPlainObject(pRaw["layout"])
                ? pRaw["layout"]
                : undefined;
            siblingNodes = pRaw["nodes"] as Node[];
        } else if (
            pRaw["kind"] === "array" &&
            isPlainObject(pRaw["item"]) &&
            Array.isArray(pRaw["item"]["nodes"])
        ) {
            containerLayout = isPlainObject(pRaw["item"]["layout"])
                ? (pRaw["item"]["layout"] as Record<string, unknown>)
                : undefined;
            siblingNodes = pRaw["item"]["nodes"] as Node[];
        } else {
            return null;
        }
    }
    const geo = computeContainerDropGeometry(
        siblingNodes as readonly {
            readonly id: string;
            readonly layout?: LayoutHints;
        }[],
        {
            tracks: extractContainerTracks(containerLayout),
            columns: containerLayout?.["columns"] as
                | ContainerColumns
                | undefined,
            defaultSpan:
                typeof containerLayout?.["defaultSpan"] === "number"
                    ? containerLayout["defaultSpan"]
                    : undefined,
            breakpoint: breakpoint ?? "sm",
        },
    );
    const currentSpan = geo.itemSpans.get(targetId);
    if (currentSpan === undefined || currentSpan <= maxSpan) return null;
    return resizeSchemaNodeSpan(schemaText, nodePath, maxSpan, breakpoint);
}

function finalizeContainerDrop(
    schemaText: string,
    activePath: readonly string[],
    options?: ContainerDropOptions,
): {
    readonly schemaText: string;
    readonly activePath: readonly string[];
} {
    let nextText = schemaText;
    nextText =
        applyDestinationOrder(nextText, activePath, options?.afterNodeId) ??
        nextText;
    if (options?.newRow !== undefined) {
        nextText =
            applyNodeNewRowFlag(nextText, activePath, options.newRow) ??
            nextText;
    }
    if (options?.span !== undefined) {
        nextText =
            resizeSchemaNodeSpan(
                nextText,
                activePath,
                options.span,
                options.breakpoint,
            ) ?? nextText;
    } else if (options?.maxSpan !== undefined) {
        nextText =
            fitNodeSpanToMax(
                nextText,
                activePath,
                options.maxSpan,
                options.breakpoint,
            ) ?? nextText;
    }
    return { schemaText: nextText, activePath };
}

export function applyDropOnContainer(
    schemaText: string,
    targetParentPath: readonly string[],
    payload: CanvasDropPayload,
    options?: ContainerDropOptions,
): {
    readonly schemaText: string;
    readonly activePath: readonly string[];
} | null {
    if (options?.afterNodeId) {
        const res = applyDropOnNode(
            schemaText,
            targetParentPath,
            options.afterNodeId,
            "after",
            payload,
        );
        if (res) {
            return finalizeContainerDrop(
                res.schemaText,
                res.activePath,
                options,
            );
        }
        if (
            payload.kind === "node" &&
            samePath(payload.parentPath, targetParentPath)
        ) {
            const nodePath = [...targetParentPath, payload.nodeId];
            const finalized = finalizeContainerDrop(
                schemaText,
                nodePath,
                options,
            );
            if (finalized.schemaText !== schemaText) {
                return finalized;
            }
        }
        return null;
    }

    if (payload.kind === "palette") {
        const res = insertSchemaNode(
            schemaText,
            targetParentPath,
            null,
            payload.addKind,
        );
        if (!res) return null;
        return finalizeContainerDrop(res.schemaText, res.insertedPath, options);
    }

    const parsed = parseSchemaForBuilder(schemaText);
    if (!parsed) return null;
    let targetLength = parsed.nodes.length;
    if (targetParentPath.length > 0) {
        const found = findNodeAtPath(parsed.nodes, targetParentPath);
        if (!found) return null;
        const raw = found.node as unknown as Record<string, unknown>;
        if (raw["kind"] === "group" && Array.isArray(raw["nodes"])) {
            targetLength = raw["nodes"].length;
        } else if (
            raw["kind"] === "array" &&
            isPlainObject(raw["item"]) &&
            Array.isArray(raw["item"]["nodes"])
        ) {
            targetLength = raw["item"]["nodes"].length;
        } else {
            return null;
        }
    }

    const res = moveSchemaNode(
        schemaText,
        payload.parentPath,
        payload.nodeId,
        targetParentPath,
        targetLength,
    );
    if (res) {
        return finalizeContainerDrop(res.schemaText, res.movedPath, options);
    }

    if (samePath(payload.parentPath, targetParentPath)) {
        const nodePath = [...targetParentPath, payload.nodeId];
        const finalized = finalizeContainerDrop(schemaText, nodePath, options);
        if (finalized.schemaText !== schemaText) {
            return finalized;
        }
    }

    return null;
}

export function createDesignSchema(schema: FormSchema): DesignSchemaResult {
    const cloned = structuredClone(schema) as unknown as Record<
        string,
        unknown
    >;
    const conditionalPaths = new Set<string>();
    delete cloned["rules"];
    delete cloned["submission"];
    delete cloned["effects"];
    delete cloned["load"];
    delete cloned["localeSourceId"];
    if (isPlainObject(cloned["pluginOptions"])) {
        const wizOpt = cloned["pluginOptions"]["wizard@1"];
        if (isPlainObject(wizOpt) && wizOpt["allowLinearJump"] === false) {
            cloned["pluginOptions"] = {
                ...cloned["pluginOptions"],
                "wizard@1": { ...wizOpt, allowLinearJump: true },
            };
        }
    }
    if (Array.isArray(cloned["nodes"])) {
        for (const node of cloned["nodes"]) {
            if (isPlainObject(node)) {
                stripLogicFromNode(node, [], conditionalPaths);
            }
        }
    }
    return {
        schema: cloned as unknown as FormSchema,
        conditionalPaths,
    };
}
