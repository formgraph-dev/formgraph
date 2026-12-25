import { asDataPath, type RowKey } from "@formgraph/contract";
import { describe, expect, it } from "vitest";

import { FormStore } from "./store.js";

function createPrng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        return s / 0x100000000;
    };
}

describe("ArrayHandle and atomic array row keys", () => {
    it("keeps values and meta.rows in lockstep across insert, move, set, remove, and replace", () => {
        const store = new FormStore({
            loadedValues: {
                items: [
                    { name: "a", qty: 1 },
                    { name: "b", qty: 2 },
                ],
            },
        });
        const itemsPath = asDataPath("items");
        const arr = store.array(itemsPath);

        const initialKeys = arr.rows();
        expect(initialKeys).toHaveLength(2);
        expect(initialKeys[0]).toBe("#k1");
        expect(initialKeys[1]).toBe("#k2");

        const k3 = arr.insert(1, { name: "mid", qty: 9 });
        expect(k3).toBe("#k3");
        expect(arr.rows()).toEqual(["#k1", "#k3", "#k2"]);
        expect(store.getValue(asDataPath("items[1].name"))).toBe("mid");

        arr.move(0, 2);
        expect(arr.rows()).toEqual(["#k3", "#k2", "#k1"]);
        expect(arr.indexOf("#k1")).toBe(2);
        expect(store.getValue(asDataPath("items[2].name"))).toBe("a");

        arr.set(0, { name: "mid-updated", qty: 10 });
        expect(arr.keyAt(0)).toBe("#k3");
        expect(store.getValue(asDataPath("items[0].name"))).toBe("mid-updated");

        arr.remove(1);
        expect(arr.rows()).toEqual(["#k3", "#k1"]);
        expect(store.getValue(itemsPath)).toHaveLength(2);

        const replaced = arr.replace([{ name: "fresh", qty: 0 }]);
        expect(replaced).toEqual(["#k4"]);
        expect(arr.rows()).toEqual(["#k4"]);
    });

    it("reverts a single descendant cell inside an overridden/moved array without losing sibling edits", () => {
        const store = new FormStore({
            loadedValues: {
                items: [
                    { name: "alpha", qty: 1 },
                    { name: "beta", qty: 2 },
                ],
            },
        });
        const arr = store.array(asDataPath("items"));
        store.setValue(asDataPath("items[0].name"), "ALPHA");
        store.setValue(asDataPath("items[0].qty"), 99);
        arr.move(0, 1);

        // Row #k1 is now at index 1; revert only its `name` cell back to baseline ("alpha").
        store.revert(asDataPath("items[1].name"));
        expect(store.getValue(asDataPath("items[1].name"))).toBe("alpha");
        expect(store.getValue(asDataPath("items[1].qty"))).toBe(99);
        expect(store.getValue(asDataPath("items[0].name"))).toBe("beta");
        expect(arr.rows()).toEqual(["#k2", "#k1"]);
    });

    it("never reuses RowKeys across reset() and load()", () => {
        const store = new FormStore({
            loadedValues: { items: ["x", "y"] },
        });
        const arr = store.array(asDataPath("items"));
        const k3 = arr.insert(2, "z");
        expect(k3).toBe("#k3");

        store.reset();
        expect(arr.rows()).toEqual(["#k1", "#k2"]);

        const k4 = arr.insert(0, "w");
        expect(k4).toBe("#k4");

        store.load({ items: ["p"] });
        expect(arr.rows()).toEqual(["#k5"]);
    });

    it("reconciles nested array meta.rows across parent array mutations", () => {
        const store = new FormStore({
            loadedValues: {
                groups: [{ tags: ["a", "b"] }, { tags: ["c"] }],
            },
        });
        const secondRowTagKeys = store.getRows(asDataPath("groups[1].tags"));
        store.array(asDataPath("groups")).remove(0);

        expect(store.getValue(asDataPath("groups[0].tags"))).toEqual(["c"]);
        expect(store.getRows(asDataPath("groups[0].tags"))).toEqual(
            secondRowTagKeys,
        );
        expect(store.getRows(asDataPath("groups[1].tags"))).toHaveLength(0);
    });

    it("satisfies atomic array invariants under randomized operations (property test)", () => {
        const rand = createPrng(0x5eed1234);
        const store = new FormStore({ loadedValues: { items: [1, 2, 3] } });
        const path = asDataPath("items");
        const arr = store.array(path);
        const seenKeys = new Set<RowKey>(arr.rows());
        let expected: number[] = [1, 2, 3];

        for (let step = 0; step < 200; step++) {
            const op = Math.floor(rand() * 5);
            let movedKeyCheck: {
                expected: RowKey | undefined;
                actual: RowKey | undefined;
            } = { expected: undefined, actual: undefined };
            let newKeys: RowKey[] = [];
            if (op === 0 || expected.length === 0) {
                const idx = Math.floor(rand() * (expected.length + 1));
                const val = step + 100;
                const key = arr.insert(idx, val);
                newKeys = [key];
                expected.splice(idx, 0, val);
            } else if (op === 1) {
                const idx = Math.floor(rand() * expected.length);
                arr.remove(idx);
                expected.splice(idx, 1);
            } else if (op === 2 && expected.length >= 2) {
                const from = Math.floor(rand() * expected.length);
                const to = Math.floor(rand() * expected.length);
                const prevKey = arr.keyAt(from);
                arr.move(from, to);
                const [item] = expected.splice(from, 1);
                expected.splice(to, 0, item!);
                movedKeyCheck = { expected: prevKey, actual: arr.keyAt(to) };
            } else if (op === 3) {
                const idx = Math.floor(rand() * expected.length);
                const prevKey = arr.keyAt(idx);
                const val = step + 1000;
                arr.set(idx, val);
                expected[idx] = val;
                movedKeyCheck = { expected: prevKey, actual: arr.keyAt(idx) };
            } else {
                const len = Math.floor(rand() * 4);
                const next = Array.from(
                    { length: len },
                    (_, i) => step * 10 + i,
                );
                newKeys = [...arr.replace(next)];
                expected = next;
            }

            const duplicateKeys = newKeys.filter((k) => seenKeys.has(k));
            expect(duplicateKeys).toEqual([]);
            for (const k of newKeys) {
                seenKeys.add(k);
            }
            expect(movedKeyCheck.actual).toBe(movedKeyCheck.expected);

            const actual = store.getValue(path) as number[];
            expect(actual).toEqual(expected);
            expect(arr.rows()).toHaveLength(expected.length);
            expect(new Set(arr.rows()).size).toBe(expected.length);
        }
    });
});
