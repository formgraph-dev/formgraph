/**
 * Shallow equality helper for selectors returning plain objects or arrays.
 */
export function shallowEqual<T>(a: T, b: T): boolean {
    if (Object.is(a, b)) return true;
    if (
        typeof a !== "object" ||
        a === null ||
        typeof b !== "object" ||
        b === null
    ) {
        return false;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
            return false;
        }
        for (let i = 0; i < a.length; i++) {
            if (!Object.is(a[i], b[i])) return false;
        }
        return true;
    }
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
        if (
            !Object.prototype.hasOwnProperty.call(b, key) ||
            !Object.is(
                (a as Record<string, unknown>)[key],
                (b as Record<string, unknown>)[key],
            )
        ) {
            return false;
        }
    }
    return true;
}

interface SharedSubEntry {
    readonly listeners: Set<() => void>;
    unsub: (() => void) | null;
}

const sharedSubs = new WeakMap<object, SharedSubEntry>();

/**
 * Multiplexes many framework subscribers onto a single underlying `source.subscribe()`
 * registration per `source` instance (automatically unsubscribing when the last
 * listener detaches).
 */
export function subscribeShared(
    source: { subscribe(listener: () => void): () => void },
    listener: () => void,
): () => void {
    let entry = sharedSubs.get(source);
    if (!entry) {
        entry = { listeners: new Set(), unsub: null };
        sharedSubs.set(source, entry);
    }
    entry.listeners.add(listener);
    if (entry.unsub === null) {
        const currentEntry = entry;
        currentEntry.unsub = source.subscribe(() => {
            for (const fn of Array.from(currentEntry.listeners)) {
                fn();
            }
        });
    }
    let active = true;
    return () => {
        if (!active) return;
        active = false;
        entry.listeners.delete(listener);
        if (entry.listeners.size === 0 && entry.unsub !== null) {
            const unsub = entry.unsub;
            entry.unsub = null;
            unsub();
        }
    };
}
