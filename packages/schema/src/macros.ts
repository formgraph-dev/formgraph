import {
    createDiagnostic,
    type Diagnostic,
    type DiagnosticCode,
    type Json,
    type MacroSource,
} from "./diagnostics.js";
import { DEFAULT_LIMITS } from "./enums.js";
import { normalizeNode, normalizeSchema } from "./normalize.js";
import {
    formatStandardPath,
    type StandardSchemaV1,
} from "./standard-schema.js";
import type {
    AllowList,
    ArrayNode,
    Content,
    DynamicGroup,
    FormSchema,
    FormSchemaInput,
    ArrayItemNode,
    Group,
    InputField,
    InputNode,
    Limits,
    MacroNode,
    Node,
} from "./types.js";
import { isRecord, joinPointer as joinPtr } from "./utils.js";

// ---------------------------------------------------------------------------
// Public Macro Types (docs/design/15-macros.md)
// ---------------------------------------------------------------------------

export type MacroOutputNode =
    | InputField
    | Group<MacroOutputNode>
    | ArrayNode<MacroOutputNode>
    | DynamicGroup
    | Content;

export interface MacroContext {
    readonly pointer: string;
    uniqueId(hint: string): string;
    expand(node: MacroNode): Node[];
}

export interface Macro {
    readonly id: string;
    readonly version?: string;
    readonly args: StandardSchemaV1;
    expand(
        node: MacroNode,
        ctx: MacroContext,
    ): MacroOutputNode | MacroOutputNode[];
}

export interface TypedMacro<
    Id extends string = string,
    TSchema extends StandardSchemaV1 = StandardSchemaV1,
> extends Macro {
    readonly id: Id;
    readonly args: TSchema;
}

export interface MacroDefinition<
    TSchema extends StandardSchemaV1 = StandardSchemaV1<unknown, MacroNode>,
> {
    readonly id: string;
    readonly version?: string;
    readonly args: TSchema;
    expand(
        node: StandardSchemaV1.InferOutput<TSchema>,
        ctx: MacroContext,
    ): MacroOutputNode | MacroOutputNode[];
}

export interface MacroRegistry {
    register(macro: Macro): void;
    get(id: string): Macro | undefined;
    has(id: string): boolean;
    keys(): string[];
    entries(): IterableIterator<[string, Macro]>;
}

export interface MacroExpansionProbeEvent {
    readonly macroId: string;
    readonly pointer: string;
    readonly chain: readonly string[];
    readonly outputNodeCount: number;
    readonly cached: boolean;
}

export interface CachedMacroExpansion {
    readonly nodes: readonly Node[];
    readonly chains: ReadonlyMap<string, readonly string[]>;
    readonly maxDepth: number;
    readonly outputNodeCount: number;
    readonly dependencies: ReadonlyMap<string, string>;
}

export interface ExpandSchemaOptions {
    readonly macros?:
        | MacroRegistry
        | ReadonlyMap<string, Macro>
        | Readonly<Record<string, Macro>>;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly pointers?: ReadonlyMap<string, string>;
    readonly cache?: Map<string, CachedMacroExpansion>;
    readonly onProbe?: (event: MacroExpansionProbeEvent) => void;
    /** When true, skips initial `normalizeSchema` because caller already normalized input. */
    readonly alreadyNormalized?: boolean;
}

export interface ExpandResult {
    readonly schema: FormSchema;
    readonly pointers: Map<string, string>;
    readonly sources: Map<string, MacroSource>;
    readonly diagnostics: Diagnostic[];
}

/**
 * Structured error a macro implementation may throw to emit a specific
 * diagnostic code (e.g. `E_MACRO_DUPLICATE_VALUE`, `E_MACRO_SEPARATOR`,
 * `E_MACRO_TREE_DEPTH`) at the macro's input pointer.
 */
export class MacroExpansionError extends Error {
    readonly code: DiagnosticCode;
    readonly detail?: Record<string, unknown>;

    constructor(
        code: DiagnosticCode,
        message: string,
        detail?: Record<string, unknown>,
    ) {
        super(message);
        this.name = "MacroExpansionError";
        this.code = code;
        if (detail !== undefined) {
            this.detail = detail;
        }
    }
}

// ---------------------------------------------------------------------------
// Built-in Macro Brand & ID Validation (15 §2)
// ---------------------------------------------------------------------------

const BUILTIN_MACRO_SYMBOL = Symbol.for("formgraph.builtinMacro");
const SOURCE_CHAIN_SYMBOL = Symbol("formgraph.macroSourceChain");

/**
 * Macro id grammar (15 §2): kebab-case with optional `@MAJOR` suffix.
 * Only `@formgraph/macros` registers unprefixed ids; all other macros must start with `x-`.
 */
const MACRO_ID_RE = /^[a-z][a-z0-9-]*(?:@[1-9][0-9]*)?$/;

export function defineMacro<
    const Id extends string,
    TSchema extends StandardSchemaV1,
>(
    macro: MacroDefinition<TSchema> & { readonly id: Id },
): TypedMacro<Id, TSchema> {
    return { ...macro } as unknown as TypedMacro<Id, TSchema>;
}

export function defineBuiltinMacro<
    const Id extends string,
    TSchema extends StandardSchemaV1,
>(
    macro: MacroDefinition<TSchema> & { readonly id: Id },
): TypedMacro<Id, TSchema> {
    return Object.defineProperty(
        { ...macro } as unknown as TypedMacro<Id, TSchema>,
        BUILTIN_MACRO_SYMBOL,
        {
            value: true,
            enumerable: false,
            configurable: false,
            writable: false,
        },
    );
}

export function isBuiltinMacro(macro: unknown): boolean {
    return (
        typeof macro === "object" &&
        macro !== null &&
        (macro as Record<symbol, unknown>)[BUILTIN_MACRO_SYMBOL] === true
    );
}

export function assertValidMacroId(macro: Macro, registeredId?: string): void {
    const id = registeredId ?? macro.id;
    if (!MACRO_ID_RE.test(id)) {
        throw new MacroExpansionError(
            "E_MACRO_PREFIX",
            `Macro id '${id}' must be kebab-case with an optional '@MAJOR' suffix.`,
            { macroId: id },
        );
    }
    if (!isBuiltinMacro(macro) && !id.startsWith("x-")) {
        throw new MacroExpansionError(
            "E_MACRO_PREFIX",
            `Custom macro id '${id}' must start with 'x-' (only @formgraph/macros may register unprefixed ids).`,
            { macroId: id },
        );
    }
}

export function createMacroRegistry(initial?: Iterable<Macro>): MacroRegistry {
    const map = new Map<string, Macro>();
    const reg: MacroRegistry = {
        register(macro: Macro): void {
            assertValidMacroId(macro);
            map.set(macro.id, macro);
        },
        get(id: string): Macro | undefined {
            return map.get(id);
        },
        has(id: string): boolean {
            return map.has(id);
        },
        keys(): string[] {
            return [...map.keys()];
        },
        entries(): IterableIterator<[string, Macro]> {
            return map.entries();
        },
    };
    if (initial) {
        for (const m of initial) {
            reg.register(m);
        }
    }
    return reg;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function isMacroNode(node: unknown): node is MacroNode {
    return isRecord(node) && typeof node["macro"] === "string";
}

function resolveMacroMap(
    source: ExpandSchemaOptions["macros"],
): ReadonlyMap<string, Macro> {
    if (!source) {
        return new Map();
    }
    if (source instanceof Map) {
        return source;
    }
    if (typeof (source as MacroRegistry).entries === "function") {
        return new Map((source as MacroRegistry).entries());
    }
    return new Map(Object.entries(source as Readonly<Record<string, Macro>>));
}

function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== "object") {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
    }
    const keys = Object.keys(value as Record<string, unknown>).sort();
    const parts: string[] = [];
    for (const k of keys) {
        const v = (value as Record<string, unknown>)[k];
        if (v !== undefined) {
            parts.push(`${JSON.stringify(k)}:${canonicalJson(v)}`);
        }
    }
    return `{${parts.join(",")}}`;
}

function makeCacheKey(node: MacroNode, macro: Macro): string {
    return `${macro.id}\0${macro.version ?? ""}\0${canonicalJson(node)}`;
}

function isAllowedMacro(id: string, allow?: AllowList): boolean {
    if (!allow?.macros) {
        return true;
    }
    return allow.macros.includes(id);
}

function getSourceChain(node: unknown): readonly string[] | undefined {
    if (!isRecord(node)) {
        return undefined;
    }
    const chain = (node as Record<symbol, unknown>)[SOURCE_CHAIN_SYMBOL];
    return Array.isArray(chain) ? (chain as readonly string[]) : undefined;
}

function tagSourceChain(node: unknown, chain: readonly string[]): void {
    if (!isRecord(node)) {
        return;
    }
    const existing = getSourceChain(node);
    const merged = existing ? [...chain, ...existing] : [...chain];
    (node as Record<symbol, unknown>)[SOURCE_CHAIN_SYMBOL] = merged;
    if (node["kind"] === "group" && Array.isArray(node["nodes"])) {
        for (const child of node["nodes"]) {
            tagSourceChain(child, chain);
        }
    } else if (node["kind"] === "array" && isRecord(node["item"])) {
        tagSourceChain(node["item"], chain);
    }
}

function stripSourceChainTags(
    node: unknown,
    outPtr: string,
    macroInPtr: string,
    outerChain: readonly string[],
    sources: Map<string, MacroSource>,
    pointers: Map<string, string>,
    relativeChains?: Map<string, readonly string[]>,
    relPtr = "",
): void {
    if (!isRecord(node)) {
        return;
    }
    const tagged = getSourceChain(node);
    const chain = tagged ? [...tagged] : [...outerChain];
    delete (node as Record<symbol, unknown>)[SOURCE_CHAIN_SYMBOL];
    sources.set(outPtr, { pointer: macroInPtr, chain });
    pointers.set(outPtr, macroInPtr);
    if (relativeChains) {
        relativeChains.set(relPtr, chain);
    }
    if (node["kind"] === "group" && Array.isArray(node["nodes"])) {
        const childNodes = node["nodes"] as unknown[];
        for (let i = 0; i < childNodes.length; i++) {
            stripSourceChainTags(
                childNodes[i],
                joinPtr(joinPtr(outPtr, "nodes"), i),
                macroInPtr,
                outerChain,
                sources,
                pointers,
                relativeChains,
                joinPtr(joinPtr(relPtr, "nodes"), i),
            );
        }
    } else if (node["kind"] === "array" && isRecord(node["item"])) {
        stripSourceChainTags(
            node["item"],
            joinPtr(outPtr, "item"),
            macroInPtr,
            outerChain,
            sources,
            pointers,
            relativeChains,
            joinPtr(relPtr, "item"),
        );
    }
}

function cloneNodeDeep<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => cloneNodeDeep(item)) as unknown as T;
    }
    const out: Record<string, unknown> =
        Object.getPrototypeOf(value) === null
            ? (Object.create(null) as Record<string, unknown>)
            : {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        Object.defineProperty(out, k, {
            value: cloneNodeDeep(v),
            writable: true,
            enumerable: true,
            configurable: true,
        });
    }
    return out as T;
}

class LimitAbortError extends Error {
    readonly diagnostic: Diagnostic;
    constructor(diagnostic: Diagnostic) {
        super(diagnostic.message);
        this.diagnostic = diagnostic;
    }
}

interface ExpansionRunState {
    count: number;
    maxDepth: number;
    dependencies: Map<string, string>;
}

function countAndValidateOutputNodes(
    nodes: readonly unknown[],
    state: ExpansionRunState,
    maxOutputNodes: number,
    macroInPtr: string,
    source: MacroSource,
    diagnostics: Diagnostic[],
): boolean {
    let ok = true;
    const activePath = new Set<object>();
    const walk = (n: unknown): void => {
        if (!isRecord(n)) {
            return;
        }
        if (activePath.has(n)) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "expand",
                    `Macro '${source.chain[source.chain.length - 1] ?? ""}' returned a cyclic node graph.`,
                    {
                        location: { pointer: macroInPtr, source },
                    },
                ),
            );
            ok = false;
            return;
        }
        state.count++;
        if (state.count > maxOutputNodes) {
            throw new LimitAbortError(
                createDiagnostic(
                    "E_LIMIT_EXCEEDED",
                    "expand",
                    `Macro expansion exceeded output node limit (${String(maxOutputNodes)}).`,
                    {
                        location: { pointer: macroInPtr, source },
                        detail: {
                            limit: "macroOutputNodes",
                            max: maxOutputNodes,
                            actual: state.count,
                        },
                    },
                ),
            );
        }
        activePath.add(n);
        try {
            if (isMacroNode(n)) {
                diagnostics.push(
                    createDiagnostic(
                        "E_MACRO_NESTED",
                        "expand",
                        `Macro '${source.chain[source.chain.length - 1] ?? ""}' returned a nested macro node '${n.macro}'; use ctx.expand() instead.`,
                        {
                            location: { pointer: macroInPtr, source },
                            detail: { nestedMacro: n.macro },
                        },
                    ),
                );
                ok = false;
                return;
            }
            if (n["kind"] === "group" && Array.isArray(n["nodes"])) {
                for (const child of n["nodes"]) {
                    walk(child);
                }
            } else if (n["kind"] === "array" && isRecord(n["item"])) {
                walk(n["item"]);
            }
        } finally {
            activePath.delete(n);
        }
    };
    for (const n of nodes) {
        walk(n);
    }
    return ok;
}

/**
 * Checks for duplicate node ids within the same data scope inside one top-level
 * macro expansion (15 §5 rule 3: `E_MACRO_ID_COLLISION`).
 */
function checkScopedIdCollisions(
    nodes: readonly unknown[],
    macroInPtr: string,
    source: MacroSource,
    diagnostics: Diagnostic[],
): boolean {
    let ok = true;
    const checkScope = (scopeNodes: readonly unknown[], seen: Set<string>) => {
        for (const n of scopeNodes) {
            if (!isRecord(n)) {
                continue;
            }
            const id = typeof n["id"] === "string" ? n["id"] : undefined;
            if (id !== undefined) {
                if (seen.has(id)) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_MACRO_ID_COLLISION",
                            "expand",
                            `Macro '${source.chain[0] ?? ""}' produced duplicate node id '${id}' in the same data scope.`,
                            {
                                location: { pointer: macroInPtr, source },
                                detail: { id },
                            },
                        ),
                    );
                    ok = false;
                } else {
                    seen.add(id);
                }
            }
            if (n["kind"] === "group" && Array.isArray(n["nodes"])) {
                const childScope =
                    n["dataScope"] === true ? new Set<string>() : seen;
                checkScope(n["nodes"] as unknown[], childScope);
            } else if (n["kind"] === "array" && isRecord(n["item"])) {
                // Array item always starts a fresh row scope.
                const item = n["item"];
                if (item["kind"] === "group" && Array.isArray(item["nodes"])) {
                    checkScope(item["nodes"] as unknown[], new Set<string>());
                }
            }
        }
    };
    checkScope(nodes, new Set<string>());
    return ok;
}

/**
 * Indexes `basePointers` once by owning node pointer (e.g. `/nodes/0`,
 * `/nodes/0/nodes/2`, `/nodes/0/item`) so per-node pointer
 * remapping is O(entries for that node) instead of O(total pointers).
 */
function buildNodePointerIndex(
    basePointers: ReadonlyMap<string, string>,
): Map<string, Array<readonly [string, string]>> {
    const index = new Map<string, Array<readonly [string, string]>>();
    for (const [k, v] of basePointers.entries()) {
        if (!k.startsWith("/nodes/")) {
            continue;
        }
        const segments = k.slice(1).split("/");
        let i = 2; // after ["nodes", "<idx>"]
        while (i < segments.length) {
            if (segments[i] === "nodes" && i + 1 < segments.length) {
                i += 2;
            } else if (segments[i] === "item") {
                i += 1;
            } else {
                break;
            }
        }
        const ownerPtr = `/${segments.slice(0, i).join("/")}`;
        let bucket = index.get(ownerPtr);
        if (!bucket) {
            bucket = [];
            index.set(ownerPtr, bucket);
        }
        bucket.push([k, v]);
    }
    return index;
}

function hasAnyMacroNode(nodes: readonly InputNode[]): boolean {
    for (const node of nodes) {
        if (isMacroNode(node)) {
            return true;
        }
        if (node.kind === "group" && hasAnyMacroNode(node.nodes)) {
            return true;
        }
        if (node.kind === "array") {
            if (isMacroNode(node.item)) {
                return true;
            }
            if (
                node.item.kind === "group" &&
                hasAnyMacroNode(node.item.nodes)
            ) {
                return true;
            }
            if (node.item.kind === "array" && hasAnyMacroNode([node.item])) {
                return true;
            }
        }
    }
    return false;
}

// ---------------------------------------------------------------------------
// expandSchema (docs/design/15-macros.md §4, §5, §8)
// ---------------------------------------------------------------------------

/**
 * Runs pipeline steps 4–5 (normalization + macro expansion + output re-normalization)
 * without requiring an engine (15 §8).
 */
export function expandSchema(
    input: FormSchemaInput,
    opts: ExpandSchemaOptions = {},
): ExpandResult {
    const macroMap = resolveMacroMap(opts.macros);
    const maxCallDepth =
        opts.limits?.macroCallDepth ?? DEFAULT_LIMITS.macroCallDepth;
    const maxOutputNodes =
        opts.limits?.macroOutputNodes ?? DEFAULT_LIMITS.macroOutputNodes;

    let workingSchema: FormSchemaInput;
    let basePointers: ReadonlyMap<string, string>;
    if (opts.alreadyNormalized) {
        workingSchema = input;
        basePointers = opts.pointers ?? new Map();
    } else {
        const norm = normalizeSchema(input);
        workingSchema = norm.schema as unknown as FormSchemaInput;
        basePointers = opts.pointers ?? norm.pointers;
    }

    const sources = new Map<string, MacroSource>();
    const diagnostics: Diagnostic[] = [];

    // Fast path: when no macros exist in the schema, avoid rescanning pointers.
    if (!hasAnyMacroNode(workingSchema.nodes)) {
        return {
            schema: workingSchema as unknown as FormSchema,
            pointers: new Map(basePointers),
            sources,
            diagnostics,
        };
    }

    const outPointers = new Map<string, string>();
    // Preserve non-nodes top-level pointer entries (title, locales, etc.)
    for (const [k, v] of basePointers.entries()) {
        if (!k.startsWith("/nodes")) {
            outPointers.set(k, v);
        }
    }
    const nodePointerIndex = buildNodePointerIndex(basePointers);

    const expandSingleMacro = (
        macroNode: MacroNode,
        macroInPtr: string,
        chain: readonly string[],
        depth: number,
        outputState: ExpansionRunState,
        isTopLevel: boolean,
    ): Node[] | null => {
        if (depth > outputState.maxDepth) {
            outputState.maxDepth = depth;
        }
        const nextChain = [...chain, macroNode.macro];
        const currentSource: MacroSource = {
            pointer: macroInPtr,
            chain: nextChain,
        };

        if (depth > maxCallDepth) {
            diagnostics.push(
                createDiagnostic(
                    "E_MACRO_CALL_DEPTH",
                    "expand",
                    `Macro call depth exceeded limit (${String(maxCallDepth)}): ${nextChain.join(" -> ")}.`,
                    {
                        location: {
                            pointer: macroInPtr,
                            source: currentSource,
                        },
                        detail: {
                            limit: "macroCallDepth",
                            max: maxCallDepth,
                            chain: nextChain,
                        },
                    },
                ),
            );
            return null;
        }

        if (!isAllowedMacro(macroNode.macro, opts.allow)) {
            diagnostics.push(
                createDiagnostic(
                    "E_NOT_ALLOWED",
                    "expand",
                    `Macro '${macroNode.macro}' is not allowed by the allow-list.`,
                    {
                        location: {
                            pointer: macroInPtr,
                            source: currentSource,
                        },
                        detail: {
                            registry: "macros",
                            id: macroNode.macro,
                        },
                    },
                ),
            );
            return null;
        }

        const macro = macroMap.get(macroNode.macro);
        if (!macro) {
            diagnostics.push(
                createDiagnostic(
                    "E_UNKNOWN_MACRO",
                    "expand",
                    `Unknown macro '${macroNode.macro}'.`,
                    {
                        location: {
                            pointer: macroInPtr,
                            source: currentSource,
                        },
                        detail: { macroId: macroNode.macro },
                    },
                ),
            );
            return null;
        }

        outputState.dependencies.set(macro.id, macro.version ?? "");

        // Top-level purity cache check (15 §5 rule 2)
        const cacheKey =
            isTopLevel && opts.cache ? makeCacheKey(macroNode, macro) : null;
        if (cacheKey !== null && opts.cache) {
            const cached = opts.cache.get(cacheKey);
            if (cached) {
                // Validate all nested macro dependencies still match current registry & allow-list
                let depsValid = true;
                for (const [depId, depVer] of cached.dependencies.entries()) {
                    if (!isAllowedMacro(depId, opts.allow)) {
                        depsValid = false;
                        break;
                    }
                    const currentDep = macroMap.get(depId);
                    if (!currentDep || (currentDep.version ?? "") !== depVer) {
                        depsValid = false;
                        break;
                    }
                }
                if (depsValid) {
                    if (cached.maxDepth > maxCallDepth) {
                        diagnostics.push(
                            createDiagnostic(
                                "E_MACRO_CALL_DEPTH",
                                "expand",
                                `Macro call depth exceeded limit (${String(maxCallDepth)}).`,
                                {
                                    location: {
                                        pointer: macroInPtr,
                                        source: currentSource,
                                    },
                                    detail: {
                                        limit: "macroCallDepth",
                                        max: maxCallDepth,
                                        actual: cached.maxDepth,
                                    },
                                },
                            ),
                        );
                        return null;
                    }
                    if (cached.outputNodeCount > maxOutputNodes) {
                        diagnostics.push(
                            createDiagnostic(
                                "E_LIMIT_EXCEEDED",
                                "expand",
                                `Macro expansion exceeded output node limit (${String(maxOutputNodes)}).`,
                                {
                                    location: {
                                        pointer: macroInPtr,
                                        source: currentSource,
                                    },
                                    detail: {
                                        limit: "macroOutputNodes",
                                        max: maxOutputNodes,
                                        actual: cached.outputNodeCount,
                                    },
                                },
                            ),
                        );
                        return null;
                    }
                    outputState.count = cached.outputNodeCount;
                    outputState.maxDepth = cached.maxDepth;
                    for (const [
                        depId,
                        depVer,
                    ] of cached.dependencies.entries()) {
                        outputState.dependencies.set(depId, depVer);
                    }
                    const cloned = cached.nodes.map((n) => cloneNodeDeep(n));
                    // Re-apply cached source chains onto cloned nodes so final pointer pass records them
                    const applyCachedChains = (n: unknown, relPtr: string) => {
                        if (!isRecord(n)) return;
                        const c = cached.chains.get(relPtr);
                        if (c) {
                            (n as Record<symbol, unknown>)[
                                SOURCE_CHAIN_SYMBOL
                            ] = [...c];
                        }
                        if (
                            n["kind"] === "group" &&
                            Array.isArray(n["nodes"])
                        ) {
                            const kids = n["nodes"] as unknown[];
                            for (let i = 0; i < kids.length; i++) {
                                applyCachedChains(
                                    kids[i],
                                    joinPtr(joinPtr(relPtr, "nodes"), i),
                                );
                            }
                        } else if (
                            n["kind"] === "array" &&
                            isRecord(n["item"])
                        ) {
                            applyCachedChains(
                                n["item"],
                                joinPtr(relPtr, "item"),
                            );
                        }
                    };
                    for (let i = 0; i < cloned.length; i++) {
                        applyCachedChains(cloned[i], `/${String(i)}`);
                    }
                    opts.onProbe?.({
                        macroId: macro.id,
                        pointer: macroInPtr,
                        chain: nextChain,
                        outputNodeCount: cached.outputNodeCount,
                        cached: true,
                    });
                    return cloned;
                }
            }
        }

        // Validate arguments synchronously via Standard Schema v1
        let validatedNode: MacroNode = macroNode;
        try {
            const validationResult =
                macro.args["~standard"].validate(macroNode);
            if (validationResult instanceof Promise) {
                diagnostics.push(
                    createDiagnostic(
                        "E_MACRO_ARGS",
                        "expand",
                        `Macro '${macro.id}' argument validator must be synchronous.`,
                        {
                            location: {
                                pointer: macroInPtr,
                                source: currentSource,
                            },
                            detail: { macroId: macro.id },
                        },
                    ),
                );
                return null;
            }
            if (validationResult.issues && validationResult.issues.length > 0) {
                for (const issue of validationResult.issues) {
                    const argPath = formatStandardPath(issue.path);
                    diagnostics.push(
                        createDiagnostic(
                            "E_MACRO_ARGS",
                            "expand",
                            `Macro '${macro.id}' invalid argument${argPath ? ` at ${argPath}` : ""}: ${issue.message}`,
                            {
                                location: {
                                    pointer: macroInPtr,
                                    source: currentSource,
                                },
                                detail: {
                                    macroId: macro.id,
                                    ...(argPath ? { argPath } : {}),
                                },
                            },
                        ),
                    );
                }
                return null;
            }
            if (
                "value" in validationResult &&
                isRecord(validationResult.value)
            ) {
                validatedNode = validationResult.value as MacroNode;
            }
        } catch (err) {
            diagnostics.push(
                createDiagnostic(
                    "E_MACRO_ARGS",
                    "expand",
                    `Macro '${macro.id}' argument validator threw: ${err instanceof Error ? err.message : "unknown error"}`,
                    {
                        location: {
                            pointer: macroInPtr,
                            source: currentSource,
                        },
                        detail: { macroId: macro.id },
                    },
                ),
            );
            return null;
        }

        const usedHints = new Set<string>();
        const ctx: MacroContext = {
            pointer: macroInPtr,
            uniqueId(hint: string): string {
                const derived = `${macroNode.id}__${hint}`;
                if (usedHints.has(derived)) {
                    throw new MacroExpansionError(
                        "E_MACRO_ID_COLLISION",
                        `Macro '${macro.id}' called uniqueId('${hint}') more than once (duplicate id '${derived}').`,
                        { id: derived, hint },
                    );
                }
                usedHints.add(derived);
                return derived;
            },
            expand(nestedNode: MacroNode): Node[] {
                const nestedResult = expandSingleMacro(
                    nestedNode,
                    macroInPtr,
                    nextChain,
                    depth + 1,
                    outputState,
                    false,
                );
                if (!nestedResult) {
                    throw new MacroExpansionError(
                        "E_MACRO_ARGS",
                        `Nested macro '${nestedNode.macro}' failed to expand.`,
                        { nestedMacro: nestedNode.macro },
                    );
                }
                return nestedResult;
            },
        };

        let rawOutput: MacroOutputNode | MacroOutputNode[];
        try {
            rawOutput = macro.expand(validatedNode, ctx);
        } catch (err) {
            if (err instanceof LimitAbortError) {
                diagnostics.push(err.diagnostic);
                return null;
            }
            if (err instanceof MacroExpansionError) {
                // If a nested ctx.expand already pushed its specific diagnostic, don't duplicate
                if (!(
                    err.code === "E_MACRO_ARGS" &&
                    err.detail?.["nestedMacro"] !== undefined
                )) {
                    diagnostics.push(
                        createDiagnostic(err.code, "expand", err.message, {
                            location: {
                                pointer: macroInPtr,
                                source: currentSource,
                            },
                            ...(err.detail
                                ? { detail: err.detail as Json }
                                : {}),
                        }),
                    );
                }
                return null;
            }
            diagnostics.push(
                createDiagnostic(
                    "E_MACRO_ARGS",
                    "expand",
                    `Macro '${macro.id}' threw during expansion: ${err instanceof Error ? err.message : "unknown error"}`,
                    {
                        location: {
                            pointer: macroInPtr,
                            source: currentSource,
                        },
                        detail: { macroId: macro.id },
                    },
                ),
            );
            return null;
        }

        const list: unknown[] = Array.isArray(rawOutput)
            ? rawOutput
            : [rawOutput];

        try {
            if (
                !countAndValidateOutputNodes(
                    list,
                    outputState,
                    maxOutputNodes,
                    macroInPtr,
                    currentSource,
                    diagnostics,
                )
            ) {
                return null;
            }
        } catch (err) {
            if (err instanceof LimitAbortError) {
                diagnostics.push(err.diagnostic);
                return null;
            }
            throw err;
        }

        // Re-normalize macro output so short forms (bare string Text, bare options array) are expanded (15 §4)
        const tempPointers = new Map<string, string>();
        const normalizedNodes: Node[] = [];
        try {
            for (let i = 0; i < list.length; i++) {
                const rawItem = list[i];
                const preservedChain = getSourceChain(rawItem);
                const normalized = normalizeNode(
                    rawItem as InputNode,
                    `/${String(i)}`,
                    macroInPtr,
                    tempPointers,
                ) as Node;
                // Re-attach preserved chain from nested ctx.expand if normalizeNode shallow-copied the object
                if (preservedChain) {
                    (normalized as unknown as Record<symbol, unknown>)[
                        SOURCE_CHAIN_SYMBOL
                    ] = preservedChain;
                }
                tagSourceChain(normalized, [macro.id]);
                normalizedNodes.push(normalized);
            }
        } catch (err) {
            diagnostics.push(
                createDiagnostic(
                    "E_SCHEMA",
                    "expand",
                    `Macro '${macro.id}' returned malformed node output that failed normalization: ${err instanceof Error ? err.message : String(err)}`,
                    {
                        location: {
                            pointer: macroInPtr,
                            source: currentSource,
                        },
                        detail: { macroId: macro.id },
                    },
                ),
            );
            return null;
        }

        if (isTopLevel) {
            if (
                !checkScopedIdCollisions(
                    normalizedNodes,
                    macroInPtr,
                    currentSource,
                    diagnostics,
                )
            ) {
                return null;
            }
            opts.onProbe?.({
                macroId: macro.id,
                pointer: macroInPtr,
                chain: nextChain,
                outputNodeCount: outputState.count,
                cached: false,
            });
        }

        return normalizedNodes;
    };

    const expandNodeList = (
        nodes: readonly InputNode[],
        oldListPtr: string,
        newListPtr: string,
    ): Node[] => {
        const result: Node[] = [];
        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (!node) continue;
            const oldNodePtr = joinPtr(oldListPtr, i);
            const inNodePtr = basePointers.get(oldNodePtr) ?? oldNodePtr;

            if (isMacroNode(node)) {
                const outputState: ExpansionRunState = {
                    count: 0,
                    maxDepth: 0,
                    dependencies: new Map(),
                };
                const expanded = expandSingleMacro(
                    node,
                    inNodePtr,
                    [],
                    1,
                    outputState,
                    true,
                );
                if (!expanded) {
                    continue;
                }
                const macro = macroMap.get(node.macro);
                const cacheKey =
                    macro && opts.cache ? makeCacheKey(node, macro) : null;
                const relativeChains =
                    cacheKey !== null
                        ? new Map<string, readonly string[]>()
                        : undefined;
                const cachedNodes =
                    cacheKey !== null
                        ? expanded.map((n) => cloneNodeDeep(n))
                        : undefined;

                for (let j = 0; j < expanded.length; j++) {
                    const outIdx = result.length;
                    const newNodePtr = joinPtr(newListPtr, outIdx);
                    const outNode = expanded[j]!;
                    stripSourceChainTags(
                        outNode,
                        newNodePtr,
                        inNodePtr,
                        [node.macro],
                        sources,
                        outPointers,
                        relativeChains,
                        `/${String(j)}`,
                    );
                    result.push(outNode);
                }

                if (
                    cacheKey !== null &&
                    opts.cache &&
                    cachedNodes &&
                    relativeChains
                ) {
                    opts.cache.set(cacheKey, {
                        nodes: cachedNodes,
                        chains: relativeChains,
                        maxDepth: outputState.maxDepth,
                        outputNodeCount: outputState.count,
                        dependencies: outputState.dependencies,
                    });
                }
                continue;
            }

            const outIdx = result.length;
            const newNodePtr = joinPtr(newListPtr, outIdx);
            const expandedNode = expandNonMacroNode(
                node,
                oldNodePtr,
                newNodePtr,
            );
            result.push(expandedNode);
        }
        return result;
    };

    const expandNonMacroNode = (
        node: Exclude<InputNode, MacroNode>,
        oldPtr: string,
        newPtr: string,
    ): Node => {
        const inPtr = basePointers.get(oldPtr) ?? oldPtr;
        outPointers.set(newPtr, inPtr);

        // Preserve non-child pointer mappings (label, validations, options, etc.)
        // using the pre-built O(1) node pointer index.
        const ownedEntries = nodePointerIndex.get(oldPtr);
        if (ownedEntries) {
            for (const [k, v] of ownedEntries) {
                if (k !== oldPtr) {
                    outPointers.set(`${newPtr}${k.slice(oldPtr.length)}`, v);
                }
            }
        }

        if (node.kind === "group") {
            const expandedNodes = expandNodeList(
                node.nodes,
                joinPtr(oldPtr, "nodes"),
                joinPtr(newPtr, "nodes"),
            );
            return {
                ...node,
                nodes: expandedNodes,
            };
        }

        if (node.kind === "array") {
            const oldItemPtr = joinPtr(oldPtr, "item");
            const newItemPtr = joinPtr(newPtr, "item");
            const inItemPtr = basePointers.get(oldItemPtr) ?? oldItemPtr;

            if (isMacroNode(node.item)) {
                const outputState: ExpansionRunState = {
                    count: 0,
                    maxDepth: 0,
                    dependencies: new Map(),
                };
                const expanded = expandSingleMacro(
                    node.item,
                    inItemPtr,
                    [],
                    1,
                    outputState,
                    true,
                );
                if (!expanded) {
                    // Leave a placeholder-free failure; diagnostics already recorded
                    return {
                        ...node,
                        item: node.item as unknown as ArrayItemNode<Node>,
                    };
                }
                if (expanded.length !== 1) {
                    diagnostics.push(
                        createDiagnostic(
                            "E_MACRO_ITEM_ARITY",
                            "expand",
                            `Macro '${node.item.macro}' in ArrayNode.item must return exactly 1 node, got ${String(expanded.length)}.`,
                            {
                                location: {
                                    pointer: inItemPtr,
                                    source: {
                                        pointer: inItemPtr,
                                        chain: [node.item.macro],
                                    },
                                },
                                detail: {
                                    macroId: node.item.macro,
                                    actual: expanded.length,
                                },
                            },
                        ),
                    );
                    return {
                        ...node,
                        item: (expanded[0] ??
                            node.item) as unknown as ArrayItemNode<Node>,
                    };
                }
                const single = expanded[0]!;
                stripSourceChainTags(
                    single,
                    newItemPtr,
                    inItemPtr,
                    [node.item.macro],
                    sources,
                    outPointers,
                );
                return {
                    ...node,
                    item: single as ArrayItemNode<Node>,
                };
            }

            const expandedItem = expandNonMacroNode(
                node.item,
                oldItemPtr,
                newItemPtr,
            );
            return {
                ...node,
                item: expandedItem as ArrayItemNode<Node>,
            };
        }

        // Field, DynamicGroup, Content: already normalized, owned pointers already remapped above
        return node as Node;
    };

    const expandedNodes = expandNodeList(
        workingSchema.nodes,
        "/nodes",
        "/nodes",
    );

    const expandedSchema: FormSchema = {
        ...(workingSchema as unknown as FormSchema),
        nodes: expandedNodes,
    };

    return {
        schema: expandedSchema,
        pointers: outPointers,
        sources,
        diagnostics,
    };
}
