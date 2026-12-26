import { createDiagnostic, hasErrors, type Diagnostic } from "./diagnostics.js";
import { DEFAULT_LIMITS } from "./enums.js";
import { expandContract } from "./macros.js";
import {
    CURRENT_SCHEMA_VERSION,
    parseSchemaVersion,
    runMigrations,
    type ParsedSchemaVersion,
} from "./migrate.js";
import { normalizeSchema } from "./normalize.js";
import { formatStandardPath } from "./standard-schema.js";
import type {
    SchemaLoadPipelineOptions,
    SchemaLoadPipelineResult,
    FormSchemaInput,
    Limits,
} from "./types.js";
import { validateSchemaCore, validateSchemaInput } from "./validate.js";

/**
 * Pure ES2020 UTF-8 byte length calculation (no TextEncoder/Buffer per D24).
 */
export function utf8ByteLength(str: string): number {
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code < 0x80) {
            bytes += 1;
        } else if (code < 0x800) {
            bytes += 2;
        } else if (code >= 0xd800 && code <= 0xdbff) {
            const next = str.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                bytes += 4;
                i++;
            } else {
                bytes += 3;
            }
        } else {
            bytes += 3;
        }
    }
    return bytes;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function jsonEncodedStringByteLength(str: string): number {
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (
            code === 0x22 || // "
            code === 0x5c || // \
            code === 0x08 || // \b
            code === 0x09 || // \t
            code === 0x0a || // \n
            code === 0x0c || // \f
            code === 0x0d // \r
        ) {
            bytes += 2;
        } else if (code < 0x20) {
            bytes += 6; // \uXXXX
        } else if (code < 0x80) {
            bytes += 1;
        } else if (code < 0x800) {
            bytes += 2;
        } else if (code >= 0xd800 && code <= 0xdbff) {
            const next = str.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                bytes += 4;
                i++;
            } else {
                bytes += 6; // unpaired high surrogate -> \uXXXX
            }
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            bytes += 6; // unpaired low surrogate -> \uXXXX
        } else {
            bytes += 3;
        }
    }
    return bytes;
}

function checkObjectBounds(
    root: unknown,
    maxDepth: number,
    maxNodes: number,
    maxBytes?: number,
): Diagnostic | null {
    let nodeCount = 0;
    let byteCount = 0;
    const active = new Set<object>();
    const stack: Array<{
        value: unknown;
        depth: number;
        nodeSlot: boolean;
        exit?: object;
    }> = [{ value: root, depth: 0, nodeSlot: false }];

    function addBytes(n: number): Diagnostic | null {
        if (maxBytes === undefined) {
            return null;
        }
        byteCount += n;
        if (byteCount > maxBytes) {
            return createDiagnostic(
                "E_LIMIT_EXCEEDED",
                "detect",
                `Schema byte size exceeds limit ${String(maxBytes)}.`,
                {
                    location: { pointer: "" },
                    detail: {
                        limit: "schemaBytes",
                        max: maxBytes,
                        actual: byteCount,
                    },
                },
            );
        }
        return null;
    }

    while (stack.length > 0) {
        const frame = stack.pop();
        if (!frame) {
            continue;
        }
        if (frame.exit) {
            active.delete(frame.exit);
            continue;
        }
        const { value, depth, nodeSlot } = frame;
        if (depth > maxDepth) {
            return createDiagnostic(
                "E_LIMIT_EXCEEDED",
                "detect",
                `Schema JSON nesting depth exceeds limit ${String(maxDepth)}.`,
                {
                    location: { pointer: "" },
                    detail: {
                        limit: "jsonDepth",
                        max: maxDepth,
                        actual: depth,
                    },
                },
            );
        }
        if (value === null) {
            const err = addBytes(4);
            if (err) {
                return err;
            }
            continue;
        }
        const t = typeof value;
        if (t === "boolean") {
            const err = addBytes(value ? 4 : 5);
            if (err) {
                return err;
            }
            continue;
        }
        if (t === "number") {
            if (!Number.isFinite(value)) {
                return createDiagnostic(
                    "E_SCHEMA",
                    "detect",
                    "Schema input contains a non-finite number.",
                    { location: { pointer: "" } },
                );
            }
            const err = addBytes(String(value as number).length);
            if (err) {
                return err;
            }
            continue;
        }
        if (t === "string") {
            const err = addBytes(
                jsonEncodedStringByteLength(value as string) + 2,
            );
            if (err) {
                return err;
            }
            continue;
        }
        if (
            t === "bigint" ||
            t === "function" ||
            t === "symbol" ||
            t === "undefined"
        ) {
            return createDiagnostic(
                "E_SCHEMA",
                "detect",
                `Schema input contains non-JSON value of type '${t}'.`,
                { location: { pointer: "" } },
            );
        }
        if (Array.isArray(value)) {
            if (active.has(value)) {
                return createDiagnostic(
                    "E_SCHEMA",
                    "detect",
                    "Schema input contains a circular reference.",
                    { location: { pointer: "" } },
                );
            }
            const err = addBytes(2 + Math.max(0, value.length - 1));
            if (err) {
                return err;
            }
            active.add(value);
            stack.push({ value: null, depth, nodeSlot: false, exit: value });
            for (let i = value.length - 1; i >= 0; i--) {
                stack.push({ value: value[i], depth: depth + 1, nodeSlot });
            }
            continue;
        }
        if (isPlainRecord(value)) {
            if (active.has(value)) {
                return createDiagnostic(
                    "E_SCHEMA",
                    "detect",
                    "Schema input contains a circular reference.",
                    { location: { pointer: "" } },
                );
            }
            const isNode = nodeSlot && ("kind" in value || "macro" in value);
            if (isNode) {
                nodeCount++;
                if (nodeCount > maxNodes) {
                    return createDiagnostic(
                        "E_LIMIT_EXCEEDED",
                        "detect",
                        `Schema node count exceeds limit ${String(maxNodes)}.`,
                        {
                            location: { pointer: "/structure" },
                            detail: {
                                limit: "nodes",
                                max: maxNodes,
                                actual: nodeCount,
                            },
                        },
                    );
                }
            }
            const entries = Object.entries(value);
            const err = addBytes(2 + Math.max(0, entries.length - 1));
            if (err) {
                return err;
            }
            active.add(value);
            stack.push({ value: null, depth, nodeSlot: false, exit: value });
            for (let i = entries.length - 1; i >= 0; i--) {
                const entry = entries[i];
                if (!entry) {
                    continue;
                }
                const [k, v] = entry;
                if (v === undefined) {
                    continue;
                }
                const keyErr = addBytes(jsonEncodedStringByteLength(k) + 3);
                if (keyErr) {
                    return keyErr;
                }
                const childNodeSlot =
                    (depth === 0 && k === "structure") ||
                    (isNode && (k === "children" || k === "item"));
                stack.push({
                    value: v,
                    depth: depth + 1,
                    nodeSlot: childNodeSlot,
                });
            }
            continue;
        }

        return createDiagnostic(
            "E_SCHEMA",
            "detect",
            "Schema input contains a non-plain object value.",
            { location: { pointer: "" } },
        );
    }

    return null;
}

export interface DetectResult {
    readonly ok: boolean;
    readonly json?: unknown;
    readonly version?: ParsedSchemaVersion;
    readonly diagnostics: Diagnostic[];
}

/**
 * Step 1 (`detect`) of the schema load pipeline (01 §7.1).
 */
export function detectSchema(
    input: unknown,
    opts: {
        readonly limits?: Limits;
        readonly currentVersion?: `${number}.${number}`;
    } = {},
): DetectResult {
    const maxBytes = opts.limits?.schemaBytes ?? DEFAULT_LIMITS.schemaBytes;
    const maxDepth = opts.limits?.jsonDepth ?? DEFAULT_LIMITS.jsonDepth;
    const maxNodes = opts.limits?.nodes ?? DEFAULT_LIMITS.nodes;
    const current = parseSchemaVersion(
        opts.currentVersion ?? CURRENT_SCHEMA_VERSION,
    ) ?? {
        major: 0,
        minor: 1,
        raw: CURRENT_SCHEMA_VERSION,
    };

    let parsed: unknown = input;
    if (typeof input === "string") {
        const bytes = utf8ByteLength(input);
        if (bytes > maxBytes) {
            return {
                ok: false,
                diagnostics: [
                    createDiagnostic(
                        "E_LIMIT_EXCEEDED",
                        "detect",
                        `Schema byte size ${String(bytes)} exceeds limit ${String(maxBytes)}.`,
                        {
                            location: { pointer: "" },
                            detail: {
                                limit: "schemaBytes",
                                max: maxBytes,
                                actual: bytes,
                            },
                        },
                    ),
                ],
            };
        }
        try {
            parsed = JSON.parse(input) as unknown;
        } catch (err) {
            const msg =
                err instanceof Error ? err.message : "Invalid JSON input.";
            return {
                ok: false,
                diagnostics: [
                    createDiagnostic("E_SCHEMA", "detect", msg, {
                        location: { pointer: "" },
                    }),
                ],
            };
        }
    }

    let boundErr: Diagnostic | null;
    let isPlainRoot = false;
    let rawVersion: unknown;
    try {
        boundErr = checkObjectBounds(
            parsed,
            maxDepth,
            maxNodes,
            typeof input === "string" ? undefined : maxBytes,
        );
        if (isPlainRecord(parsed)) {
            isPlainRoot = true;
            rawVersion = parsed["schemaVersion"];
        }
    } catch (err) {
        const msg =
            err instanceof Error
                ? err.message
                : "Failed to inspect schema input.";
        return {
            ok: false,
            diagnostics: [
                createDiagnostic("E_SCHEMA", "detect", msg, {
                    location: { pointer: "" },
                }),
            ],
        };
    }
    if (boundErr) {
        return { ok: false, diagnostics: [boundErr] };
    }

    if (!isPlainRoot) {
        return {
            ok: false,
            diagnostics: [
                createDiagnostic(
                    "E_SCHEMA",
                    "detect",
                    "Schema root must be a JSON object.",
                    { location: { pointer: "" } },
                ),
            ],
        };
    }

    const version = parseSchemaVersion(rawVersion);
    if (!version) {
        return {
            ok: false,
            diagnostics: [
                createDiagnostic(
                    "E_SCHEMA",
                    "detect",
                    "Schema 'schemaVersion' must be a 'MAJOR.MINOR' string.",
                    { location: { pointer: "/schemaVersion" } },
                ),
            ],
        };
    }

    if (version.major > current.major) {
        return {
            ok: false,
            diagnostics: [
                createDiagnostic(
                    "E_UNSUPPORTED_VERSION",
                    "detect",
                    `Schema major schemaVersion ${String(version.major)} is not supported (engine supports up to ${String(current.major)}).`,
                    {
                        location: { pointer: "/schemaVersion" },
                        detail: {
                            schemaVersion: version.raw,
                            supportedMajor: current.major,
                        },
                    },
                ),
            ],
        };
    }

    return { ok: true, json: parsed, version, diagnostics: [] };
}

/**
 * Runs steps 1–4 and 6 of the schema load pipeline (`01 §7.1`):
 * detect → migrate → validate-input → normalize → validate-core.
 * (Step 5 `expand` lands with macros in Phase 11.)
 */
export async function runSchemaPipeline(
    input: unknown,
    opts: SchemaLoadPipelineOptions = {},
): Promise<SchemaLoadPipelineResult> {
    const strict = opts.strict ?? false;
    const current = parseSchemaVersion(
        opts.currentVersion ?? CURRENT_SCHEMA_VERSION,
    ) ?? {
        major: 0,
        minor: 1,
        raw: CURRENT_SCHEMA_VERSION,
    };
    const diagnostics: Diagnostic[] = [];

    // Step 1: detect
    const detected = detectSchema(input, {
        ...(opts.limits ? { limits: opts.limits } : {}),
        ...(opts.currentVersion ? { currentVersion: opts.currentVersion } : {}),
    });
    diagnostics.push(...detected.diagnostics);
    if (!detected.ok || !detected.version) {
        return { ok: false, diagnostics };
    }

    // Step 2: migrate
    const migrated = runMigrations(
        detected.json,
        detected.version.major,
        current.major,
        opts.registry?.migrations ?? [],
        opts.migrationOptions,
    );
    diagnostics.push(...migrated.diagnostics);
    if (!migrated.ok || hasErrors(diagnostics, strict)) {
        return { ok: false, diagnostics };
    }

    // Step 3: validate-input
    let candidateInput: unknown = migrated.json;
    if (opts.inputValidator) {
        try {
            const customRes = await opts.inputValidator["~standard"].validate(
                migrated.json,
            );
            if (customRes.issues) {
                for (const issue of customRes.issues) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_SCHEMA",
                            "validate-input",
                            issue.message,
                            {
                                location: {
                                    pointer: formatStandardPath(issue.path),
                                },
                            },
                        ),
                    );
                }
                return { ok: false, diagnostics };
            }
            candidateInput = customRes.value;
        } catch (err) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    `Custom schema schema threw: ${err instanceof Error ? err.message : "unknown error"}`,
                    { location: { pointer: "" } },
                ),
            );
            return { ok: false, diagnostics };
        }
    }

    let candidateVersion: ParsedSchemaVersion | null = detected.version;
    if (opts.inputValidator || detected.version.major !== current.major) {
        try {
            const rawCandidateVersion = isPlainRecord(candidateInput)
                ? candidateInput["schemaVersion"]
                : undefined;
            candidateVersion = parseSchemaVersion(rawCandidateVersion);
        } catch (err) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    `Failed to inspect transformed schema version: ${err instanceof Error ? err.message : "unknown error"}`,
                    { location: { pointer: "/schemaVersion" } },
                ),
            );
            return { ok: false, diagnostics };
        }
        if (!candidateVersion) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "validate-input",
                    "Schema 'schemaVersion' must be a 'MAJOR.MINOR' string.",
                    { location: { pointer: "/schemaVersion" } },
                ),
            );
            return { ok: false, diagnostics };
        }
        if (candidateVersion.major !== current.major) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNSUPPORTED_VERSION",
                    "validate-input",
                    `Schema major schemaVersion ${String(candidateVersion.major)} is not supported (engine requires ${String(current.major)}).`,
                    {
                        location: { pointer: "/schemaVersion" },
                        detail: {
                            schemaVersion: candidateVersion.raw,
                            supportedMajor: current.major,
                        },
                    },
                ),
            );
            return { ok: false, diagnostics };
        }
    }

    const newerMinor =
        candidateVersion.major === current.major &&
        candidateVersion.minor > current.minor;
    let inputRes: ReturnType<typeof validateSchemaInput>;
    try {
        inputRes = validateSchemaInput(candidateInput, {
            newerMinor,
            ...(opts.textFormat ? { textFormat: opts.textFormat } : {}),
        });
    } catch (err) {
        diagnostics.push(
            createDiagnostic(
                "E_SCHEMA",
                "validate-input",
                `Failed to validate schema input: ${err instanceof Error ? err.message : "unknown error"}`,
                { location: { pointer: "" } },
            ),
        );
        return { ok: false, diagnostics };
    }
    diagnostics.push(...inputRes.diagnostics);
    if (hasErrors(diagnostics, strict)) {
        return { ok: false, diagnostics };
    }
    const validatedInput: FormSchemaInput = inputRes.sanitized;

    // Step 4: normalize
    const normalized = normalizeSchema(validatedInput);

    // Step 5: expand macros (+ normalize macro outputs)
    const expanded = expandContract(
        normalized.schema as unknown as FormSchemaInput,
        {
            ...(opts.registry?.macros ? { macros: opts.registry.macros } : {}),
            ...(opts.limits ? { limits: opts.limits } : {}),
            ...(opts.allow ? { allow: opts.allow } : {}),
            ...(opts.macroCache ? { cache: opts.macroCache } : {}),
            ...(opts.onMacroProbe ? { onProbe: opts.onMacroProbe } : {}),
            pointers: normalized.pointers,
            alreadyNormalized: true,
        },
    );
    diagnostics.push(...expanded.diagnostics);
    if (hasErrors(diagnostics, strict)) {
        return { ok: false, diagnostics };
    }

    // Step 5b: structural validation of macro-expanded nodes against core-node & slot rules
    if (expanded.sources.size > 0) {
        const postExpandRes = validateSchemaInput(expanded.schema, {
            newerMinor,
            ...(opts.textFormat ? { textFormat: opts.textFormat } : {}),
        });
        for (const diag of postExpandRes.diagnostics) {
            const rawPtr = diag.location?.pointer ?? "";
            let attributedSource = expanded.sources.get(rawPtr);
            if (!attributedSource && rawPtr.length > 0) {
                let ptr = rawPtr;
                while (ptr.length > 0) {
                    const hit = expanded.sources.get(ptr);
                    if (hit) {
                        attributedSource = hit;
                        break;
                    }
                    const slash = ptr.lastIndexOf("/");
                    if (slash <= 0) break;
                    ptr = ptr.slice(0, slash);
                }
            }
            let mappedPtr = expanded.pointers.get(rawPtr);
            if (mappedPtr === undefined && rawPtr.length > 0) {
                let ptr = rawPtr;
                while (ptr.length > 0) {
                    const hit = expanded.pointers.get(ptr);
                    if (hit !== undefined) {
                        mappedPtr = `${hit}${rawPtr.slice(ptr.length)}`;
                        break;
                    }
                    const slash = ptr.lastIndexOf("/");
                    if (slash <= 0) break;
                    ptr = ptr.slice(0, slash);
                }
            }
            diagnostics.push({
                ...diag,
                location: {
                    ...diag.location,
                    pointer: attributedSource
                        ? attributedSource.pointer
                        : (mappedPtr ?? rawPtr),
                    ...(attributedSource ? { source: attributedSource } : {}),
                },
            });
        }
        if (hasErrors(diagnostics, strict)) {
            return { ok: false, diagnostics };
        }
    }

    // Step 6: validate-core
    const coreDiagnostics = await validateSchemaCore(expanded.schema, {
        ...(opts.registry ? { registry: opts.registry } : {}),
        ...(opts.limits ? { limits: opts.limits } : {}),
        ...(opts.allow ? { allow: opts.allow } : {}),
        ...(opts.textFormat ? { textFormat: opts.textFormat } : {}),
        newerMinor,
        pointers: expanded.pointers,
        sources: expanded.sources,
    });
    diagnostics.push(...coreDiagnostics);
    if (hasErrors(diagnostics, strict)) {
        return { ok: false, diagnostics };
    }

    return {
        ok: true,
        schema: expanded.schema,
        pointers: expanded.pointers,
        sources: expanded.sources,
        diagnostics,
    };
}
