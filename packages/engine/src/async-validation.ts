import {
    createDiagnostic,
    type AsyncValidationRule,
    type CompiledNode,
    type DataPath,
    type Diagnostic,
    type EvalScope,
    type Expression,
    type Json,
    type PathRef,
    type RowKeyPath,
    type Text,
    type ValidationTrigger,
} from "@formgraph/schema";

import {
    attachNoticeConfirmationMeta,
    reResolveNoticeList,
    type AbortSignalLike,
    type Notice,
    type NoticeInput,
    type Severity,
} from "./notices.js";
import type { AsyncSource, SourceCtx } from "./options.js";
import {
    resolveTextDetailed,
    type TextBundleLookup,
    type TextFormat,
    type TextResolver,
} from "./text.js";
import { ruleAppliesToPass } from "./validation.js";

// ---------------------------------------------------------------------------
// ValidationSource types (docs/design/06-validation.md §4)
// ---------------------------------------------------------------------------

export type ValidationSource = AsyncSource<
    { readonly value: Json; readonly included: Record<string, Json> },
    true | NoticeInput | readonly NoticeInput[]
>;

export interface ValidationSourceOptions {
    readonly cacheSize?: number;
    readonly cacheTtlMs?: number;
}

export interface ValidationSourceRegistration {
    readonly fn: ValidationSource;
    readonly cacheSize: number;
    readonly cacheTtlMs?: number;
}

export const DEFAULT_VALIDATION_CACHE_SIZE = 100;
const DEFAULT_DEBOUNCE_MS = 300;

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

type RawValidationResult = true | NoticeInput | readonly NoticeInput[];

interface CacheEntry {
    readonly result: RawValidationResult;
    readonly expiresAt: number | null;
}

interface RuleRuntimeState {
    generation: number;
    abort: AbortControllerLike | null;
    timer: TimerHandle | null;
    pending: boolean;
    settledKey: string | null;
    settledExpiresAt: number | null;
    activeKey: string | null;
    notices: readonly Notice[];
}

export interface AsyncValidationHost {
    isDisposed(): boolean;
    isServerMode(): boolean;
    getFormId(): string;
    getContext(): Record<string, Json>;
    getLocale(): string;
    getTextResolver(): TextResolver | undefined;
    getTextLookup?(): TextBundleLookup | undefined;
    getTextFormat?(): TextFormat | undefined;
    getValue(dp: DataPath): Json;
    readPathRef(dp: DataPath, node: CompiledNode, ref: PathRef): Json;
    toRowKeyPath(dp: DataPath): RowKeyPath;
    fromRowKeyPath(rk: RowKeyPath): DataPath | null;
    buildEvalScope(dp: DataPath, node: CompiledNode): EvalScope;
    evaluateExpr(expr: Expression, scope: EvalScope): unknown;
    hasSyncError(rk: RowKeyPath): boolean;
    isFieldEligible(dp: DataPath, node: CompiledNode): boolean;
    getValidationSource(id: string): ValidationSourceRegistration | undefined;
    setAsyncNotices(rk: RowKeyPath, notices: readonly Notice[]): void;
    onValidatingChanged(dp: DataPath): void;
    onDiagnostic(diag: Diagnostic): void;
    onProbe(
        type: "async:start" | "async:complete" | "async:cancel",
        dp: DataPath,
        sourceId: string,
        noticeCount?: number,
    ): void;
    normalizeSeverity(sev: string | undefined): Severity;
}

// ---------------------------------------------------------------------------
// Portable AbortController & timer helpers (ES2020/Hermes safe)
// ---------------------------------------------------------------------------

function createAbortController(): AbortControllerLike {
    if (typeof runtimeGlobals.AbortController === "function") {
        return new runtimeGlobals.AbortController();
    }
    let aborted = false;
    const listeners = new Set<() => void>();
    const signal: AbortSignalLike = {
        get aborted() {
            return aborted;
        },
        addEventListener(_type: "abort", fn: () => void) {
            listeners.add(fn);
        },
        removeEventListener(_type: "abort", fn: () => void) {
            listeners.delete(fn);
        },
    };
    return {
        signal,
        abort() {
            if (aborted) return;
            aborted = true;
            for (const fn of Array.from(listeners)) {
                fn();
            }
        },
    };
}

function scheduleTimer(fn: () => void, ms: number): TimerHandle {
    if (typeof runtimeGlobals.setTimeout === "function") {
        return runtimeGlobals.setTimeout(fn, ms);
    }
    fn();
    return null;
}

function cancelTimer(timer: TimerHandle): void {
    if (timer != null && typeof runtimeGlobals.clearTimeout === "function") {
        runtimeGlobals.clearTimeout(timer);
    }
}

// ---------------------------------------------------------------------------
// Bounded per-source LRU cache
// ---------------------------------------------------------------------------

class LruCache {
    readonly #maxSize: number;
    readonly #map = new Map<string, CacheEntry>();

    constructor(maxSize: number) {
        this.#maxSize = Math.max(0, maxSize);
    }

    get(key: string): CacheEntry | undefined {
        const entry = this.#map.get(key);
        if (!entry) return undefined;
        if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
            this.#map.delete(key);
            return undefined;
        }
        // Refresh LRU order.
        this.#map.delete(key);
        this.#map.set(key, entry);
        return entry;
    }

    set(
        key: string,
        result: RawValidationResult,
        ttlMs?: number,
    ): number | null {
        const expiresAt =
            ttlMs !== undefined && Number.isFinite(ttlMs) && ttlMs > 0
                ? Date.now() + ttlMs
                : null;
        if (this.#maxSize <= 0) return expiresAt;
        if (this.#map.has(key)) {
            this.#map.delete(key);
        } else if (this.#map.size >= this.#maxSize) {
            const oldest = this.#map.keys().next().value;
            if (oldest !== undefined) {
                this.#map.delete(oldest);
            }
        }
        this.#map.set(key, { result, expiresAt });
        return expiresAt;
    }

    clear(): void {
        this.#map.clear();
    }
}

function getAsyncRules(node: CompiledNode): readonly AsyncValidationRule[] {
    if (node.kind !== "field") return [];
    const raw = node.node as {
        readonly asyncValidations?: readonly AsyncValidationRule[];
    };
    return raw.asyncValidations ?? [];
}

// ---------------------------------------------------------------------------
// AsyncValidationManager (docs/design/06-validation.md §4)
// ---------------------------------------------------------------------------

export class AsyncValidationManager {
    readonly #host: AsyncValidationHost;
    readonly #fields = new Map<RowKeyPath, Map<number, RuleRuntimeState>>();
    readonly #caches = new Map<string, LruCache>();
    readonly #waiters = new Set<() => void>();
    #cacheEpoch = 0;

    constructor(host: AsyncValidationHost) {
        this.#host = host;
    }

    getCacheEpoch(): number {
        return this.#cacheEpoch;
    }

    #getCache(sourceId: string, maxSize: number): LruCache {
        let cache = this.#caches.get(sourceId);
        if (!cache) {
            cache = new LruCache(maxSize);
            this.#caches.set(sourceId, cache);
        }
        return cache;
    }

    #getOrCreateFieldRules(rk: RowKeyPath): Map<number, RuleRuntimeState> {
        let map = this.#fields.get(rk);
        if (!map) {
            map = new Map();
            this.#fields.set(rk, map);
        }
        return map;
    }

    #getOrCreateRuleState(rk: RowKeyPath, index: number): RuleRuntimeState {
        const map = this.#getOrCreateFieldRules(rk);
        let state = map.get(index);
        if (!state) {
            state = {
                generation: 0,
                abort: null,
                timer: null,
                pending: false,
                settledKey: null,
                settledExpiresAt: null,
                activeKey: null,
                notices: [],
            };
            map.set(index, state);
        }
        return state;
    }

    #buildKey(
        sourceId: string,
        value: Json,
        included: Record<string, Json>,
    ): string {
        return JSON.stringify([
            sourceId,
            value,
            included,
            this.#host.getContext(),
        ]);
    }

    #readIncluded(
        dp: DataPath,
        node: CompiledNode,
        include: readonly PathRef[] | undefined,
    ): Record<string, Json> {
        const out: Record<string, Json> = {};
        if (!include || include.length === 0) return out;
        for (const ref of include) {
            out[ref] = this.#host.readPathRef(dp, node, ref);
        }
        return out;
    }

    #publishFieldNotices(rk: RowKeyPath): void {
        const map = this.#fields.get(rk);
        if (!map) {
            this.#host.setAsyncNotices(rk, []);
            return;
        }
        const combined: Notice[] = [];
        const indices = Array.from(map.keys()).sort((a, b) => a - b);
        for (const idx of indices) {
            const st = map.get(idx)!;
            for (const n of st.notices) {
                combined.push(n);
            }
        }
        this.#host.setAsyncNotices(rk, combined);
    }

    #flushWaiters(): void {
        for (const check of Array.from(this.#waiters)) {
            check();
        }
    }

    #cancelRule(
        state: RuleRuntimeState,
        dp: DataPath | null,
        sourceId: string,
    ): void {
        const wasPending = state.pending || state.timer !== null;
        state.generation += 1;
        if (state.timer !== null) {
            cancelTimer(state.timer);
            state.timer = null;
        }
        if (state.abort !== null) {
            state.abort.abort();
            state.abort = null;
        }
        state.pending = false;
        state.activeKey = null;
        if (wasPending && dp !== null) {
            this.#host.onProbe("async:cancel", dp, sourceId);
        }
    }

    /**
     * Invalidates any pending or settled async rule state on `dp` whose input
     * key no longer matches the field's current value/included inputs. Called
     * when a value changes even if the current validation mode skips running a
     * validation pass (e.g. `validation.mode: "blur"`).
     */
    invalidateFieldForValueChange(dp: DataPath, node: CompiledNode): void {
        const rules = getAsyncRules(node);
        if (rules.length === 0) return;
        const rk = this.#host.toRowKeyPath(dp);
        const map = this.#fields.get(rk);
        if (!map) return;
        const value = this.#host.getValue(dp);
        let changed = false;
        for (let i = 0; i < rules.length; i++) {
            const rule = rules[i]!;
            const state = map.get(i);
            if (!state) continue;
            const included = this.#readIncluded(dp, node, rule.include);
            const currentKey = this.#buildKey(rule.sourceId, value, included);
            const stalePending =
                (state.pending || state.timer !== null) &&
                state.activeKey !== currentKey;
            const staleSettled =
                state.settledKey !== null && state.settledKey !== currentKey;
            if (stalePending || staleSettled) {
                this.#cancelRule(state, dp, rule.sourceId);
                state.settledKey = null;
                state.settledExpiresAt = null;
                state.notices = [];
                changed = true;
            }
        }
        if (changed) {
            this.#publishFieldNotices(rk);
            this.#host.onValidatingChanged(dp);
            this.#flushWaiters();
        }
    }

    /**
     * Aborts all pending async rules for `rk` and clears all async notices
     * (including `pendingMessage`). Called when sync errors appear or field becomes ineligible.
     */
    abortForField(rk: RowKeyPath, dp?: DataPath | null): void {
        const map = this.#fields.get(rk);
        if (!map) return;
        const resolvedDp =
            dp !== undefined ? dp : this.#host.fromRowKeyPath(rk);
        let changed = false;
        for (const state of map.values()) {
            if (
                state.pending ||
                state.timer !== null ||
                state.notices.length > 0
            ) {
                this.#cancelRule(state, resolvedDp, "");
                state.notices = [];
                state.settledKey = null;
                changed = true;
            }
        }
        if (changed) {
            this.#host.setAsyncNotices(rk, []);
            if (resolvedDp !== null) {
                this.#host.onValidatingChanged(resolvedDp);
            }
            this.#flushWaiters();
        }
    }

    /**
     * Triggers eligible async validation rules for a field on a given pass trigger.
     * In server mode (`server: true`), async validation is never started.
     */
    triggerField(
        dp: DataPath,
        node: CompiledNode,
        passTrigger: ValidationTrigger | "validate" | "submit",
        opts?: { readonly immediate?: boolean },
    ): boolean {
        if (this.#host.isDisposed() || this.#host.isServerMode()) {
            return false;
        }
        const rules = getAsyncRules(node);
        if (rules.length === 0) return false;

        const rk = this.#host.toRowKeyPath(dp);

        // Sync errors win: abort pending async checks and clear async notices.
        if (
            !this.#host.isFieldEligible(dp, node) ||
            this.#host.hasSyncError(rk)
        ) {
            this.abortForField(rk, dp);
            return false;
        }

        const value = this.#host.getValue(dp);
        const scope = this.#host.buildEvalScope(dp, node);
        let startedAny = false;
        let noticesChanged = false;

        for (let i = 0; i < rules.length; i++) {
            const rule = rules[i]!;
            const ruleTrigger: ValidationTrigger = rule.trigger ?? "blur";
            const forceAll =
                passTrigger === "submit" || passTrigger === "validate";
            if (!forceAll && !ruleAppliesToPass(ruleTrigger, passTrigger)) {
                // If an earlier async check is in-flight or settled for a
                // different value, invalidate it so stale errors never stick
                // after the user edits the field.
                const existing = this.#fields.get(rk)?.get(i);
                if (existing) {
                    const included = this.#readIncluded(dp, node, rule.include);
                    const cacheKey = this.#buildKey(
                        rule.sourceId,
                        value,
                        included,
                    );
                    if (
                        existing.pending ||
                        existing.timer !== null ||
                        (existing.settledKey !== null &&
                            existing.settledKey !== cacheKey)
                    ) {
                        this.#cancelRule(existing, dp, rule.sourceId);
                        existing.notices = [];
                        existing.settledKey = null;
                        noticesChanged = true;
                    }
                }
                continue;
            }

            const state = this.#getOrCreateRuleState(rk, i);

            // Evaluate `when` guard.
            if (rule.when !== undefined) {
                let guardPassed = false;
                if (typeof rule.when === "boolean") {
                    guardPassed = rule.when;
                } else {
                    try {
                        guardPassed = Boolean(
                            this.#host.evaluateExpr(rule.when, scope),
                        );
                    } catch (err) {
                        this.#host.onDiagnostic(
                            createDiagnostic(
                                "W_FUNCTION_THREW",
                                "runtime",
                                `Async validation 'when' condition threw for '${dp}': ${
                                    err instanceof Error
                                        ? err.message
                                        : String(err)
                                }`,
                                { location: { pointer: "", schemaPath: dp } },
                            ),
                        );
                        guardPassed = false;
                    }
                }
                if (!guardPassed) {
                    if (
                        state.pending ||
                        state.timer !== null ||
                        state.notices.length > 0
                    ) {
                        this.#cancelRule(state, dp, rule.sourceId);
                        state.notices = [];
                        state.settledKey = null;
                        noticesChanged = true;
                    }
                    continue;
                }
            }

            const reg = this.#host.getValidationSource(rule.sourceId);
            if (!reg) {
                this.#host.onDiagnostic(
                    createDiagnostic(
                        "E_UNKNOWN_REGISTRY_ID",
                        "runtime",
                        `Unknown validation source '${rule.sourceId}' for '${dp}'.`,
                        { location: { pointer: "", schemaPath: dp } },
                    ),
                );
                continue;
            }

            const included = this.#readIncluded(dp, node, rule.include);
            const cacheKey = this.#buildKey(rule.sourceId, value, included);

            // Already settled for this exact input and not expired? Reuse without re-running.
            const settledValid =
                state.settledKey === cacheKey &&
                !state.pending &&
                (state.settledExpiresAt === null ||
                    Date.now() < state.settledExpiresAt);
            if (settledValid) {
                continue;
            }

            // Check LRU result cache first (stores raw result so each rule applies its own severity).
            const cache = this.#getCache(rule.sourceId, reg.cacheSize);
            const cached = cache.get(cacheKey);
            if (cached !== undefined) {
                this.#cancelRule(state, dp, rule.sourceId);
                state.settledKey = cacheKey;
                state.settledExpiresAt = cached.expiresAt;
                state.notices = this.#normalizeResult(cached.result, rule);
                noticesChanged = true;
                continue;
            }

            // Start (or restart) async validation.
            this.#cancelRule(state, dp, rule.sourceId);
            const gen = state.generation;
            state.settledKey = null;
            state.settledExpiresAt = null;
            state.activeKey = cacheKey;
            state.pending = true;
            startedAny = true;

            if (rule.pendingMessage !== undefined) {
                const resolver = this.#host.getTextResolver();
                const lookup = this.#host.getTextLookup?.();
                const format = this.#host.getTextFormat?.();
                const locale = this.#host.getLocale();
                const resolved = resolveTextDetailed(rule.pendingMessage, {
                    ...(resolver ? { resolver } : {}),
                    ...(lookup ? { lookup } : {}),
                    ...(format ? { format } : {}),
                    locale,
                });
                const notice: Notice = {
                    severity: "info",
                    message: resolved.text,
                    source: "async",
                    rule: rule.sourceId,
                };
                attachNoticeConfirmationMeta(notice, {
                    ...(resolved.template !== undefined
                        ? { template: resolved.template }
                        : {}),
                    ...(resolved.params !== undefined
                        ? { params: resolved.params }
                        : {}),
                });
                state.notices = [notice];
                noticesChanged = true;
            } else if (state.notices.length > 0) {
                state.notices = [];
                noticesChanged = true;
            }

            const run = (): void => {
                state.timer = null;
                if (this.#host.isDisposed() || state.generation !== gen) {
                    return;
                }
                const liveDp = this.#host.fromRowKeyPath(rk);
                if (
                    liveDp === null ||
                    !this.#host.isFieldEligible(liveDp, node) ||
                    this.#host.hasSyncError(rk)
                ) {
                    state.pending = false;
                    state.notices = [];
                    this.#publishFieldNotices(rk);
                    if (liveDp !== null) {
                        this.#host.onValidatingChanged(liveDp);
                    }
                    this.#flushWaiters();
                    return;
                }

                const controller = createAbortController();
                state.abort = controller;
                const ctx: SourceCtx = {
                    signal: controller.signal,
                    context: this.#host.getContext(),
                    locale: this.#host.getLocale(),
                    formId: this.#host.getFormId(),
                };
                this.#host.onProbe("async:start", liveDp, rule.sourceId);

                let promise: Promise<
                    true | NoticeInput | readonly NoticeInput[]
                >;
                try {
                    promise = Promise.resolve(reg.fn({ value, included }, ctx));
                } catch (err) {
                    promise = Promise.reject(err);
                }

                promise.then(
                    (result) => {
                        if (
                            this.#host.isDisposed() ||
                            controller.signal.aborted ||
                            state.generation !== gen
                        ) {
                            return;
                        }
                        state.abort = null;
                        state.pending = false;
                        state.activeKey = null;

                        const currentDp = this.#host.fromRowKeyPath(rk);
                        if (currentDp === null || this.#host.hasSyncError(rk)) {
                            state.notices = [];
                            this.#publishFieldNotices(rk);
                            if (currentDp !== null) {
                                this.#host.onValidatingChanged(currentDp);
                            }
                            this.#flushWaiters();
                            return;
                        }

                        // Guard against values/included inputs having changed without a validation pass.
                        const liveVal = this.#host.getValue(currentDp);
                        const liveIncluded = this.#readIncluded(
                            currentDp,
                            node,
                            rule.include,
                        );
                        if (
                            this.#buildKey(
                                rule.sourceId,
                                liveVal,
                                liveIncluded,
                            ) !== cacheKey
                        ) {
                            state.notices = [];
                            state.settledKey = null;
                            state.settledExpiresAt = null;
                            this.#publishFieldNotices(rk);
                            this.#host.onValidatingChanged(currentDp);
                            this.#flushWaiters();
                            return;
                        }

                        const notices = this.#normalizeResult(result, rule);
                        const expiresAt = cache.set(
                            cacheKey,
                            result,
                            reg.cacheTtlMs,
                        );
                        state.notices = notices;
                        state.settledKey = cacheKey;
                        state.settledExpiresAt = expiresAt;
                        this.#publishFieldNotices(rk);
                        this.#host.onProbe(
                            "async:complete",
                            currentDp,
                            rule.sourceId,
                            notices.length,
                        );
                        this.#host.onValidatingChanged(currentDp);
                        this.#flushWaiters();
                    },
                    (err) => {
                        if (
                            this.#host.isDisposed() ||
                            controller.signal.aborted ||
                            state.generation !== gen
                        ) {
                            return;
                        }
                        // Thrown errors are never cached.
                        state.abort = null;
                        state.pending = false;
                        state.activeKey = null;
                        state.settledKey = null;
                        state.settledExpiresAt = null;
                        const currentDp = this.#host.fromRowKeyPath(rk);
                        if (currentDp !== null) {
                            const liveVal = this.#host.getValue(currentDp);
                            const liveIncluded = this.#readIncluded(
                                currentDp,
                                node,
                                rule.include,
                            );
                            if (
                                this.#buildKey(
                                    rule.sourceId,
                                    liveVal,
                                    liveIncluded,
                                ) !== cacheKey
                            ) {
                                state.notices = [];
                                this.#publishFieldNotices(rk);
                                this.#host.onValidatingChanged(currentDp);
                                this.#flushWaiters();
                                return;
                            }
                        }
                        const msg =
                            err instanceof Error ? err.message : String(err);
                        this.#host.onDiagnostic(
                            createDiagnostic(
                                "W_FUNCTION_THREW",
                                "runtime",
                                `Async validation source '${rule.sourceId}' failed: ${msg}`,
                                currentDp !== null
                                    ? {
                                          location: {
                                              pointer: "",
                                              schemaPath: currentDp,
                                          },
                                      }
                                    : undefined,
                            ),
                        );
                        state.notices = [
                            {
                                severity: "error",
                                message: msg,
                                source: "async",
                                rule: rule.sourceId,
                            },
                        ];
                        this.#publishFieldNotices(rk);
                        if (currentDp !== null) {
                            this.#host.onProbe(
                                "async:complete",
                                currentDp,
                                rule.sourceId,
                                1,
                            );
                            this.#host.onValidatingChanged(currentDp);
                        }
                        this.#flushWaiters();
                    },
                );
            };

            const debounceMs = opts?.immediate
                ? 0
                : (rule.debounceMs ?? DEFAULT_DEBOUNCE_MS);
            if (debounceMs > 0 && passTrigger === "change") {
                state.timer = scheduleTimer(run, debounceMs);
            } else {
                run();
            }
        }

        if (noticesChanged) {
            this.#publishFieldNotices(rk);
        }
        if (startedAny || noticesChanged) {
            this.#host.onValidatingChanged(dp);
        }
        if (!this.hasPending()) {
            this.#flushWaiters();
        }
        return startedAny;
    }

    #normalizeResult(
        result: true | NoticeInput | readonly NoticeInput[],
        rule: AsyncValidationRule,
    ): readonly Notice[] {
        if (result === true) return [];
        const list = Array.isArray(result) ? result : [result];
        const defaultSev = this.#host.normalizeSeverity(rule.severity);
        const textResolver = this.#host.getTextResolver();
        const lookup = this.#host.getTextLookup?.();
        const format = this.#host.getTextFormat?.();
        const locale = this.#host.getLocale();
        const out: Notice[] = [];
        for (const item of list) {
            if (!item || typeof item !== "object") continue;
            const resolved = resolveTextDetailed(item.message, {
                ...(textResolver ? { resolver: textResolver } : {}),
                ...(lookup ? { lookup } : {}),
                ...(format ? { format } : {}),
                locale,
            });
            const notice: Notice = {
                severity: item.severity
                    ? this.#host.normalizeSeverity(item.severity)
                    : defaultSev,
                message: resolved.text,
                source: "async",
                rule: rule.sourceId,
                ...(item.code !== undefined ? { code: item.code } : {}),
                ...(item.subPath !== undefined
                    ? { subPath: item.subPath }
                    : {}),
            };
            attachNoticeConfirmationMeta(notice, {
                ...(resolved.template !== undefined
                    ? { template: resolved.template }
                    : {}),
                ...(resolved.params !== undefined
                    ? { params: resolved.params }
                    : {}),
            });
            out.push(notice);
        }
        return out;
    }

    isValidating(rk?: RowKeyPath): boolean {
        if (rk !== undefined) {
            const map = this.#fields.get(rk);
            if (!map) return false;
            for (const st of map.values()) {
                if (st.pending) return true;
            }
            return false;
        }
        return this.hasPending();
    }

    hasPending(filter?: (rk: RowKeyPath) => boolean): boolean {
        for (const [rk, map] of this.#fields) {
            if (filter && !filter(rk)) continue;
            for (const st of map.values()) {
                if (st.pending) return true;
            }
        }
        return false;
    }

    awaitPending(
        signal?: AbortSignalLike,
        filter?: (rk: RowKeyPath) => boolean,
    ): Promise<void> {
        if (!this.hasPending(filter)) {
            return Promise.resolve();
        }
        if (signal?.aborted) {
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
            const done = (): void => {
                if (!signal?.aborted && this.hasPending(filter)) {
                    return;
                }
                this.#waiters.delete(done);
                if (signal?.removeEventListener) {
                    signal.removeEventListener("abort", done);
                }
                resolve();
            };
            this.#waiters.add(done);
            if (signal?.addEventListener) {
                signal.addEventListener("abort", done);
            }
        });
    }

    /**
     * Clears all cached results and invalidates rule memoization & in-flight
     * requests (called on `reload`, `restore`, `setContext`).
     */
    clearCache(): void {
        this.#cacheEpoch += 1;
        for (const cache of this.#caches.values()) {
            cache.clear();
        }
        const affectedDps: DataPath[] = [];
        for (const [rk, map] of this.#fields) {
            const dp = this.#host.fromRowKeyPath(rk);
            let fieldChanged = false;
            for (const st of map.values()) {
                const hadPending = st.pending || st.timer !== null;
                if (hadPending) {
                    this.#cancelRule(st, dp, "");
                    st.notices = [];
                    fieldChanged = true;
                }
                st.settledKey = null;
                st.settledExpiresAt = null;
            }
            if (fieldChanged) {
                this.#publishFieldNotices(rk);
                if (dp !== null) affectedDps.push(dp);
            }
        }
        for (const dp of affectedDps) {
            this.#host.onValidatingChanged(dp);
        }
        this.#flushWaiters();
    }

    /**
     * Marks all fields with async rules as unvalidated (called after `resume`),
     * preserving any restored async notices until the next trigger / submit.
     */
    markAllUnvalidated(): void {
        for (const map of this.#fields.values()) {
            for (const st of map.values()) {
                st.settledKey = null;
            }
        }
    }

    pruneRemovedRows(): void {
        for (const rk of Array.from(this.#fields.keys())) {
            if (this.#host.fromRowKeyPath(rk) === null) {
                const map = this.#fields.get(rk)!;
                for (const st of map.values()) {
                    this.#cancelRule(st, null, "");
                }
                this.#fields.delete(rk);
            }
        }
        this.#flushWaiters();
    }

    resetAll(): void {
        for (const map of this.#fields.values()) {
            for (const st of map.values()) {
                this.#cancelRule(st, null, "");
            }
        }
        this.#fields.clear();
        this.clearCache();
        this.#flushWaiters();
    }

    reResolveMessages(
        resolve: (
            template: Text,
            params?: Readonly<Record<string, Json>>,
        ) => string,
    ): void {
        for (const perRule of this.#fields.values()) {
            for (const state of perRule.values()) {
                if (state.notices.length > 0) {
                    state.notices = [
                        ...reResolveNoticeList(state.notices, resolve),
                    ];
                }
            }
        }
    }

    dispose(): void {
        this.resetAll();
    }
}
