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
    type FormState,
    type Readable,
    type ScopeController,
    type ScopeState,
} from "@formgraph/engine/core";
import type { FormEngine } from "@formgraph/engine/core";
import type { DataPath, Json } from "@formgraph/schema";
import {
    computed,
    getCurrentScope,
    isRef,
    onScopeDispose,
    shallowRef,
    toValue,
    watch,
    type ComputedRef,
    type MaybeRefOrGetter,
    type Ref,
    type ShallowRef,
} from "vue";

import { useFormEngineRef, useScope } from "./context.js";

export { shallowEqual };

const IDENTITY = <T>(x: T): T => x;

function isRelativePath(path: string): boolean {
    return (
        path.startsWith("./") ||
        path.startsWith("../") ||
        path === "." ||
        path === ".."
    );
}

/**
 * Subscribes a Vue component or effect scope to any `Readable<T>` handle.
 *
 * Synchronously initializes from `readable.get()` for SSR parity and cleans up
 * the subscription automatically when the active Vue effect scope disposes.
 */
export function useReadable<T>(
    readable: MaybeRefOrGetter<Readable<T>>,
): Readonly<ShallowRef<T>> {
    const state = shallowRef<T>(toValue(readable).get());

    watch(
        () => toValue(readable),
        (nextReadable, _prev, onCleanup) => {
            const initial = nextReadable.get();
            if (!Object.is(state.value, initial)) {
                state.value = initial;
            }
            const unsub = subscribeShared(nextReadable, () => {
                const next = nextReadable.get();
                if (!Object.is(state.value, next)) {
                    state.value = next;
                }
            });
            onCleanup(unsub);
        },
        { immediate: true, flush: "sync" },
    );

    return state;
}

/**
 * Selector-aware external store subscription for Vue 3.
 *
 * Recomputes selection when the underlying snapshot changes OR when the
 * selector / equality function changes, and preserves the previous ref value
 * whenever `eq(prev, next)` holds.
 */
function useExternalStoreWithSelector<S, T>(
    readableGetter: () => Readable<S>,
    selectorGetter: () => (snapshot: S) => T,
    eqGetter: () => (a: T, b: T) => boolean,
): Readonly<ShallowRef<T>> {
    const state = shallowRef<T>(selectorGetter()(readableGetter().get()));

    const sync = (
        readable: Readable<S>,
        selector: (snapshot: S) => T,
        eq: (a: T, b: T) => boolean,
    ) => {
        const next = selector(readable.get());
        if (!eq(state.value, next)) {
            state.value = next;
        }
    };

    watch(
        () => {
            const readable = readableGetter();
            const selector = selectorGetter();
            return [
                readable,
                selector,
                eqGetter(),
                selector(readable.get()),
            ] as const;
        },
        ([readable, selector, eq, value], _prev, onCleanup) => {
            if (!eq(state.value, value)) {
                state.value = value;
            }
            const unsub = subscribeShared(readable, () => {
                sync(readable, selector, eq);
            });
            onCleanup(unsub);
        },
        { immediate: true, flush: "sync" },
    );

    return state;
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
    readonly state: Readonly<ShallowRef<T>>;
    readonly setValue: (value: V) => void;
    readonly onChange: (value: V) => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
    readonly ids: ComputedRef<FieldIds>;
    readonly controller: ComputedRef<FieldController<V>>;
    readonly registerElement: (el: unknown) => void;
}

export function useField<V = Json>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
): UseFieldResult<V, FieldState<V>>;
export function useField<
    V = Json,
    K extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
    key: K,
    eq?: (a: FieldState<V>[K], b: FieldState<V>[K]) => boolean,
): UseFieldResult<V, FieldState<V>[K]>;
export function useField<V = Json, T = FieldState<V>>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
    select: (state: FieldState<V>) => T,
    eq?: (a: T, b: T) => boolean,
): UseFieldResult<V, T>;
export function useField<V = Json, T = FieldState<V>>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
    selectOrKey?: keyof FieldState<V> | ((state: FieldState<V>) => T),
    eq?: (a: T, b: T) => boolean,
): UseFieldResult<V, T> {
    const engineRef = useFormEngineRef();
    const scope = useScope();

    const controller = computed<FieldController<V>>(() =>
        resolveFieldController<V>(
            toValue(target),
            engineRef.value,
            scope.value,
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
        () => controller.value,
        resolveSelector,
        () => eq ?? Object.is,
    );

    const ids = computed<FieldIds>(() => controller.value.ids);
    const registerElement = useRegisterElement(controller);

    const setValue = (value: V) => {
        controller.value.set(value);
    };
    const onChange = (value: V) => {
        controller.value.handlers.onChange(value);
    };
    const onFocus = () => {
        controller.value.handlers.onFocus();
    };
    const onBlur = () => {
        controller.value.handlers.onBlur();
    };

    return {
        state,
        setValue,
        onChange,
        onFocus,
        onBlur,
        ids,
        controller,
        registerElement,
    };
}

// ─── useForm ─────────────────────────────────────────────────────────────────

export function useForm(): Readonly<ShallowRef<FormState>>;
export function useForm<K extends keyof FormState>(
    key: K,
    eq?: (a: FormState[K], b: FormState[K]) => boolean,
): Readonly<ShallowRef<FormState[K]>>;
export function useForm<T>(
    select: (state: FormState) => T,
    eq?: (a: T, b: T) => boolean,
): Readonly<ShallowRef<T>>;
export function useForm<T = FormState>(
    selectOrKey?: keyof FormState | ((state: FormState) => T),
    eq?: (a: T, b: T) => boolean,
): Readonly<ShallowRef<T>> {
    const engineRef = useFormEngineRef();
    const formReadable = computed<Readable<FormState>>(() => {
        const engine = engineRef.value;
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
        () => formReadable.value,
        resolveSelector,
        () => eq ?? Object.is,
    );
}

// ─── useScopeController ──────────────────────────────────────────────────────

export function useScopeController(
    target?: MaybeRefOrGetter<string | ScopeController>,
): {
    readonly state: Readonly<ShallowRef<ScopeState>>;
    readonly controller: ComputedRef<ScopeController>;
};
export function useScopeController<T>(
    target: MaybeRefOrGetter<string | ScopeController> | undefined,
    select: (state: ScopeState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ScopeController>;
};
export function useScopeController<T = ScopeState>(
    target?: MaybeRefOrGetter<string | ScopeController>,
    select?: (state: ScopeState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ScopeController>;
} {
    const engineRef = useFormEngineRef();
    const parentScope = useScope();

    const controller = computed<ScopeController>(() => {
        const engine = engineRef.value;
        if (target === undefined) {
            if (parentScope.value) return parentScope.value;
            return engine.scope("");
        }
        const raw = toValue(target);
        if (typeof raw !== "string") return raw;
        const parent = parentScope.value;
        if (parent && isRelativePath(raw)) {
            return engine.scope(resolveRelativeDataPath(parent.path, raw));
        }
        return engine.scope(raw);
    });

    const state = useExternalStoreWithSelector<ScopeState, T>(
        () => controller.value,
        () => select ?? (IDENTITY as unknown as (s: ScopeState) => T),
        () => eq ?? Object.is,
    );

    return { state, controller };
}

// ─── useArray ────────────────────────────────────────────────────────────────

export interface UseArrayResult<T = ArrayState> {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ArrayController>;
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
    readonly registerElement: (el: unknown) => void;
}

export function useArray(
    target: MaybeRefOrGetter<string | ArrayController>,
): UseArrayResult<ArrayState>;
export function useArray<T>(
    target: MaybeRefOrGetter<string | ArrayController>,
    select: (state: ArrayState) => T,
    eq?: (a: T, b: T) => boolean,
): UseArrayResult<T>;
export function useArray<T = ArrayState>(
    target: MaybeRefOrGetter<string | ArrayController>,
    select?: (state: ArrayState) => T,
    eq?: (a: T, b: T) => boolean,
): UseArrayResult<T> {
    const engineRef = useFormEngineRef();
    const scope = useScope();

    const controller = computed<ArrayController>(() =>
        resolveArrayController(toValue(target), engineRef.value, scope.value),
    );

    const state = useExternalStoreWithSelector<ArrayState, T>(
        () => controller.value,
        () => select ?? (IDENTITY as unknown as (s: ArrayState) => T),
        () => eq ?? Object.is,
    );

    const registerElement = useRegisterElement(controller);

    return {
        state,
        controller,
        append: (value?: Json, opts?: ArrayMutationOptions) => {
            controller.value.append(value, opts);
        },
        insert: (index: number, value?: Json, opts?: ArrayMutationOptions) => {
            controller.value.insert(index, value, opts);
        },
        remove: (index: number, opts?: ArrayMutationOptions) => {
            controller.value.remove(index, opts);
        },
        move: (from: number, to: number, opts?: ArrayMutationOptions) => {
            controller.value.move(from, to, opts);
        },
        swap: (a: number, b: number, opts?: ArrayMutationOptions) => {
            controller.value.swap(a, b, opts);
        },
        row: (index: number) => controller.value.row(index),
        registerElement,
    };
}

// ─── useDynamicGroup ─────────────────────────────────────────────────────────

export function useDynamicGroup(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
): {
    readonly state: Readonly<ShallowRef<DynamicGroupState>>;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useDynamicGroup<T>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    select: (state: DynamicGroupState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useDynamicGroup<T = DynamicGroupState>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    select?: (state: DynamicGroupState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<DynamicGroupController>;
} {
    const engineRef = useFormEngineRef();
    const scope = useScope();

    const controller = computed<DynamicGroupController>(() => {
        const raw = toValue(target);
        if (typeof raw !== "string") return raw;
        const engine = engineRef.value;
        const parent = scope.value;
        if (parent && isRelativePath(raw)) {
            return engine.dynamicGroup(
                resolveRelativeDataPath(parent.path, raw),
            );
        }
        return engine.dynamicGroup(raw);
    });

    const state = useExternalStoreWithSelector<DynamicGroupState, T>(
        () => controller.value.state,
        () => select ?? (IDENTITY as unknown as (s: DynamicGroupState) => T),
        () => eq ?? Object.is,
    );

    return { state, controller };
}

// ─── useContent ──────────────────────────────────────────────────────────────

export interface UseContentScopeOptions {
    readonly scopePath?: MaybeRefOrGetter<DataPath | undefined>;
}

export function useContent(
    target: MaybeRefOrGetter<string | ContentController>,
    scope?: DataPath | Ref<DataPath | undefined> | UseContentScopeOptions,
): {
    readonly state: Readonly<ShallowRef<ContentState>>;
    readonly controller: ComputedRef<ContentController>;
};
export function useContent<T>(
    target: MaybeRefOrGetter<string | ContentController>,
    select: (state: ContentState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ContentController>;
};
export function useContent<T = ContentState>(
    target: MaybeRefOrGetter<string | ContentController>,
    selectOrScope?:
        | DataPath
        | Ref<DataPath | undefined>
        | UseContentScopeOptions
        | ((state: ContentState) => T),
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ContentController>;
} {
    const engineRef = useFormEngineRef();
    const isSelector = typeof selectOrScope === "function";

    const controller = computed<ContentController>(() => {
        const raw = toValue(target);
        if (typeof raw !== "string") return raw;
        let sp: DataPath | undefined;
        if (!isSelector && selectOrScope !== undefined) {
            if (typeof selectOrScope === "string") {
                sp = selectOrScope;
            } else if (isRef(selectOrScope)) {
                sp = selectOrScope.value;
            } else if ("scopePath" in selectOrScope) {
                sp = toValue(selectOrScope.scopePath);
            }
        }
        return engineRef.value.content(raw, sp);
    });

    const state = useExternalStoreWithSelector<ContentState, T>(
        () => controller.value,
        () =>
            isSelector
                ? (selectOrScope as (state: ContentState) => T)
                : (IDENTITY as unknown as (s: ContentState) => T),
        () => eq ?? Object.is,
    );

    return { state, controller };
}

// ─── useWizard ───────────────────────────────────────────────────────────────

export interface UseWizardResult {
    readonly steps: Readonly<ShallowRef<readonly StepInfo[]>>;
    readonly current: Readonly<ShallowRef<number>>;
    readonly canNext: Readonly<ShallowRef<boolean>>;
    readonly canPrev: Readonly<ShallowRef<boolean>>;
    readonly next: (opts?: {
        readonly confirm?: boolean;
    }) => Promise<WizardNextResult>;
    readonly prev: () => boolean;
    readonly goTo: (step: number | DataPath) => boolean;
    readonly controller: WizardController;
}

export function useWizard(): UseWizardResult {
    const engineRef = useFormEngineRef();
    const controllerRef = computed<WizardController>(() => {
        const engine = engineRef.value as FormEngine & {
            wizard?: () => WizardController;
        };
        if (typeof engine.wizard !== "function") {
            throw new Error(
                "@formgraph/vue: useWizard() requires the wizard plugin to be installed on the engine.",
            );
        }
        return engine.wizard();
    });
    const steps = useReadable(() => controllerRef.value.steps);
    const current = useReadable(() => controllerRef.value.current);
    const canNext = useReadable(() => controllerRef.value.canNext);
    const canPrev = useReadable(() => controllerRef.value.canPrev);

    return {
        steps,
        current,
        canNext,
        canPrev,
        next: (opts) => controllerRef.value.next(opts),
        prev: () => controllerRef.value.prev(),
        goTo: (step) => controllerRef.value.goTo(step),
        get controller() {
            return controllerRef.value;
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
): Readonly<ShallowRef<T>> {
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
    const state = shallowRef<T>(initial.value);

    const clearSubs = () => {
        for (const unsub of subs.values()) {
            unsub();
        }
        subs.clear();
    };

    const syncSubs = (reads: Set<Readable<unknown>>, onNotify: () => void) => {
        for (const [readable, unsub] of subs) {
            if (!reads.has(readable)) {
                unsub();
                subs.delete(readable);
            }
        }
        for (const readable of reads) {
            if (!subs.has(readable)) {
                subs.set(readable, readable.subscribe(onNotify));
            }
        }
    };

    const run = () => {
        const { value, reads } = evaluate();
        syncSubs(reads, run);
        if (!eq(state.value, value)) {
            state.value = value;
        }
    };

    watch(
        () => 0,
        (_val, _prev, onCleanup) => {
            syncSubs(initial.reads, run);
            onCleanup(clearSubs);
        },
        { immediate: true, flush: "sync" },
    );

    return state;
}

// ─── useRegisterElement (§8 focus targets) ───────────────────────────────────

/**
 * Returns a Vue template `:ref` callback that registers the mounted element
 * with `controller.registerElement(el)` and unregisters on unmount or change.
 */
export function useRegisterElement(
    controller: MaybeRefOrGetter<
        | {
              registerElement(el: unknown): () => void;
          }
        | null
        | undefined
    >,
): (el: unknown) => void {
    let currentEl: unknown = null;
    let unregister: (() => void) | null = null;

    const cleanup = () => {
        unregister?.();
        unregister = null;
    };

    watch(
        () => toValue(controller),
        (ctrl) => {
            cleanup();
            if (ctrl && currentEl !== null && currentEl !== undefined) {
                unregister = ctrl.registerElement(currentEl);
            }
        },
        { flush: "sync" },
    );

    if (getCurrentScope()) {
        onScopeDispose(() => {
            cleanup();
            currentEl = null;
        });
    }

    return (el: unknown) => {
        if (Object.is(currentEl, el)) return;
        cleanup();
        currentEl = el;
        const ctrl = toValue(controller);
        if (ctrl && el !== null && el !== undefined) {
            unregister = ctrl.registerElement(el);
        }
    };
}
