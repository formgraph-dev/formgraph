import {
    createMemo,
    createSignal,
    untrack,
    type Accessor,
    type Setter,
} from "solid-js";

export interface KeyedDraft<T> {
    readonly value: Accessor<T>;
    readonly setValue: Setter<T>;
    readonly dirty: Accessor<boolean>;
    readonly setDirty: Setter<boolean>;
    readonly error: Accessor<string | null>;
    readonly setError: Setter<string | null>;
}

/**
 * Holds a locally editable draft that automatically resets ONLY when the
 * memoized primitive key changes.
 *
 * Uses a monotonic version memo derived from the primitive `key` memo and
 * version-tagged local override signals so unrelated node mutations (e.g.
 * changing a label or validation message) never reset in-progress drafts,
 * switching away and back (A -> B -> A) never resurrects stale drafts, and
 * no effect writes are needed.
 */
export function createKeyedDraft<T>(
    readKey: () => string,
    readInitial: () => T,
): KeyedDraft<T> {
    const key = createMemo(readKey);
    let lastKey: string | undefined;
    let rev = 0;
    const version = createMemo(() => {
        const nextKey = key();
        if (nextKey !== lastKey) {
            lastKey = nextKey;
            rev += 1;
        }
        return rev;
    });

    const [valueOverride, setValueOverride] = createSignal<{
        version: number;
        value: T;
    } | null>(null);
    const [dirtyOverride, setDirtyOverride] = createSignal<{
        version: number;
        dirty: boolean;
    } | null>(null);
    const [errorOverride, setErrorOverride] = createSignal<{
        version: number;
        error: string | null;
    } | null>(null);

    const value = createMemo<T>(() => {
        const v = version();
        const ov = valueOverride();
        if (ov !== null && ov.version === v) {
            return ov.value;
        }
        return untrack(readInitial);
    });

    const dirty = createMemo<boolean>(() => {
        const v = version();
        const ov = dirtyOverride();
        return ov !== null && ov.version === v ? ov.dirty : false;
    });

    const error = createMemo<string | null>(() => {
        const v = version();
        const ov = errorOverride();
        return ov !== null && ov.version === v ? ov.error : null;
    });

    const setValue: Setter<T> = ((next: T | ((prev: T) => T)) => {
        const v = untrack(version);
        const resolved =
            typeof next === "function"
                ? (next as (prev: T) => T)(untrack(value))
                : next;
        setValueOverride({ version: v, value: resolved });
        return resolved;
    }) as Setter<T>;

    const setDirty: Setter<boolean> = ((
        next: boolean | ((prev: boolean) => boolean),
    ) => {
        const v = untrack(version);
        const resolved =
            typeof next === "function" ? next(untrack(dirty)) : next;
        setDirtyOverride({ version: v, dirty: resolved });
        return resolved;
    }) as Setter<boolean>;

    const setError: Setter<string | null> = ((
        next: string | null | ((prev: string | null) => string | null),
    ) => {
        const v = untrack(version);
        const resolved =
            typeof next === "function" ? next(untrack(error)) : next;
        setErrorOverride({ version: v, error: resolved });
        return resolved;
    }) as Setter<string | null>;

    return { value, setValue, dirty, setDirty, error, setError };
}
