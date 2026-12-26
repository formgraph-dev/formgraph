// Option sources, cascading selects, provider async loading, caching, deduplication,
// and validity checks (docs/design/08-async-data-and-registries.md §2-3, 13-option-sources-and-cascading.md).

import {
    createDiagnostic,
    type CompiledNode,
    type DataPath,
    type Diagnostic,
    type EvalScope,
    type Expression,
    type Field,
    type Json,
    type MapSource,
    type OptionsSource,
    type PathRef,
    type ProviderSource,
    type RowKeyPath,
    type Scalar,
    type SchemaPath,
    type SelectOption,
    type Text,
    type StaticSource,
} from "@formgraph/schema";

import { dataPathToSchemaPath } from "./graph.js";
import type { AbortSignalLike } from "./notices.js";
import type { Readable } from "./readable.js";
import {
    resolveText,
    type TextBundleLookup,
    type TextFormat,
    type TextResolver,
} from "./text.js";

// ─── ESNext / Platform-Portable Timer & Abort Helpers ────────────────────────

type TimerHandle = unknown;

interface AbortControllerLike {
    readonly signal: AbortSignalLike;
    abort(): void;
}

const runtimeGlobals = globalThis as {
    AbortController?: new () => AbortControllerLike;
    setTimeout?: (cb: () => void, delay: number) => TimerHandle;
    clearTimeout?: (id: TimerHandle) => void;
};

function createAbortController(): AbortControllerLike {
    if (typeof runtimeGlobals.AbortController === "function") {
        return new runtimeGlobals.AbortController();
    }
    const signal = { aborted: false };
    return {
        signal,
        abort(): void {
            signal.aborted = true;
        },
    };
}

function scheduleTimer(callback: () => void, delayMs: number): TimerHandle {
    if (typeof runtimeGlobals.setTimeout === "function") {
        return runtimeGlobals.setTimeout(callback, delayMs);
    }
    callback();
    return null;
}

function cancelTimer(handle: TimerHandle): void {
    if (handle != null && typeof runtimeGlobals.clearTimeout === "function") {
        runtimeGlobals.clearTimeout(handle);
    }
}

// ─── Shared Function Shapes (08 §1.1, §2) ────────────────────────────────────

export interface SourceCtx {
    readonly signal: AbortSignalLike;
    readonly context: Readonly<Record<string, Json>>;
    readonly formId: string;
    readonly locale: string;
}

export type AsyncSource<I, O> = (input: I, ctx: SourceCtx) => O | Promise<O>;

export interface TransformCtx {
    readonly context: Readonly<Record<string, Json>>;
    readonly formId: string;
    readonly locale: string;
}

export type Transformer<I, O> = (input: I, ctx: TransformCtx) => O;
export type ProviderVaries = readonly ("locale" | "context")[];
export const DEFAULT_PROVIDER_VARIES: ProviderVaries = ["locale", "context"];

export type QueryTransformer = Transformer<
    {
        readonly state: Json;
        readonly query?: string;
        readonly deps: Record<string, Json>;
    },
    Json | null
>;

export type OptionsProvider = AsyncSource<Json, unknown>;

export interface ProviderResult {
    readonly options: readonly SelectOption[];
    readonly nextState: Json | null;
    readonly selected?: readonly SelectOption[];
}

export type ResultTransformer = Transformer<
    {
        readonly raw: unknown;
        readonly state: Json;
        readonly query?: string;
        readonly deps: Record<string, Json>;
        readonly request: Json;
    },
    ProviderResult
>;

export type SelectedResolver = AsyncSource<
    { readonly values: readonly Scalar[]; readonly deps: Record<string, Json> },
    readonly SelectOption[]
>;

export interface ProviderRegistration {
    readonly fn: OptionsProvider;
    readonly varies: ProviderVaries;
}

export interface SelectedResolverRegistration {
    readonly fn: SelectedResolver;
    readonly varies: ProviderVaries;
}

// ─── Resolved Option & Runtime State (13 §1, §2, §9) ─────────────────────────

export interface ResolvedOption {
    readonly value: Scalar;
    readonly label: string;
    readonly disabled?: boolean;
    readonly meta?: Json;
    readonly group?: { readonly value: Scalar; readonly label: string };
}

export type OptionsStatus = "idle" | "loading" | "ready" | "error";

export interface OptionsState {
    readonly items: readonly ResolvedOption[];
    readonly status: OptionsStatus;
    readonly error: string | undefined;
    readonly hasMore: boolean;
    readonly blockedBy: readonly PathRef[] | undefined;
    readonly pendingValidity: boolean;
    loadMore(): void;
    search(query: string): void;
    retry(): void;
    open(): void;
    close(): void;
}

export interface ReverseFillSuppression {
    readonly batchId: number;
    readonly protectedPaths: ReadonlySet<RowKeyPath>;
}

// ─── Pure Helpers ─────────────────────────────────────────────────────────────

export const IDENTITY_QUERY_TRANSFORMER: QueryTransformer = ({
    state,
    query,
    deps,
}) => ({
    state,
    ...(query !== undefined ? { query } : {}),
    deps,
});

function isValidSelectOption(item: unknown): item is SelectOption {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
        return false;
    }
    const rec = item as Record<string, unknown>;
    return isScalar(rec.value) && rec.label !== undefined && rec.label !== null;
}

function validateSelectOptions(
    list: readonly unknown[],
    label: string,
): readonly SelectOption[] {
    for (let i = 0; i < list.length; i++) {
        if (!isValidSelectOption(list[i])) {
            throw new Error(
                `Invalid SelectOption at ${label}[${i}]: expected object with scalar value and label`,
            );
        }
    }
    return list as readonly SelectOption[];
}

export const IDENTITY_RESULT_TRANSFORMER: ResultTransformer = ({ raw }) => {
    if (Array.isArray(raw)) {
        return {
            options: validateSelectOptions(raw, "options"),
            nextState: null,
        };
    }
    if (raw !== null && typeof raw === "object") {
        const record = raw as Record<string, unknown>;
        if (Array.isArray(record.options)) {
            return {
                options: validateSelectOptions(record.options, "options"),
                nextState:
                    record.nextState !== undefined
                        ? (record.nextState as Json | null)
                        : null,
                ...(Array.isArray(record.selected)
                    ? {
                          selected: validateSelectOptions(
                              record.selected,
                              "selected",
                          ),
                      }
                    : {}),
            };
        }
    }
    throw new Error(
        "Identity result transformer expected SelectOption[] or { options, nextState }",
    );
};

export function isOptionDepEmpty(value: unknown): boolean {
    return (
        value === null ||
        value === undefined ||
        value === "" ||
        (Array.isArray(value) && value.length === 0)
    );
}

export function normalizeOptionsSource(
    raw: unknown,
): OptionsSource | undefined {
    if (raw === undefined || raw === null) {
        return undefined;
    }
    if (Array.isArray(raw)) {
        return { source: "static", items: raw as SelectOption[] };
    }
    if (typeof raw === "object" && "source" in raw) {
        return raw as OptionsSource;
    }
    return undefined;
}

export function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== "object") {
        return JSON.stringify(value) ?? "null";
    }
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(",")}]`;
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    let out = "{";
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!;
        if (obj[key] === undefined) continue;
        if (out.length > 1) out += ",";
        out += `${JSON.stringify(key)}:${canonicalJson(obj[key])}`;
    }
    return `${out}}`;
}

function isScalar(value: unknown): value is Scalar {
    return (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    );
}

// ─── Host Interface & Internal Types ─────────────────────────────────────────

export interface OptionsManagerHost {
    readonly formId: string;
    getLocale(): string;
    getContext(): Readonly<Record<string, Json>>;
    isDisposed(): boolean;
    getNode(sp: SchemaPath): CompiledNode | undefined;
    toRowKeyPath(dp: DataPath): RowKeyPath;
    fromRowKeyPath(rk: RowKeyPath): DataPath | null;
    getValue(dp: DataPath): Json;
    hasLoadedValue(dp: DataPath): boolean;
    getDefaultValue(dp: DataPath, node: CompiledNode): Json;
    readPathRef(dp: DataPath, node: CompiledNode, ref: PathRef): Json;
    resolvePathRef(
        dp: DataPath,
        node: CompiledNode,
        ref: PathRef,
    ): DataPath | null;
    buildEvalScope(dp: DataPath, node: CompiledNode): EvalScope;
    evalExpr(expr: Expression, scope: EvalScope): Json;
    collectExprDeps(expr: Expression): readonly string[];
    getTextResolver(): TextResolver | undefined;
    getTextLookup?(): TextBundleLookup | undefined;
    getTextFormat?(): TextFormat | undefined;
    getProvider(id: string): ProviderRegistration | undefined;
    getQueryTransformer(id: string): QueryTransformer | undefined;
    getResultTransformer(id: string): ResultTransformer | undefined;
    getSelectedResolver(id: string): SelectedResolverRegistration | undefined;
    isUserCleared(rk: RowKeyPath): boolean;
    writeEffectValue(dp: DataPath, value: Json): void;
    onOptionsUpdated(dp: DataPath): void;
    onDiagnostic(diag: Diagnostic): void;
}

type ChoiceFieldNode = Field & {
    readonly fieldType: "choice" | "multi-choice";
    readonly options?: OptionsSource | readonly SelectOption[];
    readonly cascade?: {
        readonly dependsOn?: readonly PathRef[];
        readonly whenEmpty?: "disable" | "hide" | "show-empty" | "load";
        readonly onChange?: "keep-if-valid" | "clear" | "reset" | "keep";
    };
    readonly autoSelectSingle?: boolean;
    readonly resolveSelectedSourceId?: string;
    readonly validateInOptions?: boolean;
};

interface OptionRuntimeEntry {
    readonly rk: RowKeyPath;
    readonly schemaPath: SchemaPath;
    items: readonly ResolvedOption[];
    selectedResolved: Map<string, ResolvedOption>;
    selectedVerifiedKey: string | null;
    selectedFailedKey: string | null;
    status: OptionsStatus;
    error: string | undefined;
    blockedBy: readonly PathRef[] | undefined;
    pendingValidity: boolean;
    state: Json;
    nextState: Json | null;
    hasMore: boolean;
    query: string | undefined;
    generation: number;
    openCount: number;
    debounceTimer: TimerHandle | null;
    activeSharedKey: string | null;
    activeSharedSubId: number | null;
    validityAbort: AbortControllerLike | null;
    validityGen: number;
    validityShouldInvalidate: boolean;
    nullQuerySkipped: boolean;
    pendingInvalidation: boolean;
    suppression: ReverseFillSuppression | null;
    initialized: boolean;
    snapshot: OptionsState | null;
    readonly subs: Set<() => void>;
}

interface SharedInFlight {
    readonly controller: AbortControllerLike;
    readonly subscribers: Map<
        number,
        (
            outcome: { ok: true; raw: unknown } | { ok: false; err: unknown },
        ) => void
    >;
}

interface CachedProviderEntry {
    readonly raw: unknown;
    readonly timestamp: number;
    readonly ttlMs: number | undefined;
}

function getChoiceField(node: CompiledNode): ChoiceFieldNode | undefined {
    if (node.kind !== "field") return undefined;
    const field = node.node as Field;
    if (field.fieldType !== "choice" && field.fieldType !== "multi-choice") {
        return undefined;
    }
    return field as ChoiceFieldNode;
}

function isSuppressed(
    suppression: ReverseFillSuppression | null,
    rk: RowKeyPath,
): boolean {
    return suppression !== null && suppression.protectedPaths.has(rk);
}

// ─── OptionsManager ───────────────────────────────────────────────────────────

export class OptionsManager {
    readonly #host: OptionsManagerHost;
    readonly #entries = new Map<RowKeyPath, OptionRuntimeEntry>();
    readonly #sharedInFlight = new Map<string, SharedInFlight>();
    readonly #providerCache = new Map<string, CachedProviderEntry>();
    readonly #staticMemo = new Map<string, readonly ResolvedOption[]>();
    readonly #optionTextMeta = new WeakMap<
        ResolvedOption,
        {
            readonly labelTemplate: Text;
            readonly groupTemplate?: {
                readonly value: Scalar;
                readonly label: Text;
            };
            readonly scope: EvalScope;
        }
    >();
    readonly #pendingWaiters = new Set<() => void>();
    readonly #pendingTickNotifications = new Map<RowKeyPath, DataPath>();
    #inTick = false;
    #nextSubId = 1;

    constructor(host: OptionsManagerHost) {
        this.#host = host;
    }

    beginTick(): void {
        this.#inTick = true;
    }

    discardTick(): void {
        this.#inTick = false;
        this.#pendingTickNotifications.clear();
    }

    endTick(): void {
        this.#inTick = false;
        if (this.#pendingTickNotifications.size === 0) return;
        const pending = Array.from(this.#pendingTickNotifications.entries());
        this.#pendingTickNotifications.clear();
        for (const [rk, dp] of pending) {
            const entry = this.#entries.get(rk);
            if (!entry) continue;
            for (const listener of Array.from(entry.subs)) {
                listener();
            }
            this.#host.onOptionsUpdated(dp);
        }
    }

    peekState(rk: RowKeyPath): {
        readonly status: OptionsStatus;
        readonly itemCount: number;
        readonly hasMore: boolean;
    } | null {
        const entry = this.#entries.get(rk);
        if (!entry || !entry.initialized) return null;
        return {
            status: entry.status,
            itemCount: entry.items.length,
            hasMore: entry.hasMore,
        };
    }

    getState(dp: DataPath, node: CompiledNode): OptionsState {
        const entry = this.#ensureEntry(dp, node);
        if (!entry.initialized) {
            this.#initializeEntry(dp, node, entry);
        }
        return this.#buildSnapshot(entry, node);
    }

    getReadable(
        resolveDp: () => DataPath,
        node: CompiledNode,
    ): Readable<OptionsState> {
        return {
            get: () => this.getState(resolveDp(), node),
            subscribe: (listener) => {
                const dp = resolveDp();
                const entry = this.#ensureEntry(dp, node);
                if (!entry.initialized) {
                    this.#initializeEntry(dp, node, entry);
                }
                entry.subs.add(listener);
                return () => {
                    entry.subs.delete(listener);
                };
            },
        };
    }

    getItems(dp: DataPath, node: CompiledNode): readonly ResolvedOption[] {
        const entry = this.#ensureEntry(dp, node);
        if (!entry.initialized) {
            this.#initializeEntry(dp, node, entry);
        }
        return entry.items;
    }

    getResolvedOptionByValue(
        dp: DataPath,
        node: CompiledNode,
        value: Json,
    ): ResolvedOption | undefined {
        const entry = this.#ensureEntry(dp, node);
        if (!entry.initialized) {
            this.#initializeEntry(dp, node, entry);
        }
        const key = JSON.stringify(value);
        for (const item of entry.items) {
            if (JSON.stringify(item.value) === key) {
                return item;
            }
        }
        return entry.selectedResolved.get(key);
    }

    getWhenEmptyFlags(
        dp: DataPath,
        node: CompiledNode,
    ): {
        readonly disable: boolean;
        readonly hide: boolean;
        readonly blockedBy: readonly PathRef[] | undefined;
    } {
        const choiceField = getChoiceField(node);
        const source = choiceField
            ? normalizeOptionsSource(choiceField.options)
            : undefined;
        const whenEmpty = choiceField?.cascade?.whenEmpty ?? "disable";
        if (!choiceField || !source || whenEmpty === "load") {
            return { disable: false, hide: false, blockedBy: undefined };
        }
        const blocked = this.#computeBlockedBy(dp, node, choiceField, source);
        if (blocked.length === 0) {
            return { disable: false, hide: false, blockedBy: undefined };
        }
        return {
            disable: whenEmpty === "disable",
            hide: whenEmpty === "hide",
            blockedBy: blocked,
        };
    }

    checkInOptions(
        dp: DataPath,
        node: CompiledNode,
        value: Json,
    ): { readonly valid: boolean; readonly skip: boolean } {
        const choiceField = getChoiceField(node);
        const source = choiceField
            ? normalizeOptionsSource(choiceField.options)
            : undefined;
        if (!choiceField || !source || isOptionDepEmpty(value)) {
            return { valid: true, skip: true };
        }
        const entry = this.#ensureEntry(dp, node);
        if (!entry.initialized) {
            this.#initializeEntry(dp, node, entry);
        }
        if (source.source === "provider") {
            if (entry.status === "loading" || entry.pendingValidity) {
                return { valid: true, skip: true };
            }
            const valueKey = JSON.stringify(value);
            if (
                entry.status === "idle" &&
                entry.selectedVerifiedKey !== valueKey
            ) {
                if (entry.blockedBy && entry.blockedBy.length > 0) {
                    return { valid: true, skip: true };
                }
                if (entry.selectedFailedKey === valueKey) {
                    return { valid: false, skip: false };
                }
                if (choiceField.resolveSelectedSourceId) {
                    this.#startProviderValidityCheck(
                        dp,
                        node,
                        choiceField,
                        source,
                        entry,
                        false,
                    );
                    return { valid: true, skip: true };
                }
                if ((source.trigger ?? "open") === "open") {
                    if (entry.nullQuerySkipped) {
                        return { valid: true, skip: true };
                    }
                    entry.pendingValidity = true;
                    this.#startProviderLoad(
                        dp,
                        node,
                        choiceField,
                        source,
                        entry,
                        false,
                    );
                    return { valid: true, skip: true };
                }
                this.#emitDiagnostic(
                    "W_CASCADE_UNVERIFIABLE",
                    node,
                    `Query-triggered provider '${source.providerId}' at '${dp}' cannot verify selected value without 'resolveSelectedSourceId'.`,
                );
                return { valid: false, skip: false };
            }
        }

        const byKey = new Map<string, ResolvedOption>();
        for (const item of entry.items) {
            byKey.set(JSON.stringify(item.value), item);
        }
        for (const [key, item] of entry.selectedResolved) {
            if (!byKey.has(key)) {
                byKey.set(key, item);
            }
        }
        const isEnabledMatch = (candidate: unknown): boolean => {
            const option = byKey.get(JSON.stringify(candidate));
            return option !== undefined && !option.disabled;
        };
        if (Array.isArray(value)) {
            return { valid: value.every(isEnabledMatch), skip: false };
        }
        return { valid: isEnabledMatch(value), skip: false };
    }

    hasPendingValidity(filter?: (rk: RowKeyPath) => boolean): boolean {
        for (const [rk, entry] of this.#entries) {
            if (filter && !filter(rk)) continue;
            if (entry.pendingValidity) return true;
        }
        return false;
    }

    awaitPendingValidity(filter?: (rk: RowKeyPath) => boolean): Promise<void> {
        if (!this.hasPendingValidity(filter)) {
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
            const check = (): void => {
                if (this.hasPendingValidity(filter)) return;
                this.#pendingWaiters.delete(check);
                resolve();
            };
            this.#pendingWaiters.add(check);
        });
    }

    initializeField(dp: DataPath, node: CompiledNode): void {
        const choiceField = getChoiceField(node);
        if (!choiceField || !normalizeOptionsSource(choiceField.options)) {
            return;
        }
        const entry = this.#ensureEntry(dp, node);
        if (!entry.initialized) {
            this.#initializeEntry(dp, node, entry);
        }
    }

    resetAll(): void {
        for (const [rk, entry] of this.#entries) {
            this.#cancelActiveLoad(entry);
            this.#cancelValidityCheck(entry);
            entry.initialized = false;
            entry.items = [];
            entry.selectedResolved.clear();
            entry.selectedVerifiedKey = null;
            entry.selectedFailedKey = null;
            entry.nullQuerySkipped = false;
            entry.status = "idle";
            entry.error = undefined;
            entry.blockedBy = undefined;
            entry.pendingValidity = false;
            entry.pendingInvalidation = false;
            entry.state = null;
            entry.nextState = null;
            entry.hasMore = false;
            entry.query = undefined;
            entry.suppression = null;
            entry.snapshot = null;
            if (entry.subs.size === 0) {
                this.#entries.delete(rk);
            }
        }
        for (const shared of this.#sharedInFlight.values()) {
            shared.controller.abort();
        }
        this.#sharedInFlight.clear();
        this.#flushPendingWaiters();
    }

    notifyAll(): void {
        for (const entry of this.#entries.values()) {
            entry.snapshot = null;
            for (const sub of entry.subs) {
                sub();
            }
        }
    }

    refreshLabels(dp: DataPath, node: CompiledNode): void {
        const choiceField = getChoiceField(node);
        const source = choiceField
            ? normalizeOptionsSource(choiceField.options)
            : undefined;
        if (!choiceField || !source) return;
        const entry = this.#ensureEntry(dp, node);
        if (!entry.initialized) {
            this.#initializeEntry(dp, node, entry);
            return;
        }
        if (source.source === "static" || source.source === "map") {
            if (entry.blockedBy && entry.blockedBy.length > 0) return;
            const prevItems = entry.items;
            this.#computeSyncOptions(dp, node, choiceField, source, entry);
            if (entry.items !== prevItems) {
                this.#notifyEntry(entry, dp);
            }
        }
    }

    onDependencyChange(
        dp: DataPath,
        node: CompiledNode,
        opts: {
            readonly invalidate: boolean;
            readonly suppression: ReverseFillSuppression | null;
        },
    ): void {
        const choiceField = getChoiceField(node);
        const source = choiceField
            ? normalizeOptionsSource(choiceField.options)
            : undefined;
        if (!choiceField || !source) return;

        const entry = this.#ensureEntry(dp, node);
        entry.initialized = true;
        entry.nullQuerySkipped = false;
        const whenEmpty = choiceField.cascade?.whenEmpty ?? "disable";
        const blocked =
            whenEmpty === "load"
                ? []
                : this.#computeBlockedBy(dp, node, choiceField, source);
        entry.blockedBy = blocked.length > 0 ? blocked : undefined;
        const shouldInvalidate =
            opts.invalidate && !isSuppressed(opts.suppression, entry.rk);

        if (blocked.length > 0) {
            this.#resetToIdle(entry, dp);
            if (shouldInvalidate) {
                this.#applySyncInvalidation(dp, node, choiceField, entry);
            }
            this.#flushPendingWaiters();
            return;
        }

        if (source.source !== "provider") {
            this.#computeSyncOptions(dp, node, choiceField, source, entry);
            this.#notifyEntry(entry, dp);
            if (shouldInvalidate) {
                this.#applySyncInvalidation(dp, node, choiceField, entry);
            }
            this.#maybeAutoSelect(dp, choiceField, entry, opts.invalidate);
            return;
        }

        this.#cancelActiveLoad(entry);
        this.#cancelValidityCheck(entry);
        entry.state = source.initialState ?? null;
        entry.nextState = null;
        entry.items = [];
        entry.hasMore = false;
        entry.error = undefined;
        entry.selectedResolved.clear();
        entry.selectedVerifiedKey = null;
        entry.selectedFailedKey = null;
        entry.suppression = opts.suppression;

        const trigger = source.trigger ?? "open";
        const hasValue = !isOptionDepEmpty(this.#host.getValue(dp));
        const onChange = choiceField.cascade?.onChange ?? "keep-if-valid";
        const hasDefaultForReset =
            onChange === "reset" &&
            choiceField.defaultValue !== undefined &&
            !isOptionDepEmpty(choiceField.defaultValue as Json);
        const needsValidityCheck =
            shouldInvalidate &&
            (hasValue || hasDefaultForReset) &&
            onChange !== "keep";
        const shouldLoad =
            trigger === "mount" ||
            (trigger === "open" &&
                (entry.openCount > 0 || needsValidityCheck)) ||
            (trigger === "query" &&
                (entry.query !== undefined || needsValidityCheck));

        if (!shouldLoad) {
            entry.status = "idle";
            entry.pendingValidity = false;
            entry.pendingInvalidation = false;
            this.#notifyEntry(entry, dp);
            this.#flushPendingWaiters();
            return;
        }

        if (
            trigger === "query" &&
            entry.query === undefined &&
            needsValidityCheck
        ) {
            this.#startProviderValidityCheck(
                dp,
                node,
                choiceField,
                source,
                entry,
                shouldInvalidate,
            );
            return;
        }

        entry.pendingInvalidation = shouldInvalidate;
        entry.pendingValidity = needsValidityCheck;
        this.#startProviderLoad(dp, node, choiceField, source, entry, false);
    }

    onEnvironmentChange(kind: "locale" | "context"): void {
        this.#staticMemo.clear();
        for (const entry of this.#entries.values()) {
            const dp = this.#host.fromRowKeyPath(entry.rk);
            const node =
                dp !== null ? this.#host.getNode(entry.schemaPath) : undefined;
            const choiceField = node ? getChoiceField(node) : undefined;
            const source = choiceField
                ? normalizeOptionsSource(choiceField.options)
                : undefined;
            if (!dp || !node || !choiceField || !source) continue;

            if (source.source !== "provider") {
                if (entry.blockedBy && entry.blockedBy.length > 0) continue;
                this.#computeSyncOptions(dp, node, choiceField, source, entry);
                this.#notifyEntry(entry, dp);
                continue;
            }

            const registration = this.#host.getProvider(source.providerId);
            const providerVaries = Boolean(
                registration && registration.varies.includes(kind),
            );
            const selectedReg = choiceField.resolveSelectedSourceId
                ? this.#host.getSelectedResolver(
                      choiceField.resolveSelectedSourceId,
                  )
                : undefined;
            const selectedVaries = Boolean(
                selectedReg && selectedReg.varies.includes(kind),
            );
            if (!providerVaries && !selectedVaries) continue;

            entry.selectedResolved.clear();
            entry.selectedVerifiedKey = null;
            entry.selectedFailedKey = null;
            entry.nullQuerySkipped = false;

            if (!providerVaries) {
                const preserveInvalidation =
                    entry.pendingValidity && entry.validityShouldInvalidate;
                this.#cancelValidityCheck(entry);
                entry.pendingValidity = false;
                if (entry.blockedBy && entry.blockedBy.length > 0) {
                    this.#notifyEntry(entry, dp);
                    continue;
                }
                const currentVal = this.#host.getValue(dp);
                const hasOffPageValue =
                    !isOptionDepEmpty(currentVal) &&
                    this.#hasUnresolvedSelectedValue(entry, currentVal);
                if (hasOffPageValue || preserveInvalidation) {
                    this.#startProviderValidityCheck(
                        dp,
                        node,
                        choiceField,
                        source,
                        entry,
                        preserveInvalidation,
                    );
                } else {
                    this.#notifyEntry(entry, dp);
                }
                continue;
            }

            const trigger = source.trigger ?? "open";
            this.#cancelActiveLoad(entry);
            this.#cancelValidityCheck(entry);
            entry.pendingInvalidation = false;
            entry.pendingValidity = false;
            entry.state = source.initialState ?? null;
            entry.nextState = null;
            entry.hasMore = false;
            if (entry.blockedBy && entry.blockedBy.length > 0) {
                this.#notifyEntry(entry, dp);
                continue;
            }

            if (
                trigger === "mount" ||
                (trigger === "open" && entry.openCount > 0) ||
                (trigger === "query" && entry.query !== undefined)
            ) {
                this.#startProviderLoad(
                    dp,
                    node,
                    choiceField,
                    source,
                    entry,
                    false,
                );
            } else {
                entry.items = [];
                entry.status = "idle";
                this.#notifyEntry(entry, dp);
            }
        }
        this.#flushPendingWaiters();
    }

    /**
     * Prepares all option entries for a locale change without notifying
     * subscribers or triggering validation callbacks (10 §3.3).
     * Recomputes static/map entries in parent-first order (so `groupBy: "parent"`
     * sees the parent's newly localized label) and re-resolves provider option
     * labels and `selectedResolved` labels in place without refetching.
     */
    prepareLocaleChange(): void {
        this.#staticMemo.clear();
        const visited = new Set<RowKeyPath>();

        const refreshEntry = (rk: RowKeyPath): void => {
            if (visited.has(rk)) return;
            visited.add(rk);

            const entry = this.#entries.get(rk);
            if (!entry) return;
            const dp = this.#host.fromRowKeyPath(rk);
            if (dp === null) return;

            const node = this.#host.getNode(dataPathToSchemaPath(dp));
            const choiceField = node ? getChoiceField(node) : undefined;
            const source = choiceField
                ? normalizeOptionsSource(choiceField.options)
                : undefined;

            if (
                node &&
                choiceField &&
                source &&
                (source.source === "static" || source.source === "map") &&
                (!entry.blockedBy || entry.blockedBy.length === 0)
            ) {
                if (source.source === "map" && source.groupBy === "parent") {
                    const parentRef =
                        typeof source.key === "string"
                            ? source.key
                            : (this.#host
                                  .collectExprDeps(source.key)
                                  .find((ref) => !ref.startsWith("$")) as
                                  | PathRef
                                  | undefined);
                    const parentDp = parentRef
                        ? this.#host.resolvePathRef(dp, node, parentRef)
                        : null;
                    if (parentDp) {
                        const parentRk = this.#host.toRowKeyPath(parentDp);
                        if (this.#entries.has(parentRk)) {
                            refreshEntry(parentRk);
                        }
                    }
                }
                this.#computeSyncOptions(dp, node, choiceField, source, entry);
            } else {
                // Re-resolve stored provider items & selectedResolved labels in place.
                if (entry.items.length > 0) {
                    entry.items = entry.items.map((opt) =>
                        this.#reResolveOptionText(opt),
                    );
                }
                if (entry.selectedResolved.size > 0) {
                    const nextSelected = new Map<string, ResolvedOption>();
                    for (const [k, opt] of entry.selectedResolved) {
                        nextSelected.set(k, this.#reResolveOptionText(opt));
                    }
                    entry.selectedResolved = nextSelected;
                }
            }
            entry.snapshot = null;
        };

        for (const rk of this.#entries.keys()) {
            refreshEntry(rk);
        }
    }

    /**
     * Notifies option subscribers after a locale change without invoking
     * validation callbacks (`onOptionsUpdated`).
     */
    notifyLocaleChange(): void {
        for (const entry of this.#entries.values()) {
            for (const listener of Array.from(entry.subs)) {
                listener();
            }
        }
    }

    pruneRemovedRows(): void {
        for (const [rk, entry] of Array.from(this.#entries.entries())) {
            if (this.#host.fromRowKeyPath(rk) === null) {
                this.#teardownEntry(entry);
                this.#entries.delete(rk);
            }
        }
        this.#flushPendingWaiters();
    }

    dispose(): void {
        for (const entry of this.#entries.values()) {
            this.#teardownEntry(entry);
        }
        this.#entries.clear();
        for (const shared of this.#sharedInFlight.values()) {
            shared.controller.abort();
            shared.subscribers.clear();
        }
        this.#sharedInFlight.clear();
        this.#providerCache.clear();
        this.#staticMemo.clear();
        this.#flushPendingWaiters();
    }

    // ─── Entry Lifecycle & Helpers ────────────────────────────────────

    #teardownEntry(entry: OptionRuntimeEntry): void {
        this.#cancelActiveLoad(entry);
        this.#cancelValidityCheck(entry);
        if (entry.debounceTimer !== null) {
            cancelTimer(entry.debounceTimer);
            entry.debounceTimer = null;
        }
        entry.subs.clear();
    }

    #ensureEntry(dp: DataPath, node: CompiledNode): OptionRuntimeEntry {
        const rk = this.#host.toRowKeyPath(dp);
        let entry = this.#entries.get(rk);
        if (!entry) {
            const choiceField = getChoiceField(node);
            const source = choiceField
                ? normalizeOptionsSource(choiceField.options)
                : undefined;
            entry = {
                rk,
                schemaPath: node.schemaPath,
                items: [],
                selectedResolved: new Map(),
                selectedVerifiedKey: null,
                selectedFailedKey: null,
                status: "idle",
                error: undefined,
                blockedBy: undefined,
                pendingValidity: false,
                state:
                    source?.source === "provider"
                        ? (source.initialState ?? null)
                        : null,
                nextState: null,
                hasMore: false,
                query: undefined,
                generation: 0,
                openCount: 0,
                debounceTimer: null,
                activeSharedKey: null,
                activeSharedSubId: null,
                validityAbort: null,
                validityGen: 0,
                validityShouldInvalidate: false,
                nullQuerySkipped: false,
                pendingInvalidation: false,
                suppression: null,
                initialized: false,
                snapshot: null,
                subs: new Set(),
            };
            this.#entries.set(rk, entry);
        }
        return entry;
    }

    #initializeEntry(
        dp: DataPath,
        node: CompiledNode,
        entry: OptionRuntimeEntry,
    ): void {
        entry.initialized = true;
        const choiceField = getChoiceField(node);
        const source = choiceField
            ? normalizeOptionsSource(choiceField.options)
            : undefined;
        if (!choiceField || !source) return;

        const whenEmpty = choiceField.cascade?.whenEmpty ?? "disable";
        const blocked =
            whenEmpty === "load"
                ? []
                : this.#computeBlockedBy(dp, node, choiceField, source);
        entry.blockedBy = blocked.length > 0 ? blocked : undefined;
        if (blocked.length > 0) {
            entry.items = [];
            entry.status = "idle";
            return;
        }
        if (source.source !== "provider") {
            this.#computeSyncOptions(dp, node, choiceField, source, entry);
            this.#maybeAutoSelect(dp, choiceField, entry, true);
        } else if (
            (source.trigger ?? "open") === "mount" ||
            ((source.trigger ?? "open") === "open" && entry.openCount > 0)
        ) {
            this.#startProviderLoad(
                dp,
                node,
                choiceField,
                source,
                entry,
                false,
            );
        }
    }

    #buildSnapshot(
        entry: OptionRuntimeEntry,
        node: CompiledNode,
    ): OptionsState {
        if (entry.snapshot !== null) return entry.snapshot;
        const snapshot: OptionsState = {
            items: entry.items,
            status: entry.status,
            error: entry.error,
            hasMore: entry.hasMore,
            blockedBy: entry.blockedBy,
            pendingValidity: entry.pendingValidity,
            loadMore: () => this.#handleLoadMore(entry, node),
            search: (query) => this.#handleSearch(entry, node, query),
            retry: () => this.#handleRetry(entry, node),
            open: () => this.#handleOpen(entry, node),
            close: () => this.#handleClose(entry, node),
        };
        entry.snapshot = snapshot;
        return snapshot;
    }

    #notifyEntry(entry: OptionRuntimeEntry, dp: DataPath): void {
        entry.snapshot = null;
        if (this.#inTick) {
            this.#pendingTickNotifications.set(entry.rk, dp);
            return;
        }
        for (const listener of Array.from(entry.subs)) {
            listener();
        }
        this.#host.onOptionsUpdated(dp);
    }

    #resetToIdle(entry: OptionRuntimeEntry, dp: DataPath): void {
        this.#cancelActiveLoad(entry);
        this.#cancelValidityCheck(entry);
        entry.items = [];
        entry.selectedVerifiedKey = null;
        entry.selectedFailedKey = null;
        entry.status = "idle";
        entry.error = undefined;
        entry.hasMore = false;
        entry.nextState = null;
        entry.pendingValidity = false;
        entry.pendingInvalidation = false;
        entry.suppression = null;
        this.#notifyEntry(entry, dp);
    }

    #setEntryError(
        entry: OptionRuntimeEntry,
        dp: DataPath,
        message: string,
    ): void {
        entry.status = "error";
        entry.error = message;
        entry.pendingValidity = false;
        entry.pendingInvalidation = false;
        this.#notifyEntry(entry, dp);
        this.#flushPendingWaiters();
    }

    #emitDiagnostic(
        code: Diagnostic["code"],
        node: CompiledNode,
        message: string,
        detail?: Json,
    ): void {
        this.#host.onDiagnostic(
            createDiagnostic(code, "runtime", message, {
                location: {
                    pointer: node.pointer,
                    schemaPath: node.schemaPath,
                },
                ...(detail !== undefined ? { detail } : {}),
            }),
        );
    }

    #flushPendingWaiters(): void {
        for (const check of Array.from(this.#pendingWaiters)) {
            check();
        }
    }

    #createTransformCtx(): TransformCtx {
        return {
            context: this.#host.getContext(),
            formId: this.#host.formId,
            locale: this.#host.getLocale(),
        };
    }

    #createSourceCtx(signal: AbortSignalLike): SourceCtx {
        return {
            signal,
            context: this.#host.getContext(),
            formId: this.#host.formId,
            locale: this.#host.getLocale(),
        };
    }

    #getParentDepRefs(
        choiceField: ChoiceFieldNode,
        source: OptionsSource,
    ): readonly PathRef[] {
        const seen = new Set<string>();
        const refs: PathRef[] = [];
        const add = (ref: string): void => {
            if (!ref.startsWith("$") && !seen.has(ref)) {
                seen.add(ref);
                refs.push(ref as PathRef);
            }
        };
        if (choiceField.cascade?.dependsOn) {
            for (const ref of choiceField.cascade.dependsOn) add(ref);
        }
        if (source.source === "map") {
            if (typeof source.key === "string") {
                add(source.key);
            } else {
                for (const ref of this.#host.collectExprDeps(source.key)) {
                    add(ref);
                }
            }
        } else if (source.source === "provider") {
            if (source.dependsOn) {
                for (const ref of source.dependsOn) add(ref);
            }
        } else if (source.filter) {
            for (const ref of this.#host.collectExprDeps(source.filter)) {
                add(ref);
            }
        }
        return refs;
    }

    #computeBlockedBy(
        dp: DataPath,
        node: CompiledNode,
        choiceField: ChoiceFieldNode,
        source: OptionsSource,
    ): PathRef[] {
        const blocked: PathRef[] = [];
        for (const ref of this.#getParentDepRefs(choiceField, source)) {
            if (isOptionDepEmpty(this.#host.readPathRef(dp, node, ref))) {
                blocked.push(ref);
            }
        }
        return blocked;
    }

    #readDepsRecord(
        dp: DataPath,
        node: CompiledNode,
        refs: readonly PathRef[],
    ): Record<string, Json> {
        const deps: Record<string, Json> = {};
        for (const ref of refs) {
            deps[ref] = this.#host.readPathRef(dp, node, ref) ?? null;
        }
        return deps;
    }

    #resolveOption(
        item: SelectOption,
        disableWhen: Expression | undefined,
        scope: EvalScope,
        resolver: TextResolver | undefined,
        group?: { readonly value: Scalar; readonly label: string },
    ): ResolvedOption {
        const disabled =
            item.disabled === true ||
            (disableWhen !== undefined &&
                Boolean(
                    this.#host.evalExpr(disableWhen, {
                        ...scope,
                        option: item,
                    }),
                ));
        const lookup = this.#host.getTextLookup?.();
        const format = this.#host.getTextFormat?.();
        const locale = this.#host.getLocale();
        const label = resolveText(item.label, {
            scope,
            ...(resolver ? { resolver } : {}),
            ...(lookup ? { lookup } : {}),
            ...(format ? { format } : {}),
            ...(locale ? { locale } : {}),
            evalExpr: (expr, evalScope) => this.#host.evalExpr(expr, evalScope),
        });
        const resolvedGroup =
            group ??
            (item.group !== undefined
                ? {
                      value: item.group.value,
                      label: resolveText(item.group.label, {
                          scope,
                          ...(resolver ? { resolver } : {}),
                          ...(lookup ? { lookup } : {}),
                          ...(format ? { format } : {}),
                          ...(locale ? { locale } : {}),
                          evalExpr: (expr, evalScope) =>
                              this.#host.evalExpr(expr, evalScope),
                      }),
                  }
                : undefined);
        const resolved: ResolvedOption = {
            value: item.value,
            label,
            ...(disabled ? { disabled: true } : {}),
            ...(item.meta !== undefined ? { meta: item.meta } : {}),
            ...(resolvedGroup !== undefined ? { group: resolvedGroup } : {}),
        };
        this.#optionTextMeta.set(resolved, {
            labelTemplate: item.label,
            ...(group === undefined && item.group !== undefined
                ? { groupTemplate: item.group }
                : {}),
            scope,
        });
        return resolved;
    }

    #reResolveOptionText(opt: ResolvedOption): ResolvedOption {
        const meta = this.#optionTextMeta.get(opt);
        if (!meta) return opt;
        const resolver = this.#host.getTextResolver();
        const lookup = this.#host.getTextLookup?.();
        const format = this.#host.getTextFormat?.();
        const locale = this.#host.getLocale();
        const label = resolveText(meta.labelTemplate, {
            scope: meta.scope,
            ...(resolver ? { resolver } : {}),
            ...(lookup ? { lookup } : {}),
            ...(format ? { format } : {}),
            ...(locale ? { locale } : {}),
            evalExpr: (expr, evalScope) => this.#host.evalExpr(expr, evalScope),
        });
        const resolvedGroup =
            meta.groupTemplate !== undefined
                ? {
                      value: meta.groupTemplate.value,
                      label: resolveText(meta.groupTemplate.label, {
                          scope: meta.scope,
                          ...(resolver ? { resolver } : {}),
                          ...(lookup ? { lookup } : {}),
                          ...(format ? { format } : {}),
                          ...(locale ? { locale } : {}),
                          evalExpr: (expr, evalScope) =>
                              this.#host.evalExpr(expr, evalScope),
                      }),
                  }
                : opt.group;
        const next: ResolvedOption = {
            value: opt.value,
            label,
            ...(opt.disabled ? { disabled: true } : {}),
            ...(opt.meta !== undefined ? { meta: opt.meta } : {}),
            ...(resolvedGroup !== undefined ? { group: resolvedGroup } : {}),
        };
        this.#optionTextMeta.set(next, meta);
        return next;
    }

    #hasDynamicTextParams(source: StaticSource | MapSource): boolean {
        const textHasParams = (text: unknown): boolean =>
            typeof text === "object" &&
            text !== null &&
            "params" in text &&
            (text as { params?: Record<string, unknown> }).params !==
                undefined &&
            Object.keys((text as { params: Record<string, unknown> }).params)
                .length > 0;
        const listHasParams = (items: readonly SelectOption[]): boolean => {
            for (const item of items) {
                if (textHasParams(item.label)) return true;
                if (item.group && textHasParams(item.group.label)) return true;
            }
            return false;
        };
        if (source.source === "static") {
            return listHasParams(source.items);
        }
        for (const list of Object.values(source.map)) {
            if (listHasParams(list)) return true;
        }
        if (source.fallback && listHasParams(source.fallback)) return true;
        return false;
    }

    // ─── Synchronous Option Sources (static & map) ────────────────────

    #computeSyncOptions(
        dp: DataPath,
        node: CompiledNode,
        choiceField: ChoiceFieldNode,
        source: StaticSource | MapSource,
        entry: OptionRuntimeEntry,
    ): void {
        const depRefs = this.#getParentDepRefs(choiceField, source);
        const canMemoize =
            !this.#hasDynamicTextParams(source) &&
            ((source.source === "map" && source.groupBy !== "parent") ||
                (source.source === "static" &&
                    !source.filter &&
                    !source.disableWhen));

        let memoKey: string | null = null;
        if (canMemoize) {
            const depValues: Json[] = depRefs.map(
                (ref) => this.#host.readPathRef(dp, node, ref) ?? null,
            );
            if (source.disableWhen) {
                for (const ref of this.#host.collectExprDeps(
                    source.disableWhen,
                )) {
                    if (!ref.startsWith("$")) {
                        depValues.push(
                            this.#host.readPathRef(dp, node, ref as PathRef) ??
                                null,
                        );
                    }
                }
            }
            memoKey = `${node.schemaPath}::${this.#host.getLocale()}::${canonicalJson(depValues)}`;
            const cached = this.#staticMemo.get(memoKey);
            if (cached) {
                entry.items = cached;
                entry.status = "ready";
                entry.error = undefined;
                entry.hasMore = false;
                return;
            }
        }

        const scope = this.#host.buildEvalScope(dp, node);
        const resolver = this.#host.getTextResolver();

        if (source.source === "static") {
            const resolved: ResolvedOption[] = [];
            for (const item of source.items) {
                if (
                    source.filter &&
                    !this.#host.evalExpr(source.filter, {
                        ...scope,
                        option: item,
                    })
                ) {
                    continue;
                }
                resolved.push(
                    this.#resolveOption(
                        item,
                        source.disableWhen,
                        scope,
                        resolver,
                    ),
                );
            }
            entry.items = resolved;
            entry.status = "ready";
            entry.error = undefined;
            entry.hasMore = false;
            if (memoKey) this.#staticMemo.set(memoKey, resolved);
            return;
        }

        const keyValue: Json =
            typeof source.key === "string"
                ? this.#host.readPathRef(dp, node, source.key)
                : this.#host.evalExpr(source.key, scope);

        if (Array.isArray(keyValue)) {
            const groupByParent = source.groupBy === "parent";
            const parentRef = groupByParent
                ? typeof source.key === "string"
                    ? source.key
                    : (this.#host
                          .collectExprDeps(source.key)
                          .find((ref) => !ref.startsWith("$")) as
                          | PathRef
                          | undefined)
                : undefined;
            const parentDp = parentRef
                ? this.#host.resolvePathRef(dp, node, parentRef)
                : null;
            const parentNode = parentDp
                ? this.#host.getNode(
                      parentDp.replace(/\[\d+\]/g, "[*]") as SchemaPath,
                  )
                : undefined;

            const tagged: Array<{
                readonly item: SelectOption;
                readonly parentValue: Scalar;
                readonly valueKey: string;
            }> = [];
            const valueCounts = new Map<string, number>();

            for (const rawParent of keyValue) {
                if (!isScalar(rawParent)) continue;
                const keyStr = String(rawParent);
                if (!Object.prototype.hasOwnProperty.call(source.map, keyStr)) {
                    continue;
                }
                const list = source.map[keyStr];
                if (!list) continue;
                for (const item of list) {
                    const valueKey = JSON.stringify(item.value);
                    valueCounts.set(
                        valueKey,
                        (valueCounts.get(valueKey) ?? 0) + 1,
                    );
                    tagged.push({ item, parentValue: rawParent, valueKey });
                }
            }

            const colliding = new Set<string>();
            for (const [valueKey, count] of valueCounts) {
                if (count > 1) colliding.add(valueKey);
            }

            const resolved: ResolvedOption[] = [];
            for (const { item, parentValue, valueKey } of tagged) {
                if (colliding.has(valueKey)) continue;
                let group:
                    | { readonly value: Scalar; readonly label: string }
                    | undefined;
                if (groupByParent) {
                    const parentOption =
                        parentDp && parentNode
                            ? this.getResolvedOptionByValue(
                                  parentDp,
                                  parentNode,
                                  parentValue,
                              )
                            : undefined;
                    group = {
                        value: parentValue,
                        label: parentOption
                            ? parentOption.label
                            : String(parentValue),
                    };
                }
                resolved.push(
                    this.#resolveOption(
                        item,
                        source.disableWhen,
                        scope,
                        resolver,
                        group,
                    ),
                );
            }

            if (
                resolved.length === 0 &&
                colliding.size === 0 &&
                source.fallback
            ) {
                for (const item of source.fallback) {
                    resolved.push(
                        this.#resolveOption(
                            item,
                            source.disableWhen,
                            scope,
                            resolver,
                        ),
                    );
                }
            }

            entry.items = resolved;
            entry.hasMore = false;
            if (colliding.size > 0) {
                const msg = `Ambiguous duplicate option value(s) ${Array.from(colliding).join(", ")} at '${dp}'.`;
                entry.status = "error";
                entry.error = msg;
                this.#emitDiagnostic("E_AMBIGUOUS_OPTION", node, msg, {
                    values: Array.from(colliding),
                });
            } else {
                entry.status = "ready";
                entry.error = undefined;
                if (memoKey) this.#staticMemo.set(memoKey, resolved);
            }
            return;
        }

        const keyStr =
            keyValue !== null && keyValue !== undefined
                ? String(keyValue)
                : null;
        const list =
            keyStr !== null &&
            Object.prototype.hasOwnProperty.call(source.map, keyStr) &&
            source.map[keyStr]
                ? source.map[keyStr]!
                : (source.fallback ?? []);
        const resolved = list.map((item) =>
            this.#resolveOption(item, source.disableWhen, scope, resolver),
        );
        entry.items = resolved;
        entry.status = "ready";
        entry.error = undefined;
        entry.hasMore = false;
        if (memoKey) this.#staticMemo.set(memoKey, resolved);
    }

    // ─── Provider Async Loading, Deduplication & Caching ──────────────

    #startProviderLoad(
        dp: DataPath,
        node: CompiledNode,
        choiceField: ChoiceFieldNode,
        source: ProviderSource,
        entry: OptionRuntimeEntry,
        append: boolean,
    ): void {
        const providerReg = this.#host.getProvider(source.providerId);
        if (!providerReg) {
            this.#setEntryError(
                entry,
                dp,
                `Unknown provider '${source.providerId}'.`,
            );
            return;
        }

        const queryId = source.queryTransformerId ?? "identity";
        const queryTransformer =
            source.queryTransformerId !== undefined
                ? this.#host.getQueryTransformer(source.queryTransformerId)
                : IDENTITY_QUERY_TRANSFORMER;
        if (!queryTransformer) {
            this.#setEntryError(
                entry,
                dp,
                `Unknown queryTransformer '${queryId}'.`,
            );
            return;
        }

        const deps = this.#readDepsRecord(
            dp,
            node,
            this.#getParentDepRefs(choiceField, source),
        );
        const reqState = append
            ? entry.nextState
            : (source.initialState ?? null);

        let request: Json | null;
        entry.nullQuerySkipped = false;
        try {
            request = queryTransformer(
                {
                    state: reqState,
                    ...(entry.query !== undefined
                        ? { query: entry.query }
                        : {}),
                    deps,
                },
                this.#createTransformCtx(),
            );
        } catch (err) {
            const msg =
                err instanceof Error ? err.message : "Query transformer threw";
            this.#emitDiagnostic("E_TRANSFORM_FAILED", node, msg, {
                kind: "query",
                id: queryId,
            });
            this.#setEntryError(entry, dp, msg);
            return;
        }

        if (request === null) {
            entry.nullQuerySkipped = true;
            this.#resetToIdle(entry, dp);
            this.#flushPendingWaiters();
            return;
        }

        const generation = ++entry.generation;
        entry.status = "loading";
        entry.error = undefined;
        this.#notifyEntry(entry, dp);

        const cacheKey = this.#buildCacheKey(
            source,
            providerReg.varies,
            request,
            deps,
            entry.query,
        );

        const deliver = (
            outcome: { ok: true; raw: unknown } | { ok: false; err: unknown },
        ): void => {
            if (this.#host.isDisposed() || entry.generation !== generation) {
                return;
            }
            entry.activeSharedKey = null;
            entry.activeSharedSubId = null;

            const liveDp = this.#host.fromRowKeyPath(entry.rk);
            if (liveDp === null) return;

            if (!outcome.ok) {
                const msg =
                    outcome.err instanceof Error
                        ? outcome.err.message
                        : "Option provider failed";
                this.#setEntryError(entry, liveDp, msg);
                return;
            }

            this.#applyProviderResponse(
                liveDp,
                node,
                choiceField,
                source,
                entry,
                outcome.raw,
                reqState,
                deps,
                request,
                append,
                generation,
            );
        };

        const cached = this.#providerCache.get(cacheKey);
        if (
            cached &&
            (cached.ttlMs === undefined ||
                Date.now() - cached.timestamp <= cached.ttlMs)
        ) {
            void Promise.resolve().then(() =>
                deliver({ ok: true, raw: cached.raw }),
            );
            return;
        }
        if (cached) {
            this.#providerCache.delete(cacheKey);
        }

        const subId = this.#nextSubId++;
        entry.activeSharedKey = cacheKey;
        entry.activeSharedSubId = subId;

        let shared = this.#sharedInFlight.get(cacheKey);
        if (shared) {
            shared.subscribers.set(subId, deliver);
            return;
        }

        const controller = createAbortController();
        shared = {
            controller,
            subscribers: new Map([[subId, deliver]]),
        };
        this.#sharedInFlight.set(cacheKey, shared);

        let rawPromise: Promise<unknown>;
        try {
            rawPromise = Promise.resolve(
                providerReg.fn(
                    request,
                    this.#createSourceCtx(controller.signal),
                ),
            );
        } catch (err) {
            rawPromise = Promise.reject(err);
        }

        rawPromise.then(
            (raw) => {
                if (this.#sharedInFlight.get(cacheKey) === shared) {
                    this.#sharedInFlight.delete(cacheKey);
                }
                if (controller.signal.aborted) return;
                if (
                    source.cache &&
                    (source.cache.ttlMs === undefined || source.cache.ttlMs > 0)
                ) {
                    this.#providerCache.set(cacheKey, {
                        raw,
                        timestamp: Date.now(),
                        ttlMs: source.cache.ttlMs,
                    });
                }
                const subscribers = Array.from(shared.subscribers.values());
                shared.subscribers.clear();
                for (const fn of subscribers) {
                    try {
                        fn({ ok: true, raw });
                    } catch {
                        // Isolate subscriber failures so remaining subscribers settle.
                    }
                }
            },
            (err) => {
                if (this.#sharedInFlight.get(cacheKey) === shared) {
                    this.#sharedInFlight.delete(cacheKey);
                }
                if (controller.signal.aborted) return;
                const subscribers = Array.from(shared.subscribers.values());
                shared.subscribers.clear();
                for (const fn of subscribers) {
                    try {
                        fn({ ok: false, err });
                    } catch {
                        // Isolate subscriber failures so remaining subscribers settle.
                    }
                }
            },
        );
    }

    #applyProviderResponse(
        dp: DataPath,
        node: CompiledNode,
        choiceField: ChoiceFieldNode,
        source: ProviderSource,
        entry: OptionRuntimeEntry,
        raw: unknown,
        reqState: Json,
        deps: Record<string, Json>,
        request: Json,
        append: boolean,
        generation: number,
    ): void {
        const resultId = source.resultTransformerId ?? "identity";
        const resultTransformer =
            source.resultTransformerId !== undefined
                ? this.#host.getResultTransformer(source.resultTransformerId)
                : IDENTITY_RESULT_TRANSFORMER;
        if (!resultTransformer) {
            this.#setEntryError(
                entry,
                dp,
                `Unknown resultTransformer '${resultId}'.`,
            );
            return;
        }

        let result: ProviderResult;
        try {
            result = resultTransformer(
                {
                    raw,
                    state: reqState,
                    ...(entry.query !== undefined
                        ? { query: entry.query }
                        : {}),
                    deps,
                    request,
                },
                this.#createTransformCtx(),
            );
        } catch (err) {
            const msg =
                err instanceof Error ? err.message : "Result transformer threw";
            this.#emitDiagnostic("E_TRANSFORM_FAILED", node, msg, {
                kind: "result",
                id: resultId,
            });
            this.#setEntryError(entry, dp, msg);
            return;
        }

        const scope = this.#host.buildEvalScope(dp, node);
        const resolver = this.#host.getTextResolver();
        let page: ResolvedOption[];
        try {
            if (!Array.isArray(result.options)) {
                throw new Error(
                    "Provider result 'options' must be an array of SelectOption",
                );
            }
            page = result.options.map((item) => {
                if (!isValidSelectOption(item)) {
                    throw new Error(
                        "Invalid SelectOption returned by provider result transformer",
                    );
                }
                return this.#resolveOption(
                    item,
                    source.disableWhen,
                    scope,
                    resolver,
                );
            });

            if (result.selected) {
                for (const selectedItem of result.selected) {
                    if (!isValidSelectOption(selectedItem)) {
                        throw new Error(
                            "Invalid selected SelectOption returned by provider result transformer",
                        );
                    }
                    const resolved = this.#resolveOption(
                        selectedItem,
                        source.disableWhen,
                        scope,
                        resolver,
                    );
                    entry.selectedResolved.set(
                        JSON.stringify(resolved.value),
                        resolved,
                    );
                }
            }
        } catch (err) {
            const msg =
                err instanceof Error
                    ? err.message
                    : "Invalid provider response";
            this.#emitDiagnostic("E_TRANSFORM_FAILED", node, msg, {
                kind: "result",
                id: resultId,
            });
            this.#setEntryError(entry, dp, msg);
            return;
        }

        const combined = append ? [...entry.items, ...page] : page;
        const valueCounts = new Map<string, number>();
        for (const item of combined) {
            const key = JSON.stringify(item.value);
            valueCounts.set(key, (valueCounts.get(key) ?? 0) + 1);
        }
        const colliding = new Set<string>();
        for (const [key, count] of valueCounts) {
            if (count > 1) colliding.add(key);
        }

        entry.items =
            colliding.size > 0
                ? combined.filter(
                      (item) => !colliding.has(JSON.stringify(item.value)),
                  )
                : combined;
        entry.state = result.nextState;
        entry.nextState = result.nextState;
        entry.hasMore = result.nextState !== null;

        if (colliding.size > 0) {
            const msg = `Ambiguous duplicate option value(s) ${Array.from(colliding).join(", ")} from provider '${source.providerId}' at '${dp}'.`;
            entry.status = "error";
            entry.error = msg;
            this.#emitDiagnostic("E_AMBIGUOUS_OPTION", node, msg, {
                values: Array.from(colliding),
            });
        } else {
            entry.status = "ready";
            entry.error = undefined;
        }

        const shouldInvalidate = entry.pendingInvalidation;
        const suppressed = isSuppressed(entry.suppression, entry.rk);
        entry.pendingInvalidation = false;
        entry.suppression = null;

        if (append) {
            entry.pendingValidity = false;
            this.#notifyEntry(entry, dp);
            this.#flushPendingWaiters();
            return;
        }

        const isCompleteFirstPage =
            result.nextState === null &&
            (source.trigger ?? "open") !== "query" &&
            entry.query === undefined;

        if (shouldInvalidate && !suppressed) {
            const onChange = choiceField.cascade?.onChange ?? "keep-if-valid";
            if (
                onChange === "clear" ||
                ((onChange === "keep-if-valid" || onChange === "reset") &&
                    isCompleteFirstPage)
            ) {
                entry.pendingValidity = false;
                this.#notifyEntry(entry, dp);
                this.#applySyncInvalidation(dp, node, choiceField, entry);
                this.#maybeAutoSelect(dp, choiceField, entry, true);
                this.#flushPendingWaiters();
                return;
            }
            if (onChange === "keep-if-valid" || onChange === "reset") {
                this.#notifyEntry(entry, dp);
                this.#startProviderValidityCheck(
                    dp,
                    node,
                    choiceField,
                    source,
                    entry,
                    true,
                    generation,
                );
                return;
            }
        }

        if (
            entry.status === "ready" &&
            !isCompleteFirstPage &&
            choiceField.resolveSelectedSourceId
        ) {
            const currentVal = this.#host.getValue(dp);
            if (
                !isOptionDepEmpty(currentVal) &&
                this.#hasUnresolvedSelectedValue(entry, currentVal)
            ) {
                this.#startProviderValidityCheck(
                    dp,
                    node,
                    choiceField,
                    source,
                    entry,
                    false,
                    generation,
                );
                return;
            }
        }

        entry.pendingValidity = false;
        this.#notifyEntry(entry, dp);
        this.#maybeAutoSelect(
            dp,
            choiceField,
            entry,
            shouldInvalidate || !this.#host.hasLoadedValue(dp),
        );
        this.#flushPendingWaiters();
    }

    #startProviderValidityCheck(
        dp: DataPath,
        node: CompiledNode,
        choiceField: ChoiceFieldNode,
        source: ProviderSource,
        entry: OptionRuntimeEntry,
        shouldInvalidate: boolean,
        expectedGen?: number,
    ): void {
        const currentValue = this.#host.getValue(dp);
        const onChange = choiceField.cascade?.onChange ?? "keep-if-valid";
        const targetValue: Json =
            shouldInvalidate && onChange === "reset"
                ? ((choiceField.defaultValue as Json | undefined) ?? null)
                : currentValue;
        if (shouldInvalidate && onChange === "keep") {
            entry.pendingValidity = false;
            this.#notifyEntry(entry, dp);
            this.#flushPendingWaiters();
            return;
        }
        if (shouldInvalidate && onChange === "clear") {
            entry.pendingValidity = false;
            this.#notifyEntry(entry, dp);
            this.#applySyncInvalidation(dp, node, choiceField, entry);
            this.#flushPendingWaiters();
            return;
        }
        if (isOptionDepEmpty(targetValue)) {
            entry.pendingValidity = false;
            this.#notifyEntry(entry, dp);
            if (onChange === "reset" && shouldInvalidate) {
                this.#applyInvalidationWithValidSet(
                    dp,
                    node,
                    choiceField,
                    new Set(),
                );
            }
            this.#flushPendingWaiters();
            return;
        }

        const resolverReg =
            choiceField.resolveSelectedSourceId !== undefined
                ? this.#host.getSelectedResolver(
                      choiceField.resolveSelectedSourceId,
                  )
                : undefined;

        if (!resolverReg) {
            entry.pendingValidity = false;
            this.#emitDiagnostic(
                "W_CASCADE_UNVERIFIABLE",
                node,
                `Paginated or search-based provider '${source.providerId}' at '${dp}' cannot verify current value without 'resolveSelectedSourceId'; clearing value.`,
            );
            this.#notifyEntry(entry, dp);
            if (shouldInvalidate) {
                const emptyValue: Json =
                    choiceField.fieldType === "multi-choice" ? [] : null;
                this.#host.writeEffectValue(dp, emptyValue);
            }
            this.#flushPendingWaiters();
            return;
        }

        const initialValueKey = JSON.stringify(currentValue);
        const checkedValueKey = JSON.stringify(targetValue);

        const valuesToCheck: Scalar[] = Array.isArray(targetValue)
            ? targetValue.filter(isScalar)
            : isScalar(targetValue)
              ? [targetValue]
              : [];

        if (valuesToCheck.length === 0) {
            entry.pendingValidity = false;
            this.#notifyEntry(entry, dp);
            this.#flushPendingWaiters();
            return;
        }

        this.#cancelValidityCheck(entry);
        const controller = createAbortController();
        entry.validityAbort = controller;
        const validityGen = ++entry.validityGen;
        const loadGen = expectedGen ?? entry.generation;
        entry.validityShouldInvalidate = shouldInvalidate;
        entry.pendingValidity = true;
        this.#notifyEntry(entry, dp);

        const deps = this.#readDepsRecord(
            dp,
            node,
            this.#getParentDepRefs(choiceField, source),
        );

        let promise: Promise<readonly SelectOption[]>;
        try {
            promise = Promise.resolve(
                resolverReg.fn(
                    { values: valuesToCheck, deps },
                    this.#createSourceCtx(controller.signal),
                ),
            );
        } catch (err) {
            promise = Promise.reject(err);
        }

        promise.then(
            (resolvedItems) => {
                if (
                    this.#host.isDisposed() ||
                    controller.signal.aborted ||
                    entry.validityGen !== validityGen ||
                    entry.generation !== loadGen
                ) {
                    return;
                }
                entry.validityAbort = null;
                entry.validityShouldInvalidate = false;
                entry.pendingValidity = false;

                try {
                    const liveDp = this.#host.fromRowKeyPath(entry.rk);
                    if (liveDp === null) {
                        return;
                    }

                    if (!Array.isArray(resolvedItems)) {
                        throw new Error(
                            "Selected-option resolver must return an array.",
                        );
                    }

                    const scope = this.#host.buildEvalScope(liveDp, node);
                    const textResolver = this.#host.getTextResolver();
                    const validKeys = new Set<string>();
                    const resolvedBatch: Array<
                        readonly [string, ResolvedOption]
                    > = [];
                    for (const item of resolvedItems) {
                        if (!isValidSelectOption(item)) {
                            throw new Error(
                                "Selected-option resolver returned an invalid option item.",
                            );
                        }
                        const resolved = this.#resolveOption(
                            item,
                            source.disableWhen,
                            scope,
                            textResolver,
                        );
                        const key = JSON.stringify(resolved.value);
                        resolvedBatch.push([key, resolved]);
                        validKeys.add(key);
                    }
                    for (const [key, resolved] of resolvedBatch) {
                        entry.selectedResolved.set(key, resolved);
                    }
                    const liveValueMatchesChecked =
                        JSON.stringify(this.#host.getValue(liveDp)) ===
                        checkedValueKey;
                    if (liveValueMatchesChecked) {
                        entry.selectedVerifiedKey = checkedValueKey;
                        entry.selectedFailedKey = null;
                    }

                    this.#notifyEntry(entry, liveDp);
                    const stillValid =
                        !this.#host.isDisposed() &&
                        !controller.signal.aborted &&
                        entry.generation === loadGen &&
                        entry.validityGen === validityGen &&
                        JSON.stringify(this.#host.getValue(liveDp)) ===
                            initialValueKey;
                    if (shouldInvalidate && stillValid) {
                        this.#applyInvalidationWithValidSet(
                            liveDp,
                            node,
                            choiceField,
                            validKeys,
                        );
                    }
                } catch (err) {
                    const msg =
                        err instanceof Error ? err.message : String(err);
                    entry.selectedFailedKey = checkedValueKey;
                    entry.selectedVerifiedKey = null;
                    this.#emitDiagnostic(
                        "E_TRANSFORM_FAILED",
                        node,
                        `Selected-option resolver '${choiceField.resolveSelectedSourceId}' failed: ${msg}`,
                        { cause: msg },
                    );
                    const liveDp = this.#host.fromRowKeyPath(entry.rk);
                    if (liveDp !== null) {
                        this.#notifyEntry(entry, liveDp);
                    }
                } finally {
                    this.#flushPendingWaiters();
                }
            },
            () => {
                if (
                    this.#host.isDisposed() ||
                    controller.signal.aborted ||
                    entry.validityGen !== validityGen
                ) {
                    return;
                }
                entry.validityAbort = null;
                entry.validityShouldInvalidate = false;
                entry.pendingValidity = false;
                entry.selectedFailedKey = checkedValueKey;
                entry.selectedVerifiedKey = null;
                const liveDp = this.#host.fromRowKeyPath(entry.rk);
                if (liveDp !== null) {
                    this.#notifyEntry(entry, liveDp);
                }
                this.#flushPendingWaiters();
            },
        );
    }

    #buildCacheKey(
        source: ProviderSource,
        varies: ProviderVaries,
        request: Json,
        deps: Record<string, Json>,
        query: string | undefined,
    ): string {
        const parts: Record<string, unknown> = {
            providerId: source.providerId,
            request,
            deps,
        };
        if (source.cache?.key === "deps-query") {
            parts.query = query ?? "";
        }
        if (varies.includes("locale")) {
            parts.locale = this.#host.getLocale();
        }
        if (varies.includes("context")) {
            parts.context = this.#host.getContext();
        }
        return canonicalJson(parts);
    }

    #cancelActiveLoad(entry: OptionRuntimeEntry): void {
        entry.generation++;
        if (entry.debounceTimer !== null) {
            cancelTimer(entry.debounceTimer);
            entry.debounceTimer = null;
        }
        if (
            entry.activeSharedKey !== null &&
            entry.activeSharedSubId !== null
        ) {
            const shared = this.#sharedInFlight.get(entry.activeSharedKey);
            if (shared) {
                shared.subscribers.delete(entry.activeSharedSubId);
                if (shared.subscribers.size === 0) {
                    this.#sharedInFlight.delete(entry.activeSharedKey);
                    shared.controller.abort();
                }
            }
            entry.activeSharedKey = null;
            entry.activeSharedSubId = null;
        }
    }

    #cancelValidityCheck(entry: OptionRuntimeEntry): void {
        entry.validityGen++;
        entry.validityShouldInvalidate = false;
        if (entry.validityAbort !== null) {
            entry.validityAbort.abort();
            entry.validityAbort = null;
        }
    }

    // ─── Cascade Invalidation & Auto-Select ───────────────────────────

    #applySyncInvalidation(
        dp: DataPath,
        node: CompiledNode,
        choiceField: ChoiceFieldNode,
        entry: OptionRuntimeEntry,
    ): void {
        const validKeys = new Set<string>();
        for (const item of entry.items) {
            validKeys.add(JSON.stringify(item.value));
        }
        this.#applyInvalidationWithValidSet(dp, node, choiceField, validKeys);
    }

    #applyInvalidationWithValidSet(
        dp: DataPath,
        node: CompiledNode,
        choiceField: ChoiceFieldNode,
        validKeys: ReadonlySet<string>,
    ): void {
        const onChange = choiceField.cascade?.onChange ?? "keep-if-valid";
        if (onChange === "keep") return;

        const currentValue = this.#host.getValue(dp);
        const isMulti = choiceField.fieldType === "multi-choice";
        const emptyValue: Json = isMulti ? [] : null;

        if (onChange === "clear") {
            if (!isOptionDepEmpty(currentValue)) {
                this.#host.writeEffectValue(dp, emptyValue);
            }
            return;
        }

        if (onChange === "reset") {
            const defaultValue = this.#host.getDefaultValue(dp, node);
            let nextValue: Json = emptyValue;
            if (!isOptionDepEmpty(defaultValue)) {
                if (isMulti && Array.isArray(defaultValue)) {
                    nextValue = defaultValue.filter((v) =>
                        validKeys.has(JSON.stringify(v)),
                    );
                } else if (validKeys.has(JSON.stringify(defaultValue))) {
                    nextValue = defaultValue;
                }
            }
            if (JSON.stringify(currentValue) !== JSON.stringify(nextValue)) {
                this.#host.writeEffectValue(dp, nextValue);
            }
            return;
        }

        if (isOptionDepEmpty(currentValue)) return;
        if (isMulti && Array.isArray(currentValue)) {
            const filtered = currentValue.filter((v) =>
                validKeys.has(JSON.stringify(v)),
            );
            if (filtered.length !== currentValue.length) {
                this.#host.writeEffectValue(dp, filtered);
            }
            return;
        }
        if (!validKeys.has(JSON.stringify(currentValue))) {
            this.#host.writeEffectValue(dp, null);
        }
    }

    #maybeAutoSelect(
        dp: DataPath,
        choiceField: ChoiceFieldNode,
        entry: OptionRuntimeEntry,
        allow: boolean,
    ): void {
        if (
            !choiceField.autoSelectSingle ||
            !allow ||
            entry.status !== "ready"
        ) {
            return;
        }
        const enabledItems = entry.items.filter((item) => !item.disabled);
        if (enabledItems.length !== 1) return;
        if (
            !isOptionDepEmpty(this.#host.getValue(dp)) ||
            this.#host.hasLoadedValue(dp) ||
            this.#host.isUserCleared(entry.rk)
        ) {
            return;
        }
        const only = enabledItems[0]!;
        const nextValue: Json =
            choiceField.fieldType === "multi-choice"
                ? [only.value]
                : only.value;
        this.#host.writeEffectValue(dp, nextValue);
    }

    // ─── OptionsState Commands ────────────────────────────────────────

    #resolveProviderTarget(
        entry: OptionRuntimeEntry,
        node: CompiledNode,
    ): {
        readonly dp: DataPath;
        readonly choiceField: ChoiceFieldNode;
        readonly source: ProviderSource;
    } | null {
        if (this.#host.isDisposed()) return null;
        const dp = this.#host.fromRowKeyPath(entry.rk);
        const choiceField = dp !== null ? getChoiceField(node) : undefined;
        const source = choiceField
            ? normalizeOptionsSource(choiceField.options)
            : undefined;
        if (dp === null || !choiceField || source?.source !== "provider") {
            return null;
        }
        return { dp, choiceField, source };
    }

    #handleLoadMore(entry: OptionRuntimeEntry, node: CompiledNode): void {
        const target = this.#resolveProviderTarget(entry, node);
        if (
            !target ||
            !entry.hasMore ||
            entry.status === "loading" ||
            (entry.blockedBy && entry.blockedBy.length > 0)
        ) {
            return;
        }
        this.#startProviderLoad(
            target.dp,
            node,
            target.choiceField,
            target.source,
            entry,
            true,
        );
    }

    #hasUnresolvedSelectedValue(
        entry: OptionRuntimeEntry,
        value: Json,
    ): boolean {
        const loadedKeys = new Set<string>();
        for (const item of entry.items) {
            loadedKeys.add(JSON.stringify(item.value));
        }
        for (const key of entry.selectedResolved.keys()) {
            loadedKeys.add(key);
        }
        if (Array.isArray(value)) {
            return value.some(
                (v) => isScalar(v) && !loadedKeys.has(JSON.stringify(v)),
            );
        }
        return isScalar(value) && !loadedKeys.has(JSON.stringify(value));
    }

    #handleSearch(
        entry: OptionRuntimeEntry,
        node: CompiledNode,
        query: string,
    ): void {
        const target = this.#resolveProviderTarget(entry, node);
        if (!target || (entry.blockedBy && entry.blockedBy.length > 0)) return;

        entry.query = query;
        this.#cancelActiveLoad(entry);
        if (entry.debounceTimer !== null) {
            cancelTimer(entry.debounceTimer);
            entry.debounceTimer = null;
        }
        const debounceMs = target.source.queryDebounceMs ?? 250;
        const run = (): void => {
            entry.debounceTimer = null;
            const live = this.#resolveProviderTarget(entry, node);
            if (!live || (entry.blockedBy && entry.blockedBy.length > 0)) {
                return;
            }
            this.#cancelActiveLoad(entry);
            entry.state = live.source.initialState ?? null;
            entry.nextState = null;
            entry.hasMore = false;
            entry.pendingInvalidation = false;
            this.#startProviderLoad(
                live.dp,
                node,
                live.choiceField,
                live.source,
                entry,
                false,
            );
        };
        if (debounceMs <= 0) {
            run();
        } else {
            entry.debounceTimer = scheduleTimer(run, debounceMs);
        }
    }

    #handleRetry(entry: OptionRuntimeEntry, node: CompiledNode): void {
        const target = this.#resolveProviderTarget(entry, node);
        if (!target || (entry.blockedBy && entry.blockedBy.length > 0)) return;
        const hadSelectedFailure = entry.selectedFailedKey !== null;
        entry.selectedFailedKey = null;
        entry.selectedVerifiedKey = null;
        if (
            hadSelectedFailure &&
            (target.source.trigger ?? "open") === "query" &&
            entry.status === "idle" &&
            entry.query === undefined &&
            target.choiceField.resolveSelectedSourceId
        ) {
            this.#startProviderValidityCheck(
                target.dp,
                node,
                target.choiceField,
                target.source,
                entry,
                false,
            );
            return;
        }
        this.#cancelActiveLoad(entry);
        this.#startProviderLoad(
            target.dp,
            node,
            target.choiceField,
            target.source,
            entry,
            false,
        );
    }

    #handleOpen(entry: OptionRuntimeEntry, node: CompiledNode): void {
        if (this.#host.isDisposed()) return;
        if (entry.openCount++ > 0) return;

        const target = this.#resolveProviderTarget(entry, node);
        if (
            !target ||
            (target.source.trigger ?? "open") !== "open" ||
            (entry.blockedBy && entry.blockedBy.length > 0)
        ) {
            return;
        }
        if (entry.status === "idle" || entry.status === "error") {
            this.#startProviderLoad(
                target.dp,
                node,
                target.choiceField,
                target.source,
                entry,
                false,
            );
        }
    }

    #handleClose(entry: OptionRuntimeEntry, node: CompiledNode): void {
        if (entry.openCount <= 0 || --entry.openCount > 0) return;

        const target = this.#resolveProviderTarget(entry, node);
        if (
            !target ||
            (target.source.trigger ?? "open") !== "open" ||
            entry.status !== "loading" ||
            entry.pendingValidity
        ) {
            return;
        }
        this.#cancelActiveLoad(entry);
        entry.status = "idle";
        this.#notifyEntry(entry, target.dp);
    }
}
