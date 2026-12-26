import {
    createDiagnostic,
    type Diagnostic,
    type MacroSource,
} from "./diagnostics.js";
import {
    BUILTIN_FIELD_TYPES,
    CORE_FIELD_TYPES,
    CORE_SEVERITIES,
    type CoreFieldType,
    DEFAULT_LIMITS,
} from "./enums.js";
import {
    formatStandardPath,
    type StandardSchemaV1,
} from "./standard-schema.js";
import type {
    AllowList,
    SchemaPipelineRegistry,
    FormSchema,
    FormSchemaInput,
    Limits,
    TextFormatChecker,
} from "./types.js";
import {
    schemaInputValidator as defaultSchemaInputValidator,
    isExpressionLike,
    isRecord,
    ptr,
    validateSchemaInputWithValidators,
    validateFallbackWithSchemas,
    type ValidateInputOptions,
} from "./validate-input.js";

export type { ValidateInputOptions };

const BUILTIN_FIELD_TYPE_SET = new Set<string>(BUILTIN_FIELD_TYPES);
const CORE_FIELD_TYPE_SET = new Set<string>(CORE_FIELD_TYPES);
const CORE_SEVERITY_SET = new Set<string>(CORE_SEVERITIES);
const DEFAULT_EVALUATORS = new Set<string>(["json-logic", "fn"]);

const FIELD_POLICY_KEYS = new Set([
    "whenHidden",
    "whenDisabled",
    "validateHidden",
    "validateDisabled",
]);

const NODE_BASE_KEYS = new Set([
    ...FIELD_POLICY_KEYS,
    "id",
    "label",
    "description",
    "layout",
    "conditions",
]);

const FIELD_BASE_KEYS = new Set([
    ...NODE_BASE_KEYS,
    "kind",
    "fieldType",
    "placeholder",
    "defaultValue",
    "validations",
    "asyncValidations",
    "effects",
    "computed",
    "serializeAs",
    "ui",
    "fallback",
]);

export interface ValidateInputResult {
    readonly sanitized: FormSchemaInput;
    readonly diagnostics: Diagnostic[];
}

/**
 * Step 3 (`validate-input`) of the schema load pipeline (01 §7.1).
 * Powered by static module-level Zod v4 schemas; collects all schema, id,
 * reserved-key, unknown-key, locale, and message diagnostics.
 */
export function validateSchemaInput(
    input: unknown,
    opts: ValidateInputOptions = {},
): ValidateInputResult {
    return validateSchemaInputWithValidators(input, opts);
}

/**
 * Default Standard Schema v1 validator for `FormSchemaInput` (01 §7),
 * backed by the static Zod v4 schema schemas.
 */
export const schemaInputValidator: StandardSchemaV1<unknown, FormSchemaInput> =
    defaultSchemaInputValidator;

export interface ValidateCoreOptions {
    readonly registry?: SchemaPipelineRegistry;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly pointers?: ReadonlyMap<string, string>;
    readonly sources?: ReadonlyMap<string, MacroSource>;
    readonly newerMinor?: boolean;
    readonly textFormat?: TextFormatChecker;
}

function safeDescribe(value: unknown): string {
    if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean" ||
        typeof value === "bigint"
    ) {
        return String(value);
    }
    if (value === null) {
        return "null";
    }
    if (value === undefined) {
        return "undefined";
    }
    return typeof value;
}

function resolveSource(
    pointer: string,
    sources?: ReadonlyMap<string, MacroSource>,
): MacroSource | undefined {
    if (!sources || sources.size === 0) {
        return undefined;
    }
    const exact = sources.get(pointer);
    if (exact !== undefined) {
        return exact;
    }
    let idx = pointer.lastIndexOf("/");
    while (idx > 0) {
        const prefix = pointer.slice(0, idx);
        const mapped = sources.get(prefix);
        if (mapped !== undefined) {
            return mapped;
        }
        idx = pointer.lastIndexOf("/", idx - 1);
    }
    return undefined;
}

function resolvePointer(
    pointer: string,
    pointers?: ReadonlyMap<string, string>,
): string {
    if (!pointers) {
        return pointer;
    }
    const exact = pointers.get(pointer);
    if (exact !== undefined) {
        return exact;
    }
    let idx = pointer.lastIndexOf("/");
    while (idx > 0) {
        const prefix = pointer.slice(0, idx);
        const mapped = pointers.get(prefix);
        if (mapped !== undefined) {
            return `${mapped}${pointer.slice(idx)}`;
        }
        idx = pointer.lastIndexOf("/", idx - 1);
    }
    return pointer;
}

async function runStandardSchema(
    schema: StandardSchemaV1,
    value: unknown,
    basePointer: string,
    diagnostics: Diagnostic[],
    pointers?: ReadonlyMap<string, string>,
): Promise<void> {
    try {
        const result = await schema["~standard"].validate(value);
        if (result.issues && result.issues.length > 0) {
            for (const issue of result.issues) {
                const sub = formatStandardPath(issue.path);
                diagnostics.push(
                    createDiagnostic(
                        "E_FIELD_CONFIG",
                        "validate-core",
                        issue.message,
                        {
                            location: {
                                pointer: resolvePointer(
                                    `${basePointer}${sub}`,
                                    pointers,
                                ),
                            },
                        },
                    ),
                );
            }
        }
    } catch (err) {
        diagnostics.push(
            createDiagnostic(
                "E_FIELD_CONFIG",
                "validate-core",
                `Field type schema threw: ${err instanceof Error ? err.message : "unknown error"}`,
                {
                    location: {
                        pointer: resolvePointer(basePointer, pointers),
                    },
                },
            ),
        );
    }
}

/**
 * Step 6 (`validate-core`) of the schema load pipeline (01 §7.1).
 * Validates normalized core structure, node limits, allow lists for evaluators & fieldTypes,
 * custom field type schemas/fallbacks, evaluators, and severities.
 */
export async function validateSchemaCore(
    schema: FormSchema,
    opts: ValidateCoreOptions = {},
): Promise<Diagnostic[]> {
    const diagnostics: Diagnostic[] = [];
    const maxNodes = opts.limits?.nodes ?? DEFAULT_LIMITS.nodes;
    const allowedEvaluators = opts.allow?.evaluators
        ? new Set(opts.allow.evaluators)
        : null;
    const allowedFieldTypes = opts.allow?.fieldTypes
        ? new Set(opts.allow.fieldTypes)
        : null;
    const registeredEvaluators =
        opts.registry?.evaluators ?? DEFAULT_EVALUATORS;
    const registeredFieldTypes = opts.registry?.fieldTypes;
    const registeredSeverities = opts.registry?.severities;
    const pointers: ReadonlyMap<string, string> | undefined = undefined;

    let nodeCount = 0;

    function checkEvaluator(lang: string, pointer: string): void {
        if (allowedEvaluators && !allowedEvaluators.has(lang)) {
            diagnostics.push(
                createDiagnostic(
                    "E_NOT_ALLOWED",
                    "validate-core",
                    `Evaluator '${lang}' is not in the schema allow list.`,
                    {
                        location: {
                            pointer: resolvePointer(pointer, pointers),
                        },
                        detail: { registry: "evaluators", id: lang },
                    },
                ),
            );
            return;
        }
        if (!registeredEvaluators.has(lang)) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_EVALUATOR",
                    "validate-core",
                    `Expression evaluator '${lang}' is not registered.`,
                    {
                        location: {
                            pointer: resolvePointer(pointer, pointers),
                        },
                        detail: { lang },
                    },
                ),
            );
        }
    }

    function checkSeverity(severity: unknown, pointer: string): void {
        if (typeof severity !== "string") {
            return;
        }
        if (
            !CORE_SEVERITY_SET.has(severity) &&
            !registeredSeverities?.has(severity)
        ) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_SEVERITY",
                    "validate-core",
                    `Validation severity '${severity}' is not registered.`,
                    {
                        location: {
                            pointer: resolvePointer(pointer, pointers),
                        },
                        detail: { severity },
                    },
                ),
            );
        }
    }

    function scanExpressionValue(
        value: unknown,
        pointer: string,
        unionSlot = false,
    ): void {
        if (unionSlot) {
            if (isExpressionLike(value) && typeof value["lang"] === "string") {
                checkEvaluator(value["lang"], ptr(pointer, "lang"));
            }
            return;
        }
        if (isRecord(value) && typeof value["lang"] === "string") {
            checkEvaluator(value["lang"], ptr(pointer, "lang"));
        }
    }

    function scanTextExpressions(value: unknown, pointer: string): void {
        if (!isRecord(value) || !isRecord(value["params"])) {
            return;
        }
        for (const [k, v] of Object.entries(value["params"])) {
            scanExpressionValue(v, ptr(ptr(pointer, "params"), k), true);
        }
    }

    function scanSelectOptionExpressions(
        option: unknown,
        pointer: string,
    ): void {
        if (!isRecord(option)) {
            return;
        }
        scanTextExpressions(option["label"], ptr(pointer, "label"));
        if (isRecord(option["group"])) {
            scanTextExpressions(
                option["group"]["label"],
                ptr(ptr(pointer, "group"), "label"),
            );
        }
    }

    function scanOptionsExpressions(options: unknown, pointer: string): void {
        if (!isRecord(options)) {
            return;
        }
        if (options["filter"] !== undefined) {
            scanExpressionValue(options["filter"], ptr(pointer, "filter"));
        }
        if (options["disableWhen"] !== undefined) {
            scanExpressionValue(
                options["disableWhen"],
                ptr(pointer, "disableWhen"),
            );
        }
        if (
            options["key"] !== undefined &&
            typeof options["key"] !== "string"
        ) {
            scanExpressionValue(options["key"], ptr(pointer, "key"));
        }
        if (Array.isArray(options["items"])) {
            options["items"].forEach((opt, i) =>
                scanSelectOptionExpressions(opt, ptr(ptr(pointer, "items"), i)),
            );
        }
        if (isRecord(options["map"])) {
            for (const [k, list] of Object.entries(options["map"])) {
                if (Array.isArray(list)) {
                    const listPtr = ptr(ptr(pointer, "map"), k);
                    list.forEach((opt, i) =>
                        scanSelectOptionExpressions(opt, ptr(listPtr, i)),
                    );
                }
            }
        }
        if (Array.isArray(options["fallback"])) {
            options["fallback"].forEach((opt, i) =>
                scanSelectOptionExpressions(
                    opt,
                    ptr(ptr(pointer, "fallback"), i),
                ),
            );
        }
    }

    function scanNodeExpressions(
        node: Record<string, unknown>,
        pointer: string,
    ): void {
        const kind = node["kind"];
        const fieldType = node["fieldType"];

        scanTextExpressions(node["label"], ptr(pointer, "label"));
        scanTextExpressions(node["description"], ptr(pointer, "description"));
        scanTextExpressions(node["placeholder"], ptr(pointer, "placeholder"));
        scanExpressionValue(
            node["defaultValue"],
            ptr(pointer, "defaultValue"),
            true,
        );
        if (kind === "array") {
            scanExpressionValue(node["newItem"], ptr(pointer, "newItem"), true);
        }

        if (isRecord(node["conditions"])) {
            for (const k of [
                "visible",
                "disabled",
                "required",
                "readOnly",
            ] as const) {
                if (node["conditions"][k] !== undefined) {
                    scanExpressionValue(
                        node["conditions"][k],
                        ptr(ptr(pointer, "conditions"), k),
                    );
                }
            }
        }
        if (kind === "field" && isRecord(node["computed"])) {
            scanExpressionValue(
                node["computed"]["expr"],
                ptr(ptr(pointer, "computed"), "expr"),
            );
        }
        if (Array.isArray(node["validations"])) {
            node["validations"].forEach((rule, idx) => {
                if (isRecord(rule)) {
                    const rPtr = ptr(ptr(pointer, "validations"), idx);
                    scanExpressionValue(rule["when"], ptr(rPtr, "when"));
                    scanExpressionValue(
                        rule["value"],
                        ptr(rPtr, "value"),
                        true,
                    );
                    scanTextExpressions(rule["message"], ptr(rPtr, "message"));
                }
            });
        }
        if (Array.isArray(node["asyncValidations"])) {
            node["asyncValidations"].forEach((rule, idx) => {
                if (isRecord(rule)) {
                    const rPtr = ptr(ptr(pointer, "asyncValidations"), idx);
                    scanExpressionValue(rule["when"], ptr(rPtr, "when"));
                    scanTextExpressions(
                        rule["pendingMessage"],
                        ptr(rPtr, "pendingMessage"),
                    );
                }
            });
        }
        if (Array.isArray(node["effects"])) {
            node["effects"].forEach((eff, idx) => {
                if (isRecord(eff)) {
                    const ePtr = ptr(ptr(pointer, "effects"), idx);
                    scanExpressionValue(eff["when"], ptr(ePtr, "when"));
                    scanExpressionValue(eff["value"], ptr(ePtr, "value"), true);
                }
            });
        }
        if (
            kind === "field" &&
            (fieldType === "choice" || fieldType === "multi-choice")
        ) {
            if (Array.isArray(node["onSelect"])) {
                node["onSelect"].forEach((eff, idx) => {
                    if (isRecord(eff)) {
                        const ePtr = ptr(ptr(pointer, "onSelect"), idx);
                        scanExpressionValue(eff["when"], ptr(ePtr, "when"));
                        scanExpressionValue(
                            eff["value"],
                            ptr(ePtr, "value"),
                            true,
                        );
                    }
                });
            }
            if (node["options"] !== undefined) {
                scanOptionsExpressions(
                    node["options"],
                    ptr(pointer, "options"),
                );
            }
        }
        if (kind === "field" && fieldType === "date-time") {
            if (node["min"] !== undefined && typeof node["min"] !== "string") {
                scanExpressionValue(node["min"], ptr(pointer, "min"));
            }
            if (node["max"] !== undefined && typeof node["max"] !== "string") {
                scanExpressionValue(node["max"], ptr(pointer, "max"));
            }
        }
        if (isRecord(node["ui"])) {
            const uiSlots =
                kind === "array"
                    ? (["addLabel", "emptyText"] as const)
                    : kind === "field" &&
                        (fieldType === "text" || fieldType === "number")
                      ? (["prefix", "suffix"] as const)
                      : ([] as const);
            for (const slot of uiSlots) {
                scanTextExpressions(
                    node["ui"][slot],
                    ptr(ptr(pointer, "ui"), slot),
                );
            }
        }
        if (isRecord(node["fallback"])) {
            const fb = node["fallback"];
            const fbPtr = ptr(pointer, "fallback");
            if (fb["fieldType"] === "date-time") {
                if (fb["min"] !== undefined && typeof fb["min"] !== "string") {
                    scanExpressionValue(fb["min"], ptr(fbPtr, "min"));
                }
                if (fb["max"] !== undefined && typeof fb["max"] !== "string") {
                    scanExpressionValue(fb["max"], ptr(fbPtr, "max"));
                }
            }
            if (fb["options"] !== undefined) {
                scanOptionsExpressions(fb["options"], ptr(fbPtr, "options"));
            }
            if (Array.isArray(fb["onSelect"])) {
                fb["onSelect"].forEach((eff, idx) => {
                    if (isRecord(eff)) {
                        const ePtr = ptr(ptr(fbPtr, "onSelect"), idx);
                        scanExpressionValue(eff["when"], ptr(ePtr, "when"));
                        scanExpressionValue(
                            eff["value"],
                            ptr(ePtr, "value"),
                            true,
                        );
                    }
                });
            }
            if (
                isRecord(fb["ui"]) &&
                (fb["fieldType"] === "text" || fb["fieldType"] === "number")
            ) {
                for (const slot of ["prefix", "suffix"] as const) {
                    scanTextExpressions(
                        fb["ui"][slot],
                        ptr(ptr(fbPtr, "ui"), slot),
                    );
                }
            }
        }
    }

    // Scan root-level schema expressions (e.g. title.params).
    if (schema.title !== undefined) {
        scanTextExpressions(schema.title, "/title");
    }

    const activeNodes = new Set<object>();

    async function visitNode(node: unknown, pointer: string): Promise<void> {
        if (!isRecord(node) || activeNodes.has(node)) {
            return;
        }
        activeNodes.add(node);
        try {
            if ("macro" in node) {
                diagnostics.push(
                    createDiagnostic(
                        "E_SCHEMA",
                        "validate-core",
                        `Unexpanded macro node '${safeDescribe(node["macro"])}' is not allowed in a core schema.`,
                        {
                            location: {
                                pointer: resolvePointer(pointer, pointers),
                            },
                        },
                    ),
                );
                return;
            }

            nodeCount++;

            // Scan only typed Expression / Condition / Text.params positions (never plain JSON).
            scanNodeExpressions(node, pointer);

            if (Array.isArray(node["validations"])) {
                node["validations"].forEach((rule, idx) => {
                    if (isRecord(rule) && rule["severity"] !== undefined) {
                        checkSeverity(
                            rule["severity"],
                            ptr(
                                ptr(ptr(pointer, "validations"), idx),
                                "severity",
                            ),
                        );
                    }
                });
            }
            if (Array.isArray(node["asyncValidations"])) {
                node["asyncValidations"].forEach((rule, idx) => {
                    if (isRecord(rule) && rule["severity"] !== undefined) {
                        checkSeverity(
                            rule["severity"],
                            ptr(
                                ptr(ptr(pointer, "asyncValidations"), idx),
                                "severity",
                            ),
                        );
                    }
                });
            }

            if (
                node["kind"] === "field" &&
                typeof node["fieldType"] === "string"
            ) {
                const ft = node["fieldType"];
                const ftPtr = ptr(pointer, "fieldType");

                if (allowedFieldTypes && !allowedFieldTypes.has(ft)) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_NOT_ALLOWED",
                            "validate-core",
                            `Field type '${ft}' is not in the schema allow list.`,
                            {
                                location: {
                                    pointer: resolvePointer(ftPtr, pointers),
                                },
                                detail: { registry: "fieldTypes", id: ft },
                            },
                        ),
                    );
                } else if (BUILTIN_FIELD_TYPE_SET.has(ft)) {
                    if (node["fallback"] !== undefined) {
                        diagnostics.push(
                            createDiagnostic(
                                "E_FALLBACK_TARGET",
                                "validate-core",
                                `Built-in field type '${ft}' cannot declare a 'fallback'.`,
                                {
                                    location: {
                                        pointer: resolvePointer(
                                            ptr(pointer, "fallback"),
                                            pointers,
                                        ),
                                    },
                                },
                            ),
                        );
                    }
                } else if (!ft.startsWith("x-")) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_FIELD_TYPE_PREFIX",
                            "validate-core",
                            `Custom field type '${ft}' must start with 'x-'.`,
                            {
                                location: {
                                    pointer: resolvePointer(ftPtr, pointers),
                                },
                            },
                        ),
                    );
                } else {
                    const entry = registeredFieldTypes?.get(ft);
                    const fallback = node["fallback"];
                    if (fallback !== undefined) {
                        const fbPtr = ptr(pointer, "fallback");
                        if (
                            !isRecord(fallback) ||
                            typeof fallback["fieldType"] !== "string" ||
                            !CORE_FIELD_TYPE_SET.has(fallback["fieldType"])
                        ) {
                            diagnostics.push(
                                createDiagnostic(
                                    "E_FALLBACK_TARGET",
                                    "validate-core",
                                    "Field 'fallback.fieldType' must target a core field type.",
                                    {
                                        location: {
                                            pointer: resolvePointer(
                                                fbPtr,
                                                pointers,
                                            ),
                                        },
                                    },
                                ),
                            );
                        } else {
                            const targetFt = fallback["fieldType"];
                            if (
                                allowedFieldTypes &&
                                !allowedFieldTypes.has(targetFt)
                            ) {
                                diagnostics.push(
                                    createDiagnostic(
                                        "E_NOT_ALLOWED",
                                        "validate-core",
                                        `Fallback field type '${targetFt}' is not in the schema allow list.`,
                                        {
                                            location: {
                                                pointer: resolvePointer(
                                                    ptr(fbPtr, "fieldType"),
                                                    pointers,
                                                ),
                                            },
                                            detail: {
                                                registry: "fieldTypes",
                                                id: targetFt,
                                            },
                                        },
                                    ),
                                );
                            }
                            // Validate fallback keys, readOnly, config & ui against static Zod schema.
                            const fbErrors = validateFallbackWithSchemas(
                                fallback,
                                targetFt as CoreFieldType,
                                fbPtr,
                                {
                                    ...(opts.newerMinor !== undefined
                                        ? { newerMinor: opts.newerMinor }
                                        : {}),
                                    ...(opts.textFormat
                                        ? { textFormat: opts.textFormat }
                                        : {}),
                                },
                            );
                            for (const fd of fbErrors) {
                                diagnostics.push(
                                    createDiagnostic(
                                        fd.code.startsWith("W_")
                                            ? fd.code
                                            : "E_FALLBACK_TARGET",
                                        "validate-core",
                                        fd.message,
                                        {
                                            location: {
                                                pointer: resolvePointer(
                                                    fd.location?.pointer ??
                                                        fbPtr,
                                                    pointers,
                                                ),
                                            },
                                        },
                                    ),
                                );
                            }
                        }
                    }

                    if (entry) {
                        if (entry.config) {
                            const configObj: Record<string, unknown> = {};
                            for (const [k, v] of Object.entries(node)) {
                                if (
                                    !FIELD_BASE_KEYS.has(k) &&
                                    !k.startsWith("x-")
                                ) {
                                    configObj[k] = v;
                                }
                            }
                            await runStandardSchema(
                                entry.config,
                                configObj,
                                pointer,
                                diagnostics,
                                pointers,
                            );
                        }
                        if (entry.ui && node["ui"] !== undefined) {
                            await runStandardSchema(
                                entry.ui,
                                node["ui"],
                                ptr(pointer, "ui"),
                                diagnostics,
                                pointers,
                            );
                        }
                    } else if (fallback !== undefined) {
                        diagnostics.push(
                            createDiagnostic(
                                "W_FIELD_TYPE_FALLBACK",
                                "validate-core",
                                `Custom field type '${ft}' is not registered; using schema fallback.`,
                                {
                                    location: {
                                        pointer: resolvePointer(
                                            ftPtr,
                                            pointers,
                                        ),
                                    },
                                },
                            ),
                        );
                    } else {
                        diagnostics.push(
                            createDiagnostic(
                                "W_UNKNOWN_FIELD_TYPE",
                                "validate-core",
                                `Custom field type '${ft}' is not registered.`,
                                {
                                    location: {
                                        pointer: resolvePointer(
                                            ftPtr,
                                            pointers,
                                        ),
                                    },
                                },
                            ),
                        );
                    }
                }
            }

            if (node["kind"] === "group" && Array.isArray(node["children"])) {
                for (let i = 0; i < node["children"].length; i++) {
                    await visitNode(
                        node["children"][i],
                        ptr(ptr(pointer, "children"), i),
                    );
                }
            } else if (node["kind"] === "array" && node["item"] !== undefined) {
                await visitNode(node["item"], ptr(pointer, "item"));
            }
        } finally {
            activeNodes.delete(node);
        }
    }

    try {
        for (let i = 0; i < schema.structure.length; i++) {
            await visitNode(schema.structure[i], ptr("/structure", i));
        }
    } catch (err) {
        diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-core",
                `Failed to validate core schema: ${err instanceof Error ? err.message : "unknown error"}`,
                { location: { pointer: "/structure" } },
            ),
        );
    }

    if (nodeCount > maxNodes) {
        diagnostics.push(
            createDiagnostic(
                "E_LIMIT_EXCEEDED",
                "validate-core",
                `Schema node count ${String(nodeCount)} exceeds limit ${String(maxNodes)}.`,
                {
                    location: { pointer: "/structure" },
                    detail: {
                        limit: "nodes",
                        max: maxNodes,
                        actual: nodeCount,
                    },
                },
            ),
        );
    }

    if (opts.pointers || (opts.sources && opts.sources.size > 0)) {
        return diagnostics.map((d) => {
            const rawPtr = d.location?.pointer;
            if (rawPtr === undefined) {
                return d;
            }
            const src = resolveSource(rawPtr, opts.sources);
            if (src) {
                return {
                    ...d,
                    location: {
                        ...d.location,
                        pointer: src.pointer,
                        source: src,
                    },
                };
            }
            return {
                ...d,
                location: {
                    ...d.location,
                    pointer: resolvePointer(rawPtr, opts.pointers),
                },
            };
        });
    }

    return diagnostics;
}
