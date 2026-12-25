import { createDiagnostic, type Diagnostic } from "@formgraph/contract";

/**
 * Minimal reactive read contract implemented by all Formgraph selectors and
 * handles (docs/design/03-state-model.md §2.2, 11-rendering-and-adapters.md).
 */
export interface Readable<T> {
    get(): T;
    subscribe(fn: () => void): () => void;
}

export type ReadObserver = (readable: Readable<unknown>) => void;

export type WarningHandler = (diagnostic: Diagnostic) => void;

const observerStack: Array<ReadObserver | null> = [];

/**
 * Notify the active synchronous read observer (if any) that `readable` was read.
 */
export function trackRead(readable: Readable<unknown>): void {
    const top = observerStack[observerStack.length - 1];
    if (top) {
        untracked(() => top(readable));
    }
}

function isThenable(value: unknown): boolean {
    if (
        value === null ||
        (typeof value !== "object" && typeof value !== "function")
    ) {
        return false;
    }
    return typeof (value as { then?: unknown }).then === "function";
}

/**
 * Runs `fn` synchronously and invokes `onRead` for every `Readable.get()`
 * called within its synchronous dynamic extent.
 * Emits `W_ASYNC_TRACKED` if `fn` returns a thenable (03 §2.6).
 */
export function observeReads<T>(
    fn: () => T,
    onRead: ReadObserver,
    onWarning?: WarningHandler,
): T {
    observerStack.push(onRead);
    let result: T;
    try {
        result = fn();
    } finally {
        observerStack.pop();
    }
    if (isThenable(result)) {
        const diag = createDiagnostic(
            "W_ASYNC_TRACKED",
            "call",
            "observeReads callback returned a Promise/thenable; reads after an await boundary are not tracked.",
        );
        if (onWarning) {
            onWarning(diag);
        }
    }
    return result;
}

/**
 * Runs `fn` without reporting any `Readable.get()` calls to enclosing
 * `observeReads` observers.
 */
export function untracked<T>(fn: () => T): T {
    observerStack.push(null);
    try {
        return fn();
    } finally {
        observerStack.pop();
    }
}

/**
 * Creates a lazily memoized `Readable<T>` backed by a versioned source.
 * Subscribers are notified only when the selected value changes under `equals`.
 */
export function createMemoReadable<T>(
    compute: () => T,
    subscribeSource: (fn: () => void) => () => void,
    getVersion: () => number,
    equals: (a: T, b: T) => boolean = Object.is,
    computeCommitted?: () => T,
): Readable<T> {
    let hasCached = false;
    let cachedVersion = -1;
    let cachedValue!: T;

    let hasNotified = false;
    let lastNotifiedValue!: T;

    const listeners = new Set<() => void>();
    let unsubscribeSource: (() => void) | null = null;

    const readCached = (): T => {
        const version = getVersion();
        // Negative version signals an uncommitted transaction: never cache or read stale cache.
        if (version < 0) {
            return compute();
        }
        if (!hasCached || cachedVersion !== version) {
            cachedValue = compute();
            cachedVersion = version;
            hasCached = true;
        }
        return cachedValue;
    };

    const handleSourceChange = (): void => {
        const next = readCached();
        const changed = !hasNotified || !equals(lastNotifiedValue, next);
        lastNotifiedValue = next;
        hasNotified = true;
        if (changed) {
            // Snapshot listeners so unsubscribe during notification is safe.
            for (const entry of Array.from(listeners)) {
                if (listeners.has(entry)) {
                    entry();
                }
            }
        }
    };

    const readable: Readable<T> = {
        get(): T {
            trackRead(readable);
            return readCached();
        },
        subscribe(fn: () => void): () => void {
            if (listeners.size === 0) {
                // Prime baseline from committed state so rolled-back writes never
                // suppress notifications and equal committed writes do not spuriously fire.
                if (getVersion() >= 0) {
                    lastNotifiedValue = readCached();
                    hasNotified = true;
                } else if (computeCommitted) {
                    lastNotifiedValue = computeCommitted();
                    hasNotified = true;
                }
                unsubscribeSource = subscribeSource(handleSourceChange);
            }
            const entry = (): void => {
                fn();
            };
            listeners.add(entry);
            let active = true;
            return () => {
                if (!active) {
                    return;
                }
                active = false;
                listeners.delete(entry);
                if (listeners.size === 0 && unsubscribeSource) {
                    const unsub = unsubscribeSource;
                    unsubscribeSource = null;
                    hasNotified = false;
                    unsub();
                }
            };
        },
    };

    return readable;
}
