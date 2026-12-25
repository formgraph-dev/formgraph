import { normalizeBcp47Tag } from "./locales.js";
import type {
    ArrayNode,
    AsyncValidationRule,
    Field,
    FormContract,
    FormContractInput,
    Group,
    InputNode,
    LocalizableString,
    MacroNode,
    Node,
    NormalizeResult,
    OptionsSource,
    SelectOption,
    Text,
    ValidationRule,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapePointer(segment: string): string {
    return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function joinPointer(base: string, segment: string | number): string {
    return `${base}/${escapePointer(String(segment))}`;
}

function isMacroNode(node: InputNode): node is MacroNode {
    return "macro" in node && typeof node.macro === "string";
}

function normalizeText(
    value: Text,
    outPointer: string,
    inPointer: string,
    pointers: Map<string, string>,
): LocalizableString {
    pointers.set(outPointer, inPointer);
    if (typeof value === "string") {
        pointers.set(joinPointer(outPointer, "default"), inPointer);
        return { default: value };
    }
    return { ...value };
}

function normalizeSelectOption(
    option: SelectOption,
    outPointer: string,
    inPointer: string,
    pointers: Map<string, string>,
): SelectOption {
    if (!option || typeof option !== "object" || Array.isArray(option)) {
        return option;
    }
    pointers.set(outPointer, inPointer);
    const out: SelectOption = {
        ...option,
        ...(option.label !== undefined
            ? {
                  label: normalizeText(
                      option.label,
                      joinPointer(outPointer, "label"),
                      joinPointer(inPointer, "label"),
                      pointers,
                  ),
              }
            : {}),
    };
    if (
        option.group &&
        typeof option.group === "object" &&
        !Array.isArray(option.group)
    ) {
        out.group = {
            ...option.group,
            ...(option.group.label !== undefined
                ? {
                      label: normalizeText(
                          option.group.label,
                          joinPointer(
                              joinPointer(outPointer, "group"),
                              "label",
                          ),
                          joinPointer(joinPointer(inPointer, "group"), "label"),
                          pointers,
                      ),
                  }
                : {}),
        };
    }
    return out;
}

function normalizeOptionsSource(
    options: OptionsSource | SelectOption[],
    outPointer: string,
    inPointer: string,
    pointers: Map<string, string>,
): OptionsSource {
    if (!options || typeof options !== "object") {
        return options as OptionsSource;
    }
    pointers.set(outPointer, inPointer);
    if (Array.isArray(options)) {
        const itemsPointer = joinPointer(outPointer, "items");
        pointers.set(itemsPointer, inPointer);
        return {
            source: "static",
            items: options.map((opt, idx) =>
                normalizeSelectOption(
                    opt,
                    joinPointer(itemsPointer, idx),
                    joinPointer(inPointer, idx),
                    pointers,
                ),
            ),
        };
    }
    if (options.source === "static") {
        if (!Array.isArray(options.items)) {
            return options;
        }
        return {
            ...options,
            items: options.items.map((opt, idx) =>
                normalizeSelectOption(
                    opt,
                    joinPointer(joinPointer(outPointer, "items"), idx),
                    joinPointer(joinPointer(inPointer, "items"), idx),
                    pointers,
                ),
            ),
        };
    }
    if (options.source === "map") {
        if (
            !options.map ||
            typeof options.map !== "object" ||
            Array.isArray(options.map)
        ) {
            return options;
        }
        const nextMap: Record<string, SelectOption[]> = Object.create(
            null,
        ) as Record<string, SelectOption[]>;
        const mapOutPtr = joinPointer(outPointer, "map");
        const mapInPtr = joinPointer(inPointer, "map");
        for (const [k, list] of Object.entries(options.map)) {
            const listOutPtr = joinPointer(mapOutPtr, k);
            const listInPtr = joinPointer(mapInPtr, k);
            nextMap[k] = Array.isArray(list)
                ? list.map((opt, idx) =>
                      normalizeSelectOption(
                          opt,
                          joinPointer(listOutPtr, idx),
                          joinPointer(listInPtr, idx),
                          pointers,
                      ),
                  )
                : list;
        }
        return {
            ...options,
            map: nextMap,
            ...(Array.isArray(options.fallback)
                ? {
                      fallback: options.fallback.map((opt, idx) =>
                          normalizeSelectOption(
                              opt,
                              joinPointer(
                                  joinPointer(outPointer, "fallback"),
                                  idx,
                              ),
                              joinPointer(
                                  joinPointer(inPointer, "fallback"),
                                  idx,
                              ),
                              pointers,
                          ),
                      ),
                  }
                : {}),
        };
    }
    return { ...options };
}

function normalizeValidationRules(
    rules: ValidationRule[] | undefined,
    outPointer: string,
    inPointer: string,
    pointers: Map<string, string>,
): ValidationRule[] | undefined {
    if (!rules) {
        return undefined;
    }
    return rules.map((rule, idx) => {
        const rOut = joinPointer(outPointer, idx);
        const rIn = joinPointer(inPointer, idx);
        pointers.set(rOut, rIn);
        return {
            ...rule,
            ...(rule.message !== undefined
                ? {
                      message: normalizeText(
                          rule.message,
                          joinPointer(rOut, "message"),
                          joinPointer(rIn, "message"),
                          pointers,
                      ),
                  }
                : {}),
        };
    });
}

function normalizeAsyncValidationRules(
    rules: AsyncValidationRule[] | undefined,
    outPointer: string,
    inPointer: string,
    pointers: Map<string, string>,
): AsyncValidationRule[] | undefined {
    if (!rules) {
        return undefined;
    }
    return rules.map((rule, idx) => {
        const rOut = joinPointer(outPointer, idx);
        const rIn = joinPointer(inPointer, idx);
        pointers.set(rOut, rIn);
        return {
            ...rule,
            ...(rule.pendingMessage !== undefined
                ? {
                      pendingMessage: normalizeText(
                          rule.pendingMessage,
                          joinPointer(rOut, "pendingMessage"),
                          joinPointer(rIn, "pendingMessage"),
                          pointers,
                      ),
                  }
                : {}),
        };
    });
}

function normalizeUiTextSlots(
    ui: Record<string, unknown>,
    slots: readonly string[],
    outPointer: string,
    inPointer: string,
    pointers: Map<string, string>,
): Record<string, unknown> {
    const next: Record<string, unknown> = { ...ui };
    for (const slot of slots) {
        const val = next[slot];
        if (typeof val === "string" || isRecord(val)) {
            next[slot] = normalizeText(
                val as Text,
                joinPointer(outPointer, slot),
                joinPointer(inPointer, slot),
                pointers,
            );
        }
    }
    return next;
}

function normalizeNode(
    node: InputNode,
    outPointer: string,
    inPointer: string,
    pointers: Map<string, string>,
): InputNode {
    pointers.set(outPointer, inPointer);

    // Step 4 skips the inside of macro nodes (15 §4, §6).
    if (isMacroNode(node)) {
        return { ...node };
    }

    const base: Record<string, unknown> = { ...node };
    if (node.label !== undefined) {
        base["label"] = normalizeText(
            node.label,
            joinPointer(outPointer, "label"),
            joinPointer(inPointer, "label"),
            pointers,
        );
    }
    if (node.description !== undefined) {
        base["description"] = normalizeText(
            node.description,
            joinPointer(outPointer, "description"),
            joinPointer(inPointer, "description"),
            pointers,
        );
    }

    if (node.kind === "field") {
        if (node.placeholder !== undefined) {
            base["placeholder"] = normalizeText(
                node.placeholder,
                joinPointer(outPointer, "placeholder"),
                joinPointer(inPointer, "placeholder"),
                pointers,
            );
        }
        if (node.validations !== undefined) {
            base["validations"] = normalizeValidationRules(
                node.validations,
                joinPointer(outPointer, "validations"),
                joinPointer(inPointer, "validations"),
                pointers,
            );
        }
        if (node.asyncValidations !== undefined) {
            base["asyncValidations"] = normalizeAsyncValidationRules(
                node.asyncValidations,
                joinPointer(outPointer, "asyncValidations"),
                joinPointer(inPointer, "asyncValidations"),
                pointers,
            );
        }
        if (
            (node.fieldType === "choice" ||
                node.fieldType === "multi-choice") &&
            node.options !== undefined
        ) {
            base["options"] = normalizeOptionsSource(
                node.options,
                joinPointer(outPointer, "options"),
                joinPointer(inPointer, "options"),
                pointers,
            );
        }
        if (
            (node.fieldType === "text" || node.fieldType === "number") &&
            isRecord(node.ui)
        ) {
            base["ui"] = normalizeUiTextSlots(
                node.ui,
                ["prefix", "suffix"],
                joinPointer(outPointer, "ui"),
                joinPointer(inPointer, "ui"),
                pointers,
            );
        }
        if (isRecord(base["fallback"])) {
            const fbOutPtr = joinPointer(outPointer, "fallback");
            const fbInPtr = joinPointer(inPointer, "fallback");
            const fb: Record<string, unknown> = { ...base["fallback"] };
            pointers.set(fbOutPtr, fbInPtr);
            if (
                (fb["fieldType"] === "choice" ||
                    fb["fieldType"] === "multi-choice") &&
                fb["options"] !== undefined
            ) {
                fb["options"] = normalizeOptionsSource(
                    fb["options"] as OptionsSource | SelectOption[],
                    joinPointer(fbOutPtr, "options"),
                    joinPointer(fbInPtr, "options"),
                    pointers,
                );
            }
            if (
                (fb["fieldType"] === "text" || fb["fieldType"] === "number") &&
                isRecord(fb["ui"])
            ) {
                fb["ui"] = normalizeUiTextSlots(
                    fb["ui"],
                    ["prefix", "suffix"],
                    joinPointer(fbOutPtr, "ui"),
                    joinPointer(fbInPtr, "ui"),
                    pointers,
                );
            }
            base["fallback"] = fb;
        }
        return base as unknown as Field;
    }

    if (node.kind === "group") {
        if (node.validations !== undefined) {
            base["validations"] = normalizeValidationRules(
                node.validations,
                joinPointer(outPointer, "validations"),
                joinPointer(inPointer, "validations"),
                pointers,
            );
        }
        base["children"] = node.children.map((child, idx) =>
            normalizeNode(
                child,
                joinPointer(joinPointer(outPointer, "children"), idx),
                joinPointer(joinPointer(inPointer, "children"), idx),
                pointers,
            ),
        );
        return base as unknown as Group<InputNode>;
    }

    if (node.kind === "array") {
        if (node.validations !== undefined) {
            base["validations"] = normalizeValidationRules(
                node.validations,
                joinPointer(outPointer, "validations"),
                joinPointer(inPointer, "validations"),
                pointers,
            );
        }
        if (isRecord(node.ui)) {
            base["ui"] = normalizeUiTextSlots(
                node.ui,
                ["addLabel", "emptyText"],
                joinPointer(outPointer, "ui"),
                joinPointer(inPointer, "ui"),
                pointers,
            );
        }
        base["item"] = normalizeNode(
            node.item,
            joinPointer(outPointer, "item"),
            joinPointer(inPointer, "item"),
            pointers,
        );
        return base as unknown as ArrayNode<InputNode>;
    }

    if (node.kind === "dynamic-group") {
        if (node.validations !== undefined) {
            base["validations"] = normalizeValidationRules(
                node.validations,
                joinPointer(outPointer, "validations"),
                joinPointer(inPointer, "validations"),
                pointers,
            );
        }
        return base as unknown as Node;
    }

    return base as unknown as Node;
}

/**
 * Normalizes short forms in a validated `FormContractInput` (step 4 of 01 §7.1, 15 §6).
 * Preserves macro nodes untouched and records a pointer map back to the input contract.
 */
export function normalizeContract(input: FormContractInput): NormalizeResult {
    const pointers = new Map<string, string>();
    pointers.set("", "");

    const normalized: Record<string, unknown> = { ...input };

    if (input.title !== undefined) {
        normalized["title"] = normalizeText(
            input.title,
            "/title",
            "/title",
            pointers,
        );
    }

    if (input.locales !== undefined) {
        const nextLocales: Record<string, unknown> = Object.create(
            null,
        ) as Record<string, unknown>;
        for (const [rawTag, bundle] of Object.entries(input.locales)) {
            const canonical = normalizeBcp47Tag(rawTag);
            pointers.set(
                joinPointer("/locales", canonical),
                joinPointer("/locales", rawTag),
            );
            nextLocales[canonical] = { ...bundle };
        }
        normalized["locales"] = nextLocales;
    }

    normalized["structure"] = input.structure.map((node, idx) =>
        normalizeNode(
            node,
            joinPointer("/structure", idx),
            joinPointer("/structure", idx),
            pointers,
        ),
    );

    return {
        contract: normalized as unknown as FormContract,
        pointers,
    };
}
