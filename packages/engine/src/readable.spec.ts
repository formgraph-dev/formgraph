import { asDataPath, type Diagnostic } from "@formgraph/contract";
import { describe, expect, it, vi } from "vitest";

import { observeReads, type Readable, untracked } from "./interop.js";
import { FormStore } from "./store.js";

describe("Readable, observeReads, and untracked", () => {
    it("tracks synchronous reads, supports nested observers, and isolates untracked", () => {
        const store = new FormStore({
            defaultValues: { a: 1, b: 2, c: 3 },
        });
        const a$ = store.valueReadable(asDataPath("a"));
        const b$ = store.valueReadable(asDataPath("b"));
        const c$ = store.valueReadable(asDataPath("c"));

        const outerReads: Readable<unknown>[] = [];
        const innerReads: Readable<unknown>[] = [];

        observeReads(
            () => {
                expect(a$.get()).toBe(1);
                observeReads(
                    () => {
                        expect(b$.get()).toBe(2);
                    },
                    (r) => innerReads.push(r),
                );
                untracked(() => {
                    expect(c$.get()).toBe(3);
                });
            },
            (r) => outerReads.push(r),
        );

        expect(outerReads).toEqual([a$]);
        expect(innerReads).toEqual([b$]);
    });

    it("emits W_ASYNC_TRACKED when observeReads callback returns a thenable", async () => {
        const warnings: Diagnostic[] = [];
        const p = observeReads(
            async () => 42,
            () => {},
            (diag) => warnings.push(diag),
        );
        expect(await p).toBe(42);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]?.code).toBe("W_ASYNC_TRACKED");
    });

    it("notifies only matching path/ancestor/descendant subscribers and skips unchanged values", () => {
        const store = new FormStore({
            defaultValues: {
                user: { name: "Ada", age: 30 },
                other: "x",
            },
        });

        const nameSpy = vi.fn<() => void>();
        const userSpy = vi.fn<() => void>();
        const otherSpy = vi.fn<() => void>();

        const name$ = store.valueReadable(asDataPath("user.name"));
        const user$ = store.valueReadable(asDataPath("user"));
        const other$ = store.valueReadable(asDataPath("other"));

        const unsub1 = name$.subscribe(nameSpy);
        const unsub2 = user$.subscribe(userSpy);
        const unsub3 = other$.subscribe(otherSpy);

        store.setValue(asDataPath("user.name"), "Grace");
        expect(nameSpy).toHaveBeenCalledTimes(1);
        expect(userSpy).toHaveBeenCalledTimes(1);
        expect(otherSpy).toHaveBeenCalledTimes(0);

        // Replacing parent container notifies descendant listener when value changes.
        store.setValue(asDataPath("user"), { name: "Linus", age: 30 });
        expect(nameSpy).toHaveBeenCalledTimes(2);
        expect(name$.get()).toBe("Linus");
        expect(otherSpy).toHaveBeenCalledTimes(0);

        // Writing the exact same value does not re-notify nameSpy.
        store.setValue(asDataPath("user.name"), "Linus");
        expect(nameSpy).toHaveBeenCalledTimes(2);

        unsub1();
        unsub2();
        unsub3();
    });

    it("still notifies path subscribers when .get() is called earlier in the same commit", () => {
        const store = new FormStore({ defaultValues: { a: "old" } });
        const a$ = store.valueReadable(asDataPath("a"));
        const form$ = store.selectForm((snap) => snap.version);
        let aNotified = 0;

        const unsubForm = form$.subscribe(() => {
            a$.get();
        });
        const unsubA = a$.subscribe(() => {
            aNotified += 1;
        });

        store.setValue(asDataPath("a"), "new");
        expect(aNotified).toBe(1);
        expect(a$.get()).toBe("new");

        unsubForm();
        unsubA();
    });

    it("does not cache uncommitted values across transaction rollback", () => {
        const store = new FormStore({ defaultValues: { a: "old" } });
        const a$ = store.valueReadable(asDataPath("a"));

        expect(() => {
            store.transact("user", () => {
                store.setValue(asDataPath("a"), "rolled-back");
                expect(a$.get()).toBe("rolled-back");
                throw new Error("boom");
            });
        }).toThrow("boom");

        expect(store.getValue(asDataPath("a"))).toBe("old");
        expect(a$.get()).toBe("old");
    });

    it("suspends active observer during trackRead so observer can call r.get() safely", () => {
        const store = new FormStore({ defaultValues: { a: 42 } });
        const a$ = store.valueReadable(asDataPath("a"));
        const observedValues: unknown[] = [];

        observeReads(
            () => a$.get(),
            (r) => {
                observedValues.push(r.get());
            },
        );
        expect(observedValues).toEqual([42]);
    });

    it("does not suppress notification when subscribed inside a rolled-back transaction", () => {
        const store = new FormStore({ defaultValues: { a: 0 } });
        const a$ = store.valueReadable(asDataPath("a"));
        const listener = vi.fn<() => void>();

        expect(() => {
            store.transact("user", () => {
                store.setValue(asDataPath("a"), 1);
                a$.subscribe(listener);
                throw new Error("rollback");
            });
        }).toThrow("rollback");

        expect(a$.get()).toBe(0);
        store.setValue(asDataPath("a"), 1);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("keeps duplicate callback subscriptions independent across unsubscribes", () => {
        const store = new FormStore({ defaultValues: { a: 0 } });
        const a$ = store.valueReadable(asDataPath("a"));
        const listener = vi.fn<() => void>();

        const unsub1 = a$.subscribe(listener);
        const unsub2 = a$.subscribe(listener);

        unsub1();
        store.setValue(asDataPath("a"), 1);
        expect(listener).toHaveBeenCalledTimes(1);

        unsub2();
        store.setValue(asDataPath("a"), 2);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("primes committed baseline when subscribed inside an active transaction so equal writes do not spuriously notify", () => {
        const store = new FormStore({ defaultValues: { a: 0 } });
        const a$ = store.valueReadable(asDataPath("a"));
        const listener = vi.fn<() => void>();

        store.transact("user", () => {
            a$.subscribe(listener);
            store.setValue(asDataPath("a"), 0);
        });

        expect(listener).not.toHaveBeenCalled();

        store.setValue(asDataPath("a"), 1);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("primes dirtyReadable from committed dirty state when subscribed inside onBeforeCommit", () => {
        const store = new FormStore({ loadedValues: { a: 0 } });
        const dirty$ = store.dirtyReadable(asDataPath("a"));
        const commitListener = vi.fn<() => void>();
        let subscribed = false;

        store.addCommitHook({
            onBeforeCommit: () => {
                if (!subscribed) {
                    subscribed = true;
                    dirty$.subscribe(commitListener);
                }
            },
        });

        store.setValue(asDataPath("a"), 1, "user");
        expect(store.isDirty(asDataPath("a"))).toBe(true);
        expect(commitListener).toHaveBeenCalledTimes(1);

        // Also verify abort inside onBeforeCommit does not poison the baseline.
        const abortStore = new FormStore({ loadedValues: { a: 0 } });
        const abortDirty$ = abortStore.dirtyReadable(asDataPath("a"));
        const abortListener = vi.fn<() => void>();
        let abortOnce = true;

        abortStore.addCommitHook({
            onBeforeCommit: () => {
                if (abortOnce) {
                    abortOnce = false;
                    abortDirty$.subscribe(abortListener);
                    return "abort";
                }
                return undefined;
            },
        });

        abortStore.setValue(asDataPath("a"), 1, "user");
        expect(abortStore.isDirty(asDataPath("a"))).toBe(false);
        expect(abortListener).not.toHaveBeenCalled();

        abortStore.setValue(asDataPath("a"), 1, "user");
        expect(abortStore.isDirty(asDataPath("a"))).toBe(true);
        expect(abortListener).toHaveBeenCalledTimes(1);
    });
});
