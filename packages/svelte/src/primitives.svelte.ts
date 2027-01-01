import {
    resolveRelativeDataPath,
    resolveStateSelector,
    shallowEqual,
    subscribeShared,
    type NestedKeyOf,
    type SelectorPath,
    type SelectorPathValue,
    type StateSelector,
    type StepInfo,
    type WizardController,
    type WizardNextResult,
} from "@formgraph/binding-core";
import {
    observeReads,
    type ArrayController,
    type ArrayMutationOptions,
    type ArrayState,
    type ContentController,
    type ContentState,
    type DynamicGroupController,
    type DynamicGroupState,
    type FieldController,
    type FieldIds,
    type FieldState,
    type FormEngine,
    type FormState,
    type Readable,
    type ScopeController,
    type ScopeState,
} from "@formgraph/engine/core";
import type { DataPath, Json, RowKey } from "@formgraph/schema";
import { untrack } from "svelte";
import { createSubscriber } from "svelte/reactivity";

import { useFormEngineGetter, useFormScope } from "./context.js";

export { shallowEqual, type SelectorPath, type SelectorPathValue };

export type MaybeGetter<T> = T | (() => T);

/**
 * A reactive value compatible with both Svelte 5 runes (`.current`) and
 * Svelte 4/5 `$store` subscriptions (`subscribe(run)` invokes immediately).
 */
export interface SvelteReadable<T> {
    readonly current: T;
    subscribe(run: (value: T) => void): () => void;
}

function resolveMaybeGetter<T>(value: MaybeGetter<T>): T {
    return typeof value === "function" ? (value as () => T)() : value;
}

function isRelativePath(path: string): boolean {
    return (
        path.startsWith("./") ||
        path.startsWith("../") ||
        path === "." ||
        path === ".."
    );
}

const subscriberCache = new WeakMap<Readable<unknown>, () => void>();

/**
 * Bridges a core `Readable<T>` into Svelte 5 reactivity via `createSubscriber`.
 *
 * On the server (`svelte/server` `render`), `createSubscriber` is a no-op so
 * `readable.get()` is read once without subscribing.
 */
function trackReadable<T>(readable: Readable<T>): T {
    let subscribe = subscriberCache.get(readable);
    if (!subscribe) {
        subscribe = createSubscriber((update) =>
            subscribeShared(readable, () => {
                update();
            }),
        );
        subscriberCache.set(readable, subscribe);
    }
    subscribe();
    return readable.get();
}

/**
 * Wraps any `Readable<T>` as a Svelte `$store`-compatible `SvelteReadable<T>`.
 */
export function toStore<T>(readable: Readable<T>): SvelteReadable<T> {
    return {
        get current(): T {
            return trackReadable(readable);
        },
        subscribe(run: (value: T) => void): () => void {
            let last = readable.get();
            const unsub = subscribeShared(readable, () => {
                const next = readable.get();
                if (!Object.is(last, next)) {
                    last = next;
                    run(next);
                }
            });
            run(last);
            return unsub;
        },
    };
}

function subscribeDerived<S, T>(
    readTarget: () => Readable<S>,
    readValue: (target: Readable<S>) => T,
    eqGetter: () => (a: T, b: T) => boolean,
    run: (val: T) => void,
): () => void {
    let currentTarget = untrack(readTarget);
    let last = untrack(() => readValue(currentTarget));

    const emit = (): void => {
        const next = untrack(() => readValue(currentTarget));
        if (!untrack(eqGetter)(last, next)) {
            last = next;
            run(next);
        }
    };

    let unsubTarget = subscribeShared(currentTarget, emit);
    const stopRoot = $effect.root(() => {
        $effect(() => {
            const nextTarget = readTarget();
            // Track selector / equality / value dependencies when reactive getters change.
            const nextValue = readValue(nextTarget);
            const eq = eqGetter();
            if (nextTarget !== currentTarget) {
                unsubTarget();
                currentTarget = nextTarget;
                unsubTarget = subscribeShared(currentTarget, emit);
            }
            if (!eq(last, nextValue)) {
                last = nextValue;
                run(nextValue);
            }
        });
    });

    run(last);

    return () => {
        stopRoot();
        unsubTarget();
    };
}

/**
 * Subscribes a Svelte 5 component or reactive root to any `Readable<T>` handle.
 *
 * Read `.current` inside templates, `$derived`, or `$effect` for fine-grained
 * Svelte 5 tracking, or use `$store` syntax via `.subscribe(...)`.
 */
export function useReadable<T>(
    readable: MaybeGetter<Readable<T>>,
): SvelteReadable<T> {
    const value = $derived.by(() =>
        trackReadable(resolveMaybeGetter(readable)),
    );
    return {
        get current(): T {
            return value;
        },
        subscribe(run: (val: T) => void): () => void {
            return subscribeDerived(
                () => resolveMaybeGetter(readable),
                (target) => target.get(),
                () => Object.is,
                run,
            );
        },
    };
}

/**
 * Selector-aware external store subscription for Svelte 5.
 *
 * Recomputes selection when the underlying snapshot changes OR when the
 * selector / equality function changes, and preserves the previous reference
 * whenever `eq(prev, next)` holds.
 */
function useExternalStoreWithSelector<S, T>(
    readableGetter: () => Readable<S>,
    selectorGetter: () => (snapshot: S) => T,
    eqGetter: () => (a: T, b: T) => boolean,
): SvelteReadable<T> {
    let hasPrev = false;
    let prevValue: T;

    const memo = $derived.by<T>(() => {
        const snapshot = trackReadable(readableGetter());
        const next = selectorGetter()(snapshot);
        const eq = eqGetter();
        if (hasPrev && eq(prevValue, next)) {
            return prevValue;
        }
        hasPrev = true;
        prevValue = next;
        return next;
    });

    return {
        get current(): T {
            return memo;
        },
        subscribe(run: (val: T) => void): () => void {
            return subscribeDerived(
                readableGetter,
                (target) => selectorGetter()(target.get()),
                eqGetter,
                run,
            );
        },
    };
}

function resolveFieldController<V>(
    target: string | FieldController<V>,
    engine: FormEngine,
    scope: ScopeController | null,
): FieldController<V> {
    if (typeof target !== "string") return target;
    if (scope && isRelativePath(target)) {
        return engine.field(
            resolveRelativeDataPath(scope.path, target),
        ) as unknown as FieldController<V>;
    }
    return engine.field(target) as unknown as FieldController<V>;
}

function resolveArrayController(
    target: string | ArrayController,
    engine: FormEngine,
    scope: ScopeController | null,
): ArrayController {
    if (typeof target !== "string") return target;
    if (scope && isRelativePath(target)) {
        return engine.array(resolveRelativeDataPath(scope.path, target));
    }
    return engine.array(target);
}

// ─── useFormField ────────────────────────────────────────────────────────────────

export interface UseFormFieldResult<V = Json, T = FieldState<V>> {
    readonly state: SvelteReadable<T>;
    readonly setValue: (value: V) => void;
    readonly onChange: (value: V) => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
    readonly ids: () => FieldIds;
    readonly controller: () => FieldController<V>;
    readonly registerElement: (el: unknown) => () => void;
}

export function useFormField<V = Json>(
    target: MaybeGetter<string | FieldController<V>>,
): UseFormFieldResult<V, FieldState<V>>;
export function useFormField<
    V = Json,
    K extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: MaybeGetter<string | FieldController<V>>,
    key: K,
    eq?: (a: FieldState<V>[K], b: FieldState<V>[K]) => boolean,
): UseFormFieldResult<V, FieldState<V>[K]>;
export function useFormField<
    V = Json,
    const K1 extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: MaybeGetter<string | FieldController<V>>,
    path: readonly [K1],
    eq?: (a: FieldState<V>[K1], b: FieldState<V>[K1]) => boolean,
): UseFormFieldResult<V, FieldState<V>[K1]>;
export function useFormField<
    V,
    const K1 extends keyof FieldState<V>,
    const K2 extends NestedKeyOf<FieldState<V>[K1]>,
>(
    target: MaybeGetter<string | FieldController<V>>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<FieldState<V>, [K1, K2]>,
        b: SelectorPathValue<FieldState<V>, [K1, K2]>,
    ) => boolean,
): UseFormFieldResult<V, SelectorPathValue<FieldState<V>, [K1, K2]>>;
export function useFormField<
    V,
    const K1 extends keyof FieldState<V>,
    const K2 extends NestedKeyOf<FieldState<V>[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<FieldState<V>, [K1, K2]>>,
>(
    target: MaybeGetter<string | FieldController<V>>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<FieldState<V>, [K1, K2, K3]>,
        b: SelectorPathValue<FieldState<V>, [K1, K2, K3]>,
    ) => boolean,
): UseFormFieldResult<V, SelectorPathValue<FieldState<V>, [K1, K2, K3]>>;
export function useFormField<
    V,
    const K1 extends keyof FieldState<V>,
    const K2 extends NestedKeyOf<FieldState<V>[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<FieldState<V>, [K1, K2]>>,
    const K4 extends NestedKeyOf<
        SelectorPathValue<FieldState<V>, [K1, K2, K3]>
    >,
>(
    target: MaybeGetter<string | FieldController<V>>,
    path: readonly [K1, K2, K3, K4],
    eq?: (
        a: SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>,
        b: SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>,
    ) => boolean,
): UseFormFieldResult<V, SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>>;
export function useFormField<V = Json, T = FieldState<V>>(
    target: MaybeGetter<string | FieldController<V>>,
    select: (state: FieldState<V>) => T,
    eq?: (a: T, b: T) => boolean,
): UseFormFieldResult<V, T>;
export function useFormField<V = Json, T = FieldState<V>>(
    target: MaybeGetter<string | FieldController<V>>,
    selectOrKey?: StateSelector<FieldState<V>, T>,
    eq?: (a: T, b: T) => boolean,
): UseFormFieldResult<V, T> {
    const getEngine = useFormEngineGetter();
    const getScope = useFormScope();

    const controller = $derived.by<FieldController<V>>(() =>
        resolveFieldController<V>(
            resolveMaybeGetter(target),
            getEngine(),
            getScope(),
        ),
    );

    const selector = resolveStateSelector<FieldState<V>, T>(selectOrKey);

    const state = useExternalStoreWithSelector<FieldState<V>, T>(
        () => controller,
        () => selector,
        () => eq ?? Object.is,
    );

    const registerEl = useRegisterElement(() => controller);

    return {
        state,
        setValue: (value: V) => {
            controller.set(value);
        },
        onChange: (value: V) => {
            controller.handlers.onChange(value);
        },
        onFocus: () => {
            controller.handlers.onFocus();
        },
        onBlur: () => {
            controller.handlers.onBlur();
        },
        ids: () => controller.ids,
        controller: () => controller,
        registerElement: registerEl,
    };
}

// ─── useFormState ─────────────────────────────────────────────────────────────────

export function useFormState(): SvelteReadable<FormState>;
export function useFormState<K extends keyof FormState>(
    key: K,
    eq?: (a: FormState[K], b: FormState[K]) => boolean,
): SvelteReadable<FormState[K]>;
export function useFormState<const K1 extends keyof FormState>(
    path: readonly [K1],
    eq?: (a: FormState[K1], b: FormState[K1]) => boolean,
): SvelteReadable<FormState[K1]>;
export function useFormState<
    const K1 extends keyof FormState,
    const K2 extends NestedKeyOf<FormState[K1]>,
>(
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<FormState, [K1, K2]>,
        b: SelectorPathValue<FormState, [K1, K2]>,
    ) => boolean,
): SvelteReadable<SelectorPathValue<FormState, [K1, K2]>>;
export function useFormState<
    const K1 extends keyof FormState,
    const K2 extends NestedKeyOf<FormState[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<FormState, [K1, K2]>>,
>(
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<FormState, [K1, K2, K3]>,
        b: SelectorPathValue<FormState, [K1, K2, K3]>,
    ) => boolean,
): SvelteReadable<SelectorPathValue<FormState, [K1, K2, K3]>>;
export function useFormState<
    const K1 extends keyof FormState,
    const K2 extends NestedKeyOf<FormState[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<FormState, [K1, K2]>>,
    const K4 extends NestedKeyOf<SelectorPathValue<FormState, [K1, K2, K3]>>,
>(
    path: readonly [K1, K2, K3, K4],
    eq?: (
        a: SelectorPathValue<FormState, [K1, K2, K3, K4]>,
        b: SelectorPathValue<FormState, [K1, K2, K3, K4]>,
    ) => boolean,
): SvelteReadable<SelectorPathValue<FormState, [K1, K2, K3, K4]>>;
export function useFormState<T>(
    select: (state: FormState) => T,
    eq?: (a: T, b: T) => boolean,
): SvelteReadable<T>;
export function useFormState<T = FormState>(
    selectOrKey?: StateSelector<FormState, T>,
    eq?: (a: T, b: T) => boolean,
): SvelteReadable<T> {
    const getEngine = useFormEngineGetter();
    const formReadable = $derived.by<Readable<FormState>>(() => {
        const engine = getEngine();
        return {
            get: () => engine.getFormState(),
            subscribe: (listener: () => void) => engine.subscribeForm(listener),
        };
    });
    const selector = resolveStateSelector<FormState, T>(selectOrKey);
    return useExternalStoreWithSelector<FormState, T>(
        () => formReadable,
        () => selector,
        () => eq ?? Object.is,
    );
}

// ─── useFormScopeController ──────────────────────────────────────────────────────

export function useFormScopeController(
    target?: MaybeGetter<string | ScopeController>,
): {
    readonly state: SvelteReadable<ScopeState>;
    readonly controller: () => ScopeController;
};
export function useFormScopeController<K extends keyof ScopeState>(
    target: MaybeGetter<string | ScopeController> | undefined,
    key: K,
    eq?: (a: ScopeState[K], b: ScopeState[K]) => boolean,
): {
    readonly state: SvelteReadable<ScopeState[K]>;
    readonly controller: () => ScopeController;
};
export function useFormScopeController<const K1 extends keyof ScopeState>(
    target: MaybeGetter<string | ScopeController> | undefined,
    path: readonly [K1],
    eq?: (a: ScopeState[K1], b: ScopeState[K1]) => boolean,
): {
    readonly state: SvelteReadable<ScopeState[K1]>;
    readonly controller: () => ScopeController;
};
export function useFormScopeController<
    const K1 extends keyof ScopeState,
    const K2 extends NestedKeyOf<ScopeState[K1]>,
>(
    target: MaybeGetter<string | ScopeController> | undefined,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ScopeState, [K1, K2]>,
        b: SelectorPathValue<ScopeState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: SvelteReadable<SelectorPathValue<ScopeState, [K1, K2]>>;
    readonly controller: () => ScopeController;
};
export function useFormScopeController<
    const K1 extends keyof ScopeState,
    const K2 extends NestedKeyOf<ScopeState[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<ScopeState, [K1, K2]>>,
>(
    target: MaybeGetter<string | ScopeController> | undefined,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<ScopeState, [K1, K2, K3]>,
        b: SelectorPathValue<ScopeState, [K1, K2, K3]>,
    ) => boolean,
): {
    readonly state: SvelteReadable<SelectorPathValue<ScopeState, [K1, K2, K3]>>;
    readonly controller: () => ScopeController;
};
export function useFormScopeController<T>(
    target: MaybeGetter<string | ScopeController> | undefined,
    select: (state: ScopeState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ScopeController;
};
export function useFormScopeController<T = ScopeState>(
    target?: MaybeGetter<string | ScopeController>,
    select?: StateSelector<ScopeState, T>,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ScopeController;
} {
    const getEngine = useFormEngineGetter();
    const getParentScope = useFormScope();

    const controller = $derived.by<ScopeController>(() => {
        const engine = getEngine();
        if (target === undefined) {
            const parent = getParentScope();
            if (parent) return parent;
            return engine.scope("");
        }
        const raw = resolveMaybeGetter(target);
        if (typeof raw !== "string") return raw;
        const parent = getParentScope();
        if (parent && isRelativePath(raw)) {
            return engine.scope(resolveRelativeDataPath(parent.path, raw));
        }
        return engine.scope(raw);
    });

    const selector = resolveStateSelector<ScopeState, T>(select);
    const state = useExternalStoreWithSelector<ScopeState, T>(
        () => controller,
        () => selector,
        () => eq ?? Object.is,
    );

    return { state, controller: () => controller };
}

// ─── useFormArray ────────────────────────────────────────────────────────────────

export interface UseFormArrayResult<T = ArrayState> {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ArrayController;
    readonly keyAt: (index: number) => RowKey | undefined;
    readonly indexOf: (key: RowKey) => number;
    readonly set: (
        target: number | RowKey,
        value: Json,
        opts?: ArrayMutationOptions,
    ) => void;
    readonly append: (value?: Json, opts?: ArrayMutationOptions) => void;
    readonly insert: (
        index: number,
        value?: Json,
        opts?: ArrayMutationOptions,
    ) => void;
    readonly remove: (index: number, opts?: ArrayMutationOptions) => void;
    readonly move: (
        from: number,
        to: number,
        opts?: ArrayMutationOptions,
    ) => void;
    readonly swap: (a: number, b: number, opts?: ArrayMutationOptions) => void;
    readonly row: (index: number) => ScopeController;
    readonly registerElement: (el: unknown) => () => void;
}

export function useFormArray(
    target: MaybeGetter<string | ArrayController>,
): UseFormArrayResult<ArrayState>;
export function useFormArray<K extends keyof ArrayState>(
    target: MaybeGetter<string | ArrayController>,
    key: K,
    eq?: (a: ArrayState[K], b: ArrayState[K]) => boolean,
): UseFormArrayResult<ArrayState[K]>;
export function useFormArray<const K1 extends keyof ArrayState>(
    target: MaybeGetter<string | ArrayController>,
    path: readonly [K1],
    eq?: (a: ArrayState[K1], b: ArrayState[K1]) => boolean,
): UseFormArrayResult<ArrayState[K1]>;
export function useFormArray<
    const K1 extends keyof ArrayState,
    const K2 extends NestedKeyOf<ArrayState[K1]>,
>(
    target: MaybeGetter<string | ArrayController>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ArrayState, [K1, K2]>,
        b: SelectorPathValue<ArrayState, [K1, K2]>,
    ) => boolean,
): UseFormArrayResult<SelectorPathValue<ArrayState, [K1, K2]>>;
export function useFormArray<
    const K1 extends keyof ArrayState,
    const K2 extends NestedKeyOf<ArrayState[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<ArrayState, [K1, K2]>>,
>(
    target: MaybeGetter<string | ArrayController>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<ArrayState, [K1, K2, K3]>,
        b: SelectorPathValue<ArrayState, [K1, K2, K3]>,
    ) => boolean,
): UseFormArrayResult<SelectorPathValue<ArrayState, [K1, K2, K3]>>;
export function useFormArray<T>(
    target: MaybeGetter<string | ArrayController>,
    select: (state: ArrayState) => T,
    eq?: (a: T, b: T) => boolean,
): UseFormArrayResult<T>;
export function useFormArray<T = ArrayState>(
    target: MaybeGetter<string | ArrayController>,
    select?: StateSelector<ArrayState, T>,
    eq?: (a: T, b: T) => boolean,
): UseFormArrayResult<T> {
    const getEngine = useFormEngineGetter();
    const getScope = useFormScope();

    const controller = $derived.by<ArrayController>(() =>
        resolveArrayController(
            resolveMaybeGetter(target),
            getEngine(),
            getScope(),
        ),
    );

    const selector = resolveStateSelector<ArrayState, T>(select);
    const state = useExternalStoreWithSelector<ArrayState, T>(
        () => controller,
        () => selector,
        () => eq ?? Object.is,
    );

    const registerEl = useRegisterElement(() => controller);

    return {
        state,
        controller: () => controller,
        keyAt: (index: number) => controller.keyAt(index),
        indexOf: (key: RowKey) => controller.indexOf(key),
        set: (
            target: number | RowKey,
            value: Json,
            opts?: ArrayMutationOptions,
        ) => {
            controller.set(target, value, opts);
        },
        append: (value?: Json, opts?: ArrayMutationOptions) => {
            controller.append(value, opts);
        },
        insert: (index: number, value?: Json, opts?: ArrayMutationOptions) => {
            controller.insert(index, value, opts);
        },
        remove: (index: number, opts?: ArrayMutationOptions) => {
            controller.remove(index, opts);
        },
        move: (from: number, to: number, opts?: ArrayMutationOptions) => {
            controller.move(from, to, opts);
        },
        swap: (a: number, b: number, opts?: ArrayMutationOptions) => {
            controller.swap(a, b, opts);
        },
        row: (index: number) => controller.row(index),
        registerElement: registerEl,
    };
}

// ─── useFormDynamicGroup ─────────────────────────────────────────────────────────

export function useFormDynamicGroup(
    target: MaybeGetter<string | DynamicGroupController>,
): {
    readonly state: SvelteReadable<DynamicGroupState>;
    readonly controller: () => DynamicGroupController;
};
export function useFormDynamicGroup<K extends keyof DynamicGroupState>(
    target: MaybeGetter<string | DynamicGroupController>,
    key: K,
    eq?: (a: DynamicGroupState[K], b: DynamicGroupState[K]) => boolean,
): {
    readonly state: SvelteReadable<DynamicGroupState[K]>;
    readonly controller: () => DynamicGroupController;
};
export function useFormDynamicGroup<const K1 extends keyof DynamicGroupState>(
    target: MaybeGetter<string | DynamicGroupController>,
    path: readonly [K1],
    eq?: (a: DynamicGroupState[K1], b: DynamicGroupState[K1]) => boolean,
): {
    readonly state: SvelteReadable<DynamicGroupState[K1]>;
    readonly controller: () => DynamicGroupController;
};
export function useFormDynamicGroup<
    const K1 extends keyof DynamicGroupState,
    const K2 extends NestedKeyOf<DynamicGroupState[K1]>,
>(
    target: MaybeGetter<string | DynamicGroupController>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<DynamicGroupState, [K1, K2]>,
        b: SelectorPathValue<DynamicGroupState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: SvelteReadable<
        SelectorPathValue<DynamicGroupState, [K1, K2]>
    >;
    readonly controller: () => DynamicGroupController;
};
export function useFormDynamicGroup<
    const K1 extends keyof DynamicGroupState,
    const K2 extends NestedKeyOf<DynamicGroupState[K1]>,
    const K3 extends NestedKeyOf<
        SelectorPathValue<DynamicGroupState, [K1, K2]>
    >,
>(
    target: MaybeGetter<string | DynamicGroupController>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<DynamicGroupState, [K1, K2, K3]>,
        b: SelectorPathValue<DynamicGroupState, [K1, K2, K3]>,
    ) => boolean,
): {
    readonly state: SvelteReadable<
        SelectorPathValue<DynamicGroupState, [K1, K2, K3]>
    >;
    readonly controller: () => DynamicGroupController;
};
export function useFormDynamicGroup<T>(
    target: MaybeGetter<string | DynamicGroupController>,
    select: (state: DynamicGroupState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => DynamicGroupController;
};
export function useFormDynamicGroup<T = DynamicGroupState>(
    target: MaybeGetter<string | DynamicGroupController>,
    select?: StateSelector<DynamicGroupState, T>,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => DynamicGroupController;
} {
    const getEngine = useFormEngineGetter();
    const getScope = useFormScope();

    const controller = $derived.by<DynamicGroupController>(() => {
        const raw = resolveMaybeGetter(target);
        if (typeof raw !== "string") return raw;
        const engine = getEngine();
        const parent = getScope();
        if (parent && isRelativePath(raw)) {
            return engine.dynamicGroup(
                resolveRelativeDataPath(parent.path, raw),
            );
        }
        return engine.dynamicGroup(raw);
    });

    const selector = resolveStateSelector<DynamicGroupState, T>(select);
    const state = useExternalStoreWithSelector<DynamicGroupState, T>(
        () => controller.state,
        () => selector,
        () => eq ?? Object.is,
    );

    return { state, controller: () => controller };
}

// ─── useFormContent ──────────────────────────────────────────────────────────────

export interface UseFormContentScopeOptions {
    readonly scopePath?: MaybeGetter<DataPath | undefined>;
}

export function useFormContent(
    target: MaybeGetter<string | ContentController>,
    scope?: DataPath | UseFormContentScopeOptions,
): {
    readonly state: SvelteReadable<ContentState>;
    readonly controller: () => ContentController;
};
export function useFormContent<const K1 extends keyof ContentState>(
    target: MaybeGetter<string | ContentController>,
    path: readonly [K1],
    eq?: (a: ContentState[K1], b: ContentState[K1]) => boolean,
): {
    readonly state: SvelteReadable<ContentState[K1]>;
    readonly controller: () => ContentController;
};
export function useFormContent<
    const K1 extends keyof ContentState,
    const K2 extends NestedKeyOf<ContentState[K1]>,
>(
    target: MaybeGetter<string | ContentController>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ContentState, [K1, K2]>,
        b: SelectorPathValue<ContentState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: SvelteReadable<SelectorPathValue<ContentState, [K1, K2]>>;
    readonly controller: () => ContentController;
};
export function useFormContent<T>(
    target: MaybeGetter<string | ContentController>,
    select: (state: ContentState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ContentController;
};
export function useFormContent<T = ContentState>(
    target: MaybeGetter<string | ContentController>,
    selectOrScope?:
        | DataPath
        | UseFormContentScopeOptions
        | readonly string[]
        | ((state: ContentState) => T),
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ContentController;
} {
    const getEngine = useFormEngineGetter();
    const isSelector =
        typeof selectOrScope === "function" || Array.isArray(selectOrScope);

    const controller = $derived.by<ContentController>(() => {
        const raw = resolveMaybeGetter(target);
        if (typeof raw !== "string") return raw;
        let sp: DataPath | undefined;
        if (!isSelector && selectOrScope !== undefined) {
            if (typeof selectOrScope === "string") {
                sp = selectOrScope;
            } else if ("scopePath" in selectOrScope) {
                sp = resolveMaybeGetter(selectOrScope.scopePath);
            }
        }
        return getEngine().content(raw, sp);
    });

    const selector = resolveStateSelector<ContentState, T>(
        isSelector
            ? (selectOrScope as
                  | readonly string[]
                  | ((state: ContentState) => T))
            : undefined,
    );
    const state = useExternalStoreWithSelector<ContentState, T>(
        () => controller,
        () => selector,
        () => eq ?? Object.is,
    );

    return { state, controller: () => controller };
}

// ─── useFormWizard ───────────────────────────────────────────────────────────────

export interface UseFormWizardResult {
    readonly steps: SvelteReadable<readonly StepInfo[]>;
    readonly current: SvelteReadable<number>;
    readonly canNext: SvelteReadable<boolean>;
    readonly canPrev: SvelteReadable<boolean>;
    readonly next: (opts?: {
        readonly confirm?: boolean;
    }) => Promise<WizardNextResult>;
    readonly prev: () => boolean;
    readonly goTo: (step: number | DataPath) => boolean;
    readonly controller: WizardController;
}

export function useFormWizard(): UseFormWizardResult {
    const getEngine = useFormEngineGetter();
    const controller = $derived.by<WizardController>(() => {
        const engine = getEngine() as FormEngine & {
            wizard?: () => WizardController;
        };
        if (typeof engine.wizard !== "function") {
            throw new Error(
                "@formgraph/svelte: useFormWizard() requires the wizard plugin to be installed on the engine.",
            );
        }
        return engine.wizard();
    });

    const steps = useReadable(() => controller.steps);
    const current = useReadable(() => controller.current);
    const canNext = useReadable(() => controller.canNext);
    const canPrev = useReadable(() => controller.canPrev);

    return {
        steps,
        current,
        canNext,
        canPrev,
        next: (opts) => controller.next(opts),
        prev: () => controller.prev(),
        goTo: (step) => controller.goTo(step),
        get controller() {
            return controller;
        },
    };
}

// ─── useTracked ──────────────────────────────────────────────────────────────

/**
 * Tracks every `Readable.get()` read inside `fn` via `observeReads` and
 * re-evaluates only when an observed handle changes and `!eq(prev, next)`.
 */
export function useTracked<T>(
    fn: () => T,
    eq: (a: T, b: T) => boolean = Object.is,
): SvelteReadable<T> {
    let hasPrev = false;
    let prevValue: T;

    const memo = $derived.by<T>(() => {
        const reads = new Set<Readable<unknown>>();
        const next = observeReads(fn, (readable) => {
            reads.add(readable);
        });
        for (const readable of reads) {
            trackReadable(readable);
        }
        if (hasPrev && eq(prevValue, next)) {
            return prevValue;
        }
        hasPrev = true;
        prevValue = next;
        return next;
    });

    return {
        get current(): T {
            return memo;
        },
        subscribe(run: (val: T) => void): () => void {
            const subs = new Map<Readable<unknown>, () => void>();
            const evaluate = (): {
                readonly value: T;
                readonly reads: Set<Readable<unknown>>;
            } => {
                const reads = new Set<Readable<unknown>>();
                const value = observeReads(fn, (readable) => {
                    reads.add(readable);
                });
                return { value, reads };
            };
            const initial = evaluate();
            let last = initial.value;
            const syncSubs = (
                reads: Set<Readable<unknown>>,
                onNotify: () => void,
            ) => {
                for (const [r, unsub] of subs) {
                    if (!reads.has(r)) {
                        unsub();
                        subs.delete(r);
                    }
                }
                for (const r of reads) {
                    if (!subs.has(r)) {
                        subs.set(r, subscribeShared(r, onNotify));
                    }
                }
            };
            const onNotify = () => {
                const { value, reads } = evaluate();
                syncSubs(reads, onNotify);
                if (!eq(last, value)) {
                    last = value;
                    run(value);
                }
            };
            syncSubs(initial.reads, onNotify);
            run(last);
            return () => {
                for (const unsub of subs.values()) {
                    unsub();
                }
                subs.clear();
            };
        },
    };
}

// ─── registerElement / useRegisterElement (§8 focus targets) ─────────────────

export interface ElementRegistrable {
    registerElement(el: unknown): () => void;
}

/**
 * Svelte action (`use:registerElement={controller}`) that registers the
 * mounted element with `controller.registerElement(node)` and unregisters on
 * update or unmount.
 */
export function registerElement(
    node: unknown,
    controller: ElementRegistrable | null | undefined,
): {
    update(next: ElementRegistrable | null | undefined): void;
    destroy(): void;
} {
    let unregister: (() => void) | null = controller
        ? controller.registerElement(node)
        : null;

    return {
        update(next) {
            unregister?.();
            unregister = next ? next.registerElement(node) : null;
        },
        destroy() {
            unregister?.();
            unregister = null;
        },
    };
}

/**
 * Returns a Svelte 5 attachment (`{@attach useRegisterElement(controller)}`)
 * that registers the mounted element with `controller.registerElement(node)`
 * and unregisters on unmount or controller change.
 */
export function useRegisterElement(
    controller: MaybeGetter<ElementRegistrable | null | undefined>,
): (el: unknown) => () => void {
    return (el: unknown) => {
        const ctrl = resolveMaybeGetter(controller);
        if (!ctrl || el === null || el === undefined) {
            return () => {};
        }
        return ctrl.registerElement(el);
    };
}
