import type { Json } from "./diagnostics.js";
import type { JsonSchema } from "./json-schema.js";
import type {
    ArrayNode,
    Conditions,
    DynamicGroup,
    Field,
    FieldOf,
    FieldPolicies,
    FormSchema,
    Group,
    Node,
    OptionsSource,
    SelectOption,
    ValidationRule,
} from "./types.js";

type TextField = FieldOf<"text">;
type NumberField = FieldOf<"number">;
type DateTimeField = FieldOf<"date-time">;
type ChoiceField = FieldOf<"choice">;
type MultiChoiceField = FieldOf<"multi-choice">;

// ---------------------------------------------------------------------------
// Public Types (docs/design/09-loading-and-submission.md §6)
// ---------------------------------------------------------------------------

export type JsonSchemaDraft = "2020-12" | "2019-09" | "07";

export interface PayloadFieldTypeSchema {
    readonly payloadSchema?: JsonSchema;
}

export interface PayloadOutboundTransformerSchema {
    readonly payloadSchema?: (input: JsonSchema) => JsonSchema;
}

export interface DynamicSubSchemaVariant {
    readonly discriminator: Json;
    readonly schema: FormSchema;
}

export interface ToPayloadSchemaOptions {
    readonly draft?: JsonSchemaDraft;
    readonly mode?: "full" | "patch";
    readonly fieldTypes?: ReadonlyMap<string, PayloadFieldTypeSchema>;
    readonly outboundTransformer?: PayloadOutboundTransformerSchema;
    /** Optional known sub-schemas keyed by dynamic-group data path (e.g. "details"). */
    readonly dynamicSubSchemas?: ReadonlyMap<
        string,
        ReadonlyArray<DynamicSubSchemaVariant>
    >;
}

const DRAFT_URIS: Record<JsonSchemaDraft, string> = {
    "2020-12": "https://json-schema.org/draft/2020-12/schema",
    "2019-09": "https://json-schema.org/draft/2019-09/schema",
    "07": "http://json-schema.org/draft-07/schema#",
};

const ASSET_ITEM_SCHEMA: JsonSchema = {
    type: "object",
    properties: {
        ref: { type: "string" },
        name: { type: "string" },
        size: { type: "number" },
        mime: { type: "string" },
        meta: {},
    },
    required: ["ref", "name", "size", "mime"],
    additionalProperties: false,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStaticFalse(v: unknown): boolean {
    return v === false;
}

function isStaticTrue(v: unknown): boolean {
    return v === true;
}

function isConditionalExpr(v: unknown): boolean {
    return v !== undefined && typeof v !== "boolean";
}

function effectivePolicies(
    node: FieldPolicies | undefined,
    parent: Required<FieldPolicies>,
): Required<FieldPolicies> {
    return {
        whenHidden: node?.whenHidden ?? parent.whenHidden,
        whenDisabled: node?.whenDisabled ?? parent.whenDisabled,
        validateHidden: node?.validateHidden ?? parent.validateHidden,
        validateDisabled: node?.validateDisabled ?? parent.validateDisabled,
    };
}

function collectOptionValues(
    options: OptionsSource | undefined,
    path: string,
    unexported: string[],
): Json[] | null {
    if (!options) {
        return null;
    }
    if (options.source === "static") {
        return options.items.map((opt: SelectOption) => opt.value);
    }
    if (options.source === "map") {
        const seen = new Set<string>();
        const vals: Json[] = [];
        const pushOpt = (opt: SelectOption) => {
            const key = JSON.stringify(opt.value);
            if (!seen.has(key)) {
                seen.add(key);
                vals.push(opt.value);
            }
        };
        for (const list of Object.values(options.map)) {
            for (const opt of list) pushOpt(opt);
        }
        if (options.fallback) {
            for (const opt of options.fallback) pushOpt(opt);
        }
        return vals;
    }
    unexported.push(`${path}: provider options`);
    return null;
}

function isStepAligned(step: number, min: number | undefined): boolean {
    if (step <= 0 || !Number.isFinite(step)) {
        return false;
    }
    if (min === undefined) {
        return true;
    }
    const ratio = min / step;
    return Math.abs(ratio - Math.round(ratio)) < 1e-9;
}

function isBlockingRule(rule: ValidationRule): boolean {
    return rule.severity === undefined || rule.severity === "error";
}

function hasRule(
    rules: readonly ValidationRule[] | undefined,
    type: string,
): ValidationRule | undefined {
    return rules?.find(
        (r) => r.type === type && r.when === undefined && isBlockingRule(r),
    );
}

function hasAnyRuleOfType(
    rules: readonly ValidationRule[] | undefined,
    type: string,
): boolean {
    return rules?.some((r) => r.type === type) ?? false;
}

function hasActiveRequiredRule(
    rules: readonly ValidationRule[] | undefined,
): boolean {
    return (
        rules?.some(
            (r) =>
                r.type === "required" &&
                r.when === undefined &&
                isBlockingRule(r) &&
                r.value !== false,
        ) ?? false
    );
}

/**
 * Resolves a numeric validation bound with compiler replacement semantics
 * (packages/schema/src/compile.ts): any explicit rule of `type` (even
 * conditional or non-blocking) suppresses the field's implied property bound.
 */
function resolveNumericBound(
    rules: readonly ValidationRule[] | undefined,
    type: string,
    implied: number | undefined,
    combine: "max" | "min",
): number | undefined {
    if (hasAnyRuleOfType(rules, type)) {
        let resolved: number | undefined;
        for (const r of rules ?? []) {
            if (
                r.type === type &&
                r.when === undefined &&
                isBlockingRule(r) &&
                typeof r.value === "number"
            ) {
                resolved =
                    resolved === undefined
                        ? r.value
                        : combine === "max"
                          ? Math.max(resolved, r.value)
                          : Math.min(resolved, r.value);
            }
        }
        return resolved;
    }
    return implied;
}

function buildFieldSchema(
    field: Field,
    dataPath: string,
    opts: ToPayloadSchemaOptions,
    unexported: string[],
    staticallyRequired: boolean,
    skipValidationConstraints = false,
): JsonSchema {
    const rules = field.validations ?? [];

    // Record non-exportable rules and conditions
    if (field.asyncValidations && field.asyncValidations.length > 0) {
        unexported.push(`${dataPath}: async validations`);
    }
    if (isConditionalExpr(field.conditions?.required)) {
        unexported.push(`${dataPath}: conditional required`);
    }
    if (isConditionalExpr(field.conditions?.visible)) {
        unexported.push(`${dataPath}: conditional visible`);
    }
    if (isConditionalExpr(field.conditions?.disabled)) {
        unexported.push(`${dataPath}: conditional disabled`);
    }

    for (const rule of rules) {
        if (rule.when !== undefined) {
            unexported.push(
                `${dataPath}: conditional validation '${rule.type}'`,
            );
        } else if (
            rule.type === "expr" ||
            rule.type === "fn" ||
            rule.type.startsWith("x-")
        ) {
            unexported.push(`${dataPath}: validation '${rule.type}'`);
        }
    }

    const effRequired = !skipValidationConstraints && staticallyRequired;

    switch (field.fieldType) {
        case "text": {
            const tf = field as TextField;
            if (skipValidationConstraints) {
                return { type: "string" };
            }
            const nonEmpty: JsonSchema = { type: "string" };

            const minLength = resolveNumericBound(
                rules,
                "min-length",
                tf.minLength,
                "max",
            );
            const maxLength = resolveNumericBound(
                rules,
                "max-length",
                tf.maxLength,
                "min",
            );
            let pattern: string | undefined;
            const patRule = hasRule(rules, "pattern");
            if (typeof patRule?.value === "string") {
                pattern = patRule.value;
            }
            const emailRule = hasRule(rules, "email");

            const hasEmptySkippingConstraint =
                (minLength !== undefined && minLength > 0) ||
                pattern !== undefined ||
                emailRule !== undefined;

            if (effRequired) {
                const effMin = Math.max(1, minLength ?? 1);
                nonEmpty["minLength"] = effMin;
                if (maxLength !== undefined) nonEmpty["maxLength"] = maxLength;
                if (pattern !== undefined) nonEmpty["pattern"] = pattern;
                if (emailRule !== undefined) nonEmpty["format"] = "email";
                return nonEmpty;
            }

            if (hasEmptySkippingConstraint) {
                if (minLength !== undefined && minLength > 0) {
                    nonEmpty["minLength"] = minLength;
                }
                if (maxLength !== undefined) nonEmpty["maxLength"] = maxLength;
                if (pattern !== undefined) nonEmpty["pattern"] = pattern;
                if (emailRule !== undefined) nonEmpty["format"] = "email";
                return {
                    anyOf: [{ const: "" }, nonEmpty],
                };
            }

            if (maxLength !== undefined) nonEmpty["maxLength"] = maxLength;
            return nonEmpty;
        }

        case "number": {
            const nf = field as NumberField;
            if (skipValidationConstraints) {
                return { type: ["number", "null"] };
            }
            const out: JsonSchema = {
                type: effRequired ? "number" : ["number", "null"],
            };
            const min = resolveNumericBound(rules, "min", nf.min, "max");
            const max = resolveNumericBound(rules, "max", nf.max, "min");
            const step = resolveNumericBound(rules, "step", nf.step, "max");
            if (min !== undefined) out["minimum"] = min;
            if (max !== undefined) out["maximum"] = max;
            if (step !== undefined) {
                if (isStepAligned(step, min)) {
                    out["multipleOf"] = step;
                } else {
                    unexported.push(
                        `${dataPath}: step relative to non-aligned min`,
                    );
                }
            }
            return out;
        }

        case "boolean": {
            if (effRequired) {
                return { const: true };
            }
            return { type: "boolean" };
        }

        case "date-time": {
            const df = field as DateTimeField;
            if (skipValidationConstraints) {
                return { type: "string" };
            }
            const granularity = df.granularity ?? "date";
            const timezone = df.timezone ?? "utc";
            const nonEmpty: JsonSchema = { type: "string" };
            let exportedFormat: "date" | "date-time" | null = null;

            if (granularity === "date") {
                nonEmpty["format"] = "date";
                exportedFormat = "date";
            } else if (granularity === "date-time" && timezone !== "local") {
                nonEmpty["format"] = "date-time";
                exportedFormat = "date-time";
            } else {
                // Local date-times and time-only omit RFC 3339 format (09 §6)
                nonEmpty["x-formgraph"] = {
                    fieldType: "date-time",
                    granularity,
                    timezone,
                };
            }

            if (df.min !== undefined) {
                if (exportedFormat !== null && typeof df.min === "string") {
                    nonEmpty["formatMinimum"] = df.min;
                } else {
                    unexported.push(`${dataPath}: date-time min bound`);
                }
            }
            if (df.max !== undefined) {
                if (exportedFormat !== null && typeof df.max === "string") {
                    nonEmpty["formatMaximum"] = df.max;
                } else {
                    unexported.push(`${dataPath}: date-time max bound`);
                }
            }

            if (effRequired) {
                nonEmpty["minLength"] = 1;
                return nonEmpty;
            }
            if (exportedFormat !== null) {
                return {
                    anyOf: [{ const: "" }, nonEmpty],
                };
            }
            return nonEmpty;
        }

        case "choice": {
            const cf = field as ChoiceField;
            if (skipValidationConstraints) {
                return { type: ["string", "number", "boolean", "null"] };
            }
            const values =
                cf.validateInOptions === false
                    ? null
                    : collectOptionValues(cf.options, dataPath, unexported);
            if (values !== null) {
                const enumVals: Json[] = effRequired
                    ? values
                    : values.some((v) => v === null)
                      ? values
                      : [...values, null];
                return { enum: enumVals };
            }
            return effRequired
                ? { type: ["string", "number", "boolean"] }
                : { type: ["string", "number", "boolean", "null"] };
        }

        case "multi-choice": {
            const mf = field as MultiChoiceField;
            if (skipValidationConstraints) {
                return {
                    type: "array",
                    items: { type: ["string", "number", "boolean"] },
                };
            }
            const values =
                mf.validateInOptions === false
                    ? null
                    : collectOptionValues(mf.options, dataPath, unexported);
            const items: JsonSchema =
                values !== null
                    ? { enum: values }
                    : { type: ["string", "number", "boolean"] };
            const out: JsonSchema = {
                type: "array",
                items,
                uniqueItems: true,
            };
            let minSelected = resolveNumericBound(
                rules,
                "min-items",
                mf.minSelected,
                "max",
            );
            if (effRequired) {
                minSelected = Math.max(1, minSelected ?? 1);
            }
            if (minSelected !== undefined) out["minItems"] = minSelected;
            const maxSelected = resolveNumericBound(
                rules,
                "max-items",
                mf.maxSelected,
                "min",
            );
            if (maxSelected !== undefined) out["maxItems"] = maxSelected;
            return out;
        }

        case "asset": {
            if (effRequired) {
                return { ...ASSET_ITEM_SCHEMA };
            }
            return {
                anyOf: [{ type: "null" }, { ...ASSET_ITEM_SCHEMA }],
            };
        }

        case "multi-asset": {
            const out: JsonSchema = {
                type: "array",
                items: { ...ASSET_ITEM_SCHEMA },
            };
            if (effRequired) {
                out["minItems"] = 1;
            }
            return out;
        }

        default: {
            const custom = opts.fieldTypes?.get(field.fieldType);
            if (custom?.payloadSchema) {
                return { ...custom.payloadSchema };
            }
            unexported.push(
                `${dataPath}: custom fieldType '${field.fieldType}' without payloadSchema`,
            );
            return {};
        }
    }
}

interface ObjectTarget {
    properties: Record<string, JsonSchema>;
    required: Set<string>;
    allOf?: JsonSchema[];
}

const UNSAFE_WIRE_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function setAtWirePath(
    root: ObjectTarget,
    wirePath: string,
    propSchema: JsonSchema,
    isRequired: boolean,
    isPatch: boolean,
): void {
    const segments = wirePath.split(".").filter((s) => s.length > 0);
    if (
        segments.length === 0 ||
        segments.some((s) => UNSAFE_WIRE_SEGMENTS.has(s))
    ) {
        return;
    }
    if (segments.length === 1) {
        const leaf = segments[0]!;
        root.properties[leaf] = propSchema;
        if (isRequired && !isPatch) {
            root.required.add(leaf);
        }
        return;
    }
    let currentProps = root.properties;
    let currentReqSchema: JsonSchema | null = null;
    if (isRequired && !isPatch) {
        root.required.add(segments[0]!);
    }
    for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i]!;
        let nextSchema = currentProps[seg];
        if (!nextSchema || nextSchema["type"] !== "object") {
            nextSchema = {
                type: "object",
                properties: {},
            };
            currentProps[seg] = nextSchema;
        }
        if (currentReqSchema && isRequired && !isPatch) {
            const req = Array.isArray(currentReqSchema["required"])
                ? new Set(currentReqSchema["required"] as string[])
                : new Set<string>();
            req.add(seg);
            currentReqSchema["required"] = [...req];
        }
        if (!isRecord(nextSchema["properties"])) {
            nextSchema["properties"] = {};
        }
        currentProps = nextSchema["properties"] as Record<string, JsonSchema>;
        currentReqSchema = nextSchema;
    }
    const leaf = segments[segments.length - 1]!;
    currentProps[leaf] = propSchema;
    if (currentReqSchema && isRequired && !isPatch) {
        const req = Array.isArray(currentReqSchema["required"])
            ? new Set(currentReqSchema["required"] as string[])
            : new Set<string>();
        req.add(leaf);
        currentReqSchema["required"] = [...req];
    }
}

function finalizeObjectTarget(
    target: ObjectTarget,
    isPatch: boolean,
    additionalProperties = false,
): JsonSchema {
    const out: JsonSchema = {
        type: "object",
        properties: target.properties,
    };
    if (!isPatch && target.required.size > 0) {
        out["required"] = [...target.required];
    }
    if (additionalProperties) {
        out["additionalProperties"] = true;
    }
    if (target.allOf && target.allOf.length > 0) {
        out["allOf"] = target.allOf;
    }
    return out;
}

function isStaticallyExcluded(
    conditions: Conditions | undefined,
    policies: Required<FieldPolicies>,
    parentHidden: boolean,
    parentDisabled: boolean,
): boolean {
    const hidden = parentHidden || isStaticFalse(conditions?.visible);
    if (
        hidden &&
        (policies.whenHidden === "exclude" || policies.whenHidden === "clear")
    ) {
        return true;
    }
    const disabled = parentDisabled || isStaticTrue(conditions?.disabled);
    if (disabled && policies.whenDisabled === "exclude") {
        return true;
    }
    return false;
}

function canBeExcludedDynamically(
    conditions: Conditions | undefined,
    policies: Required<FieldPolicies>,
): boolean {
    if (
        isConditionalExpr(conditions?.visible) &&
        (policies.whenHidden === "exclude" || policies.whenHidden === "clear")
    ) {
        return true;
    }
    if (
        isConditionalExpr(conditions?.disabled) &&
        policies.whenDisabled === "exclude"
    ) {
        return true;
    }
    return false;
}

function wrapAtWirePath(wirePath: string, leafSchema: JsonSchema): JsonSchema {
    const segments = wirePath.split(".").filter((s) => s.length > 0);
    if (
        segments.length === 0 ||
        segments.some((s) => UNSAFE_WIRE_SEGMENTS.has(s))
    ) {
        return leafSchema;
    }
    let current: JsonSchema = leafSchema;
    for (let i = segments.length - 1; i >= 0; i--) {
        const seg = segments[i]!;
        current = {
            properties: {
                [seg]: current,
            },
        };
    }
    return current;
}

function buildNodesIntoTarget(
    nodes: readonly Node[],
    target: ObjectTarget,
    rootTarget: ObjectTarget,
    inArray: boolean,
    prefixPath: string,
    parentPolicies: Required<FieldPolicies>,
    parentHidden: boolean,
    parentDisabled: boolean,
    parentMayBeExcluded: boolean,
    parentMayBeHidden: boolean,
    parentMayBeDisabled: boolean,
    opts: ToPayloadSchemaOptions,
    unexported: string[],
    isPatch: boolean,
): void {
    for (const node of nodes) {
        if (node.kind === "content") {
            continue;
        }
        const policies = effectivePolicies(node, parentPolicies);
        if (
            isStaticallyExcluded(
                node.conditions,
                policies,
                parentHidden,
                parentDisabled,
            )
        ) {
            continue;
        }
        const nodeHidden =
            parentHidden || isStaticFalse(node.conditions?.visible);
        const nodeDisabled =
            parentDisabled || isStaticTrue(node.conditions?.disabled);
        const nodeMayBeHidden =
            parentMayBeHidden ||
            nodeHidden ||
            isConditionalExpr(node.conditions?.visible);
        const nodeMayBeDisabled =
            parentMayBeDisabled ||
            nodeDisabled ||
            isConditionalExpr(node.conditions?.disabled);
        const mayBeExcluded =
            parentMayBeExcluded ||
            canBeExcludedDynamically(node.conditions, policies);
        const maySkipValidation =
            (nodeMayBeHidden &&
                policies.whenHidden === "keep" &&
                !policies.validateHidden) ||
            (nodeMayBeDisabled &&
                policies.whenDisabled === "keep" &&
                !policies.validateDisabled);

        if (node.kind === "field") {
            const dataPath = prefixPath ? `${prefixPath}.${node.id}` : node.id;
            const hasSerializeAs = node.serializeAs !== undefined;
            const wirePath = hasSerializeAs ? node.serializeAs! : node.id;
            const hasStaticReqRule = hasActiveRequiredRule(node.validations);
            const staticallyRequired =
                !mayBeExcluded &&
                !maySkipValidation &&
                (isStaticTrue(node.conditions?.required) || hasStaticReqRule);
            const fieldSchema = buildFieldSchema(
                node,
                dataPath,
                opts,
                unexported,
                staticallyRequired,
                maySkipValidation,
            );
            // Outside an array, `serializeAs` replaces the full wire path from root
            // (matching packages/engine/src/serialization.ts).
            const writeTarget =
                hasSerializeAs && !inArray ? rootTarget : target;
            setAtWirePath(
                writeTarget,
                wirePath,
                fieldSchema,
                staticallyRequired,
                isPatch,
            );
            continue;
        }

        if (node.kind === "group") {
            const grp = node as Group<Node>;
            if (grp.dataScope) {
                const groupPath = prefixPath
                    ? `${prefixPath}.${grp.id}`
                    : grp.id;
                const childTarget: ObjectTarget = {
                    properties: {},
                    required: new Set<string>(),
                };
                buildNodesIntoTarget(
                    grp.children,
                    childTarget,
                    rootTarget,
                    inArray,
                    groupPath,
                    policies,
                    nodeHidden,
                    nodeDisabled,
                    mayBeExcluded,
                    nodeMayBeHidden,
                    nodeMayBeDisabled,
                    opts,
                    unexported,
                    isPatch,
                );
                const grpSchema = finalizeObjectTarget(childTarget, isPatch);
                const grpRequired =
                    !mayBeExcluded && childTarget.required.size > 0;
                const grpWirePath = grp.serializeAs ?? grp.id;
                const grpWriteTarget =
                    grp.serializeAs !== undefined && !inArray
                        ? rootTarget
                        : target;
                setAtWirePath(
                    grpWriteTarget,
                    grpWirePath,
                    grpSchema,
                    grpRequired,
                    isPatch,
                );
            } else {
                buildNodesIntoTarget(
                    grp.children,
                    target,
                    rootTarget,
                    inArray,
                    prefixPath,
                    policies,
                    nodeHidden,
                    nodeDisabled,
                    mayBeExcluded,
                    nodeMayBeHidden,
                    nodeMayBeDisabled,
                    opts,
                    unexported,
                    isPatch,
                );
            }
            continue;
        }

        if (node.kind === "array") {
            const arr = node as ArrayNode<Node>;
            const arrPath = prefixPath ? `${prefixPath}.${arr.id}` : arr.id;
            let itemSchema: JsonSchema;
            if (arr.item.kind === "field") {
                const itemReq =
                    !maySkipValidation &&
                    (isStaticTrue(arr.item.conditions?.required) ||
                        hasActiveRequiredRule(arr.item.validations));
                itemSchema = buildFieldSchema(
                    arr.item,
                    `${arrPath}[]`,
                    opts,
                    unexported,
                    itemReq,
                    maySkipValidation,
                );
            } else if (arr.item.kind === "group") {
                const rowTarget: ObjectTarget = {
                    properties: {},
                    required: new Set<string>(),
                };
                buildNodesIntoTarget(
                    arr.item.children,
                    rowTarget,
                    rowTarget,
                    true,
                    `${arrPath}[]`,
                    policies,
                    nodeHidden,
                    nodeDisabled,
                    false,
                    nodeMayBeHidden,
                    nodeMayBeDisabled,
                    opts,
                    unexported,
                    isPatch,
                );
                itemSchema = finalizeObjectTarget(rowTarget, isPatch);
            } else {
                itemSchema = {};
            }

            const arrSchema: JsonSchema = {
                type: "array",
                items: itemSchema,
            };
            if (!maySkipValidation) {
                if (arr.minItems !== undefined) {
                    arrSchema["minItems"] = arr.minItems;
                }
                if (arr.maxItems !== undefined) {
                    arrSchema["maxItems"] = arr.maxItems;
                }
            }
            const arrRequired =
                !mayBeExcluded &&
                !maySkipValidation &&
                (isStaticTrue(arr.conditions?.required) ||
                    (arr.minItems !== undefined && arr.minItems > 0));
            const arrWirePath = arr.serializeAs ?? arr.id;
            const arrWriteTarget =
                arr.serializeAs !== undefined && !inArray ? rootTarget : target;
            setAtWirePath(
                arrWriteTarget,
                arrWirePath,
                arrSchema,
                arrRequired,
                isPatch,
            );
            continue;
        }

        if (node.kind === "dynamic-group") {
            const dg = node as DynamicGroup;
            const dgPath = prefixPath ? `${prefixPath}.${dg.id}` : dg.id;
            const isDataScoped = dg.dataScope === true;
            const dgWirePath = dg.serializeAs ?? dg.id;
            const dgWriteTarget =
                dg.serializeAs !== undefined && !inArray ? rootTarget : target;
            const variants = opts.dynamicSubSchemas?.get(dgPath);
            if (variants && variants.length > 0) {
                const branches: Array<{
                    readonly discriminator: Json;
                    readonly schema: JsonSchema;
                    readonly subTarget: ObjectTarget;
                    readonly hasEmittedFields: boolean;
                }> = variants.map((variant) => {
                    const subTarget: ObjectTarget = {
                        properties: {},
                        required: new Set<string>(),
                    };
                    buildNodesIntoTarget(
                        variant.schema.structure,
                        subTarget,
                        rootTarget,
                        inArray,
                        isDataScoped ? dgPath : prefixPath,
                        policies,
                        nodeHidden,
                        nodeDisabled,
                        mayBeExcluded,
                        nodeMayBeHidden,
                        nodeMayBeDisabled,
                        opts,
                        unexported,
                        isPatch,
                    );
                    return {
                        discriminator: variant.discriminator,
                        schema: finalizeObjectTarget(subTarget, isPatch),
                        subTarget,
                        hasEmittedFields:
                            Object.keys(subTarget.properties).length > 0,
                    };
                });

                // Key variants on sibling discriminator via if/then (09 §6) when
                // discriminator is a simple sibling PathRef (`./key`); otherwise
                // emit `anyOf` so valid payloads with optional properties never
                // fail `oneOf` ambiguity.
                const siblingDiscKey =
                    typeof dg.discriminator === "string" &&
                    dg.discriminator.startsWith("./") &&
                    !dg.discriminator.slice(2).includes(".") &&
                    !dg.discriminator.slice(2).includes("/")
                        ? dg.discriminator.slice(2)
                        : null;

                if (!isDataScoped) {
                    // Transparent dynamic-group: fields live directly in parent scope.
                    for (const branch of branches) {
                        for (const [k, v] of Object.entries(
                            branch.subTarget.properties,
                        )) {
                            if (!(k in target.properties)) {
                                target.properties[k] = v;
                            }
                        }
                    }
                    if (
                        siblingDiscKey !== null &&
                        !UNSAFE_WIRE_SEGMENTS.has(siblingDiscKey)
                    ) {
                        target.allOf ??= [];
                        for (const branch of branches) {
                            target.allOf.push({
                                if: {
                                    properties: {
                                        [siblingDiscKey]: {
                                            const: branch.discriminator,
                                        },
                                    },
                                    required: [siblingDiscKey],
                                },
                                // oxlint-disable-next-line unicorn/no-thenable
                                then: branch.schema,
                            });
                        }
                    } else {
                        target.allOf ??= [];
                        target.allOf.push({
                            anyOf: branches.map((b) => b.schema),
                        });
                    }
                    continue;
                }

                // Data-scoped dynamic-group: container is required only when
                // every variant emits at least one serialized field and cannot be excluded.
                const dgRequired =
                    !mayBeExcluded && branches.every((b) => b.hasEmittedFields);

                if (
                    siblingDiscKey !== null &&
                    !UNSAFE_WIRE_SEGMENTS.has(siblingDiscKey) &&
                    dgWriteTarget === target
                ) {
                    setAtWirePath(
                        dgWriteTarget,
                        dgWirePath,
                        { type: "object" },
                        dgRequired,
                        isPatch,
                    );
                    target.allOf ??= [];
                    for (const branch of branches) {
                        target.allOf.push({
                            if: {
                                properties: {
                                    [siblingDiscKey]: {
                                        const: branch.discriminator,
                                    },
                                },
                                required: [siblingDiscKey],
                            },
                            // oxlint-disable-next-line unicorn/no-thenable
                            then: wrapAtWirePath(dgWirePath, branch.schema),
                        });
                    }
                } else {
                    setAtWirePath(
                        dgWriteTarget,
                        dgWirePath,
                        { anyOf: branches.map((b) => b.schema) },
                        dgRequired,
                        isPatch,
                    );
                }
            } else {
                unexported.push(
                    `${dgPath}: dynamic-group sub-schemas not known statically`,
                );
                if (isDataScoped) {
                    setAtWirePath(
                        dgWriteTarget,
                        dgWirePath,
                        { type: "object", additionalProperties: true },
                        false,
                        isPatch,
                    );
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// toPayloadSchema (docs/design/09-loading-and-submission.md §6)
// ---------------------------------------------------------------------------

export function toPayloadSchema(
    schema: FormSchema,
    opts: ToPayloadSchemaOptions = {},
): JsonSchema {
    const draft = opts.draft ?? "2020-12";
    const mode = opts.mode ?? "full";
    const isPatch = mode === "patch";
    const unexported: string[] = [];

    const defaultPolicies: Required<FieldPolicies> = {
        whenHidden: schema.policies?.whenHidden ?? "keep",
        whenDisabled: schema.policies?.whenDisabled ?? "exclude",
        validateHidden: schema.policies?.validateHidden ?? false,
        validateDisabled: schema.policies?.validateDisabled ?? false,
    };

    const rootTarget: ObjectTarget = {
        properties: {},
        required: new Set<string>(),
    };

    buildNodesIntoTarget(
        schema.structure,
        rootTarget,
        rootTarget,
        false,
        "",
        defaultPolicies,
        false,
        false,
        false,
        false,
        false,
        opts,
        unexported,
        isPatch,
    );

    const hasOutboundTransformer = Boolean(schema.submission?.transformerId);
    if (hasOutboundTransformer && !opts.outboundTransformer?.payloadSchema) {
        unexported.push(
            `submission.transformerId '${schema.submission?.transformerId ?? ""}': schema describes pre-transformer payload`,
        );
    }

    let result: JsonSchema = {
        $schema: DRAFT_URIS[draft],
        ...finalizeObjectTarget(rootTarget, isPatch),
    };

    if (unexported.length > 0) {
        result["x-formgraph-unexported"] = unexported;
    }

    if (hasOutboundTransformer && opts.outboundTransformer?.payloadSchema) {
        result = opts.outboundTransformer.payloadSchema(result);
    }

    return result;
}
