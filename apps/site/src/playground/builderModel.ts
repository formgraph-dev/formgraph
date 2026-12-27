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

export function parseSchemaForBuilder(
    schemaText: string,
): BuilderSchemaState | null {
    try {
        const parsed = JSON.parse(schemaText) as Partial<FormSchema>;
        if (
            !parsed ||
            typeof parsed !== "object" ||
            !Array.isArray(parsed.structure)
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

export function isEditableFieldNode(node: Node): boolean {
    if (node.kind !== "field") return false;
    return (
        node.fieldType === "text" ||
        node.fieldType === "number" ||
        node.fieldType === "boolean" ||
        node.fieldType === "date-time" ||
        node.fieldType === "choice" ||
        node.fieldType === "multi-choice"
    );
}

export function nodeToBuilderDraft(node: Node): BuilderFieldDraft | null {
    if (!isEditableFieldNode(node) || node.kind !== "field") return null;
    const raw = node as Record<string, unknown>;
    const ui =
        raw["ui"] && typeof raw["ui"] === "object"
            ? (raw["ui"] as Record<string, unknown>)
            : undefined;
    const rawOptions = raw["options"] as
        | {
              readonly source?: string;
              readonly items?: readonly BuilderOption[];
          }
        | undefined;
    const options: BuilderOption[] =
        rawOptions?.source === "static" && Array.isArray(rawOptions.items)
            ? rawOptions.items.map((item) => ({
                  value: String(item.value),
                  label:
                      typeof item.label === "string"
                          ? item.label
                          : String(item.value),
              }))
            : [];

    let visibleWhenPath = "";
    let visibleWhenValue = "";
    const conds = raw["conditions"] as
        | {
              readonly required?: unknown;
              readonly visible?: {
                  readonly lang?: string;
                  readonly expr?: unknown;
              };
          }
        | undefined;
    if (
        conds?.visible?.lang === "json-logic" &&
        conds.visible.expr &&
        typeof conds.visible.expr === "object"
    ) {
        const eq = (conds.visible.expr as Record<string, unknown>)["=="];
        if (Array.isArray(eq) && eq.length === 2) {
            const left = eq[0] as { readonly var?: unknown } | undefined;
            if (
                left &&
                typeof left === "object" &&
                typeof left.var === "string"
            ) {
                visibleWhenPath = left.var;
                visibleWhenValue = String(eq[1] ?? "");
            }
        }
    }

    return {
        id: node.id,
        fieldType: node.fieldType as BuilderFieldType,
        label: typeof raw["label"] === "string" ? raw["label"] : "",
        description:
            typeof raw["description"] === "string" ? raw["description"] : "",
        placeholder:
            typeof raw["placeholder"] === "string" ? raw["placeholder"] : "",
        required: conds?.required === true,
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

export function builderDraftToNode(
    draft: BuilderFieldDraft,
    existing?: Node,
): Node {
    const base: Record<string, unknown> =
        existing && existing.kind === "field"
            ? { ...(existing as unknown as Record<string, unknown>) }
            : { kind: "field" };

    base["kind"] = "field";
    base["id"] = draft.id.trim() || "field";
    base["fieldType"] = draft.fieldType;

    if (draft.label.trim()) base["label"] = draft.label.trim();
    else delete base["label"];

    if (draft.description.trim())
        base["description"] = draft.description.trim();
    else delete base["description"];

    if (draft.fieldType === "text") {
        if (draft.placeholder.trim()) {
            base["placeholder"] = draft.placeholder.trim();
        } else {
            delete base["placeholder"];
        }
    } else {
        delete base["placeholder"];
    }

    const existingUi =
        base["ui"] && typeof base["ui"] === "object"
            ? { ...(base["ui"] as Record<string, unknown>) }
            : {};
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
        const existingOptions = base["options"] as
            | { readonly source?: string }
            | undefined;
        // Preserve non-static (e.g., provider-backed) options unless the field
        // is already using static options or has no options yet.
        if (!existingOptions || existingOptions.source === "static") {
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
        }
    } else {
        delete base["options"];
    }

    const existingConditions =
        base["conditions"] && typeof base["conditions"] === "object"
            ? { ...(base["conditions"] as Record<string, unknown>) }
            : {};
    if (draft.required) {
        existingConditions["required"] = true;
    } else {
        delete existingConditions["required"];
    }

    const hadSimpleVisibleEq =
        existing !== undefined &&
        nodeToBuilderDraft(existing)?.visibleWhenPath !== "";
    if (draft.visibleWhenPath.trim()) {
        existingConditions["visible"] = {
            lang: "json-logic",
            expr: {
                "==": [
                    { var: draft.visibleWhenPath.trim() },
                    parseConditionValue(draft.visibleWhenValue.trim()),
                ],
            },
        };
    } else if (hadSimpleVisibleEq) {
        delete existingConditions["visible"];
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
