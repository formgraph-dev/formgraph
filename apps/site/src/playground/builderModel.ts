import type { FormSchema, Node } from "@formgraph/schema";

export type BuilderFieldType =
    | "text"
    | "number"
    | "boolean"
    | "date-time"
    | "choice"
    | "multi-choice";

export interface BuilderOption {
    readonly value: string;
    readonly label: string;
}

export interface BuilderFieldDraft {
    readonly id: string;
    readonly fieldType: BuilderFieldType;
    readonly label: string;
    readonly description: string;
    readonly placeholder: string;
    readonly required: boolean;
    readonly variant: string;
    readonly options: readonly BuilderOption[];
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
}

export interface BuilderSchemaState {
    readonly formId: string;
    readonly title: string;
    readonly nodes: readonly Node[];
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
            formId:
                typeof parsed.formId === "string"
                    ? parsed.formId
                    : "custom-form",
            title: typeof parsed.title === "string" ? parsed.title : "",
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
        variant: typeof ui?.["variant"] === "string" ? ui["variant"] : "",
        options,
        visibleWhenPath,
        visibleWhenValue,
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
    const trimmed = draftValue.trim();
    if (trimmed) {
        base[key] = trimmed;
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
    const base: Record<string, unknown> = existingRaw
        ? { ...existingRaw }
        : { kind: "field" };

    base["kind"] = "field";
    base["id"] = draft.id.trim() || "field";
    base["fieldType"] = draft.fieldType;

    applyTextProperty(base, "label", draft.label, existingRaw);
    applyTextProperty(base, "description", draft.description, existingRaw);

    if (draft.fieldType === "text") {
        applyTextProperty(base, "placeholder", draft.placeholder, existingRaw);
    } else {
        delete base["placeholder"];
    }

    const existingUi = isPlainObject(base["ui"]) ? { ...base["ui"] } : {};
    if (draft.variant.trim()) {
        existingUi["variant"] = draft.variant.trim();
        base["ui"] = existingUi;
    } else {
        delete existingUi["variant"];
        if (Object.keys(existingUi).length > 0) base["ui"] = existingUi;
        else delete base["ui"];
    }

    if (draft.fieldType === "date-time") {
        if (!base["granularity"]) base["granularity"] = "date";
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
                              label:
                                  opt.label.trim() ||
                                  opt.value.trim() ||
                                  "Option",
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
                    const label =
                        opt.label.trim() || opt.value.trim() || "Option";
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
                    const label =
                        opt.label.trim() || opt.value.trim() || "Option";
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
                    const label =
                        opt.label.trim() || opt.value.trim() || "Option";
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
