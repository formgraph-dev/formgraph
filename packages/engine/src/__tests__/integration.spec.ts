import { asDataPath } from "@formgraph/contract";
import { describe, expect, it } from "vitest";

import { FormStore, observeReads } from "../core.js";

describe("@formgraph/engine integration & disabled-probe benchmark", () => {
    it("integrates layered store, array handle, and observeReads end-to-end", () => {
        const store = new FormStore({
            defaultValues: {
                title: "Untitled",
                items: [{ label: "First", count: 1 }],
            },
        });
        const arr = store.array(asDataPath("items"));
        const title$ = store.valueReadable(asDataPath("title"));

        let trackedCount = 0;
        observeReads(
            () => {
                expect(title$.get()).toBe("Untitled");
                expect(arr.rows()).toHaveLength(1);
            },
            () => {
                trackedCount += 1;
            },
        );
        expect(trackedCount).toBe(2);

        arr.insert(1, { label: "Second", count: 2 });
        expect(store.isDirty(asDataPath("items"))).toBe(true);
        store.reset();
        expect(store.isDirty()).toBe(false);
        expect(arr.rows()).toHaveLength(1);
    });

    it("maintains near-zero disabled-probe fast path overhead", () => {
        const iterations = 2000;
        const path = asDataPath("counter");

        const runCommits = (
            withProbe: boolean,
        ): { elapsed: number; observed: number; hasProbes: boolean } => {
            const store = new FormStore({ defaultValues: { counter: 0 } });
            let observed = 0;
            const detach = withProbe
                ? store.inspection.attachProbe(() => {
                      observed += 1;
                  })
                : undefined;

            const hasProbes = store.inspection.hasActiveProbes();
            const start = Date.now();
            for (let i = 1; i <= iterations; i++) {
                store.setValue(path, i);
            }
            const elapsed = Date.now() - start;
            detach?.();
            return { elapsed, observed, hasProbes };
        };

        // Warmup
        runCommits(false);

        const disabled = runCommits(false);
        const enabled = runCommits(true);

        expect(disabled.hasProbes).toBe(false);
        expect(disabled.observed).toBe(0);
        expect(enabled.hasProbes).toBe(true);
        expect(enabled.observed).toBe(iterations);
        // Sanity bound: 2000 commits with disabled probes complete well under 1s.
        expect(disabled.elapsed).toBeLessThan(1000);
        expect(enabled.elapsed).toBeLessThan(1500);
    });
});
