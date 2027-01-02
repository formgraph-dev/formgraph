import { isPlainObject } from "@formgraph/builder-core";
import type { Node } from "@formgraph/schema";

export type ConditionSlot = "visible" | "required" | "disabled" | "readOnly";

export type ConditionOperator =
    | "=="
    | "!="
    | "truthy"
    | "falsy"
    | ">"
    | "<"
    | ">="
    | "<=";

export interface SimpleConditionRule {
    readonly path: string;
    readonly operator: ConditionOperator;
    readonly value: string;
    readonly typedValue?: unknown;
}

export type ParsedCondition =
    | { readonly kind: "none" }
    | { readonly kind: "boolean"; readonly value: boolean }
    | { readonly kind: "simple"; readonly rule: SimpleConditionRule }
    | { readonly kind: "expression"; readonly rawJson: string };

export const CONDITION_SLOT_LABELS: Readonly<Record<ConditionSlot, string>> = {
    visible: "Visible",
    required: "Required",
    disabled: "Disabled",
    readOnly: "Read-only",
};

export const CONDITION_OPERATORS: readonly {
    readonly value: ConditionOperator;
    readonly label: string;
    readonly needsValue: boolean;
}[] = [
    { value: "==", label: "Equals (==)", needsValue: true },
    { value: "!=", label: "Not equals (!=)", needsValue: true },
    { value: "truthy", label: "Is truthy", needsValue: false },
    { value: "falsy", label: "Is empty / falsy", needsValue: false },
    { value: ">", label: "Greater than (>)", needsValue: true },
    { value: ">=", label: "At least (>=)", needsValue: true },
    { value: "<", label: "Less than (<)", needsValue: true },
    { value: "<=", label: "At most (<=)", needsValue: true },
];

export function getAvailableConditionSlots(
    node: Node,
): readonly ConditionSlot[] {
    const kind = node.kind as string;
    if (kind === "content") return ["visible"];
    if (kind === "field") {
        return ["visible", "required", "disabled", "readOnly"];
    }
    return ["visible", "disabled", "readOnly"];
}

export function parseConditionLiteral(raw: string): unknown {
    const trimmed = raw.trim();
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    if (trimmed === "null") return null;
    if (trimmed !== "" && !Number.isNaN(Number(trimmed))) {
        return Number(trimmed);
    }
    return trimmed;
}

function formatConditionLiteral(val: unknown): string {
    if (val === null) return "null";
    if (typeof val === "boolean" || typeof val === "number") return String(val);
    if (typeof val === "string") return val;
    return JSON.stringify(val);
}

function normalizePath(path: string): string {
    const trimmed = path.trim();
    if (!trimmed) return "";
    if (
        trimmed.startsWith("/") ||
        trimmed.startsWith("./") ||
        trimmed.startsWith("../") ||
        trimmed === "." ||
        trimmed === ".." ||
        trimmed.startsWith("$")
    ) {
        return trimmed;
    }
    return `/${trimmed}`;
}

export function buildSimpleConditionExpr(
    rule: SimpleConditionRule,
): { readonly lang: "json-logic"; readonly expr: unknown } | null {
    const path = normalizePath(rule.path);
    if (!path) return null;
    const varRef = { var: path };
    switch (rule.operator) {
        case "truthy":
            return { lang: "json-logic", expr: { "!!": varRef } };
        case "falsy":
            return { lang: "json-logic", expr: { "!": varRef } };
        case "==":
        case "!=":
        case ">":
        case "<":
        case ">=":
        case "<=":
            return {
                lang: "json-logic",
                expr: {
                    [rule.operator]: [
                        varRef,
                        "typedValue" in rule && rule.typedValue !== undefined
                            ? rule.typedValue
                            : parseConditionLiteral(rule.value),
                    ],
                },
            };
    }
}

function extractVarPath(candidate: unknown): string | null {
    if (!isPlainObject(candidate)) return null;
    const keys = Object.keys(candidate);
    if (keys.length !== 1 || keys[0] !== "var") return null;
    const v = candidate["var"];
    return typeof v === "string" && v.trim() ? v : null;
}

function tryParseSimpleRule(expr: unknown): SimpleConditionRule | null {
    if (!isPlainObject(expr)) return null;
    const keys = Object.keys(expr);
    if (keys.length !== 1) return null;
    const op = keys[0]!;
    const arg = expr[op];

    if (op === "!!" || op === "!") {
        const path = extractVarPath(arg);
        if (path) {
            return {
                path,
                operator: op === "!!" ? "truthy" : "falsy",
                value: "",
            };
        }
        return null;
    }

    if (
        op === "==" ||
        op === "!=" ||
        op === ">" ||
        op === "<" ||
        op === ">=" ||
        op === "<="
    ) {
        if (!Array.isArray(arg) || arg.length !== 2) return null;
        const path = extractVarPath(arg[0]);
        if (!path) return null;
        const rhs = arg[1];
        if (isPlainObject(rhs) || Array.isArray(rhs)) return null;
        return {
            path,
            operator: op,
            value: formatConditionLiteral(rhs),
            typedValue: rhs,
        };
    }

    return null;
}

export function getRawConditionSlot(node: Node, slot: ConditionSlot): unknown {
    const raw = node as unknown as Record<string, unknown>;
    const conditions = raw["conditions"];
    if (!isPlainObject(conditions)) return undefined;
    return conditions[slot];
}

export function parseConditionSlot(
    node: Node,
    slot: ConditionSlot,
): ParsedCondition {
    const val = getRawConditionSlot(node, slot);
    if (val === undefined) return { kind: "none" };
    if (typeof val === "boolean") return { kind: "boolean", value: val };
    if (isPlainObject(val) && val["lang"] === "json-logic" && "expr" in val) {
        const simple = tryParseSimpleRule(val["expr"]);
        if (simple) return { kind: "simple", rule: simple };
    }
    return {
        kind: "expression",
        rawJson: JSON.stringify(val, null, 2),
    };
}

export function withConditionSlot(
    node: Node,
    slot: ConditionSlot,
    value: unknown,
): Node {
    const clone = JSON.parse(JSON.stringify(node)) as Record<string, unknown>;
    const existing = isPlainObject(clone["conditions"])
        ? { ...(clone["conditions"] as Record<string, unknown>) }
        : {};

    if (value === undefined) {
        delete existing[slot];
    } else {
        existing[slot] = value;
    }

    if (Object.keys(existing).length > 0) {
        clone["conditions"] = existing;
    } else {
        delete clone["conditions"];
    }
    return clone as unknown as Node;
}

export function countActiveConditions(node: Node): number {
    let count = 0;
    for (const slot of getAvailableConditionSlots(node)) {
        if (getRawConditionSlot(node, slot) !== undefined) count += 1;
    }
    return count;
}
