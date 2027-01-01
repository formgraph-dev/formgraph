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
import type { FormEngine } from "@formgraph/engine/core";
import type { DataPath, Json, RowKey } from "@formgraph/schema";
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

import { useFormEngineRef, useFormScope } from "./context.js";

export { shallowEqual, type SelectorPath, type SelectorPathValue };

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

// ─── useFormField ────────────────────────────────────────────────────────────────

export interface UseFormFieldResult<V = Json, T = FieldState<V>> {
    readonly state: Readonly<ShallowRef<T>>;
    readonly setValue: (value: V) => void;
    readonly onChange: (value: V) => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
    readonly ids: ComputedRef<FieldIds>;
    readonly controller: ComputedRef<FieldController<V>>;
    readonly registerElement: (el: unknown) => void;
}

export function useFormField<V = Json>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
): UseFormFieldResult<V, FieldState<V>>;
export function useFormField<
    V = Json,
    K extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
    key: K,
    eq?: (a: FieldState<V>[K], b: FieldState<V>[K]) => boolean,
): UseFormFieldResult<V, FieldState<V>[K]>;
export function useFormField<
    V = Json,
    const K1 extends keyof FieldState<V> = keyof FieldState<V>,
>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
    path: readonly [K1],
    eq?: (a: FieldState<V>[K1], b: FieldState<V>[K1]) => boolean,
): UseFormFieldResult<V, FieldState<V>[K1]>;
export function useFormField<
    V,
    const K1 extends keyof FieldState<V>,
    const K2 extends NestedKeyOf<FieldState<V>[K1]>,
>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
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
    target: MaybeRefOrGetter<string | FieldController<V>>,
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
    target: MaybeRefOrGetter<string | FieldController<V>>,
    path: readonly [K1, K2, K3, K4],
    eq?: (
        a: SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>,
        b: SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>,
    ) => boolean,
): UseFormFieldResult<V, SelectorPathValue<FieldState<V>, [K1, K2, K3, K4]>>;
export function useFormField<V = Json, T = FieldState<V>>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
    select: (state: FieldState<V>) => T,
    eq?: (a: T, b: T) => boolean,
): UseFormFieldResult<V, T>;
export function useFormField<V = Json, T = FieldState<V>>(
    target: MaybeRefOrGetter<string | FieldController<V>>,
    selectOrKey?: StateSelector<FieldState<V>, T>,
    eq?: (a: T, b: T) => boolean,
): UseFormFieldResult<V, T> {
    const engineRef = useFormEngineRef();
    const scope = useFormScope();

    const controller = computed<FieldController<V>>(() =>
        resolveFieldController<V>(
            toValue(target),
            engineRef.value,
            scope.value,
        ),
    );

    const selector = resolveStateSelector<FieldState<V>, T>(selectOrKey);

    const state = useExternalStoreWithSelector<FieldState<V>, T>(
        () => controller.value,
        () => selector,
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

// ─── useFormState ─────────────────────────────────────────────────────────────────

export function useFormState(): Readonly<ShallowRef<FormState>>;
export function useFormState<K extends keyof FormState>(
    key: K,
    eq?: (a: FormState[K], b: FormState[K]) => boolean,
): Readonly<ShallowRef<FormState[K]>>;
export function useFormState<const K1 extends keyof FormState>(
    path: readonly [K1],
    eq?: (a: FormState[K1], b: FormState[K1]) => boolean,
): Readonly<ShallowRef<FormState[K1]>>;
export function useFormState<
    const K1 extends keyof FormState,
    const K2 extends NestedKeyOf<FormState[K1]>,
>(
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<FormState, [K1, K2]>,
        b: SelectorPathValue<FormState, [K1, K2]>,
    ) => boolean,
): Readonly<ShallowRef<SelectorPathValue<FormState, [K1, K2]>>>;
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
): Readonly<ShallowRef<SelectorPathValue<FormState, [K1, K2, K3]>>>;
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
): Readonly<ShallowRef<SelectorPathValue<FormState, [K1, K2, K3, K4]>>>;
export function useFormState<T>(
    select: (state: FormState) => T,
    eq?: (a: T, b: T) => boolean,
): Readonly<ShallowRef<T>>;
export function useFormState<T = FormState>(
    selectOrKey?: StateSelector<FormState, T>,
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
    const selector = resolveStateSelector<FormState, T>(selectOrKey);
    return useExternalStoreWithSelector<FormState, T>(
        () => formReadable.value,
        () => selector,
        () => eq ?? Object.is,
    );
}

// ─── useFormScopeController ──────────────────────────────────────────────────────

export function useFormScopeController(
    target?: MaybeRefOrGetter<string | ScopeController>,
): {
    readonly state: Readonly<ShallowRef<ScopeState>>;
    readonly controller: ComputedRef<ScopeController>;
};
export function useFormScopeController<K extends keyof ScopeState>(
    target: MaybeRefOrGetter<string | ScopeController> | undefined,
    key: K,
    eq?: (a: ScopeState[K], b: ScopeState[K]) => boolean,
): {
    readonly state: Readonly<ShallowRef<ScopeState[K]>>;
    readonly controller: ComputedRef<ScopeController>;
};
export function useFormScopeController<const K1 extends keyof ScopeState>(
    target: MaybeRefOrGetter<string | ScopeController> | undefined,
    path: readonly [K1],
    eq?: (a: ScopeState[K1], b: ScopeState[K1]) => boolean,
): {
    readonly state: Readonly<ShallowRef<ScopeState[K1]>>;
    readonly controller: ComputedRef<ScopeController>;
};
export function useFormScopeController<
    const K1 extends keyof ScopeState,
    const K2 extends NestedKeyOf<ScopeState[K1]>,
>(
    target: MaybeRefOrGetter<string | ScopeController> | undefined,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ScopeState, [K1, K2]>,
        b: SelectorPathValue<ScopeState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: Readonly<
        ShallowRef<SelectorPathValue<ScopeState, [K1, K2]>>
    >;
    readonly controller: ComputedRef<ScopeController>;
};
export function useFormScopeController<
    const K1 extends keyof ScopeState,
    const K2 extends NestedKeyOf<ScopeState[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<ScopeState, [K1, K2]>>,
>(
    target: MaybeRefOrGetter<string | ScopeController> | undefined,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<ScopeState, [K1, K2, K3]>,
        b: SelectorPathValue<ScopeState, [K1, K2, K3]>,
    ) => boolean,
): {
    readonly state: Readonly<
        ShallowRef<SelectorPathValue<ScopeState, [K1, K2, K3]>>
    >;
    readonly controller: ComputedRef<ScopeController>;
};
export function useFormScopeController<T>(
    target: MaybeRefOrGetter<string | ScopeController> | undefined,
    select: (state: ScopeState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ScopeController>;
};
export function useFormScopeController<T = ScopeState>(
    target?: MaybeRefOrGetter<string | ScopeController>,
    select?: StateSelector<ScopeState, T>,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ScopeController>;
} {
    const engineRef = useFormEngineRef();
    const parentScope = useFormScope();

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

    const selector = resolveStateSelector<ScopeState, T>(select);
    const state = useExternalStoreWithSelector<ScopeState, T>(
        () => controller.value,
        () => selector,
        () => eq ?? Object.is,
    );

    return { state, controller };
}

// ─── useFormArray ────────────────────────────────────────────────────────────────

export interface UseFormArrayResult<T = ArrayState> {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ArrayController>;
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
    readonly registerElement: (el: unknown) => void;
}

export function useFormArray(
    target: MaybeRefOrGetter<string | ArrayController>,
): UseFormArrayResult<ArrayState>;
export function useFormArray<K extends keyof ArrayState>(
    target: MaybeRefOrGetter<string | ArrayController>,
    key: K,
    eq?: (a: ArrayState[K], b: ArrayState[K]) => boolean,
): UseFormArrayResult<ArrayState[K]>;
export function useFormArray<const K1 extends keyof ArrayState>(
    target: MaybeRefOrGetter<string | ArrayController>,
    path: readonly [K1],
    eq?: (a: ArrayState[K1], b: ArrayState[K1]) => boolean,
): UseFormArrayResult<ArrayState[K1]>;
export function useFormArray<
    const K1 extends keyof ArrayState,
    const K2 extends NestedKeyOf<ArrayState[K1]>,
>(
    target: MaybeRefOrGetter<string | ArrayController>,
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
    target: MaybeRefOrGetter<string | ArrayController>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<ArrayState, [K1, K2, K3]>,
        b: SelectorPathValue<ArrayState, [K1, K2, K3]>,
    ) => boolean,
): UseFormArrayResult<SelectorPathValue<ArrayState, [K1, K2, K3]>>;
export function useFormArray<T>(
    target: MaybeRefOrGetter<string | ArrayController>,
    select: (state: ArrayState) => T,
    eq?: (a: T, b: T) => boolean,
): UseFormArrayResult<T>;
export function useFormArray<T = ArrayState>(
    target: MaybeRefOrGetter<string | ArrayController>,
    select?: StateSelector<ArrayState, T>,
    eq?: (a: T, b: T) => boolean,
): UseFormArrayResult<T> {
    const engineRef = useFormEngineRef();
    const scope = useFormScope();

    const controller = computed<ArrayController>(() =>
        resolveArrayController(toValue(target), engineRef.value, scope.value),
    );

    const selector = resolveStateSelector<ArrayState, T>(select);
    const state = useExternalStoreWithSelector<ArrayState, T>(
        () => controller.value,
        () => selector,
        () => eq ?? Object.is,
    );

    const registerElement = useRegisterElement(controller);

    return {
        state,
        controller,
        keyAt: (index: number) => controller.value.keyAt(index),
        indexOf: (key: RowKey) => controller.value.indexOf(key),
        set: (
            target: number | RowKey,
            value: Json,
            opts?: ArrayMutationOptions,
        ) => {
            controller.value.set(target, value, opts);
        },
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

// ─── useFormDynamicGroup ─────────────────────────────────────────────────────────

export function useFormDynamicGroup(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
): {
    readonly state: Readonly<ShallowRef<DynamicGroupState>>;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useFormDynamicGroup<K extends keyof DynamicGroupState>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    key: K,
    eq?: (a: DynamicGroupState[K], b: DynamicGroupState[K]) => boolean,
): {
    readonly state: Readonly<ShallowRef<DynamicGroupState[K]>>;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useFormDynamicGroup<const K1 extends keyof DynamicGroupState>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    path: readonly [K1],
    eq?: (a: DynamicGroupState[K1], b: DynamicGroupState[K1]) => boolean,
): {
    readonly state: Readonly<ShallowRef<DynamicGroupState[K1]>>;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useFormDynamicGroup<
    const K1 extends keyof DynamicGroupState,
    const K2 extends NestedKeyOf<DynamicGroupState[K1]>,
>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<DynamicGroupState, [K1, K2]>,
        b: SelectorPathValue<DynamicGroupState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: Readonly<
        ShallowRef<SelectorPathValue<DynamicGroupState, [K1, K2]>>
    >;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useFormDynamicGroup<
    const K1 extends keyof DynamicGroupState,
    const K2 extends NestedKeyOf<DynamicGroupState[K1]>,
    const K3 extends NestedKeyOf<
        SelectorPathValue<DynamicGroupState, [K1, K2]>
    >,
>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<DynamicGroupState, [K1, K2, K3]>,
        b: SelectorPathValue<DynamicGroupState, [K1, K2, K3]>,
    ) => boolean,
): {
    readonly state: Readonly<
        ShallowRef<SelectorPathValue<DynamicGroupState, [K1, K2, K3]>>
    >;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useFormDynamicGroup<T>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    select: (state: DynamicGroupState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<DynamicGroupController>;
};
export function useFormDynamicGroup<T = DynamicGroupState>(
    target: MaybeRefOrGetter<string | DynamicGroupController>,
    select?: StateSelector<DynamicGroupState, T>,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<DynamicGroupController>;
} {
    const engineRef = useFormEngineRef();
    const scope = useFormScope();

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

    const selector = resolveStateSelector<DynamicGroupState, T>(select);
    const state = useExternalStoreWithSelector<DynamicGroupState, T>(
        () => controller.value.state,
        () => selector,
        () => eq ?? Object.is,
    );

    return { state, controller };
}

// ─── useFormContent ──────────────────────────────────────────────────────────────

export interface UseFormContentScopeOptions {
    readonly scopePath?: MaybeRefOrGetter<DataPath | undefined>;
}

export function useFormContent(
    target: MaybeRefOrGetter<string | ContentController>,
    scope?: DataPath | Ref<DataPath | undefined> | UseFormContentScopeOptions,
): {
    readonly state: Readonly<ShallowRef<ContentState>>;
    readonly controller: ComputedRef<ContentController>;
};
export function useFormContent<const K1 extends keyof ContentState>(
    target: MaybeRefOrGetter<string | ContentController>,
    path: readonly [K1],
    eq?: (a: ContentState[K1], b: ContentState[K1]) => boolean,
): {
    readonly state: Readonly<ShallowRef<ContentState[K1]>>;
    readonly controller: ComputedRef<ContentController>;
};
export function useFormContent<
    const K1 extends keyof ContentState,
    const K2 extends NestedKeyOf<ContentState[K1]>,
>(
    target: MaybeRefOrGetter<string | ContentController>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ContentState, [K1, K2]>,
        b: SelectorPathValue<ContentState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: Readonly<
        ShallowRef<SelectorPathValue<ContentState, [K1, K2]>>
    >;
    readonly controller: ComputedRef<ContentController>;
};
export function useFormContent<T>(
    target: MaybeRefOrGetter<string | ContentController>,
    select: (state: ContentState) => T,
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ContentController>;
};
export function useFormContent<T = ContentState>(
    target: MaybeRefOrGetter<string | ContentController>,
    selectOrScope?:
        | DataPath
        | Ref<DataPath | undefined>
        | UseFormContentScopeOptions
        | readonly string[]
        | ((state: ContentState) => T),
    eq?: (a: T, b: T) => boolean,
): {
    readonly state: Readonly<ShallowRef<T>>;
    readonly controller: ComputedRef<ContentController>;
} {
    const engineRef = useFormEngineRef();
    const isSelector =
        typeof selectOrScope === "function" || Array.isArray(selectOrScope);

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

    const selector = resolveStateSelector<ContentState, T>(
        isSelector
            ? (selectOrScope as
                  | readonly string[]
                  | ((state: ContentState) => T))
            : undefined,
    );
    const state = useExternalStoreWithSelector<ContentState, T>(
        () => controller.value,
        () => selector,
        () => eq ?? Object.is,
    );

    return { state, controller };
}

// ─── useFormWizard ───────────────────────────────────────────────────────────────

export interface UseFormWizardResult {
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

export function useFormWizard(): UseFormWizardResult {
    const engineRef = useFormEngineRef();
    const controllerRef = computed<WizardController>(() => {
        const engine = engineRef.value as FormEngine & {
            wizard?: () => WizardController;
        };
        if (typeof engine.wizard !== "function") {
            throw new Error(
                "@formgraph/vue: useFormWizard() requires the wizard plugin to be installed on the engine.",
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
