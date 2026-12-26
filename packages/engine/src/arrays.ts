import type { DataPath, RowKey } from "@formgraph/schema";

import type { WriteOrigin } from "./origins.js";
import type { Readable } from "./readable.js";

/**
 * Baseline row keys captured for an array at load/default initialization
 * (docs/design/03-state-model.md §7).
 */
export interface BaselineRowKeys {
    readonly keys: readonly RowKey[];
    readonly unresolved?: boolean;
}

/**
 * Monotonic RowKey allocator (`#k1`, `#k2`, ...). Keys are never reused
 * within a form instance, even across `reset()` and `load()`.
 */
export class RowKeyAllocator {
    #counter = 0;

    next(): RowKey {
        if (this.#counter >= Number.MAX_SAFE_INTEGER) {
            throw new RangeError(
                "RowKeyAllocator exhausted safe integer key range.",
            );
        }
        this.#counter += 1;
        return `#k${this.#counter}` as RowKey;
    }

    allocate(count: number): RowKey[] {
        const keys: RowKey[] = [];
        for (let i = 0; i < count; i++) {
            keys.push(this.next());
        }
        return keys;
    }

    /**
     * Advances the counter past any previously allocated `#kN` keys (e.g. when
     * resuming persisted `EngineState`), preventing duplicate key allocation.
     */
    observeKeys(keys: Iterable<RowKey>): void {
        for (const key of keys) {
            const match = /^#k(\d+)$/.exec(key);
            if (!match) continue;
            const n = Number(match[1]);
            if (!Number.isSafeInteger(n) || n >= Number.MAX_SAFE_INTEGER) {
                throw new RangeError(
                    `Resumed RowKey '${key}' exceeds supported safe integer counter range.`,
                );
            }
            if (n > this.#counter) {
                this.#counter = n;
            }
        }
    }

    get currentCounter(): number {
        return this.#counter;
    }
}

/**
 * Atomic handle for array mutations that keep `values` and `meta.rows` in
 * lockstep within a single store transaction (docs/design/03-state-model.md §7).
 */
export interface ArrayHandle {
    readonly path: DataPath;
    rows(): readonly RowKey[];
    rowsReadable(): Readable<readonly RowKey[]>;
    keyAt(index: number): RowKey | undefined;
    indexOf(key: RowKey): number;
    insert(index: number, item: unknown, origin?: WriteOrigin): RowKey;
    remove(index: number, origin?: WriteOrigin): void;
    move(from: number, to: number, origin?: WriteOrigin): void;
    set(index: number, item: unknown, origin?: WriteOrigin): void;
    replace(items: readonly unknown[], origin?: WriteOrigin): readonly RowKey[];
}
