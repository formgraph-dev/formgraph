import type {
    ContainerColumns,
    FormSchema,
    LayoutAlignment,
    LayoutBreakpoint,
    Node,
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
    readonly spanAll?: number | undefined;
    readonly spanXs?: number | undefined;
    readonly spanSm?: number | undefined;
    readonly spanMd?: number | undefined;
    readonly spanLg?: number | undefined;
    readonly spanXl?: number | undefined;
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
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderSchemaState {
    readonly formId: string;
    readonly title: string;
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
            !Array.isArray(parsed.structure) ||
            !parsed.structure.every(isValidBuilderNode)
        ) {
            return null;
        }
        return {
            formId: typeof parsed.formId === "string" ? parsed.formId : "",
            title: typeof parsed.title === "string" ? parsed.title : "",
            columns: extractContainerColumns(parsed.layout),
            nodes: parsed.structure as readonly Node[],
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
        typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 12
            ? v
            : undefined;
    return {
        spanAll: asCol(rawSpan),
        spanXs: asCol(span?.["xs"]),
        spanSm: asCol(span?.["sm"]),
        spanMd: asCol(span?.["md"]),
        spanLg: asCol(span?.["lg"]),
        spanXl: asCol(span?.["xl"]),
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
        if (typeof val === "number" && Number.isFinite(val)) {
            target[key] = Math.min(12, Math.max(1, Math.round(val)));
        } else {
            delete target[key];
        }
    };

    if (typeof draft.spanAll === "number" && Number.isFinite(draft.spanAll)) {
        existingLayout["span"] = Math.min(
            12,
            Math.max(1, Math.round(draft.spanAll)),
        );
    } else {
        setColKey(existingSpan, "xs", draft.spanXs);
        setColKey(existingSpan, "sm", draft.spanSm);
        setColKey(existingSpan, "md", draft.spanMd);
        setColKey(existingSpan, "lg", draft.spanLg);
        setColKey(existingSpan, "xl", draft.spanXl);

        if (Object.keys(existingSpan).length > 0) {
            existingLayout["span"] = existingSpan;
        } else {
            delete existingLayout["span"];
        }
    }

    if (typeof draft.startAll === "number" && Number.isFinite(draft.startAll)) {
        existingLayout["start"] = Math.min(
            12,
            Math.max(1, Math.round(draft.startAll)),
        );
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
        const structure = Array.isArray(parsed["structure"])
            ? ([...(parsed["structure"] as Node[])] as Node[])
            : [];
        updater(parsed, structure);
        parsed["structure"] = structure;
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
            ...(kind === "step" ? { step: true } : {}),
            children: [builderDraftToNode(createNewFieldDraft("text", []))],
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
                children: [builderDraftToNode(createNewFieldDraft("text", []))],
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
        step: raw["step"] === true,
        dataScope: raw["dataScope"] === true,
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
    if (draft.step) base["step"] = true;
    else delete base["step"];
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
    return {
        id: node.id,
        label: typeof raw["label"] === "string" ? raw["label"] : "",
        minItems:
            typeof raw["minItems"] === "number" ? raw["minItems"] : undefined,
        maxItems:
            typeof raw["maxItems"] === "number" ? raw["maxItems"] : undefined,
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
            Array.isArray(container["children"])
        ) {
            currentList = container["children"] as Node[];
        } else if (
            container["kind"] === "array" &&
            isPlainObject(container["item"]) &&
            Array.isArray(container["item"]["children"])
        ) {
            currentList = container["item"]["children"] as Node[];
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

export function resizeSchemaNodeSpan(
    schemaText: string,
    nodePath: readonly string[],
    span: number,
): string | null {
    if (nodePath.length === 0) return null;
    const clamped = Math.min(12, Math.max(1, Math.round(span)));
    const parentPath = nodePath.slice(0, -1);
    const targetId = nodePath[nodePath.length - 1]!;
    return updateSchemaJsonWithNodes(schemaText, (_schema, structure) => {
        const list = findChildArrayAtPath(structure, parentPath);
        if (!list) return;
        const idx = list.findIndex((n) => n.id === targetId);
        if (idx === -1) return;
        const raw = { ...(list[idx] as unknown as Record<string, unknown>) };
        const prevLayout = isPlainObject(raw["layout"])
            ? { ...raw["layout"] }
            : {};
        if (typeof prevLayout["span"] === "number") {
            prevLayout["span"] = clamped;
        } else {
            const prevSpan = isPlainObject(prevLayout["span"])
                ? { ...prevLayout["span"] }
                : {};
            prevSpan["sm"] = clamped;
            if (typeof prevSpan["md"] === "number") prevSpan["md"] = clamped;
            if (typeof prevSpan["lg"] === "number") prevSpan["lg"] = clamped;
            if (typeof prevSpan["xl"] === "number") prevSpan["xl"] = clamped;
            prevLayout["span"] = prevSpan;
        }
        raw["layout"] = prevLayout;
        list[idx] = raw as unknown as Node;
    });
}
