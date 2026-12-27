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
import {
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    type Accessor,
} from "solid-js";

import { useFormEngineAccessor, useScope } from "./context.js";

export { shallowEqual };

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

// ─── useField ────────────────────────────────────────────────────────────────

export interface UseFieldResult<TValue = Json, TSelected = FieldState<TValue>> {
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

export function useField<TValue = Json>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
): UseFieldResult<TValue, FieldState<TValue>>;
export function useField<
    TValue = Json,
    K extends keyof FieldState<TValue> = keyof FieldState<TValue>,
>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    key: K,
    eq?: (a: FieldState<TValue>[K], b: FieldState<TValue>[K]) => boolean,
): UseFieldResult<TValue, FieldState<TValue>[K]>;
export function useField<TValue = Json, TSelected = FieldState<TValue>>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    select: (state: FieldState<TValue>) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): UseFieldResult<TValue, TSelected>;
export function useField<TValue = Json, TSelected = FieldState<TValue>>(
    pathOrController: MaybeAccessor<string | FieldController<TValue>>,
    selectOrKey?:
        | keyof FieldState<TValue>
        | ((state: FieldState<TValue>) => TSelected),
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): UseFieldResult<TValue, TSelected> {
    const engineAccessor = useFormEngineAccessor();
    const scopeAccessor = useScope();

    const controller = createMemo<FieldController<TValue>>(() =>
        resolveFieldController<TValue>(
            resolveValue(pathOrController),
            engineAccessor(),
            scopeAccessor(),
        ),
    );

    const resolveSelector = (): ((s: FieldState<TValue>) => TSelected) => {
        if (selectOrKey === undefined) {
            return (s) => s as unknown as TSelected;
        }
        if (typeof selectOrKey === "string") {
            const prop = selectOrKey as keyof FieldState<TValue>;
            return (s) => s[prop] as unknown as TSelected;
        }
        return selectOrKey;
    };

    const state = useExternalStoreWithSelector<FieldState<TValue>, TSelected>(
        () => controller(),
        resolveSelector,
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

// ─── useForm ─────────────────────────────────────────────────────────────────

export function useForm(): Accessor<FormState>;
export function useForm<K extends keyof FormState>(
    key: K,
    eq?: (a: FormState[K], b: FormState[K]) => boolean,
): Accessor<FormState[K]>;
export function useForm<TSelected>(
    select: (state: FormState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): Accessor<TSelected>;
export function useForm<TSelected = FormState>(
    selectOrKey?: keyof FormState | ((state: FormState) => TSelected),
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
    const resolveSelector = (): ((s: FormState) => TSelected) => {
        if (selectOrKey === undefined) {
            return (s) => s as unknown as TSelected;
        }
        if (typeof selectOrKey === "string") {
            const prop = selectOrKey as keyof FormState;
            return (s) => s[prop] as unknown as TSelected;
        }
        return selectOrKey;
    };
    return useExternalStoreWithSelector<FormState, TSelected>(
        () => formReadable(),
        resolveSelector,
        () => eq,
    );
}

// ─── useScopeController ──────────────────────────────────────────────────────

export function useScopeController(
    pathOrController?: MaybeAccessor<DataPath | ScopeController | undefined>,
): {
    readonly state: Accessor<ScopeState>;
    readonly controller: Accessor<ScopeController>;
};
export function useScopeController<TSelected>(
    pathOrController: MaybeAccessor<DataPath | ScopeController | undefined>,
    select: (state: ScopeState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ScopeController>;
};
export function useScopeController<TSelected = ScopeState>(
    pathOrController?: MaybeAccessor<DataPath | ScopeController | undefined>,
    select?: (state: ScopeState) => TSelected,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ScopeController>;
} {
    const engineAccessor = useFormEngineAccessor();
    const parentScopeAccessor = useScope();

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

    const state = useExternalStoreWithSelector<ScopeState, TSelected>(
        () => controller(),
        () => select ?? ((s) => s as unknown as TSelected),
        () => eq,
    );

    return { state, controller };
}

// ─── useArray ────────────────────────────────────────────────────────────────

export interface UseArrayResult<TSelected = ArrayState> {
    readonly state: Accessor<TSelected>;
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

export function useArray(
    pathOrController: MaybeAccessor<string | ArrayController>,
): UseArrayResult<ArrayState>;
export function useArray<TSelected>(
    pathOrController: MaybeAccessor<string | ArrayController>,
    select: (state: ArrayState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): UseArrayResult<TSelected>;
export function useArray<TSelected = ArrayState>(
    pathOrController: MaybeAccessor<string | ArrayController>,
    select?: (state: ArrayState) => TSelected,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): UseArrayResult<TSelected> {
    const engineAccessor = useFormEngineAccessor();
    const scopeAccessor = useScope();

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

    const state = useExternalStoreWithSelector<ArrayState, TSelected>(
        () => controller(),
        () => select ?? ((s) => s as unknown as TSelected),
        () => eq,
    );

    const registerElement = useRegisterElement<unknown>(() => controller());

    return {
        state,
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

// ─── useDynamicGroup ─────────────────────────────────────────────────────────

export function useDynamicGroup(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
): {
    readonly state: Accessor<DynamicGroupState>;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useDynamicGroup<TSelected>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    select: (state: DynamicGroupState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<DynamicGroupController>;
};
export function useDynamicGroup<TSelected = DynamicGroupState>(
    pathOrController: MaybeAccessor<string | DynamicGroupController>,
    select?: (state: DynamicGroupState) => TSelected,
    eq: (a: TSelected, b: TSelected) => boolean = Object.is,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<DynamicGroupController>;
} {
    const engineAccessor = useFormEngineAccessor();
    const scopeAccessor = useScope();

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

    const state = useExternalStoreWithSelector<DynamicGroupState, TSelected>(
        () => controller().state,
        () => select ?? ((s) => s as unknown as TSelected),
        () => eq,
    );

    return { state, controller };
}

// ─── useContent ──────────────────────────────────────────────────────────────

/**
 * Explicit scope options for `useContent(nodeId, { scopePath })`.
 * Keeps scope overrides unambiguous from selector functions (including
 * zero-arity selectors like `useContent("note", () => "fixed")`).
 */
export interface UseContentScopeOptions {
    readonly scopePath?: MaybeAccessor<DataPath | undefined>;
}

export function useContent(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    scope?: DataPath | UseContentScopeOptions,
): {
    readonly state: Accessor<ContentState>;
    readonly controller: Accessor<ContentController>;
};
export function useContent<TSelected>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    select: (state: ContentState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ContentController>;
};
export function useContent<TSelected>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    scope: DataPath | UseContentScopeOptions,
    select: (state: ContentState) => TSelected,
    eq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ContentController>;
};
export function useContent<TSelected = ContentState>(
    nodeIdOrController: MaybeAccessor<string | ContentController>,
    selectOrScope?:
        | DataPath
        | UseContentScopeOptions
        | ((state: ContentState) => TSelected),
    selectOrEq?:
        | ((state: ContentState) => TSelected)
        | ((a: TSelected, b: TSelected) => boolean),
    maybeEq?: (a: TSelected, b: TSelected) => boolean,
): {
    readonly state: Accessor<TSelected>;
    readonly controller: Accessor<ContentController>;
} {
    const engineAccessor = useFormEngineAccessor();
    const activeScopeAccessor = useScope();

    let scopeInput: MaybeAccessor<DataPath | undefined> | undefined;
    let select: ((state: ContentState) => TSelected) | undefined;
    let eq: (a: TSelected, b: TSelected) => boolean = Object.is;

    if (typeof selectOrScope === "function") {
        select = selectOrScope;
        if (typeof selectOrEq === "function") {
            eq = selectOrEq as (a: TSelected, b: TSelected) => boolean;
        }
    } else if (selectOrScope !== undefined) {
        scopeInput =
            typeof selectOrScope === "string"
                ? selectOrScope
                : selectOrScope.scopePath;
        if (typeof selectOrEq === "function") {
            select = selectOrEq as (state: ContentState) => TSelected;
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

    const state = useExternalStoreWithSelector<ContentState, TSelected>(
        () => controller(),
        () => select ?? ((s) => s as unknown as TSelected),
        () => eq,
    );

    return { state, controller };
}

// ─── useWizard ───────────────────────────────────────────────────────────────

export interface UseWizardResult {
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

export function useWizard(): UseWizardResult {
    const engineAccessor = useFormEngineAccessor();
    const controller = createMemo<WizardController>(() => {
        const engine = engineAccessor() as FormEngine & {
            wizard?: () => WizardController;
        };
        if (typeof engine.wizard !== "function") {
            throw new Error(
                "@formgraph/solid: useWizard() requires the wizard plugin to be installed on the engine.",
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
