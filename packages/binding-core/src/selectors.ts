type Primitive = string | number | boolean | bigint | symbol | null | undefined;

type PrevDepth = [never, 0, 1, 2, 3, 4, 5, 6];

/**
 * Evaluates to `true` when `T` is a plain traversable object (not `any`,
 * `never`, `unknown`, a primitive, a function, or an array).
 */
type IsTraversableObject<T> = 0 extends 1 & T
    ? false
    : [T] extends [never]
      ? false
      : T extends
              | Primitive
              | ((...args: never[]) => unknown)
              | readonly unknown[]
        ? false
        : T extends object
          ? keyof T extends never
              ? false
              : true
          : false;

/**
 * Direct string keys of `T` when `NonNullable<T>` is a traversable object.
 */
export type NestedKeyOf<T> =
    NonNullable<T> extends infer U
        ? IsTraversableObject<U> extends true
            ? keyof U & string
            : never
        : never;

/**
 * Valid nested key-path tuples for selecting a property from `T`, e.g.
 * `["counts", "error"]` or `["value", "address", "city"]`.
 *
 * Bounded to depth 6 so recursive object types terminate cleanly.
 */
export type SelectorPath<T, D extends number = 6> = [D] extends [never]
    ? never
    : NonNullable<T> extends infer U
      ? IsTraversableObject<U> extends true
          ? {
                [K in keyof U & string]:
                    | readonly [K]
                    | (IsTraversableObject<NonNullable<U[K]>> extends true
                          ? readonly [K, ...SelectorPath<U[K], PrevDepth[D]>]
                          : never);
            }[keyof U & string]
          : never
      : never;

/**
 * Resolves the value type at nested key-path tuple `P` within `T`.
 * Propagates `undefined` when any intermediate segment is nullable/optional.
 */
export type SelectorPathValue<
    T,
    P extends readonly string[],
> = P extends readonly [
    infer Head extends string,
    ...infer Tail extends readonly string[],
]
    ? [T] extends [null | undefined]
        ? undefined
        : Head extends keyof NonNullable<T>
          ? Tail extends readonly []
              ? | (null extends T ? undefined : never)
                | (undefined extends T ? undefined : never)
                | NonNullable<T>[Head]
              : | (null extends T ? undefined : never)
                | (undefined extends T ? undefined : never)
                | SelectorPathValue<NonNullable<T>[Head], Tail>
          : undefined
    : T;

/**
 * Selector input accepted by adapter hooks: a top-level key, a nested key-path
 * tuple, or a custom selector function.
 */
export type StateSelector<S, T = S> =
    | keyof S
    | readonly string[]
    | ((state: S) => T);

const IDENTITY = <T>(value: T): T => value;

/**
 * Reads a nested property along `path`, returning `undefined` if any
 * intermediate value is nullish or non-object.
 */
export function getAtSelectorPath(
    state: unknown,
    path: readonly string[],
): unknown {
    let current: unknown = state;
    for (let i = 0; i < path.length; i++) {
        if (
            current === null ||
            current === undefined ||
            typeof current !== "object"
        ) {
            return undefined;
        }
        current = (current as Record<string, unknown>)[path[i]!];
    }
    return current;
}

/**
 * Compiles a top-level key, nested key-path tuple, or selector function into a
 * normalized `(state: S) => T` selector function.
 */
export function resolveStateSelector<S, T = S>(
    selector: StateSelector<S, T> | undefined,
): (state: S) => T {
    if (selector === undefined) {
        return IDENTITY as unknown as (state: S) => T;
    }
    if (typeof selector === "function") {
        return selector;
    }
    if (Array.isArray(selector)) {
        const segments = selector;
        return (state: S) => getAtSelectorPath(state, segments) as T;
    }
    const key = selector as keyof S;
    return (state: S) => state[key] as unknown as T;
}
