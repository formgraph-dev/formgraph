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
import {
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    type Accessor,
} from "solid-js";

import { useFormEngineAccessor, useFormScope } from "./context.js";

export { shallowEqual, type SelectorPath, type SelectorPathValue };

export type MaybeAccessor<T> = T | Accessor<T>;

function resolveValue<T>(input: MaybeAccessor<T>): T {
    return typeof input === "function" ? (input as Accessor<T>)() : input;
}

function isRelativePath(path: string): boolean {
    return (
        path.startsWith("./") ||
        path.startsWith("../") ||
        path === "." ||
        path === ".."
    );
}

/**
 * Subscribes a SolidJS reactive owner to any `Readable<T>` handle.
 *
 * Synchronously initializes from `readable.get()` for SSR parity (no effect
 * runs during SSR, so zero subscriptions leak), reacts synchronously when the
 * `readable` accessor changes, and automatically unsubscribes on owner cleanup.
 */
export function useReadable<T>(
    readable: MaybeAccessor<Readable<T>>,
): Accessor<T> {
    const [state, setState] = createSignal<T>(
        () => resolveValue(readable).get(),
        { equals: Object.is },
    );

    createEffect(
        () => resolveValue(readable),
        (nextReadable) => {
            const unsubscribe = subscribeShared(nextReadable, () => {
                setState(() => nextReadable.get());
            });
            setState(() => nextReadable.get());
            return unsubscribe;
        },
    );

    return state;
}

/**
 * Selector-aware external store subscription for SolidJS 2.
 *
 * Tracks both the underlying `Readable<S>` snapshot and any Solid signals
 * captured inside `selector`, preserving referential stability whenever
 * `eq(prev, next)` holds.
 */
function useExternalStoreWithSelector<S, T>(
    readableGetter: () => Readable<S>,
    selectorGetter: () => (snapshot: S) => T,
    eqGetter: () => (a: T, b: T) => boolean,
): Accessor<T> {
    const snapshot = useReadable(readableGetter);
    return createMemo<T>(() => selectorGetter()(snapshot()), {
        equals: (a, b) => eqGetter()(a, b),
    });
}

// ─── useRegisterElement ──────────────────────────────────────────────────────

/**
 * Returns a Solid `ref` callback that registers an element with a controller
 * and automatically unregisters it when the element changes, the controller
 * changes, or the owning Solid scope disposes.
 */
export function useRegisterElement<TElement = unknown>(
    controller: MaybeAccessor<{
        readonly registerElement: (el: TElement) => () => void;
    }>,
): (el: TElement | null | undefined) => void {
    let currentEl: TElement | null | undefined = null;
    let unregister: (() => void) | null = null;

    const cleanup = () => {
        unregister?.();
        unregister = null;
    };

    createEffect(
        () => resolveValue(controller),
        (ctrl) => {
            cleanup();
            if (currentEl != null) {
                unregister = ctrl.registerElement(currentEl);
            }
            return cleanup;
        },
    );

    onCleanup(() => {
        cleanup();
        currentEl = null;
    });

    return (el: TElement | null | undefined) => {
        if (Object.is(currentEl, el)) return;
        cleanup();
        currentEl = el;
        if (el != null) {
            unregister = resolveValue(controller).registerElement(el);
        }
    };
}

// ─── useFormField ────────────────────────────────────────────────────────────────

export interface UseFormFieldResult<
    TValue = Json,
    TSelected = FieldState<TValue>,
> {
    readonly state: Accessor<TSelected>;
    readonly setValue: (value: TValue) => void;
    readonly onChange: (value: TValue) => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
    readonly registerElement: (el: unknown) => void;
    readonly ids: Accessor<FieldIds>;
    readonly controller: Accessor<FieldController<TValue>>;
}

function resolveFieldController<TValue>(
    pathOrController: string | FieldController<TValue>,
    engine: FormEngine,
    scope: ScopeController | null,
): FieldController<TValue> {
    if (typeof pathOrController !== "string") {
        return pathOrController;
    }
    if (scope && isRelativePath(pathOrController)) {
        return engine.field(
            resolveRelativeDataPath(scope.path, pathOrController),
        ) as unknown as FieldController<TValue>;
    }
    return engine.field(pathOrController) as unknown as FieldController<TValue>;
}

export function useFormField<TValue = Json>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
): UseFormFieldResult<TValue, FieldState<TValue>>;
export function useFormField<
    TValue = Json,
    K extends keyof FieldState<TValue> = keyof FieldState<TValue>,
>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    key: K,
    eq?: (a: FieldState<TValue>[K], b: FieldState<TValue>[K]) => boolean,
): UseFormFieldResult<TValue, FieldState<TValue>[K]>;
export function useFormField<
    TValue = Json,
    const K1 extends keyof FieldState<TValue> = keyof FieldState<TValue>,
>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    path: readonly [K1],
    eq?: (a: FieldState<TValue>[K1], b: FieldState<TValue>[K1]) => boolean,
): UseFormFieldResult<TValue, FieldState<TValue>[K1]>;
export function useFormField<
    TValue,
    const K1 extends keyof FieldState<TValue>,
    const K2 extends NestedKeyOf<FieldState<TValue>[K1]>,
>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<FieldState<TValue>, [K1, K2]>,
        b: SelectorPathValue<FieldState<TValue>, [K1, K2]>,
    ) => boolean,
): UseFormFieldResult<TValue, SelectorPathValue<FieldState<TValue>, [K1, K2]>>;
export function useFormField<
    TValue,
    const K1 extends keyof FieldState<TValue>,
    const K2 extends NestedKeyOf<FieldState<TValue>[K1]>,
    const K3 extends NestedKeyOf<
        SelectorPathValue<FieldState<TValue>, [K1, K2]>
    >,
>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<FieldState<TValue>, [K1, K2, K3]>,
        b: SelectorPathValue<FieldState<TValue>, [K1, K2, K3]>,
    ) => boolean,
): UseFormFieldResult<
    TValue,
    SelectorPathValue<FieldState<TValue>, [K1, K2, K3]>
>;
export function useFormField<
    TValue,
    const K1 extends keyof FieldState<TValue>,
    const K2 extends NestedKeyOf<FieldState<TValue>[K1]>,
    const K3 extends NestedKeyOf<
        SelectorPathValue<FieldState<TValue>, [K1, K2]>
    >,
    const K4 extends NestedKeyOf<
        SelectorPathValue<FieldState<TValue>, [K1, K2, K3]>
    >,
>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    path: readonly [K1, K2, K3, K4],
    eq?: (
        a: SelectorPathValue<FieldState<TValue>, [K1, K2, K3, K4]>,
        b: SelectorPathValue<FieldState<TValue>, [K1, K2, K3, K4]>,
    ) => boolean,
): UseFormFieldResult<
    TValue,
    SelectorPathValue<FieldState<TValue>, [K1, K2, K3, K4]>
>;
export function useFormField<TValue = Json, TSelected = FieldState<TValue>>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    select: (state: FieldState<TValue>) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): UseFormFieldResult<TValue, TSelected>;
export function useFormField<TValue = Json, TSelected = FieldState<TValue>>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    selectOrKey?: StateSelector<FieldState<TValue>, TSelected>,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): UseFormFieldResult<TValue, TSelected> {
    const engineAccessor = useFormEngineAccessor();
    const scopeAccessor = useFormScope();

    const controller = createMemo<FieldController<TValue>>(() =>
        resolveFieldController<TValue>(
            resolveValue(pathOrController),
            engineAccessor(),
            scopeAccessor(),
        ),
    );

    const selector = resolveStateSelector<FieldState<TValue>, TSelected>(
        selectOrKey,
    );

    const state = useExternalStoreWithSelector<FieldState<TValue>, TSelected>(
        () => controller(),
        () => selector,
        () => eq,
    );

    const ids = createMemo<FieldIds>(() => controller().ids);
    const registerElement = useRegisterElement<unknown>(() => controller());

    return {
        state,
        setValue: (value: TValue) => controller().set(value),
        onChange: (value: TValue) => controller().handlers.onChange(value),
        onFocus: () => controller().handlers.onFocus(),
        onBlur: () => controller().handlers.onBlur(),
        registerElement,
        ids,
        controller,
    };
}

// ─── useFormState ─────────────────────────────────────────────────────────────────

export function useFormState(): Accessor<FormState>;
export function useFormState<K extends keyof FormState>(
    key: K,
    eq?: (a: FormState[K], b: FormState[K]) => boolean,
): Accessor<FormState[K]>;
export function useFormState<const K1 extends keyof FormState>(
    path: readonly [K1],
    eq?: (a: FormState[K1], b: FormState[K1]) => boolean,
): Accessor<FormState[K1]>;
export function useFormState<
    const K1 extends keyof FormState,
    const K2 extends NestedKeyOf<FormState[K1]>,
>(
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<FormState, [K1, K2]>,
        b: SelectorPathValue<FormState, [K1, K2]>,
    ) => boolean,
): Accessor<SelectorPathValue<FormState, [K1, K2]>>;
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
): Accessor<SelectorPathValue<FormState, [K1, K2, K3]>>;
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
): Accessor<SelectorPathValue<FormState, [K1, K2, K3, K4]>>;
export function useFormState<TSelected>(
    select: (state: FormState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): Accessor<TSelected>;
export function useFormState<TSelected = FormState>(
    selectOrKey?: StateSelector<FormState, TSelected>,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): Accessor<TSelected> {
    const engineAccessor = useFormEngineAccessor();
    const formReadable = createMemo<Readable<FormState>>(() => {
        const engine = engineAccessor();
        return {
            get: () => engine.getFormState(),
            subscribe: (listener: () => void) => engine.subscribeForm(listener),
        };
    });
    const selector = resolveStateSelector<FormState, TSelected>(selectOrKey);
    return useExternalStoreWithSelector<FormState, TSelected>(
        () => formReadable(),
        () => selector,
        () => eq,
    );
}

// ─── useFormScopeController ──────────────────────────────────────────────────────

export function useFormScopeController(
    pathOrController?: MaybeAccessor<DataPath | ScopeController | undefined>,
): {
    readonly state: Accessor<ScopeState>;
    readonly controller: Accessor<ScopeController>;
};
export function useFormScopeController<K extends keyof ScopeState>(
    pathOrController: MaybeAccessor<DataPath | ScopeController | undefined>,
    key: K,
    eq?: (a: ScopeState[K], b: ScopeState[K]) => boolean,
): {
    readonly state: Accessor<ScopeState[K]>;
    readonly controller: Accessor<ScopeController>;
};
export function useFormScopeController<const K1 extends keyof ScopeState>(
    pathOrController: MaybeAccessor<DataPath | ScopeController | undefined>,
    path: readonly [K1],
    eq?: (a: ScopeState[K1], b: ScopeState[K1]) => boolean,
): {
    readonly state: Accessor<ScopeState[K1]>;
    readonly controller: Accessor<ScopeController>;
};
export function useFormScopeController<
    const K1 extends keyof ScopeState,
    const K2 extends NestedKeyOf<ScopeState[K1]>,
>(
    pathOrController: MaybeAccessor<DataPath | ScopeController | undefined>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ScopeState, [K1, K2]>,
        b: SelectorPathValue<ScopeState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: Accessor<SelectorPathValue<ScopeState, [K1, K2]>>;
    readonly controller: Accessor<ScopeController>;
};
export function useFormScopeController<
    const K1 extends keyof ScopeState,
    const K2 extends NestedKeyOf<ScopeState[K1]>,
    const K3 extends NestedKeyOf<SelectorPathValue<ScopeState, [K1, K2]>>,
>(
    pathOrController: MaybeAccessor<DataPath | ScopeController | undefined>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<ScopeState, [K1, K2, K3]>,
        b: SelectorPathValue<ScopeState, [K1, K2, K3]>,
    ) => boolean,
): {
    readonly state: Accessor<SelectorPathValue<ScopeState, [K1, K2, K3]>>;
    readonly controller: Accessor<ScopeController>;
};
export function useFormScopeController<TSelected>(
    pathOrController: MaybeAccessor<DataPath | ScopeController | undefined>,
    select: (state: ScopeState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ScopeController>;
};
export function useFormScopeController<TSelected = ScopeState>(
    pathOrController?: MaybeAccessor<DataPath | ScopeController | undefined>,
    select?: StateSelector<ScopeState, TSelected>,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ScopeController>;
} {
    const engineAccessor = useFormEngineAccessor();
    const parentScopeAccessor = useFormScope();

    const controller = createMemo<ScopeController>(() => {
        const input =
            pathOrController === undefined
                ? undefined
                : resolveValue(pathOrController);
        if (input === undefined) {
            return parentScopeAccessor() ?? engineAccessor().scope("");
        }
        if (typeof input !== "string") {
            return input;
        }
        const parent = parentScopeAccessor();
        if (parent && isRelativePath(input)) {
            return engineAccessor().scope(
                resolveRelativeDataPath(parent.path, input),
            );
        }
        return engineAccessor().scope(input);
    });

    const selector = resolveStateSelector<ScopeState, TSelected>(select);
    const state = useExternalStoreWithSelector<ScopeState, TSelected>(
        () => controller(),
        () => selector,
        () => eq,
    );

    return { state, controller };
}

// ─── useFormArray ────────────────────────────────────────────────────────────────

export interface UseFormArrayResult<TSelected = ArrayState> {
    readonly state: Accessor<TSelected>;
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
    readonly controller: Accessor<ArrayController>;
}

export function useFormArray(
    pathOrController: MaybeAccessor<string | ArrayController>,
): UseFormArrayResult<ArrayState>;
export function useFormArray<K extends keyof ArrayState>(
    pathOrController: MaybeAccessor<string | ArrayController>,
    key: K,
    eq?: (a: ArrayState[K], b: ArrayState[K]) => boolean,
): UseFormArrayResult<ArrayState[K]>;
export function useFormArray<const K1 extends keyof ArrayState>(
    pathOrController: MaybeAccessor<string | ArrayController>,
    path: readonly [K1],
    eq?: (a: ArrayState[K1], b: ArrayState[K1]) => boolean,
): UseFormArrayResult<ArrayState[K1]>;
export function useFormArray<
    const K1 extends keyof ArrayState,
    const K2 extends NestedKeyOf<ArrayState[K1]>,
>(
    pathOrController: MaybeAccessor<string | ArrayController>,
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
    pathOrController: MaybeAccessor<string | ArrayController>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<ArrayState, [K1, K2, K3]>,
        b: SelectorPathValue<ArrayState, [K1, K2, K3]>,
    ) => boolean,
): UseFormArrayResult<SelectorPathValue<ArrayState, [K1, K2, K3]>>;
export function useFormArray<TSelected>(
    pathOrController: MaybeAccessor<string | ArrayController>,
    select: (state: ArrayState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): UseFormArrayResult<TSelected>;
export function useFormArray<TSelected = ArrayState>(
    pathOrController: MaybeAccessor<string | ArrayController>,
    select?: StateSelector<ArrayState, TSelected>,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): UseFormArrayResult<TSelected> {
    const engineAccessor = useFormEngineAccessor();
    const scopeAccessor = useFormScope();

    const controller = createMemo<ArrayController>(() => {
        const input = resolveValue(pathOrController);
        if (typeof input !== "string") {
            return input;
        }
        const scope = scopeAccessor();
        if (scope && isRelativePath(input)) {
            return engineAccessor().array(
                resolveRelativeDataPath(scope.path, input),
            );
        }
        return engineAccessor().array(input);
    });

    const selector = resolveStateSelector<ArrayState, TSelected>(select);
    const state = useExternalStoreWithSelector<ArrayState, TSelected>(
        () => controller(),
        () => selector,
        () => eq,
    );

    const registerElement = useRegisterElement<unknown>(() => controller());

    return {
        state,
        keyAt: (index: number) => controller().keyAt(index),
        indexOf: (key: RowKey) => controller().indexOf(key),
        set: (
            target: number | RowKey,
            value: Json,
            opts?: ArrayMutationOptions,
        ) => controller().set(target, value, opts),
        append: (value?: Json, opts?: ArrayMutationOptions) =>
            controller().append(value, opts),
        insert: (index: number, value?: Json, opts?: ArrayMutationOptions) =>
            controller().insert(index, value, opts),
        remove: (index: number, opts?: ArrayMutationOptions) =>
            controller().remove(index, opts),
        move: (from: number, to: number, opts?: ArrayMutationOptions) =>
            controller().move(from, to, opts),
        swap: (a: number, b: number, opts?: ArrayMutationOptions) =>
            controller().swap(a, b, opts),
        row: (index: number) => controller().row(index),
        registerElement,
        controller,
    };
}

// ─── useFormDynamicGroup ─────────────────────────────────────────────────────────

export function useFormDynamicGroup(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
): {
    readonly state: Accessor<DynamicGroupState>;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useFormDynamicGroup<K extends keyof DynamicGroupState>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    key: K,
    eq?: (a: DynamicGroupState[K], b: DynamicGroupState[K]) => boolean,
): {
    readonly state: Accessor<DynamicGroupState[K]>;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useFormDynamicGroup<const K1 extends keyof DynamicGroupState>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    path: readonly [K1],
    eq?: (a: DynamicGroupState[K1], b: DynamicGroupState[K1]) => boolean,
): {
    readonly state: Accessor<DynamicGroupState[K1]>;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useFormDynamicGroup<
    const K1 extends keyof DynamicGroupState,
    const K2 extends NestedKeyOf<DynamicGroupState[K1]>,
>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<DynamicGroupState, [K1, K2]>,
        b: SelectorPathValue<DynamicGroupState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: Accessor<SelectorPathValue<DynamicGroupState, [K1, K2]>>;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useFormDynamicGroup<
    const K1 extends keyof DynamicGroupState,
    const K2 extends NestedKeyOf<DynamicGroupState[K1]>,
    const K3 extends NestedKeyOf<
        SelectorPathValue<DynamicGroupState, [K1, K2]>
    >,
>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    path: readonly [K1, K2, K3],
    eq?: (
        a: SelectorPathValue<DynamicGroupState, [K1, K2, K3]>,
        b: SelectorPathValue<DynamicGroupState, [K1, K2, K3]>,
    ) => boolean,
): {
    readonly state: Accessor<
        SelectorPathValue<DynamicGroupState, [K1, K2, K3]>
    >;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useFormDynamicGroup<TSelected>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    select: (state: DynamicGroupState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useFormDynamicGroup<TSelected = DynamicGroupState>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    select?: StateSelector<DynamicGroupState, TSelected>,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<DynamicGroupController>;
} {
    const engineAccessor = useFormEngineAccessor();
    const scopeAccessor = useFormScope();

    const controller = createMemo<DynamicGroupController>(() => {
        const input = resolveValue(pathOrController);
        if (typeof input !== "string") {
            return input;
        }
        const scope = scopeAccessor();
        if (scope && isRelativePath(input)) {
            return engineAccessor().dynamicGroup(
                resolveRelativeDataPath(scope.path, input),
            );
        }
        return engineAccessor().dynamicGroup(input);
    });

    const selector = resolveStateSelector<DynamicGroupState, TSelected>(select);
    const state = useExternalStoreWithSelector<DynamicGroupState, TSelected>(
        () => controller().state,
        () => selector,
        () => eq,
    );

    return { state, controller };
}

// ─── useFormContent ──────────────────────────────────────────────────────────────

/**
 * Explicit scope options for `useFormContent(nodeId, { scopePath })`.
 * Keeps scope overrides unambiguous from selector functions (including
 * zero-arity selectors like `useFormContent("note", () => "fixed")`).
 */
export interface UseFormContentScopeOptions {
    readonly scopePath?: MaybeAccessor<DataPath | undefined>;
}

export function useFormContent(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    scope?: DataPath | UseFormContentScopeOptions,
): {
    readonly state: Accessor<ContentState>;
    readonly controller: Accessor<ContentController>;
};
export function useFormContent<const K1 extends keyof ContentState>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    path: readonly [K1],
    eq?: (a: ContentState[K1], b: ContentState[K1]) => boolean,
): {
    readonly state: Accessor<ContentState[K1]>;
    readonly controller: Accessor<ContentController>;
};
export function useFormContent<
    const K1 extends keyof ContentState,
    const K2 extends NestedKeyOf<ContentState[K1]>,
>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ContentState, [K1, K2]>,
        b: SelectorPathValue<ContentState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: Accessor<SelectorPathValue<ContentState, [K1, K2]>>;
    readonly controller: Accessor<ContentController>;
};
export function useFormContent<TSelected>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    select: (state: ContentState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ContentController>;
};
export function useFormContent<const K1 extends keyof ContentState>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    scope: DataPath | UseFormContentScopeOptions,
    path: readonly [K1],
    eq?: (a: ContentState[K1], b: ContentState[K1]) => boolean,
): {
    readonly state: Accessor<ContentState[K1]>;
    readonly controller: Accessor<ContentController>;
};
export function useFormContent<
    const K1 extends keyof ContentState,
    const K2 extends NestedKeyOf<ContentState[K1]>,
>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    scope: DataPath | UseFormContentScopeOptions,
    path: readonly [K1, K2],
    eq?: (
        a: SelectorPathValue<ContentState, [K1, K2]>,
        b: SelectorPathValue<ContentState, [K1, K2]>,
    ) => boolean,
): {
    readonly state: Accessor<SelectorPathValue<ContentState, [K1, K2]>>;
    readonly controller: Accessor<ContentController>;
};
export function useFormContent<TSelected>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    scope: DataPath | UseFormContentScopeOptions,
    select: (state: ContentState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ContentController>;
};
export function useFormContent<TSelected = ContentState>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    selectOrScope?:
        | DataPath
        | UseFormContentScopeOptions
        | readonly string[]
        | ((state: ContentState) => TSelected),
    selectOrEq?:
        | readonly string[]
        | ((state: ContentState) => TSelected)
        | ((a: TSelected, b: TSelected) => boolean),
    maybeEq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ContentController>;
} {
    const engineAccessor = useFormEngineAccessor();
    const activeScopeAccessor = useFormScope();

    let scopeInput: MaybeAccessor<DataPath | undefined> | undefined;
    let rawSelect:
        | readonly string[]
        | ((state: ContentState) => TSelected)
        | undefined;
    let eq: (a: TSelected, b: TSelected) => boolean = Object.is;

    if (typeof selectOrScope === "function" || Array.isArray(selectOrScope)) {
        rawSelect = selectOrScope as
            | readonly string[]
            | ((state: ContentState) => TSelected);
        if (typeof selectOrEq === "function") {
            eq = selectOrEq as (a: TSelected, b: TSelected) => boolean;
        }
    } else if (selectOrScope !== undefined) {
        scopeInput =
            typeof selectOrScope === "string"
                ? selectOrScope
                : (selectOrScope as UseFormContentScopeOptions).scopePath;
        if (typeof selectOrEq === "function" || Array.isArray(selectOrEq)) {
            rawSelect = selectOrEq as
                | readonly string[]
                | ((state: ContentState) => TSelected);
        }
        if (maybeEq) {
            eq = maybeEq;
        }
    }

    const controller = createMemo<ContentController>(() => {
        const input = resolveValue(nodeIdOrController);
        if (typeof input !== "string") {
            return input;
        }
        const resolvedScopePath =
            scopeInput !== undefined
                ? resolveValue(scopeInput)
                : activeScopeAccessor()?.path;
        return engineAccessor().content(input, resolvedScopePath);
    });

    const selector = resolveStateSelector<ContentState, TSelected>(rawSelect);
    const state = useExternalStoreWithSelector<ContentState, TSelected>(
        () => controller(),
        () => selector,
        () => eq,
    );

    return { state, controller };
}

// ─── useFormWizard ───────────────────────────────────────────────────────────────

export interface UseFormWizardResult {
    readonly steps: Accessor<readonly StepInfo[]>;
    readonly current: Accessor<number>;
    readonly canNext: Accessor<boolean>;
    readonly canPrev: Accessor<boolean>;
    readonly next: (opts?: {
        readonly confirm?: boolean;
    }) => Promise<WizardNextResult>;
    readonly prev: () => boolean;
    readonly goTo: (step: number | DataPath) => boolean;
    readonly controller: Accessor<WizardController>;
}

export function useFormWizard(): UseFormWizardResult {
    const engineAccessor = useFormEngineAccessor();
    const controller = createMemo<WizardController>(() => {
        const engine = engineAccessor() as FormEngine & {
            wizard?: () => WizardController;
        };
        if (typeof engine.wizard !== "function") {
            throw new Error(
                "@formgraph/solid: useFormWizard() requires the wizard plugin to be installed on the engine.",
            );
        }
        return engine.wizard();
    });

    const steps = useReadable(() => controller().steps);
    const current = useReadable(() => controller().current);
    const canNext = useReadable(() => controller().canNext);
    const canPrev = useReadable(() => controller().canPrev);

    return {
        steps,
        current,
        canNext,
        canPrev,
        next: (opts) => controller().next(opts),
        prev: () => controller().prev(),
        goTo: (step) => controller().goTo(step),
        controller,
    };
}

// ─── useTracked ──────────────────────────────────────────────────────────────

function sameReadableSet(
    a: ReadonlySet<Readable<unknown>>,
    b: ReadonlySet<Readable<unknown>>,
): boolean {
    if (a.size !== b.size) return false;
    for (const item of a) {
        if (!b.has(item)) return false;
    }
    return true;
}

/**
 * Tracks every `Readable.get()` read inside `fn` via `observeReads` and
 * re-evaluates only when an observed handle changes and `!eq(prev, next)`.
 *
 * SSR-safe: computes synchronously on initial read without registering any
 * subscriptions during SSR.
 */
export function useTracked<T>(
    fn: () => T,
    eq: (a: T, b: T) => boolean = Object.is,
): Accessor<T> {
    const [tick, setTick] = createSignal(0);

    const observed = createMemo(() => {
        tick();
        const reads = new Set<Readable<unknown>>();
        const value = observeReads(fn, (readable) => {
            reads.add(readable);
        });
        return { value, reads };
    });

    const value = createMemo<T>(() => observed().value, { equals: eq });

    const deps = createMemo<ReadonlySet<Readable<unknown>>>(
        () => observed().reads,
        { equals: sameReadableSet },
    );

    createEffect(
        () => deps(),
        (activeDeps) => {
            if (activeDeps.size === 0) return undefined;
            const unsubs: (() => void)[] = [];
            for (const dep of activeDeps) {
                unsubs.push(
                    subscribeShared(dep, () => {
                        setTick((n) => n + 1);
                    }),
                );
            }
            return () => {
                for (const u of unsubs) u();
            };
        },
    );

    return value;
}
