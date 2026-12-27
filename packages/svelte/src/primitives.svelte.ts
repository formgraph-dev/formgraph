import {
    resolveRelativeDataPath,
    shallowEqual,
    subscribeShared,
} from "@formgraph/binding-core";
import type {
    StepInfo,
    WizardController,
    WizardNextResult,
} from "@formgraph/engine";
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
import type { DataPath, Json } from "@formgraph/schema";
import { untrack } from "svelte";
import { createSubscriber } from "svelte/reactivity";

import { useFormEngineGetter, useScope } from "./context.js";

export { shallowEqual };

export type MaybeGetter<T> = T | (() => T);

/**
 * A reactive value compatible with both Svelte 5 runes (`.current`) and
 * Svelte 4/5 `$store` subscriptions (`subscribe(run)` invokes immediately).
 */
export interface SvelteReadable<T> {
    readonly current: T;
    subscribe(run: (value: T) => void): () => void;
}

const IDENTITY = <T>(x: T): T => x;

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

// ─── useField ────────────────────────────────────────────────────────────────

export interface UseFieldResult<V = Json, T = FieldState<V>> {
    readonly state: SvelteReadable<T>;
    readonly setValue: (value: V) => void;
    readonly onChange: (value: V) => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
    readonly ids: () => FieldIds;
    readonly controller: () => FieldController<V>;
    readonly registerElement: (el: unknown) => () => void;
}

export function useField<V = Json>(
    target: MaybeGetter<string | FieldController<V>>,
): UseFieldResult<V, FieldState<V>>;
export function useField<
    V = Json,
    K extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: MaybeGetter<string | FieldController<V>>,
    key: K,
    eq?: (a: FieldState<V>[K], b: FieldState<V>[K]) => boolean,
): UseFieldResult<V, FieldState<V>[K]>;
export function useField<V = Json, T = FieldState<V>>(
    target: MaybeGetter<string | FieldController<V>>,
    select: (state: FieldState<V>) => T,
    eq?: (a: T, b: T) => boolean,
): UseFieldResult<V, T>;
export function useField<V = Json, T = FieldState<V>>(
    target: MaybeGetter<string | FieldController<V>>,
    selectOrKey?: keyof FieldState<V> | ((state: FieldState<V>) => T),
    eq?: (a: T, b: T) => boolean,
): UseFieldResult<V, T> {
    const getEngine = useFormEngineGetter();
    const getScope = useScope();

    const controller = $derived.by<FieldController<V>>(() =>
        resolveFieldController<V>(
            resolveMaybeGetter(target),
            getEngine(),
            getScope(),
        ),
    );

    const resolveSelector = (): ((s: FieldState<V>) => T) => {
        if (selectOrKey === undefined) {
            return IDENTITY as unknown as (s: FieldState<V>) => T;
        }
        if (typeof selectOrKey === "string") {
            const prop = selectOrKey as keyof FieldState<V>;
            return (s: FieldState<V>) => s[prop] as unknown as T;
        }
        return selectOrKey;
    };

    const state = useExternalStoreWithSelector<FieldState<V>, T>(
        () => controller,
        resolveSelector,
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

// ─── useForm ─────────────────────────────────────────────────────────────────

export function useForm(): SvelteReadable<FormState>;
export function useForm<K extends keyof FormState>(
    key: K,
    eq?: (a: FormState[K], b: FormState[K]) => boolean,
): SvelteReadable<FormState[K]>;
export function useForm<T>(
    select: (state: FormState) => T,
    eq?: (a: T, b: T) => boolean,
): SvelteReadable<T>;
export function useForm<T = FormState>(
    selectOrKey?: keyof FormState | ((state: FormState) => T),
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
    const resolveSelector = (): ((s: FormState) => T) => {
        if (selectOrKey === undefined) {
            return IDENTITY as unknown as (s: FormState) => T;
        }
        if (typeof selectOrKey === "string") {
            const prop = selectOrKey as keyof FormState;
            return (s: FormState) => s[prop] as unknown as T;
        }
        return selectOrKey;
    };
    return useExternalStoreWithSelector<FormState, T>(
        () => formReadable,
        resolveSelector,
        () => eq ?? Object.is,
    );
}

// ─── useScopeController ──────────────────────────────────────────────────────

export function useScopeController(
    target?: MaybeGetter<string | ScopeController>,
): {
    readonly state: SvelteReadable<ScopeState>;
    readonly controller: () => ScopeController;
};
export function useScopeController<T>(
    target: MaybeGetter<string | ScopeController> | undefined,
    select: (state: ScopeState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ScopeController;
};
export function useScopeController<T = ScopeState>(
    target?: MaybeGetter<string | ScopeController>,
    select?: (state: ScopeState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ScopeController;
} {
    const getEngine = useFormEngineGetter();
    const getParentScope = useScope();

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

    const state = useExternalStoreWithSelector<ScopeState, T>(
        () => controller,
        () => select ?? (IDENTITY as unknown as (s: ScopeState) => T),
        () => eq ?? Object.is,
    );

    return { state, controller: () => controller };
}

// ─── useArray ────────────────────────────────────────────────────────────────

export interface UseArrayResult<T = ArrayState> {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ArrayController;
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

export function useArray(
    target: MaybeGetter<string | ArrayController>,
): UseArrayResult<ArrayState>;
export function useArray<T>(
    target: MaybeGetter<string | ArrayController>,
    select: (state: ArrayState) => T,
    eq?: (a: T, b: T) => boolean,
): UseArrayResult<T>;
export function useArray<T = ArrayState>(
    target: MaybeGetter<string | ArrayController>,
    select?: (state: ArrayState) => T,
    eq?: (a: T, b: T) => boolean,
): UseArrayResult<T> {
    const getEngine = useFormEngineGetter();
    const getScope = useScope();

    const controller = $derived.by<ArrayController>(() =>
        resolveArrayController(
            resolveMaybeGetter(target),
            getEngine(),
            getScope(),
        ),
    );

    const state = useExternalStoreWithSelector<ArrayState, T>(
        () => controller,
        () => select ?? (IDENTITY as unknown as (s: ArrayState) => T),
        () => eq ?? Object.is,
    );

    const registerEl = useRegisterElement(() => controller);

    return {
        state,
        controller: () => controller,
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

// ─── useDynamicGroup ─────────────────────────────────────────────────────────

export function useDynamicGroup(
    target: MaybeGetter<string | DynamicGroupController>,
): {
    readonly state: SvelteReadable<DynamicGroupState>;
    readonly controller: () => DynamicGroupController;
};
export function useDynamicGroup<T>(
    target: MaybeGetter<string | DynamicGroupController>,
    select: (state: DynamicGroupState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => DynamicGroupController;
};
export function useDynamicGroup<T = DynamicGroupState>(
    target: MaybeGetter<string | DynamicGroupController>,
    select?: (state: DynamicGroupState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => DynamicGroupController;
} {
    const getEngine = useFormEngineGetter();
    const getScope = useScope();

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

    const state = useExternalStoreWithSelector<DynamicGroupState, T>(
        () => controller.state,
        () => select ?? (IDENTITY as unknown as (s: DynamicGroupState) => T),
        () => eq ?? Object.is,
    );

    return { state, controller: () => controller };
}

// ─── useContent ──────────────────────────────────────────────────────────────

export interface UseContentScopeOptions {
    readonly scopePath?: MaybeGetter<DataPath | undefined>;
}

export function useContent(
    target: MaybeGetter<string | ContentController>,
    scope?: DataPath | UseContentScopeOptions,
): {
    readonly state: SvelteReadable<ContentState>;
    readonly controller: () => ContentController;
};
export function useContent<T>(
    target: MaybeGetter<string | ContentController>,
    select: (state: ContentState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ContentController;
};
export function useContent<T = ContentState>(
    target: MaybeGetter<string | ContentController>,
    selectOrScope?:
        | DataPath
        | UseContentScopeOptions
        | ((state: ContentState) => T),
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: SvelteReadable<T>;
    readonly controller: () => ContentController;
} {
    const getEngine = useFormEngineGetter();
    const isSelector = typeof selectOrScope === "function";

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

    const state = useExternalStoreWithSelector<ContentState, T>(
        () => controller,
        () =>
            isSelector
                ? (selectOrScope as (state: ContentState) => T)
                : (IDENTITY as unknown as (s: ContentState) => T),
        () => eq ?? Object.is,
    );

    return { state, controller: () => controller };
}

// ─── useWizard ───────────────────────────────────────────────────────────────

export interface UseWizardResult {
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

export function useWizard(): UseWizardResult {
    const getEngine = useFormEngineGetter();
    const controller = $derived.by<WizardController>(() => {
        const engine = getEngine() as FormEngine & {
            wizard?: () => WizardController;
        };
        if (typeof engine.wizard !== "function") {
            throw new Error(
                "@formgraph/svelte: useWizard() requires the wizard plugin to be installed on the engine.",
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
