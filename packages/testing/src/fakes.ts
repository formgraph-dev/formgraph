import type {
    AsyncSource,
    EntitySource,
    LocaleSource,
    OptionsProvider,
    Platform,
    SchemaSource,
    SelectedResolver,
    SourceCtx,
    SubmitTarget,
    SubmitTargetInput,
    SubmitTargetResult,
    ValidationSource,
} from "@formgraph/engine/core";
import type {
    AssetAbortSignal,
    AssetFile,
    AssetStore,
    AssetUploadHandle,
    AssetUploadResult,
} from "@formgraph/engine/plugins/assets";
import type {
    Json,
    LocaleBundle,
    LocaleTag,
    Scalar,
    SelectOption,
} from "@formgraph/schema";

const ATTACH_CLOCK = Symbol("formgraph.testing.attachClock");

export function createAbortError(message = "The operation was aborted"): Error {
    const err = new Error(message);
    err.name = "AbortError";
    return err;
}

export interface FakeCallRecord<I> {
    readonly input: I;
    readonly ctx: SourceCtx;
    aborted: boolean;
    settled: boolean;
}

export interface PendingFakeCall<I, O> {
    readonly input: I;
    readonly ctx: SourceCtx;
    readonly record: FakeCallRecord<I>;
    readonly aborted: boolean;
    resolve(output: O): void;
    reject(err: unknown): void;
}

export interface FakeSource<I, O> extends AsyncSource<I, O> {
    (input: I, ctx: SourceCtx): Promise<O>;
    /** Recorded calls in invocation order, including whether each was aborted. */
    readonly calls: readonly FakeCallRecord<I>[];
    /** Held calls awaiting manual `resolve()` / `reject()` when `.pending()` is enabled. */
    readonly pendingCalls: readonly PendingFakeCall<I, O>[];
    /** Add a delay (in ms) before resolving/rejecting. Uses the attached `TestClock` when available. */
    delay(ms: number, platform?: Platform): FakeSource<I, O>;
    /** Fail all subsequent calls with `err` (pass `undefined` to clear). */
    fail(err: unknown): FakeSource<I, O>;
    /** Fail only the next call with `err`. */
    failOnce(err: unknown): FakeSource<I, O>;
    /** Hold subsequent calls in `pendingCalls` until resolved/rejected manually. Pass `false` to disable. */
    pending(hold?: boolean): FakeSource<I, O>;
    /** Resolve the oldest held call in `pendingCalls`. */
    resolveNext(output: O): void;
    /** Reject the oldest held call in `pendingCalls`. */
    rejectNext(err: unknown): void;
    /** Whether any call is currently in-flight (delayed or held). */
    hasPending(): boolean;
    /** Clear recorded calls, pending state, delay, and configured errors. */
    reset(): void;
    /** @internal */
    [ATTACH_CLOCK]?: (platform: Platform) => void;
}

/**
 * Create a controllable fake `AsyncSource` (`docs/design/11-rendering-and-adapters.md` §9).
 *
 * Honours `ctx.signal`: an aborted call rejects with `AbortError` and marks its
 * recorded call as `aborted: true`.
 */
export function fakeSource<I, O>(
    impl?: (input: I, ctx: SourceCtx) => O | Promise<O>,
): FakeSource<I, O> {
    const calls: FakeCallRecord<I>[] = [];
    const pendingQueue: PendingFakeCall<I, O>[] = [];
    const activeCancelFns = new Set<() => void>();
    let activeCount = 0;
    let delayMs = 0;
    let configuredPlatform: Platform | undefined;
    let attachedPlatform: Platform | undefined;
    let permanentError: { readonly has: true; readonly err: unknown } | null =
        null;
    const onceErrors: unknown[] = [];
    let holdPending = false;

    const getPlatform = (): Platform | undefined =>
        configuredPlatform ?? attachedPlatform;

    const fn = ((input: I, ctx: SourceCtx): Promise<O> => {
        const record: FakeCallRecord<I> = {
            input,
            ctx,
            aborted: Boolean(ctx.signal.aborted),
            settled: false,
        };
        calls.push(record);

        if (ctx.signal.aborted) {
            record.aborted = true;
            record.settled = true;
            return Promise.reject(createAbortError());
        }

        activeCount += 1;

        return new Promise<O>((resolve, reject) => {
            let done = false;
            let timerHandle: unknown = null;
            let timerPlatform: Platform | undefined;

            const cleanup = (): void => {
                activeCancelFns.delete(onResetCancel);
                ctx.signal.removeEventListener?.("abort", onAbort);
                if (timerHandle !== null) {
                    if (timerPlatform) {
                        timerPlatform.clearTimeout(timerHandle);
                    } else if (typeof globalThis.clearTimeout === "function") {
                        globalThis.clearTimeout(
                            timerHandle as ReturnType<
                                typeof globalThis.setTimeout
                            >,
                        );
                    }
                    timerHandle = null;
                }
            };

            const finishResolve = (val: O): void => {
                if (done) return;
                done = true;
                record.settled = true;
                activeCount = Math.max(0, activeCount - 1);
                cleanup();
                resolve(val);
            };

            const finishReject = (err: unknown): void => {
                if (done) return;
                done = true;
                record.settled = true;
                activeCount = Math.max(0, activeCount - 1);
                cleanup();
                reject(err);
            };

            const onAbort = (): void => {
                record.aborted = true;
                const idx = pendingQueue.findIndex((p) => p.record === record);
                if (idx !== -1) {
                    pendingQueue.splice(idx, 1);
                }
                finishReject(createAbortError());
            };

            const onResetCancel = (): void => {
                record.aborted = true;
                const idx = pendingQueue.findIndex((p) => p.record === record);
                if (idx !== -1) {
                    pendingQueue.splice(idx, 1);
                }
                finishReject(createAbortError("fakeSource reset"));
            };

            activeCancelFns.add(onResetCancel);
            ctx.signal.addEventListener?.("abort", onAbort);

            const execute = (): void => {
                if (done) return;
                if (ctx.signal.aborted) {
                    onAbort();
                    return;
                }
                if (onceErrors.length > 0) {
                    finishReject(onceErrors.shift());
                    return;
                }
                if (permanentError !== null) {
                    finishReject(permanentError.err);
                    return;
                }
                if (holdPending) {
                    const entry: PendingFakeCall<I, O> = {
                        input,
                        ctx,
                        record,
                        get aborted(): boolean {
                            return record.aborted;
                        },
                        resolve(output: O): void {
                            const idx = pendingQueue.indexOf(entry);
                            if (idx !== -1) pendingQueue.splice(idx, 1);
                            finishResolve(output);
                        },
                        reject(err: unknown): void {
                            const idx = pendingQueue.indexOf(entry);
                            if (idx !== -1) pendingQueue.splice(idx, 1);
                            finishReject(err);
                        },
                    };
                    pendingQueue.push(entry);
                    return;
                }
                try {
                    const res = impl ? impl(input, ctx) : (undefined as O);
                    Promise.resolve(res).then(
                        (val) => {
                            if (ctx.signal.aborted) {
                                onAbort();
                            } else {
                                finishResolve(val);
                            }
                        },
                        (err) => {
                            if (ctx.signal.aborted) {
                                onAbort();
                            } else {
                                finishReject(err);
                            }
                        },
                    );
                } catch (err) {
                    finishReject(err);
                }
            };

            if (delayMs > 0) {
                const plat = getPlatform();
                if (plat) {
                    timerPlatform = plat;
                    timerHandle = plat.setTimeout(execute, delayMs);
                } else if (typeof globalThis.setTimeout === "function") {
                    timerHandle = globalThis.setTimeout(execute, delayMs);
                } else {
                    execute();
                }
            } else {
                execute();
            }
        });
    }) as FakeSource<I, O>;

    Object.defineProperties(fn, {
        calls: {
            get(): readonly FakeCallRecord<I>[] {
                return calls;
            },
            enumerable: true,
        },
        pendingCalls: {
            get(): readonly PendingFakeCall<I, O>[] {
                return pendingQueue;
            },
            enumerable: true,
        },
    });

    fn.delay = (ms: number, platform?: Platform): FakeSource<I, O> => {
        delayMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
        if (platform !== undefined) {
            configuredPlatform = platform;
        }
        return fn;
    };

    fn.fail = (err: unknown): FakeSource<I, O> => {
        permanentError = err === undefined ? null : { has: true, err };
        return fn;
    };

    fn.failOnce = (err: unknown): FakeSource<I, O> => {
        onceErrors.push(err);
        return fn;
    };

    fn.pending = (hold = true): FakeSource<I, O> => {
        holdPending = hold;
        return fn;
    };

    fn.resolveNext = (output: O): void => {
        const next = pendingQueue.shift();
        if (!next) {
            throw new Error(
                "fakeSource.resolveNext() called with no pending calls.",
            );
        }
        next.resolve(output);
    };

    fn.rejectNext = (err: unknown): void => {
        const next = pendingQueue.shift();
        if (!next) {
            throw new Error(
                "fakeSource.rejectNext() called with no pending calls.",
            );
        }
        next.reject(err);
    };

    fn.hasPending = (): boolean => activeCount > 0 || pendingQueue.length > 0;

    fn.reset = (): void => {
        for (const cancel of Array.from(activeCancelFns)) {
            cancel();
        }
        calls.length = 0;
        pendingQueue.length = 0;
        activeCount = 0;
        delayMs = 0;
        permanentError = null;
        onceErrors.length = 0;
        holdPending = false;
    };

    fn[ATTACH_CLOCK] = (platform: Platform): void => {
        attachedPlatform = platform;
    };

    return fn;
}

/** @internal Attach a `Platform` (e.g. `TestClock`) to a fake if it is a `FakeSource`. */
export function attachClockToFake(
    candidate: unknown,
    platform: Platform,
): boolean {
    if (
        typeof candidate === "function" &&
        typeof (candidate as unknown as { [ATTACH_CLOCK]?: unknown })[
            ATTACH_CLOCK
        ] === "function"
    ) {
        (candidate as unknown as { [ATTACH_CLOCK]: (p: Platform) => void })[
            ATTACH_CLOCK
        ](platform);
        return true;
    }
    return false;
}

/** @internal Check whether a registered function is a `FakeSource` with pending calls. */
export function isFakeSourceWithPending(candidate: unknown): boolean {
    return (
        typeof candidate === "function" &&
        typeof (candidate as unknown as { hasPending?: unknown }).hasPending ===
            "function" &&
        (candidate as unknown as { hasPending: () => boolean }).hasPending()
    );
}

/** @internal */
export function isFakeSourceHeldPending(candidate: unknown): boolean {
    if (typeof candidate !== "function") return false;
    const held = (candidate as unknown as { pendingCalls?: unknown })
        .pendingCalls;
    return Array.isArray(held) && held.length > 0;
}

// ─── Typed Aliases (11 §9) ────────────────────────────────────────────────────

export function fakeOptionsProvider<I = Json, O = unknown>(
    impl?: (input: I, ctx: SourceCtx) => O | Promise<O>,
): FakeSource<I, O> & OptionsProvider {
    return fakeSource<I, O>(impl) as FakeSource<I, O> & OptionsProvider;
}

export function fakeEntitySource<
    P extends Record<string, Json> = Record<string, Json>,
    O = unknown,
>(
    impl?: (params: P, ctx: SourceCtx) => O | Promise<O>,
): FakeSource<P, O> & EntitySource {
    return fakeSource<P, O>(impl) as FakeSource<P, O> & EntitySource;
}

export function fakeSchemaSource<I = Json, O = unknown>(
    impl?: (input: I, ctx: SourceCtx) => O | Promise<O>,
): FakeSource<I, O> & SchemaSource {
    return fakeSource<I, O>(impl) as FakeSource<I, O> & SchemaSource;
}

export function fakeValidationSource<
    I = { readonly value: Json; readonly included: Record<string, Json> },
    O = unknown,
>(
    impl?: (input: I, ctx: SourceCtx) => O | Promise<O>,
): FakeSource<I, O> & ValidationSource {
    return fakeSource<I, O>(impl) as FakeSource<I, O> & ValidationSource;
}

export function fakeLocaleSource(
    impl?: (
        input: { readonly locale: LocaleTag },
        ctx: SourceCtx,
    ) => LocaleBundle | Promise<LocaleBundle>,
): FakeSource<{ readonly locale: LocaleTag }, LocaleBundle> & LocaleSource {
    return fakeSource<{ readonly locale: LocaleTag }, LocaleBundle>(
        impl,
    ) as unknown as FakeSource<{ readonly locale: LocaleTag }, LocaleBundle> &
        LocaleSource;
}

export function fakeSelectedResolver(
    impl?: (
        input: {
            readonly values: readonly Scalar[];
            readonly deps: Record<string, Json>;
        },
        ctx: SourceCtx,
    ) => readonly SelectOption[] | Promise<readonly SelectOption[]>,
): FakeSource<
    {
        readonly values: readonly Scalar[];
        readonly deps: Record<string, Json>;
    },
    readonly SelectOption[]
> &
    SelectedResolver {
    return fakeSource(impl);
}

export function fakeSubmitTarget(
    impl?: (
        input: SubmitTargetInput,
        ctx: SourceCtx,
    ) => SubmitTargetResult | void | Promise<SubmitTargetResult | void>,
): FakeSource<SubmitTargetInput, SubmitTargetResult | void> & SubmitTarget {
    return fakeSource<SubmitTargetInput, SubmitTargetResult | void>(
        impl ?? (() => ({ ok: true })),
    ) as FakeSource<SubmitTargetInput, SubmitTargetResult | void> &
        SubmitTarget;
}

// ─── Fake Asset Store (11 §9) ─────────────────────────────────────────────────

export interface FakeAssetUploadRecord {
    readonly id: string;
    readonly file: AssetFile;
    progress: number;
    status: "uploading" | "resolved" | "failed" | "aborted";
    aborted: boolean;
    result?: AssetUploadResult;
    error?: unknown;
}

export interface FakeAssetStore extends AssetStore {
    /** Recorded uploads keyed by their assigned id (`"upload-1"`, `"upload-2"`, ...). */
    readonly uploads: readonly FakeAssetUploadRecord[];
    /** Refs passed to `remove(ref)`. */
    readonly removed: readonly string[];
    /** Report upload progress (`0..1`) for a held upload. */
    progress(id: string, ratio: number): void;
    /** Resolve a held upload with an `AssetUploadResult`. */
    resolve(id: string, result: AssetUploadResult): void;
    /** Fail a held upload with an error. */
    fail(id: string, err: unknown): void;
    /** Whether any upload is still in `"uploading"` status. */
    hasPending(): boolean;
    /** Clear all recorded uploads and removed refs. */
    reset(): void;
}

interface InternalAssetUpload {
    readonly record: FakeAssetUploadRecord;
    readonly onProgress: (ratio: number) => void;
    readonly resolve: (result: AssetUploadResult) => void;
    readonly reject: (err: unknown) => void;
    readonly abort: () => void;
}

/**
 * Create a controllable fake `AssetStore` (`docs/design/11-rendering-and-adapters.md` §9).
 *
 * Holds each upload until the test drives it via `store.progress(id, 0.5)`,
 * `store.resolve(id, { ref: 'r1' })`, or `store.fail(id, err)`.
 */
export function fakeAssetStore(): FakeAssetStore {
    let nextId = 1;
    const uploads: FakeAssetUploadRecord[] = [];
    const removed: string[] = [];
    const active = new Map<string, InternalAssetUpload>();

    const lookup = (id: string): InternalAssetUpload => {
        const entry = active.get(id);
        if (!entry) {
            throw new Error(
                `fakeAssetStore: no active upload with id '${id}'.`,
            );
        }
        return entry;
    };

    return {
        get uploads(): readonly FakeAssetUploadRecord[] {
            return uploads;
        },
        get removed(): readonly string[] {
            return removed;
        },
        upload(
            file: AssetFile,
            opts: {
                readonly signal: AssetAbortSignal;
                readonly onProgress: (progress: number) => void;
            },
        ): AssetUploadHandle {
            const id = `upload-${String(nextId++)}`;
            const record: FakeAssetUploadRecord = {
                id,
                file,
                progress: 0,
                status: "uploading",
                aborted: Boolean(opts.signal.aborted),
            };
            uploads.push(record);

            let settled = false;
            let rejectFn!: (err: unknown) => void;
            let entryRef:
                | {
                      readonly record: FakeAssetUploadRecord;
                      readonly onProgress: (p: number) => void;
                      readonly resolve: (res: AssetUploadResult) => void;
                      readonly reject: (err: unknown) => void;
                      readonly abort: () => void;
                  }
                | undefined;

            const detachIfCurrent = (): void => {
                if (entryRef !== undefined && active.get(id) === entryRef) {
                    active.delete(id);
                }
            };

            const onAbort = (): void => {
                if (settled) return;
                settled = true;
                record.aborted = true;
                record.status = "aborted";
                detachIfCurrent();
                opts.signal.removeEventListener?.("abort", onAbort);
                rejectFn(createAbortError("Upload aborted"));
            };

            const promise = new Promise<AssetUploadResult>(
                (resolve, reject) => {
                    rejectFn = reject;
                    if (opts.signal.aborted) {
                        onAbort();
                        return;
                    }
                    opts.signal.addEventListener?.("abort", onAbort);
                    entryRef = {
                        record,
                        onProgress: opts.onProgress,
                        abort: onAbort,
                        resolve: (res) => {
                            if (settled) return;
                            settled = true;
                            record.status = "resolved";
                            record.result = res;
                            record.progress = 1;
                            detachIfCurrent();
                            opts.signal.removeEventListener?.("abort", onAbort);
                            resolve(res);
                        },
                        reject: (err) => {
                            if (settled) return;
                            settled = true;
                            record.status = "failed";
                            record.error = err;
                            detachIfCurrent();
                            opts.signal.removeEventListener?.("abort", onAbort);
                            reject(err);
                        },
                    };
                    active.set(id, entryRef);
                },
            );

            return {
                promise,
                abort: onAbort,
            };
        },
        remove(ref: string): void {
            removed.push(ref);
        },
        progress(id: string, ratio: number): void {
            const entry = lookup(id);
            entry.record.progress = ratio;
            entry.onProgress(ratio);
        },
        resolve(id: string, result: AssetUploadResult): void {
            lookup(id).resolve(result);
        },
        fail(id: string, err: unknown): void {
            lookup(id).reject(err);
        },
        hasPending(): boolean {
            return active.size > 0;
        },
        reset(): void {
            for (const entry of Array.from(active.values())) {
                entry.abort();
            }
            active.clear();
            uploads.length = 0;
            removed.length = 0;
            nextId = 1;
        },
    };
}
