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
    type FormState,
    type Readable,
    type ScopeController,
    type ScopeState,
} from "@formgraph/engine/core";
import type { DataPath, Json, RowKey } from "@formgraph/schema";
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useSyncExternalStore,
} from "react";

import { useFormEngine, useFormScope } from "./context.js";

export { shallowEqual, type SelectorPath, type SelectorPathValue };

/**
 * Subscribes a React component to any `Readable<T>` handle with SSR support.
 */
export function useReadable<T>(readable: Readable<T>): T {
    const subscribe = useCallback(
        (listener: () => void) => subscribeShared(readable, listener),
        [readable],
    );
    const getSnapshot = useCallback(() => readable.get(), [readable]);
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Selector-aware external store subscription without external shim dependencies.
 *
 * Recomputes selection when the underlying snapshot changes OR when `selector`/`eq`
 * changes, without resubscribing to `subscribe`. Preserves the previous selected
 * reference whenever `eq(prev, next)` holds.
 */
function useExternalStoreWithSelector<S, T>(
    subscribe: (listener: () => void) => () => void,
    getSnapshot: () => S,
    getServerSnapshot: () => S,
    selector: (snapshot: S) => T,
    eq: (a: T, b: T) => boolean = Object.is,
): T {
    const cacheRef = useRef<{
        initialized: boolean;
        snapshot: S;
        selection: T;
        selector: (snapshot: S) => T;
        eq: (a: T, b: T) => boolean;
    } | null>(null);

    const getSelection = (): T => {
        const nextSnapshot = getSnapshot();
        const cache = cacheRef.current;
        if (
            cache !== null &&
            cache.initialized &&
            Object.is(cache.snapshot, nextSnapshot) &&
            Object.is(cache.selector, selector) &&
            Object.is(cache.eq, eq)
        ) {
            return cache.selection;
        }

        const nextSelection = selector(nextSnapshot);
        if (
            cache !== null &&
            cache.initialized &&
            eq(cache.selection, nextSelection)
        ) {
            cache.snapshot = nextSnapshot;
            cache.selector = selector;
            cache.eq = eq;
            return cache.selection;
        }

        cacheRef.current = {
            initialized: true,
            snapshot: nextSnapshot,
            selection: nextSelection,
            selector,
            eq,
        };
        return nextSelection;
    };

    const getServerSelection = (): T => selector(getServerSnapshot());

    return useSyncExternalStore(subscribe, getSelection, getServerSelection);
}

function isRelativePath(path: string): boolean {
    return (
        path.startsWith("./") ||
        path.startsWith("../") ||
        path === "." ||
        path === ".."
    );
}

function resolveFieldController<V>(
    target: string | FieldController<V>,
    engine: ReturnType<typeof useFormEngine>,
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
    engine: ReturnType<typeof useFormEngine>,
    scope: ScopeController | null,
): ArrayController {
    if (typeof target !== "string") return target;
    if (scope && isRelativePath(target)) {
        return engine.array(resolveRelativeDataPath(scope.path, target));
    }
    return engine.array(target);
}

function useMemoizedSelector<S, T>(
    pick: StateSelector<S, T> | undefined,
): (s: S) => T {
    const isPath = Array.isArray(pick);
    const dep = isPath ? JSON.stringify(pick) : pick;
    return useMemo<(s: S) => T>(
        () => resolveStateSelector<S, T>(pick),
        [isPath, dep],
    );
}

// ─── useFormField ────────────────────────────────────────────────────────────────

export interface UseFormFieldResult<V = Json, T = FieldState<V>> {
    readonly state: T;
    readonly setValue: (value: V) => void;
    readonly onChange: (value: V) => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
    readonly ids: FieldIds;
    readonly controller: FieldController<V>;
}

export function useFormField<V = Json>(
    target: string | FieldController<V>,
): UseFormFieldResult<V, FieldState<V>>;
export function useFormField<
    V = Json,
    K extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: string | FieldController<V>,
    key: K,
    eq?: (a: FieldState<V>[K], b: FieldState<V>[K]) => boolean,
): UseFormFieldResult<V, FieldState<V>[K]>;
export function useFormField<
    V = Json,
    const K1 extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: string | FieldController<V>,
    path: readonly [K1],
    eq?: (a: FieldState<V>[K1], b: FieldState<V>[K1]) => boolean,
): UseFormFieldResult<V, FieldState<V>[K1]>;
export function useFormField<
    V,
    const K1 extends keyof FieldState<V>,
    const K2 extends NestedKeyOf<FieldState<V>[K1]>,
>(
    target: string | FieldController<V>,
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
    target: string | FieldController<V>,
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
    target: string | FieldController<V>,
    path: readonly [K1, K2, K3, K4],
    eq?: (
        a: SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>,
        b: SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>,
    ) => boolean,
): UseFormFieldResult<V, SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>>;
export function useFormField<V = Json, T = FieldState<V>>(
    target: string | FieldController<V>,
    pick: (state: FieldState<V>) => T,
    eq?: (a: T, b: T) => boolean,
): UseFormFieldResult<V, T>;
export function useFormField<V = Json, T = FieldState<V>>(
    target: string | FieldController<V>,
    pick?: StateSelector<FieldState<V>, T>,
    eq?: (a: T, b: T) => boolean,
): UseFormFieldResult<V, T> {
    const engine = useFormEngine();
    const scope = useFormScope();
    const controller = resolveFieldController(target, engine, scope);

    const selector = useMemoizedSelector<FieldState<V>, T>(pick);

    const subscribe = useCallback(
        (listener: () => void) => subscribeShared(controller, listener),
        [controller],
    );
    const getSnapshot = useCallback(() => controller.get(), [controller]);
    const setValue = useCallback(
        (value: V | null) => controller.set(value as V),
        [controller],
    );

    const state = useExternalStoreWithSelector(
        subscribe,
        getSnapshot,
        getSnapshot,
        selector,
        eq ?? Object.is,
    );

    return {
        state,
        setValue,
        onChange: controller.handlers.onChange,
        onFocus: controller.handlers.onFocus,
        onBlur: controller.handlers.onBlur,
        ids: controller.ids,
        controller,
    };
}

// ─── useFormState ─────────────────────────────────────────────────────────────────

export function useFormState(): FormState;
export function useFormState<K extends keyof FormState>(
    key: K,
    eq?: (a: FormState[K], b: FormState[K]) => boolean,
): FormState[K];
export function useFormState<const K1 extends keyof FormState>(
    path: readonly [K1],
    eq?: (a: FormState[K1], b: FormState[K1]) => boolean,
): FormState[K1];
export function useFormState<
    const K1 extends keyof FormState,
    const K2 extends NestedKeyOf<FormState[K1]>,
>(
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<FormState, [K1, K2]>,
        b: SelectorPathValue<FormState, [K1, K2]>,
    ) => boolean,
): SelectorPathValue<FormState, [K1, K2]>;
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
): SelectorPathValue<FormState, [K1, K2, K3]>;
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
): SelectorPathValue<FormState, [K1, K2, K3, K4]>;
export function useFormState<T>(
    select: (state: FormState) => T,
    eq?: (a: T, b: T) => boolean,
): T;
export function useFormState<T = FormState>(
    pick?: StateSelector<FormState, T>,
    eq?: (a: T, b: T) => boolean,
): T {
    const engine = useFormEngine();

    const subscribe = useCallback(
        (listener: () => void) => engine.subscribeForm(listener),
        [engine],
    );
    const getSnapshot = useCallback(() => engine.getFormState(), [engine]);

    const selector = useMemoizedSelector<FormState, T>(pick);

    return useExternalStoreWithSelector(
        subscribe,
        getSnapshot,
        getSnapshot,
        selector,
        eq ?? Object.is,
    );
}

// ─── useFormArray ────────────────────────────────────────────────────────────────

export interface UseFormArrayResult<T = ArrayState> {
    readonly state: T;
    readonly controller: ArrayController;
    readonly keyAt: (index: number) => RowKey | undefined;
    readonly indexOf: (key: RowKey) => number;
    readonly set: (
        target: number | RowKey,
        value: Json,
        opts?: ArrayMutationOptions,
    ) => void;
    readonly append: (row?: Json, opts?: ArrayMutationOptions) => void;
    readonly insert: (
        index: number,
        row?: Json,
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
}

export function useFormArray(
    target: string | ArrayController,
): UseFormArrayResult<ArrayState>;
export function useFormArray<K extends keyof ArrayState>(
    target: string | ArrayController,
    key: K,
    eq?: (a: ArrayState[K], b: ArrayState[K]) => boolean,
): UseFormArrayResult<ArrayState[K]>;
export function useFormArray<const K1 extends keyof ArrayState>(
    target: string | ArrayController,
    path: readonly [K1],
    eq?: (a: ArrayState[K1], b: ArrayState[K1]) => boolean,
): UseFormArrayResult<ArrayState[K1]>;
export function useFormArray<
    const K1 extends keyof ArrayState,
    const K2 extends NestedKeyOf<ArrayState[K1]>,
>(
    target: string | ArrayController,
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
    target: string | ArrayController,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<ArrayState, [K1, K2, K3]>,
        b: SelectorPathValue<ArrayState, [K1, K2, K3]>,
    ) => boolean,
): UseFormArrayResult<SelectorPathValue<ArrayState, [K1, K2, K3]>>;
export function useFormArray<T>(
    target: string | ArrayController,
    pick: (state: ArrayState) => T,
    eq?: (a: T, b: T) => boolean,
): UseFormArrayResult<T>;
export function useFormArray<T = ArrayState>(
    target: string | ArrayController,
    pick?: StateSelector<ArrayState, T>,
    eq?: (a: T, b: T) => boolean,
): UseFormArrayResult<T> {
    const engine = useFormEngine();
    const scope = useFormScope();
    const controller = resolveArrayController(target, engine, scope);

    const selector = useMemoizedSelector<ArrayState, T>(pick);

    const subscribe = useCallback(
        (listener: () => void) => subscribeShared(controller, listener),
        [controller],
    );
    const getSnapshot = useCallback(() => controller.get(), [controller]);
    const actions = useMemo(
        () => ({
            keyAt: (index: number) => controller.keyAt(index),
            indexOf: (key: RowKey) => controller.indexOf(key),
            set: (
                target: number | RowKey,
                value: Json,
                opts?: ArrayMutationOptions,
            ) => controller.set(target, value, opts),
            append: (value?: Json, opts?: ArrayMutationOptions) =>
                controller.append(value, opts),
            insert: (
                index: number,
                value?: Json,
                opts?: ArrayMutationOptions,
            ) => controller.insert(index, value, opts),
            remove: (index: number, opts?: ArrayMutationOptions) =>
                controller.remove(index, opts),
            move: (from: number, to: number, opts?: ArrayMutationOptions) =>
                controller.move(from, to, opts),
            swap: (a: number, b: number, opts?: ArrayMutationOptions) =>
                controller.swap(a, b, opts),
            row: (index: number) => controller.row(index),
        }),
        [controller],
    );

    const state = useExternalStoreWithSelector(
        subscribe,
        getSnapshot,
        getSnapshot,
        selector,
        eq ?? Object.is,
    );

    return {
        state,
        controller,
        ...actions,
    };
}

// ─── useFormScopeController / useFormContent / useFormDynamicGroup ───────────────────────

export function useFormScopeController(target?: string | ScopeController): {
    readonly state: ScopeState;
    readonly controller: ScopeController;
} {
    const engine = useFormEngine();
    const currentScope = useFormScope();
    const controller = useMemo<ScopeController>(() => {
        if (target && typeof target !== "string") return target;
        if (typeof target === "string") {
            return currentScope && isRelativePath(target)
                ? engine.scope(
                      resolveRelativeDataPath(currentScope.path, target),
                  )
                : engine.scope(target);
        }
        if (currentScope) return currentScope;
        throw new Error(
            "@formgraph/react: useFormScopeController() requires a target path/controller or an enclosing <ScopeProvider>.",
        );
    }, [currentScope, engine, target]);

    const state = useReadable(controller);
    return { state, controller };
}

export function useFormContent(target: string | ContentController): {
    readonly state: ContentState;
    readonly controller: ContentController;
} {
    const engine = useFormEngine();
    const controller =
        typeof target === "string" ? engine.content(target) : target;
    const state = useReadable(controller);
    return { state, controller };
}

export function useFormDynamicGroup(target: string | DynamicGroupController): {
    readonly state: DynamicGroupState;
    readonly controller: DynamicGroupController;
} {
    const engine = useFormEngine();
    const controller =
        typeof target === "string" ? engine.dynamicGroup(target) : target;
    const state = useReadable(controller.state);
    return { state, controller };
}

// ─── useFormWizard ───────────────────────────────────────────────────────────────

export interface UseFormWizardResult {
    readonly steps: readonly StepInfo[];
    readonly current: number;
    readonly canNext: boolean;
    readonly canPrev: boolean;
    readonly next: (opts?: {
        readonly confirm?: boolean;
    }) => Promise<WizardNextResult>;
    readonly prev: () => boolean;
    readonly goTo: (step: number | DataPath) => boolean;
    readonly controller: WizardController;
}

export function useFormWizard(): UseFormWizardResult {
    const engine = useFormEngine();
    const controller = useMemo<WizardController>(() => {
        const candidate = engine as { wizard?: () => WizardController };
        if (typeof candidate.wizard !== "function") {
            throw new Error(
                "@formgraph/react: useFormWizard() requires the wizard plugin to be installed on the FormEngine.",
            );
        }
        return candidate.wizard();
    }, [engine]);

    const steps = useReadable(controller.steps);
    const current = useReadable(controller.current);
    const canNext = useReadable(controller.canNext);
    const canPrev = useReadable(controller.canPrev);
    const actions = useMemo(
        () => ({
            next: (opts?: { readonly confirm?: boolean }) =>
                controller.next(opts),
            prev: () => controller.prev(),
            goTo: (step: number | DataPath) => controller.goTo(step),
        }),
        [controller],
    );

    return {
        steps,
        current,
        canNext,
        canPrev,
        ...actions,
        controller,
    };
}

// ─── useTracked (03 §2.6 read observer) ──────────────────────────────────────

/**
 * Evaluates `fn` inside `observeReads(fn)`, subscribes dynamically to every
 * `Readable` read during evaluation, and re-renders only when the computed
 * result changes according to `eq` (default `Object.is`).
 */
export function useTracked<T>(
    fn: () => T,
    eq: (a: T, b: T) => boolean = Object.is,
): T {
    const stateRef = useRef<{
        initialized: boolean;
        dirty: boolean;
        value: T;
        fn: () => T;
        eq: (a: T, b: T) => boolean;
        reads: Set<Readable<unknown>>;
        subs: Map<Readable<unknown>, () => void>;
        onStoreChange: (() => void) | null;
    }>({
        initialized: false,
        dirty: true,
        value: undefined as unknown as T,
        fn,
        eq,
        reads: new Set(),
        subs: new Map(),
        onStoreChange: null,
    });

    const syncSubscriptions = (nextReads: Set<Readable<unknown>>) => {
        const st = stateRef.current;
        st.reads = nextReads;
        if (!st.onStoreChange) return;

        // Unsubscribe handles no longer read.
        for (const [readable, unsub] of st.subs) {
            if (!nextReads.has(readable)) {
                unsub();
                st.subs.delete(readable);
            }
        }
        // Subscribe newly read handles.
        const notify = () => {
            st.dirty = true;
            st.onStoreChange?.();
        };
        for (const readable of nextReads) {
            if (!st.subs.has(readable)) {
                st.subs.set(readable, readable.subscribe(notify));
            }
        }
    };

    const subscribe = useCallback((onStoreChange: () => void) => {
        const st = stateRef.current;
        st.onStoreChange = onStoreChange;
        // Mark dirty so React's post-subscribe consistency check re-verifies
        // against any mutation that occurred between render and subscribe.
        st.dirty = true;
        const notify = () => {
            st.dirty = true;
            st.onStoreChange?.();
        };
        for (const readable of st.reads) {
            if (!st.subs.has(readable)) {
                st.subs.set(readable, readable.subscribe(notify));
            }
        }
        return () => {
            for (const unsub of st.subs.values()) {
                unsub();
            }
            st.subs.clear();
            if (st.onStoreChange === onStoreChange) {
                st.onStoreChange = null;
            }
        };
    }, []);

    const getSnapshot = (): T => {
        const st = stateRef.current;
        const callbacksChanged = !Object.is(st.fn, fn) || !Object.is(st.eq, eq);
        if (st.initialized && !st.dirty && !callbacksChanged) {
            return st.value;
        }

        const reads = new Set<Readable<unknown>>();
        const nextValue = observeReads(fn, (readable) => {
            reads.add(readable);
        });
        syncSubscriptions(reads);
        st.dirty = false;
        st.fn = fn;
        st.eq = eq;

        if (st.initialized && eq(st.value, nextValue)) {
            return st.value;
        }
        st.initialized = true;
        st.value = nextValue;
        return nextValue;
    };

    const getServerSnapshot = (): T =>
        observeReads(fn, () => {
            // Server snapshots do not attach subscriptions.
        });

    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// ─── useRegisterElement (§8 focus targets) ───────────────────────────────────

/**
 * Returns a stable React ref callback that registers the mounted element with
 * `controller.registerElement(el)` and unregisters on unmount or ref change.
 */
export function useRegisterElement(controller: {
    registerElement(el: unknown): () => void;
}): (el: unknown) => void {
    const unregRef = useRef<(() => void) | null>(null);
    const elRef = useRef<unknown>(null);

    useEffect(() => {
        // Re-register if controller identity changed while element stayed mounted.
        if (elRef.current !== null) {
            unregRef.current?.();
            unregRef.current = controller.registerElement(elRef.current);
        }
        return () => {
            unregRef.current?.();
            unregRef.current = null;
        };
    }, [controller]);

    return useCallback(
        (el: unknown) => {
            if (Object.is(elRef.current, el)) return;
            unregRef.current?.();
            unregRef.current = null;
            elRef.current = el;
            if (el !== null && el !== undefined) {
                unregRef.current = controller.registerElement(el);
            }
        },
        [controller],
    );
}
