import type { Json } from "./diagnostics.js";
import { DEFAULT_LIMITS } from "./enums.js";
import type { JsonSchema } from "./json-schema.js";
import { CURRENT_SCHEMA_VERSION } from "./migrate.js";
import type {
    ArrayNode,
    Conditions,
    Expression,
    FormSchemaInput,
    Group,
    InputField,
    InputNode,
    SelectOption,
    ValidationRule,
} from "./types.js";

// ---------------------------------------------------------------------------
// Public Types (docs/design/01-schema-contract.md §8)
// ---------------------------------------------------------------------------

export interface JsonSchemaUiHint {
    readonly fieldType?: string;
    readonly label?: string;
    readonly description?: string;
    readonly placeholder?: string;
    readonly variant?: string;
    readonly ui?: Record<string, Json>;
    readonly order?: readonly string[];
    readonly group?: string;
}

export interface UnsupportedJsonSchemaFeature {
    readonly pointer: string;
    readonly keyword: string;
    readonly reason: string;
}

export interface FromJsonSchemaOptions {
    readonly formId: string;
    readonly schemaVersion?: `${number}.${number}`;
    /** UI hints keyed by JSON Pointer (e.g. "/properties/email" or "/email"). */
    readonly ui?: Readonly<Record<string, JsonSchemaUiHint>>;
    /** Maximum pattern length accepted during import (default `DEFAULT_LIMITS.regexLength`). */
    readonly maxRegexLength?: number;
}

export interface FromJsonSchemaResult {
    readonly schema: FormSchemaInput;
    readonly unsupported: UnsupportedJsonSchemaFeature[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unescapePtr(token: string): string {
    return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

function escapePtr(token: string): string {
    return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

function joinPtr(base: string, seg: string): string {
    return `${base}/${escapePtr(seg)}`;
}

function resolveLocalRef(
    root: Record<string, unknown>,
    ref: string,
    pointer: string,
    visiting: Set<string>,
    unsupported: UnsupportedJsonSchemaFeature[],
): Record<string, unknown> | null {
    if (!ref.startsWith("#/")) {
        unsupported.push({
            pointer,
            keyword: "$ref",
            reason: `External or non-pointer $ref '${ref}' is not supported.`,
        });
        return null;
    }
    if (visiting.has(ref)) {
        throw new Error(
            `Recursive $ref '${ref}' detected at '${pointer}'; recursive schemas are not supported by fromJsonSchema.`,
        );
    }
    const tokens = ref
        .slice(2)
        .split("/")
        .map((t) => unescapePtr(t));
    let cur: unknown = root;
    for (const tok of tokens) {
        if (!isRecord(cur) || !(tok in cur)) {
            unsupported.push({
                pointer,
                keyword: "$ref",
                reason: `Unresolved local $ref '${ref}'.`,
            });
            return null;
        }
        cur = cur[tok];
    }
    if (!isRecord(cur)) {
        unsupported.push({
            pointer,
            keyword: "$ref",
            reason: `$ref '${ref}' does not resolve to an object schema.`,
        });
        return null;
    }
    return cur;
}

const NODE_ID_REGEX =
    /^(?!(__proto__|constructor|prototype)$)[A-Za-z_][A-Za-z0-9_-]*$/;

function consumeSafeEscape(
    source: string,
    index: number,
    inCharClass: boolean,
): number {
    if (index + 1 >= source.length) {
        return -1;
    }
    const next = source[index + 1]!;
    if (
        next === "d" ||
        next === "D" ||
        next === "w" ||
        next === "W" ||
        next === "s" ||
        next === "S" ||
        next === "t" ||
        next === "n" ||
        next === "r" ||
        next === "f" ||
        next === "v"
    ) {
        return index + 2;
    }
    if (
        next === "\\" ||
        next === "/" ||
        next === "." ||
        next === "-" ||
        next === "^" ||
        next === "$" ||
        next === "*" ||
        next === "+" ||
        next === "?" ||
        next === "(" ||
        next === ")" ||
        next === "[" ||
        next === "]" ||
        next === "{" ||
        next === "}" ||
        next === "|"
    ) {
        return index + 2;
    }
    if (!inCharClass && next === "0") {
        return index + 2;
    }
    return -1;
}

/**
 * Matches the default engine's safe regex grammar (`packages/engine/src/regex.ts`)
 * so every imported pattern can be loaded by the default engine without `E_UNSAFE_PATTERN`.
 */
function isSafeImportedPattern(pattern: string, maxLength: number): boolean {
    if (pattern.length > maxLength) {
        return false;
    }
    let i = 0;
    const len = pattern.length;
    if (i < len && pattern[i] === "^") {
        i++;
    }
    let effectiveEnd = len;
    if (effectiveEnd > i && pattern[effectiveEnd - 1] === "$") {
        let backslashes = 0;
        let k = effectiveEnd - 2;
        while (k >= i && pattern[k] === "\\") {
            backslashes++;
            k--;
        }
        if (backslashes % 2 === 0) {
            effectiveEnd = len - 1;
        }
    }
    while (i < effectiveEnd) {
        const ch = pattern[i]!;
        if (
            ch === "(" ||
            ch === ")" ||
            ch === "|" ||
            ch === "*" ||
            ch === "+" ||
            ch === "?" ||
            ch === "{" ||
            ch === "}" ||
            ch === "^" ||
            ch === "$" ||
            ch === "]"
        ) {
            return false;
        }
        if (ch === "\\") {
            const nextPos = consumeSafeEscape(pattern, i, false);
            if (nextPos === -1 || nextPos > effectiveEnd) {
                return false;
            }
            i = nextPos;
            continue;
        }
        if (ch === "[") {
            i++;
            if (i < effectiveEnd && pattern[i] === "^") {
                i++;
            }
            if (i >= effectiveEnd || pattern[i] === "]") {
                return false;
            }
            let closed = false;
            while (i < effectiveEnd) {
                const c = pattern[i]!;
                if (c === "]") {
                    i++;
                    closed = true;
                    break;
                }
                if (c === "[") {
                    return false;
                }
                if (c === "\\") {
                    const nextPos = consumeSafeEscape(pattern, i, true);
                    if (nextPos === -1 || nextPos > effectiveEnd) {
                        return false;
                    }
                    i = nextPos;
                    continue;
                }
                i++;
            }
            if (!closed) {
                return false;
            }
            continue;
        }
        i++;
    }
    try {
        new RegExp(pattern, "u");
        return true;
    } catch {
        return false;
    }
}

function extractConstOptions(
    schema: Record<string, unknown>,
    schemaPtr: string,
    unsupported: UnsupportedJsonSchemaFeature[],
): SelectOption[] | null {
    if ("const" in schema) {
        const v = schema["const"];
        if (
            typeof v === "string" ||
            typeof v === "number" ||
            typeof v === "boolean"
        ) {
            return [{ value: v, label: String(v) }];
        }
        unsupported.push({
            pointer: joinPtr(schemaPtr, "const"),
            keyword: "const",
            reason: "Non-scalar 'const' constraints cannot be represented as a Formgraph option.",
        });
        return null;
    }
    if (Array.isArray(schema["enum"])) {
        const items: SelectOption[] = [];
        for (const v of schema["enum"]) {
            if (
                typeof v === "string" ||
                typeof v === "number" ||
                typeof v === "boolean"
            ) {
                items.push({ value: v, label: String(v) });
            }
        }
        if (items.length > 0) {
            return items;
        }
    }
    if (Array.isArray(schema["oneOf"])) {
        const items: SelectOption[] = [];
        for (const branch of schema["oneOf"]) {
            if (!isRecord(branch) || !("const" in branch)) {
                return null;
            }
            const v = branch["const"];
            if (
                typeof v !== "string" &&
                typeof v !== "number" &&
                typeof v !== "boolean"
            ) {
                return null;
            }
            const label =
                typeof branch["title"] === "string"
                    ? branch["title"]
                    : String(v);
            items.push({ value: v, label });
        }
        if (items.length > 0) {
            return items;
        }
    }
    return null;
}

function getUiHint(
    ui: Readonly<Record<string, JsonSchemaUiHint>> | undefined,
    schemaPointer: string,
    dataPointer: string,
): JsonSchemaUiHint | undefined {
    if (!ui) return undefined;
    return ui[schemaPointer] ?? ui[dataPointer];
}

function normalizeJsonSchemaType(rawType: unknown): string | undefined {
    if (typeof rawType === "string") {
        return rawType;
    }
    if (Array.isArray(rawType)) {
        const nonNull = rawType.filter((t) => t !== "null");
        if (nonNull.length === 1 && typeof nonNull[0] === "string") {
            return nonNull[0];
        }
    }
    return undefined;
}

function combineConditionsExpr(
    existing: boolean | Expression | undefined,
    added: Expression,
): boolean | Expression {
    if (existing === undefined) {
        return added;
    }
    if (typeof existing === "boolean") {
        return existing ? true : added;
    }
    return {
        lang: "json-logic",
        expr: {
            or: [existing.expr, added.expr],
        },
    };
}

function extractSimpleIfCondition(
    ifSchema: Record<string, unknown>,
): Expression | null {
    const props = ifSchema["properties"];
    if (!isRecord(props)) {
        return null;
    }
    const entries = Object.entries(props);
    if (entries.length !== 1) {
        return null;
    }
    const [propName, condSchema] = entries[0]!;
    if (!isRecord(condSchema) || !("const" in condSchema)) {
        return null;
    }
    return {
        lang: "json-logic",
        expr: {
            "==": [{ var: `./${propName}` }, condSchema["const"] as Json],
        },
    };
}

function negateExpr(expr: Expression): Expression {
    return {
        lang: "json-logic",
        expr: { "!": [expr.expr] },
    };
}

function applyUiHintToNode(
    node: Record<string, unknown>,
    hint: JsonSchemaUiHint | undefined,
): void {
    if (!hint) return;
    if (hint.fieldType !== undefined && node["kind"] === "field") {
        node["fieldType"] = hint.fieldType;
    }
    if (hint.label !== undefined) {
        node["label"] = hint.label;
    }
    if (hint.description !== undefined) {
        node["description"] = hint.description;
    }
    if (hint.placeholder !== undefined && node["kind"] === "field") {
        node["placeholder"] = hint.placeholder;
    }
    if (hint.variant !== undefined || hint.ui !== undefined) {
        const existingUi = isRecord(node["ui"]) ? node["ui"] : {};
        node["ui"] = {
            ...existingUi,
            ...hint.ui,
            ...(hint.variant !== undefined ? { variant: hint.variant } : {}),
        };
    }
}

const KNOWN_KEYWORDS = new Set([
    "$schema",
    "$id",
    "$defs",
    "definitions",
    "$ref",
    "$comment",
    "title",
    "description",
    "default",
    "type",
    "format",
    "enum",
    "const",
    "oneOf",
    "properties",
    "required",
    "items",
    "minItems",
    "maxItems",
    "uniqueItems",
    "minimum",
    "maximum",
    "multipleOf",
    "minLength",
    "maxLength",
    "pattern",
    "if",
    "then",
    "else",
    "dependentRequired",
    "dependentSchemas",
    "additionalProperties",
]);

function mergeRefSchemas(
    target: Record<string, unknown>,
    siblings: Record<string, unknown>,
    schemaPtr: string,
    unsupported: UnsupportedJsonSchemaFeature[],
): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...target };
    for (const [k, sibVal] of Object.entries(siblings)) {
        if (!(k in merged) || merged[k] === undefined) {
            merged[k] = sibVal;
            continue;
        }
        const tgtVal = merged[k];
        if (k === "minimum" || k === "minLength" || k === "minItems") {
            if (typeof tgtVal === "number" && typeof sibVal === "number") {
                merged[k] = Math.max(tgtVal, sibVal);
                continue;
            }
        } else if (k === "maximum" || k === "maxLength" || k === "maxItems") {
            if (typeof tgtVal === "number" && typeof sibVal === "number") {
                merged[k] = Math.min(tgtVal, sibVal);
                continue;
            }
        } else if (k === "required") {
            if (Array.isArray(tgtVal) && Array.isArray(sibVal)) {
                merged[k] = Array.from(new Set([...tgtVal, ...sibVal]));
                continue;
            }
        } else if (k === "properties") {
            if (isRecord(tgtVal) && isRecord(sibVal)) {
                const combinedProps: Record<string, unknown> = { ...tgtVal };
                for (const [pk, pv] of Object.entries(sibVal)) {
                    if (isRecord(combinedProps[pk]) && isRecord(pv)) {
                        combinedProps[pk] = mergeRefSchemas(
                            combinedProps[pk],
                            pv,
                            joinPtr(joinPtr(schemaPtr, "properties"), pk),
                            unsupported,
                        );
                    } else {
                        combinedProps[pk] = pv;
                    }
                }
                merged[k] = combinedProps;
                continue;
            }
        } else if (
            k === "title" ||
            k === "description" ||
            k === "default" ||
            k === "$comment"
        ) {
            // Annotations / default: sibling overrides target
            merged[k] = sibVal;
            continue;
        } else if (tgtVal === sibVal) {
            continue;
        } else {
            unsupported.push({
                pointer: joinPtr(schemaPtr, k),
                keyword: k,
                reason: `Cannot combine '${k}' on both $ref target and referring schema; keeping target constraint.`,
            });
            continue;
        }
        merged[k] = sibVal;
    }
    return merged;
}

// ---------------------------------------------------------------------------
// Core converter
// ---------------------------------------------------------------------------

function convertSchemaNode(
    id: string,
    rawSchema: Record<string, unknown>,
    root: Record<string, unknown>,
    schemaPtr: string,
    dataPtr: string,
    requiredInParent: boolean,
    opts: FromJsonSchemaOptions,
    visitingRefs: Set<string>,
    unsupported: UnsupportedJsonSchemaFeature[],
    maxRegexLength: number,
): InputNode {
    // Resolve local $ref chains (preserving target $ref across hops and
    // combining Draft 2020-12 sibling constraints without overwriting target).
    let schema = rawSchema;
    const pushedRefs: string[] = [];
    try {
        while (typeof schema["$ref"] === "string") {
            const ref = schema["$ref"];
            const target = resolveLocalRef(
                root,
                ref,
                schemaPtr,
                visitingRefs,
                unsupported,
            );
            if (!target) {
                break;
            }
            visitingRefs.add(ref);
            pushedRefs.push(ref);
            const { $ref: _dropped, ...siblings } = schema;
            schema = mergeRefSchemas(target, siblings, schemaPtr, unsupported);
        }

        // Flag unsupported keywords
        for (const key of Object.keys(schema)) {
            if (!KNOWN_KEYWORDS.has(key)) {
                unsupported.push({
                    pointer: joinPtr(schemaPtr, key),
                    keyword: key,
                    reason: `JSON Schema keyword '${key}' is not supported by fromJsonSchema.`,
                });
            }
        }
        if (isRecord(schema["additionalProperties"])) {
            unsupported.push({
                pointer: joinPtr(schemaPtr, "additionalProperties"),
                keyword: "additionalProperties",
                reason: "Schema-valued additionalProperties is not supported.",
            });
        }

        const hint = getUiHint(opts.ui, schemaPtr, dataPtr);
        const label =
            typeof schema["title"] === "string" ? schema["title"] : undefined;
        const description =
            typeof schema["description"] === "string"
                ? schema["description"]
                : undefined;

        const baseConditions: Conditions = {};
        if (requiredInParent) {
            baseConditions.required = true;
        }

        // 1. Enum or oneOf[const] -> choice
        const constOptions = extractConstOptions(
            schema,
            schemaPtr,
            unsupported,
        );
        if (constOptions) {
            const node: Record<string, unknown> = {
                kind: "field",
                id,
                fieldType: "choice",
                ...(label !== undefined ? { label } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(schema["default"] !== undefined
                    ? { defaultValue: schema["default"] }
                    : {}),
                options: {
                    source: "static",
                    items: constOptions,
                },
                ...(Object.keys(baseConditions).length > 0
                    ? { conditions: baseConditions }
                    : {}),
            };
            applyUiHintToNode(node, hint);
            return node as unknown as InputField;
        }

        if (Array.isArray(schema["oneOf"])) {
            unsupported.push({
                pointer: joinPtr(schemaPtr, "oneOf"),
                keyword: "oneOf",
                reason: "Only oneOf branches with 'const' values can be imported as choice options.",
            });
        }

        const jsType = normalizeJsonSchemaType(schema["type"]);

        // 2. Object -> group with dataScope: true
        if (jsType === "object" || isRecord(schema["properties"])) {
            const children = convertObjectProperties(
                schema,
                root,
                schemaPtr,
                dataPtr,
                opts,
                visitingRefs,
                unsupported,
                maxRegexLength,
            );
            const grp: Record<string, unknown> = {
                kind: "group",
                id,
                dataScope: true,
                ...(label !== undefined ? { label } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(Object.keys(baseConditions).length > 0
                    ? { conditions: baseConditions }
                    : {}),
                children,
            };
            applyUiHintToNode(grp, hint);
            return grp as unknown as Group<InputNode>;
        }

        // 3. Array -> multi-choice (if items is enum/oneOf[const]) or array
        if (jsType === "array") {
            const itemsSchema = isRecord(schema["items"])
                ? schema["items"]
                : {};
            const itemConstOptions = extractConstOptions(
                itemsSchema,
                joinPtr(schemaPtr, "items"),
                unsupported,
            );
            if (itemConstOptions) {
                const mc: Record<string, unknown> = {
                    kind: "field",
                    id,
                    fieldType: "multi-choice",
                    ...(label !== undefined ? { label } : {}),
                    ...(description !== undefined ? { description } : {}),
                    ...(schema["default"] !== undefined
                        ? { defaultValue: schema["default"] }
                        : {}),
                    options: {
                        source: "static",
                        items: itemConstOptions,
                    },
                    ...(typeof schema["minItems"] === "number"
                        ? { minSelected: schema["minItems"] }
                        : {}),
                    ...(typeof schema["maxItems"] === "number"
                        ? { maxSelected: schema["maxItems"] }
                        : {}),
                    ...(Object.keys(baseConditions).length > 0
                        ? { conditions: baseConditions }
                        : {}),
                };
                applyUiHintToNode(mc, hint);
                return mc as unknown as InputField;
            }

            const itemNode = convertSchemaNode(
                `${id}Item`,
                itemsSchema,
                root,
                joinPtr(schemaPtr, "items"),
                joinPtr(dataPtr, "items"),
                false,
                opts,
                visitingRefs,
                unsupported,
                maxRegexLength,
            );
            const arr: Record<string, unknown> = {
                kind: "array",
                id,
                ...(label !== undefined ? { label } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(Array.isArray(schema["default"])
                    ? { defaultValue: schema["default"] }
                    : {}),
                ...(typeof schema["minItems"] === "number"
                    ? { minItems: schema["minItems"] }
                    : {}),
                ...(typeof schema["maxItems"] === "number"
                    ? { maxItems: schema["maxItems"] }
                    : {}),
                ...(Object.keys(baseConditions).length > 0
                    ? { conditions: baseConditions }
                    : {}),
                item: itemNode,
            };
            applyUiHintToNode(arr, hint);
            return arr as unknown as ArrayNode<InputNode>;
        }

        // 4. Number / Integer -> number
        if (jsType === "number" || jsType === "integer") {
            const nf: Record<string, unknown> = {
                kind: "field",
                id,
                fieldType: "number",
                ...(label !== undefined ? { label } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(schema["default"] !== undefined
                    ? { defaultValue: schema["default"] }
                    : {}),
                ...(typeof schema["minimum"] === "number"
                    ? { min: schema["minimum"] }
                    : {}),
                ...(typeof schema["maximum"] === "number"
                    ? { max: schema["maximum"] }
                    : {}),
                ...(typeof schema["multipleOf"] === "number"
                    ? { step: schema["multipleOf"] }
                    : jsType === "integer"
                      ? { step: 1 }
                      : {}),
                ...(Object.keys(baseConditions).length > 0
                    ? { conditions: baseConditions }
                    : {}),
            };
            applyUiHintToNode(nf, hint);
            return nf as unknown as InputField;
        }

        // 5. Boolean -> boolean
        if (jsType === "boolean") {
            const bf: Record<string, unknown> = {
                kind: "field",
                id,
                fieldType: "boolean",
                ...(label !== undefined ? { label } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(schema["default"] !== undefined
                    ? { defaultValue: schema["default"] }
                    : {}),
                ...(Object.keys(baseConditions).length > 0
                    ? { conditions: baseConditions }
                    : {}),
            };
            applyUiHintToNode(bf, hint);
            return bf as unknown as InputField;
        }

        // 6. String (default fallback) -> date-time or text
        const format =
            typeof schema["format"] === "string" ? schema["format"] : undefined;
        if (format === "date" || format === "date-time" || format === "time") {
            const df: Record<string, unknown> = {
                kind: "field",
                id,
                fieldType: "date-time",
                granularity: format,
                ...(label !== undefined ? { label } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(schema["default"] !== undefined
                    ? { defaultValue: schema["default"] }
                    : {}),
                ...(Object.keys(baseConditions).length > 0
                    ? { conditions: baseConditions }
                    : {}),
            };
            applyUiHintToNode(df, hint);
            return df as unknown as InputField;
        }

        const validations: ValidationRule[] = [];
        if (format === "email") {
            validations.push({ type: "email" });
        } else if (format !== undefined) {
            unsupported.push({
                pointer: joinPtr(schemaPtr, "format"),
                keyword: "format",
                reason: `String format '${format}' is not mapped to a built-in Formgraph rule.`,
            });
        }

        if (typeof schema["pattern"] === "string") {
            if (isSafeImportedPattern(schema["pattern"], maxRegexLength)) {
                validations.push({
                    type: "pattern",
                    value: schema["pattern"],
                });
            } else {
                unsupported.push({
                    pointer: joinPtr(schemaPtr, "pattern"),
                    keyword: "pattern",
                    reason: "Pattern failed Formgraph regex safety checks and was omitted.",
                });
            }
        }

        const tf: Record<string, unknown> = {
            kind: "field",
            id,
            fieldType: "text",
            ...(label !== undefined ? { label } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(schema["default"] !== undefined
                ? { defaultValue: schema["default"] }
                : {}),
            ...(typeof schema["minLength"] === "number"
                ? { minLength: schema["minLength"] }
                : {}),
            ...(typeof schema["maxLength"] === "number"
                ? { maxLength: schema["maxLength"] }
                : {}),
            ...(validations.length > 0 ? { validations } : {}),
            ...(Object.keys(baseConditions).length > 0
                ? { conditions: baseConditions }
                : {}),
        };
        applyUiHintToNode(tf, hint);
        return tf as unknown as InputField;
    } finally {
        for (const ref of pushedRefs) {
            visitingRefs.delete(ref);
        }
    }
}

function convertObjectProperties(
    schema: Record<string, unknown>,
    root: Record<string, unknown>,
    schemaPtr: string,
    dataPtr: string,
    opts: FromJsonSchemaOptions,
    visitingRefs: Set<string>,
    unsupported: UnsupportedJsonSchemaFeature[],
    maxRegexLength: number,
): InputNode[] {
    const props = isRecord(schema["properties"]) ? schema["properties"] : {};
    const requiredSet = new Set<string>(
        Array.isArray(schema["required"])
            ? (schema["required"].filter(
                  (x): x is string => typeof x === "string",
              ) as string[])
            : [],
    );

    const nodesById = new Map<string, InputNode>();
    const propSchemasById = new Map<string, Record<string, unknown>>();
    const order: string[] = [];

    for (const [propName, propSchema] of Object.entries(props)) {
        if (!isRecord(propSchema)) continue;
        const propSchemaPtr = joinPtr(
            joinPtr(schemaPtr, "properties"),
            propName,
        );
        if (!NODE_ID_REGEX.test(propName)) {
            unsupported.push({
                pointer: propSchemaPtr,
                keyword: "properties",
                reason: `Property name '${propName}' is not a valid Formgraph node id and was skipped.`,
            });
            continue;
        }
        const propDataPtr = joinPtr(dataPtr, propName);
        const node = convertSchemaNode(
            propName,
            propSchema,
            root,
            propSchemaPtr,
            propDataPtr,
            requiredSet.has(propName),
            opts,
            visitingRefs,
            unsupported,
            maxRegexLength,
        );
        nodesById.set(propName, node);
        propSchemasById.set(propName, propSchema);
        order.push(propName);
    }

    const makePresenceTriggerExpr = (
        trigger: string,
        keyword: "dependentRequired" | "dependentSchemas",
    ): Expression | null => {
        if (!NODE_ID_REGEX.test(trigger)) {
            unsupported.push({
                pointer: joinPtr(joinPtr(schemaPtr, keyword), trigger),
                keyword,
                reason: `Dependency trigger '${trigger}' is not a valid Formgraph node id.`,
            });
            return null;
        }
        const triggerSchema = propSchemasById.get(trigger);
        const triggerType = triggerSchema?.["type"];
        const allowsNull =
            triggerType === "null" ||
            (Array.isArray(triggerType) && triggerType.includes("null"));
        if (allowsNull) {
            unsupported.push({
                pointer: joinPtr(joinPtr(schemaPtr, keyword), trigger),
                keyword,
                reason: `Dependency trigger '${trigger}' allows null; Formgraph cannot distinguish a present null value from an absent property.`,
            });
        }
        // In JSON Logic `var`, absent properties evaluate to `null`, while
        // present `false`, `0`, and `""` remain non-null.
        return {
            lang: "json-logic",
            expr: { "!==": [{ var: `./${trigger}` }, null] },
        };
    };

    // Apply dependentRequired (01 §8)
    if (isRecord(schema["dependentRequired"])) {
        for (const [trigger, deps] of Object.entries(
            schema["dependentRequired"],
        )) {
            if (!Array.isArray(deps)) continue;
            const triggerExpr = makePresenceTriggerExpr(
                trigger,
                "dependentRequired",
            );
            if (!triggerExpr) continue;
            for (const dep of deps) {
                if (typeof dep !== "string") continue;
                const targetNode = nodesById.get(dep);
                if (!targetNode || "macro" in targetNode) continue;
                const conds: Conditions = { ...targetNode.conditions };
                conds.required = combineConditionsExpr(
                    conds.required,
                    triggerExpr,
                );
                (targetNode as unknown as Record<string, unknown>)[
                    "conditions"
                ] = conds;
            }
        }
    }

    // Apply dependentSchemas (01 §8)
    if (isRecord(schema["dependentSchemas"])) {
        for (const [trigger, depSchema] of Object.entries(
            schema["dependentSchemas"],
        )) {
            if (!isRecord(depSchema)) continue;
            const triggerExpr = makePresenceTriggerExpr(
                trigger,
                "dependentSchemas",
            );
            if (!triggerExpr) continue;
            applyConditionalBranch(
                depSchema,
                triggerExpr,
                nodesById,
                order,
                root,
                joinPtr(joinPtr(schemaPtr, "dependentSchemas"), trigger),
                dataPtr,
                opts,
                visitingRefs,
                unsupported,
                maxRegexLength,
            );
        }
    }

    // Apply if / then / else (01 §8)
    if (isRecord(schema["if"])) {
        const condExpr = extractSimpleIfCondition(schema["if"]);
        if (!condExpr) {
            unsupported.push({
                pointer: joinPtr(schemaPtr, "if"),
                keyword: "if",
                reason: "Only 'if' schemas checking a single sibling property with 'const' can be imported.",
            });
        } else {
            if (isRecord(schema["then"])) {
                applyConditionalBranch(
                    schema["then"],
                    condExpr,
                    nodesById,
                    order,
                    root,
                    joinPtr(schemaPtr, "then"),
                    dataPtr,
                    opts,
                    visitingRefs,
                    unsupported,
                    maxRegexLength,
                );
            }
            if (isRecord(schema["else"])) {
                applyConditionalBranch(
                    schema["else"],
                    negateExpr(condExpr),
                    nodesById,
                    order,
                    root,
                    joinPtr(schemaPtr, "else"),
                    dataPtr,
                    opts,
                    visitingRefs,
                    unsupported,
                    maxRegexLength,
                );
            }
        }
    }

    // Apply UI hint ordering & grouping if provided at this object pointer
    const objHint = getUiHint(opts.ui, schemaPtr, dataPtr);
    let finalOrder = order;
    if (objHint?.order && objHint.order.length > 0) {
        const explicit = objHint.order.filter((k) => nodesById.has(k));
        const rest = order.filter((k) => !explicit.includes(k));
        finalOrder = [...explicit, ...rest];
    }

    // Group fields that declare a `group` UI hint into layout groups
    const groupedBuckets = new Map<string, InputNode[]>();
    const result: InputNode[] = [];
    for (const key of finalOrder) {
        const node = nodesById.get(key);
        if (!node) continue;
        const propHint = getUiHint(
            opts.ui,
            joinPtr(joinPtr(schemaPtr, "properties"), key),
            joinPtr(dataPtr, key),
        );
        if (propHint?.group) {
            let bucket = groupedBuckets.get(propHint.group);
            if (!bucket) {
                bucket = [];
                groupedBuckets.set(propHint.group, bucket);
                result.push({
                    kind: "group",
                    id: propHint.group,
                    children: bucket,
                });
            }
            bucket.push(node);
        } else {
            result.push(node);
        }
    }

    return result;
}

function applyConditionalBranch(
    branch: Record<string, unknown>,
    condExpr: Expression,
    nodesById: Map<string, InputNode>,
    order: string[],
    root: Record<string, unknown>,
    branchPtr: string,
    dataPtr: string,
    opts: FromJsonSchemaOptions,
    visitingRefs: Set<string>,
    unsupported: UnsupportedJsonSchemaFeature[],
    maxRegexLength: number,
): void {
    const branchRequired = new Set<string>(
        Array.isArray(branch["required"])
            ? (branch["required"].filter(
                  (x): x is string => typeof x === "string",
              ) as string[])
            : [],
    );

    if (isRecord(branch["properties"])) {
        for (const [propName, propSchema] of Object.entries(
            branch["properties"],
        )) {
            if (!isRecord(propSchema)) continue;
            const propPtr = joinPtr(joinPtr(branchPtr, "properties"), propName);
            if (!NODE_ID_REGEX.test(propName)) {
                unsupported.push({
                    pointer: propPtr,
                    keyword: "properties",
                    reason: `Property name '${propName}' is not a valid Formgraph node id and was skipped.`,
                });
                continue;
            }
            const existing = nodesById.get(propName);
            if (!existing) {
                const node = convertSchemaNode(
                    propName,
                    propSchema,
                    root,
                    propPtr,
                    joinPtr(dataPtr, propName),
                    false,
                    opts,
                    visitingRefs,
                    unsupported,
                    maxRegexLength,
                );
                nodesById.set(propName, node);
                order.push(propName);
                // Only fields introduced by this branch get branch visibility.
                if (!("macro" in node)) {
                    const conds: Conditions = { ...node.conditions };
                    conds.visible = combineConditionsExpr(
                        conds.visible,
                        condExpr,
                    );
                    (node as unknown as Record<string, unknown>)["conditions"] =
                        conds;
                }
            } else if (!("macro" in existing) && existing.kind === "field") {
                // Base property refined inside a conditional branch: keep its
                // existing visibility and attach conditional validation rules.
                const existingValidations = Array.isArray(
                    (existing as unknown as Record<string, unknown>)[
                        "validations"
                    ],
                )
                    ? [
                          ...((existing as unknown as Record<string, unknown>)[
                              "validations"
                          ] as ValidationRule[]),
                      ]
                    : [];
                let addedRule = false;
                for (const [k, v] of Object.entries(propSchema)) {
                    if (
                        k === "title" ||
                        k === "description" ||
                        k === "$comment"
                    ) {
                        continue;
                    }
                    if (k === "minimum" && typeof v === "number") {
                        existingValidations.push({
                            type: "min",
                            value: v,
                            when: condExpr,
                        });
                        addedRule = true;
                    } else if (k === "maximum" && typeof v === "number") {
                        existingValidations.push({
                            type: "max",
                            value: v,
                            when: condExpr,
                        });
                        addedRule = true;
                    } else if (k === "minLength" && typeof v === "number") {
                        existingValidations.push({
                            type: "min-length",
                            value: v,
                            when: condExpr,
                        });
                        addedRule = true;
                    } else if (k === "maxLength" && typeof v === "number") {
                        existingValidations.push({
                            type: "max-length",
                            value: v,
                            when: condExpr,
                        });
                        addedRule = true;
                    } else if (k === "format" && v === "email") {
                        existingValidations.push({
                            type: "email",
                            when: condExpr,
                        });
                        addedRule = true;
                    } else if (
                        k === "pattern" &&
                        typeof v === "string" &&
                        isSafeImportedPattern(v, maxRegexLength)
                    ) {
                        existingValidations.push({
                            type: "pattern",
                            value: v,
                            when: condExpr,
                        });
                        addedRule = true;
                    } else {
                        unsupported.push({
                            pointer: joinPtr(propPtr, k),
                            keyword: k,
                            reason: `Conditional refinement '${k}' on existing property '${propName}' cannot be represented.`,
                        });
                    }
                }
                if (addedRule) {
                    (existing as unknown as Record<string, unknown>)[
                        "validations"
                    ] = existingValidations;
                }
            } else {
                for (const k of Object.keys(propSchema)) {
                    if (
                        k === "title" ||
                        k === "description" ||
                        k === "$comment"
                    ) {
                        continue;
                    }
                    unsupported.push({
                        pointer: joinPtr(propPtr, k),
                        keyword: k,
                        reason: `Conditional refinement '${k}' on non-field property '${propName}' cannot be represented.`,
                    });
                }
            }
        }
    }

    for (const reqName of branchRequired) {
        const node = nodesById.get(reqName);
        if (!node || "macro" in node) continue;
        const conds: Conditions = { ...node.conditions };
        conds.required = combineConditionsExpr(conds.required, condExpr);
        (node as unknown as Record<string, unknown>)["conditions"] = conds;
    }
}

// ---------------------------------------------------------------------------
// fromJsonSchema (docs/design/01-schema-contract.md §8)
// ---------------------------------------------------------------------------

/**
 * One-way importer from JSON Schema / OpenAPI model to a Formgraph `FormSchemaInput`.
 * Never emits macros. Unsupported keywords/patterns are reported in `unsupported[]`.
 */
export function fromJsonSchema(
    jsonSchema: JsonSchema,
    opts: FromJsonSchemaOptions = { formId: "imported" },
): FromJsonSchemaResult {
    const unsupported: UnsupportedJsonSchemaFeature[] = [];
    const maxRegexLength = opts.maxRegexLength ?? DEFAULT_LIMITS.regexLength;
    const root = jsonSchema as Record<string, unknown>;
    const visitingRefs = new Set<string>();

    // Resolve root-level $ref chains if present
    let effectiveRoot = root;
    const pushedRootRefs: string[] = [];
    try {
        while (typeof effectiveRoot["$ref"] === "string") {
            const ref = effectiveRoot["$ref"];
            const target = resolveLocalRef(
                root,
                ref,
                "",
                visitingRefs,
                unsupported,
            );
            if (!target) {
                break;
            }
            visitingRefs.add(ref);
            pushedRootRefs.push(ref);
            const { $ref: _dropped, ...siblings } = effectiveRoot;
            effectiveRoot = mergeRefSchemas(target, siblings, "", unsupported);
        }

        // Flag unsupported keywords on the root schema
        for (const key of Object.keys(effectiveRoot)) {
            if (!KNOWN_KEYWORDS.has(key)) {
                unsupported.push({
                    pointer: joinPtr("", key),
                    keyword: key,
                    reason: `JSON Schema keyword '${key}' is not supported by fromJsonSchema.`,
                });
            }
        }
        if (isRecord(effectiveRoot["additionalProperties"])) {
            unsupported.push({
                pointer: "/additionalProperties",
                keyword: "additionalProperties",
                reason: "Schema-valued additionalProperties is not supported; open key-value maps require a custom field or array.",
            });
        }

        const structure = convertObjectProperties(
            effectiveRoot,
            root,
            "",
            "",
            opts,
            visitingRefs,
            unsupported,
            maxRegexLength,
        );

        const schema: FormSchemaInput = {
            schemaVersion: opts.schemaVersion ?? CURRENT_SCHEMA_VERSION,
            formId: opts.formId,
            ...(typeof effectiveRoot["title"] === "string"
                ? { title: effectiveRoot["title"] }
                : {}),
            structure,
        };

        return { schema, unsupported };
    } finally {
        for (const ref of pushedRootRefs) {
            visitingRefs.delete(ref);
        }
    }
}
