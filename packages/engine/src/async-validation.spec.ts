import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import { createFormEngine, createRegistry } from "./index.js";

const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        (
            globalThis as unknown as {
                setTimeout(fn: () => void, ms: number): unknown;
            }
        ).setTimeout(resolve, ms);
    });

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe("Async validation (Phase 8)", () => {
    it("debounces, aborts stale in-flight requests, and applies latest result", async () => {
        const calls: Array<{ value: unknown; aborted: boolean }> = [];
        const d1 = deferred<true | { message: string }>();
        const d2 = deferred<true | { message: string }>();
        let callIndex = 0;

        const reg = createRegistry().source(
            "check-username",
            async ({ value }, ctx) => {
                const entry = { value, aborted: false };
                calls.push(entry);
                ctx.signal.addEventListener?.("abort", () => {
                    entry.aborted = true;
                });
                const idx = callIndex++;
                return idx === 0 ? d1.promise : d2.promise;
            },
        );

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "async-abort",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "field",
                    id: "username",
                    fieldType: "text",
                    asyncValidations: [
                        {
                            sourceId: "check-username",
                            debounceMs: 0,
                            trigger: "change",
                            pendingMessage: "Checking...",
                        },
                    ],
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: reg });

        engine.setValue("username", "alice");
        await sleep(15);

        expect(calls.length).toBe(1);
        expect(engine.field("username").get().validating).toBe(true);
        expect(engine.field("username").get().notices[0]?.message).toBe(
            "Checking...",
        );

        // Second edit supersedes the first request.
        engine.setValue("username", "bob");
        await sleep(15);

        expect(calls.length).toBe(2);
        expect(calls[0]!.aborted).toBe(true);

        // Resolving stale request does not overwrite state.
        d1.resolve({ message: "Stale error" });
        await Promise.resolve();
        expect(engine.field("username").get().validating).toBe(true);

        // Resolving latest request settles cleanly.
        d2.resolve({ message: "Bob is taken" });
        await engine.awaitAsyncValidation();

        expect(engine.field("username").get().validating).toBe(false);
        expect(
            engine
                .field("username")
                .get()
                .notices.map((n) => n.message),
        ).toEqual(["Bob is taken"]);
        engine.dispose();
    });

    it("enforces sync-errors-win: skips async validation while sync errors exist", async () => {
        const spy = vi.fn(async () => ({ message: "Async error" }));
        const reg = createRegistry().source("unique", spy);

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "sync-wins",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    validations: [{ type: "required", message: "Required" }],
                    asyncValidations: [
                        {
                            sourceId: "unique",
                            debounceMs: 0,
                            trigger: "change",
                        },
                    ],
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: reg });

        // Empty value triggers sync required error -> async source must not run.
        engine.setValue("email", "");
        await sleep(15);
        expect(spy).not.toHaveBeenCalled();

        // Valid sync value -> async source runs.
        engine.setValue("email", "a@b.com");
        await sleep(15);
        await engine.awaitAsyncValidation();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(engine.field("email").get().errors[0]?.message).toBe(
            "Async error",
        );

        // Reverting to invalid sync value clears async error immediately.
        engine.setValue("email", "");
        expect(
            engine
                .field("email")
                .get()
                .errors.map((n) => n.message),
        ).toEqual(["Required"]);
        engine.dispose();
    });

    it("caches results per source (LRU + TTL) and clears cache on setContext and reload", async () => {
        const spy = vi.fn(async ({ value }: { value: unknown }) =>
            value === "taken" ? { message: "Taken" } : (true as const),
        );
        const reg = createRegistry().source("check", spy, {
            cacheSize: 2,
            cacheTtlMs: 60_000,
        });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "async-cache",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "field",
                    id: "code",
                    fieldType: "text",
                    asyncValidations: [
                        { sourceId: "check", debounceMs: 0, trigger: "change" },
                    ],
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: reg });

        engine.setValue("code", "taken");
        await sleep(15);
        await engine.awaitAsyncValidation();
        expect(spy).toHaveBeenCalledTimes(1);

        engine.setValue("code", "free");
        await sleep(15);
        await engine.awaitAsyncValidation();
        expect(spy).toHaveBeenCalledTimes(2);

        // Re-selecting "taken" hits cache without calling source again.
        engine.setValue("code", "taken");
        await sleep(15);
        await engine.awaitAsyncValidation();
        expect(spy).toHaveBeenCalledTimes(2);
        expect(engine.field("code").get().errors[0]?.message).toBe("Taken");

        // setContext clears cache.
        engine.setContext({ tenant: "b" });
        engine.setValue("code", "free");
        await sleep(15);
        await engine.awaitAsyncValidation();
        expect(spy).toHaveBeenCalledTimes(3);

        // reload clears cache.
        await engine.reload({ entity: { code: "taken" }, policy: "replace" });
        engine.setValue("code", "taken");
        await engine.submit();
        expect(spy).toHaveBeenCalledTimes(4);
        engine.dispose();
    });

    it("re-runs async validation on submit after resume", async () => {
        const spy = vi.fn(async ({ value }: { value: unknown }) =>
            value === "bad" ? { message: "Still bad" } : (true as const),
        );
        const reg = createRegistry().source("verify", spy);

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "async-resume",
            structure: [
                {
                    kind: "field",
                    id: "handle",
                    fieldType: "text",
                    asyncValidations: [
                        {
                            sourceId: "verify",
                            debounceMs: 0,
                            trigger: "submit",
                        },
                    ],
                },
            ],
        };

        const engine1 = createFormEngine({ schema, registry: reg });
        engine1.setValue("handle", "bad");
        const exported = engine1.exportState();
        engine1.dispose();

        const engine2 = createFormEngine({
            schema,
            registry: reg,
            resume: exported,
        });
        const res = await engine2.submit();
        expect(res.status).toBe("invalid");
        expect(spy).toHaveBeenCalledTimes(1);
        engine2.dispose();
    });

    it("aborts stale in-flight blur async validation when value changes", async () => {
        const d1 = deferred<true | { message: string }>();
        const reg = createRegistry().source(
            "check-blur",
            async () => d1.promise,
        );

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "blur-stale",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "field",
                    id: "username",
                    fieldType: "text",
                    asyncValidations: [
                        {
                            sourceId: "check-blur",
                            debounceMs: 0,
                            trigger: "blur",
                        },
                    ],
                },
            ],
        };

        const engine = createFormEngine({ schema, registry: reg });
        engine.setValue("username", "taken");
        engine.field("username").handlers.onBlur();
        await sleep(10);

        // User edits field before blur request finishes.
        engine.setValue("username", "available");
        d1.resolve({ message: "Username taken" });
        await engine.awaitAsyncValidation();

        expect(engine.getValue("username")).toBe("available");
        expect(engine.field("username").get().errors).toEqual([]);
        engine.dispose();
    });
});
