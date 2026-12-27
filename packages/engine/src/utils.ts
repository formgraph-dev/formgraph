// Shared internal utilities for @formgraph/engine (ESNext / platform-agnostic).

import {
    asSchemaPath,
    type DataPath,
    type SchemaPath,
} from "@formgraph/schema";

import type { AbortSignalLike } from "./notices.js";

/**
 * Convert a concrete DataPath (`items[2].tags[0].name`) to its wildcard
 * SchemaPath (`items[*].tags[*].name`). Fast path returns immediately when no `[`.
 */
export function dataPathToSchemaPath(path: DataPath): SchemaPath {
    if (path.indexOf("[") === -1) {
        return asSchemaPath(path);
    }
    return asSchemaPath(path.replace(/\[\d+\]/g, "[*]"));
}

export function isPlainObject(
    value: unknown,
): value is Record<string, unknown> {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value) as unknown;
    return proto === Object.prototype || proto === null;
}

export function isReservedProtoKey(key: string): boolean {
    return key === "__proto__" || key === "constructor" || key === "prototype";
}

export function containsReservedProtoKey(value: unknown): boolean {
    if (value === null || typeof value !== "object") {
        return false;
    }
    if (Array.isArray(value)) {
        return value.some((item) => containsReservedProtoKey(item));
    }
    if (!isPlainObject(value)) {
        return false;
    }
    for (const k of Object.keys(value)) {
        if (isReservedProtoKey(k) || containsReservedProtoKey(value[k])) {
            return true;
        }
    }
    return false;
}

/**
 * Recursively clones plain objects into null-prototype objects (`Object.create(null)`),
 * dropping reserved prototype keys (`__proto__`, `constructor`, `prototype`).
 */
export function toNullProtoValue<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => toNullProtoValue(item)) as unknown as T;
    }
    if (!isPlainObject(value)) {
        return value;
    }
    const out = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(value)) {
        if (isReservedProtoKey(k)) continue;
        out[k] = toNullProtoValue(value[k]);
    }
    return out as T;
}

export function toNullProtoRecord(
    value?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
    if (!value) {
        return Object.create(null) as Record<string, unknown>;
    }
    return toNullProtoValue(value as Record<string, unknown>);
}

/**
 * Deeply clones JSON-like values into plain objects/arrays, dropping reserved prototype keys.
 */
export function cloneJson<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => cloneJson(item)) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>)) {
        if (isReservedProtoKey(k)) continue;
        out[k] = cloneJson((value as Record<string, unknown>)[k]);
    }
    return out as T;
}

/**
 * Structural equality for JSON-like values (`Object.is` for primitives).
 */
export function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) {
        return true;
    }
    if (
        a === null ||
        b === null ||
        typeof a !== "object" ||
        typeof b !== "object"
    ) {
        return false;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
            return false;
        }
        for (let i = 0; i < a.length; i++) {
            if (!deepEqual(a[i], b[i])) {
                return false;
            }
        }
        return true;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) {
            return false;
        }
        for (let i = 0; i < keysA.length; i++) {
            const key = keysA[i]!;
            if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key])) {
                return false;
            }
        }
        return true;
    }
    return false;
}

export function escapePointerSegment(segment: string): string {
    return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

export interface AbortControllerLike {
    readonly signal: AbortSignalLike;
    abort(): void;
}

const runtimeGlobals = globalThis as {
    AbortController?: new () => AbortControllerLike;
};

/**
 * Creates a platform-agnostic AbortController, falling back to an ESNext
 * AbortSignalLike implementation when `globalThis.AbortController` is absent.
 */
export function createAbortController(): AbortControllerLike {
    if (typeof runtimeGlobals.AbortController === "function") {
        return new runtimeGlobals.AbortController();
    }
    let aborted = false;
    const listeners = new Set<() => void>();
    const signal: AbortSignalLike = {
        get aborted() {
            return aborted;
        },
        addEventListener(_type: "abort", fn: () => void) {
            listeners.add(fn);
        },
        removeEventListener(_type: "abort", fn: () => void) {
            listeners.delete(fn);
        },
    };
    return {
        signal,
        abort(): void {
            if (aborted) return;
            aborted = true;
            const snapshot = [...listeners];
            listeners.clear();
            for (const fn of snapshot) {
                try {
                    fn();
                } catch {
                    // Isolate failing abort listeners so remaining listeners
                    // and caller cancellation cleanup always complete.
                }
            }
        },
    };
}
