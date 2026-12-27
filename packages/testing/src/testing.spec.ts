import { createRegistry } from "@formgraph/engine/core";
import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    ADAPTER_CONFORMANCE_CHECK_IDS,
    createAdapterConformanceHarness,
    formatConformanceDisplayValue,
    runAdapterConformance,
} from "./adapter.js";
import {
    createFixtureLoader,
    createTestClock,
    createTestEngine,
    fakeAssetStore,
    fakeEntitySource,
    fakeProvider,
    fakeSource,
    fakeSubmitTarget,
    fakeValidationSource,
    fieldSelector,
    formatFieldTestId,
    normalizeTestPath,
} from "./index.js";

function makeOrderSchema(): FormSchema {
    return {
        schemaVersion: "1.0",
        formId: "order",
        submission: {
            targetId: "submitOrder",
            mode: "full",
        },
        structure: [
            {
                kind: "group",
                id: "customer",
                dataScope: true,
                children: [
                    {
                        kind: "field",
                        id: "email",
                        fieldType: "text",
                        label: "Email",
                        validations: [{ type: "required" }],
                    },
                ],
            },
            {
                kind: "array",
                id: "items",
                item: {
                    kind: "group",
                    id: "item",
                    children: [
                        {
                            kind: "field",
                            id: "qty",
                            fieldType: "number",
                            label: "Qty",
                            validations: [{ type: "max", value: 5 }],
                        },
                    ],
                },
            },
        ],
    };
}

describe("TestClock", () => {
    it("advances timers in order and flushes microtasks after each timer", async () => {
        const clock = createTestClock({ startTime: 1000 });
        const log: string[] = [];

        clock.setTimeout(() => {
            log.push(`t1@${String(clock.now())}`);
            void Promise.resolve().then(() => log.push("micro1"));
        }, 100);
        clock.setTimeout(() => {
            log.push(`t2@${String(clock.now())}`);
        }, 200);

        await clock.advance(250);
        expect(clock.now()).toBe(1250);
        expect(log).toEqual(["t1@1100", "micro1", "t2@1200"]);
    });

    it("cancels timers with clearTimeout and runs nextFrame callbacks", async () => {
        const clock = createTestClock();
        const log: string[] = [];
        const h = clock.setTimeout(() => log.push("cancelled"), 50);
        clock.clearTimeout(h);
        clock.nextFrame(() => log.push("frame"));

        expect(clock.pendingTimers()).toBe(0);
        expect(clock.pendingFrames()).toBe(1);
        await clock.flushNextFrame();
        expect(log).toEqual(["frame"]);
        expect(clock.pendingCount()).toBe(0);
    });

    it("keeps virtual time monotonic when a timer schedules nextFrame()", async () => {
        const clock = createTestClock({ startTime: 0, frameMs: 16 });
        const log: string[] = [];

        clock.setTimeout(() => {
            log.push(`timer@${String(clock.now())}`);
            clock.nextFrame(() => {
                log.push(`frame@${String(clock.now())}`);
            });
        }, 100);

        await clock.advance(200);
        expect(log).toEqual(["timer@100", "frame@116"]);
        expect(clock.now()).toBe(200);
    });

    it("preserves frame deadlines across short advance() calls and interleaves frames chronologically in runAll()", async () => {
        const clock = createTestClock({ startTime: 0, frameMs: 16 });
        let frameAt = -1;
        clock.nextFrame(() => {
            frameAt = clock.now();
        });
        await clock.advance(8);
        expect(frameAt).toBe(-1);
        await clock.advance(8);
        expect(frameAt).toBe(16);

        // In runAll(), a frame due at +16ms runs before a timer due at +100ms.
        const order: string[] = [];
        const timerId = clock.setTimeout(() => {
            order.push("timer");
        }, 100);
        clock.nextFrame(() => {
            order.push("frame");
            clock.clearTimeout(timerId);
        });
        await clock.runAll();
        expect(order).toEqual(["frame"]);
    });

    it("guards against infinite timer loops in runAll", async () => {
        const clock = createTestClock();
        const loop = (): void => {
            clock.setTimeout(loop, 1);
        };
        loop();
        await expect(clock.runAll(10)).rejects.toThrow(/infinite timer loop/i);
        clock.clear();
    });
});

describe("fakeSource & fakeAssetStore", () => {
    it("supports delay, failOnce, pending resolution, and signal abort", async () => {
        const clock = createTestClock();
        const src = fakeSource<number, number>((n) => n * 2).delay(50, clock);
        const ctx = {
            signal: { aborted: false },
            context: {},
            formId: "f",
            locale: "en",
        };

        const p = src(21, ctx);
        expect(src.hasPending()).toBe(true);
        await clock.advance(50);
        expect(await p).toBe(42);
        expect(src.calls).toHaveLength(1);
        expect(src.calls[0]?.aborted).toBe(false);

        src.failOnce(new Error("boom")).delay(0);
        await expect(src(1, ctx)).rejects.toThrow("boom");
        expect(await src(3, ctx)).toBe(6);

        src.pending(true);
        const held = src(9, ctx);
        expect(src.pendingCalls).toHaveLength(1);
        src.resolveNext(99);
        expect(await held).toBe(99);

        // Abort while held in pending()
        const ac = new AbortController();
        const abortedPromise = src(10, {
            ...ctx,
            signal: ac.signal,
        });
        ac.abort();
        await expect(abortedPromise).rejects.toMatchObject({
            name: "AbortError",
        });
        expect(src.calls[src.calls.length - 1]?.aborted).toBe(true);
    });

    it("drives uploads manually via fakeAssetStore", async () => {
        const store = fakeAssetStore();
        const progressLog: number[] = [];
        const ac = new AbortController();
        const handle = store.upload(
            { name: "doc.pdf", size: 1024, type: "application/pdf" },
            {
                signal: ac.signal,
                onProgress: (r) => progressLog.push(r),
            },
        );

        expect(store.uploads).toHaveLength(1);
        const id = store.uploads[0]!.id;
        expect(store.hasPending()).toBe(true);
        store.progress(id, 0.5);
        store.resolve(id, { ref: "r1" });
        const result = await ("promise" in handle ? handle.promise : handle);
        expect(result).toEqual({ ref: "r1" });
        expect(progressLog).toEqual([0.5]);
        expect(store.hasPending()).toBe(false);

        await store.remove?.("r1");
        expect(store.removed).toEqual(["r1"]);
    });
});

describe("e2e selectors & path normalization", () => {
    it("formats test ids and CSS selectors matching the engine convention", () => {
        expect(formatFieldTestId("addresses[0].city")).toBe("addresses.0.city");
        expect(
            formatFieldTestId("addresses[0].city", { prefix: "checkout" }),
        ).toBe("checkout:addresses.0.city");
        expect(fieldSelector("addresses[0].city", { prefix: "checkout" })).toBe(
            '[data-testid="checkout:addresses.0.city"]',
        );
        expect(fieldSelector("email", { attribute: "data-cy" })).toBe(
            '[data-cy="email"]',
        );
        expect(normalizeTestPath("/items[0]/qty")).toBe("items[0].qty");
        expect(normalizeTestPath("/customer/email")).toBe("customer.email");
    });
});

describe("createTestEngine & fixtures", () => {
    it("fills leaves, checks feedback, records submissions, and round-trips snapshots", async () => {
        const fixture = createFixtureLoader({
            "order@1": makeOrderSchema(),
        });
        const t = createTestEngine({
            schema: fixture("order@1"),
        });
        await t.ready;

        // Writing into a missing row throws with an insert() hint.
        expect(() => t.fill({ "/items[0]/qty": 3 })).toThrow(/insert\(\)/);

        // Writing into a non-leaf group throws.
        expect(() => t.fill({ customer: { email: "a@b.c" } })).toThrow(
            /leaf fields only/i,
        );

        t.engine.array("items").append({});
        t.fill({ "/customer/email": "a@b.c", "/items[0]/qty": 10 });
        await t.settle();

        t.expectValue("customer.email", "a@b.c")
            .expectFeedback("/customer/email", [])
            .expectFeedback("/items[0]/qty", [
                { rule: "max", severity: "error" },
            ]);

        // Fix qty and submit to auto-registered fakeSubmitTarget.
        t.fill({ "items[0].qty": 3 });
        const submitRes = await t.engine.submit();
        expect(submitRes.status).toBe("ok");
        expect(t.submitted).toHaveLength(1);
        expect(t.submitted[0]?.mode).toBe("full");

        const snap = t.snapshot();
        expect(snap).toEqual({
            customer: { email: "a@b.c" },
            items: [{ qty: 3 }],
        });

        const exported = t.exportState();
        expect(exported.layers.current).toEqual(snap);
        t.dispose();
    });

    it("drives debounced async validation and delayed providers via t.clock", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "async-form",
            validation: { mode: "change" },
            structure: [
                {
                    kind: "field",
                    id: "username",
                    fieldType: "text",
                    label: "Username",
                    asyncValidations: [
                        {
                            sourceId: "checkUsername",
                            debounceMs: 300,
                            trigger: "change",
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    label: "City",
                    options: {
                        source: "provider",
                        providerId: "cities",
                        trigger: "mount",
                        dependsOn: [],
                    },
                },
            ],
        };

        const checkUsername = fakeValidationSource((input) =>
            input.value === "taken"
                ? [
                      {
                          code: "taken",
                          message: "Taken",
                          severity: "error" as const,
                      },
                  ]
                : [],
        ).delay(50);

        const cities = fakeProvider(() => ({
            options: [{ value: "ber", label: "Berlin" }],
            nextState: null,
        })).delay(40);

        const entity = fakeEntitySource(() => ({ username: "ada" }));
        const submit = fakeSubmitTarget();

        const t = createTestEngine({
            schema,
            registry: {
                validationSources: { checkUsername },
                providers: { cities },
                entitySources: { e: entity },
                submitTargets: { s: submit },
            },
        });

        await t.clock.advance(40);
        await t.settle();
        expect(cities.calls).toHaveLength(1);

        t.engine.field("username").set("taken");
        // Not called yet before 300ms debounce elapses.
        expect(checkUsername.calls).toHaveLength(0);
        await t.clock.advance(300);
        expect(checkUsername.calls).toHaveLength(1);
        await t.clock.advance(50);
        await t.settle();

        t.expectFeedback("username", [{ code: "taken", severity: "error" }]);
        t.dispose();
    });

    it("does not mutate a shared Registry when auto-registering a default submit target", async () => {
        const shared = createRegistry();
        const schema = makeOrderSchema();

        const t1 = createTestEngine({ schema, registry: shared });
        t1.fill({ "customer.email": "a@example.com" });
        await t1.engine.submit();
        expect(t1.submitted).toHaveLength(1);
        t1.dispose();

        expect(shared.submitTargets.get("submitOrder")).toBeUndefined();

        const t2 = createTestEngine({ schema, registry: shared });
        expect(t2.defaultSubmitTarget).not.toBeNull();
        expect(t2.submitted).toHaveLength(0);
        t2.dispose();
    });

    it("fakeSource.reset() settles held calls and fakeAssetStore.reset() detaches old uploads", async () => {
        const src = fakeSource<number, number>().pending();
        const held = src(1, {
            signal: { aborted: false },
            context: {},
            formId: "f",
            locale: "en",
        });
        src.reset();
        await expect(held).rejects.toMatchObject({ name: "AbortError" });
        expect(src.hasPending()).toBe(false);

        const store = fakeAssetStore();
        const first = store.upload(
            { name: "a.txt", size: 1, type: "text/plain" },
            { signal: { aborted: false }, onProgress: () => {} },
        ) as { promise: Promise<unknown>; abort(): void };
        store.reset();
        await expect(first.promise).rejects.toMatchObject({
            name: "AbortError",
        });

        const second = store.upload(
            { name: "b.txt", size: 2, type: "text/plain" },
            { signal: { aborted: false }, onProgress: () => {} },
        ) as { promise: Promise<unknown>; abort(): void };
        first.abort();
        expect(store.hasPending()).toBe(true);
        store.resolve("upload-1", { ref: "ref-b" });
        await expect(second.promise).resolves.toEqual({ ref: "ref-b" });
        expect(store.hasPending()).toBe(false);
    });

    it("snapshot() returns an independent deep copy and expectFeedback preserves RegExp.lastIndex", () => {
        const harness = createTestEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "snap-regex",
                structure: [
                    {
                        kind: "group",
                        id: "customer",
                        dataScope: true,
                        children: [
                            {
                                kind: "field",
                                id: "name",
                                fieldType: "text",
                                label: "Name",
                                validations: [
                                    {
                                        type: "required",
                                        message: "Name is required",
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
            values: { customer: { name: "Alice" } },
        });

        const snap = harness.snapshot() as { customer: { name: string } };
        snap.customer.name = "Mutated";
        harness.expectValue("customer.name", "Alice");

        harness.fill({ "customer.name": "" });
        const globalRe = /required/g;
        harness.expectFeedback("customer.name", [{ message: globalRe }]);
        harness.expectFeedback("customer.name", [{ message: globalRe }]);
        expect(globalRe.lastIndex).toBe(0);

        harness.dispose();
    });
});

describe("createAdapterConformanceHarness", () => {
    it("runs lifecycle hooks, supports skipChecks, normalizeMarkup, and custom containers", async () => {
        const events: string[] = [];
        const destroyed: number[] = [];
        let nextId = 1;

        const harness = createAdapterConformanceHarness<
            Map<string, unknown>,
            string,
            { readonly id: number; html: string }
        >({
            name: "fake-custom",
            beforeAll() {
                events.push("beforeAll");
            },
            afterAll() {
                events.push("afterAll");
            },
            beforeEach({ id }) {
                events.push(`before:${id}`);
            },
            afterEach({ id }) {
                events.push(`after:${id}`);
            },
            createContainer() {
                return { id: nextId++, html: "" };
            },
            destroyContainer(c) {
                destroyed.push(c.id);
            },
            getMarkup(c) {
                return c.html;
            },
            normalizeMarkup(html) {
                return html.replace(/<!--anchor-->/g, "");
            },
            createRegistry: () => new Map(),
            createRenderer(spec) {
                return spec.id;
            },
            registerRenderer(registry, component, spec) {
                registry.set(spec.id, component);
            },
            mountForm(container) {
                container.html = "<div>ok</div>";
                return () => {
                    container.html = "";
                };
            },
            renderServer() {
                return "<!--anchor--><div>ok</div><!--anchor-->";
            },
            skipChecks: ADAPTER_CONFORMANCE_CHECK_IDS.filter(
                (id) => id !== "ssr-resume-parity",
            ),
            throwOnFailure: false,
        });

        const report = await runAdapterConformance(harness);
        expect(report.passed).toBe(true);
        expect(report.checks).toHaveLength(12);
        expect(report.checks.filter((c) => c.skipped)).toHaveLength(11);
        expect(events).toEqual([
            "beforeAll",
            "before:ssr-resume-parity",
            "after:ssr-resume-parity",
            "afterAll",
        ]);
        expect(destroyed).toEqual([1]);
        expect(formatConformanceDisplayValue("hi")).toBe("hi");
        expect(formatConformanceDisplayValue(42)).toBe("42");
        expect(formatConformanceDisplayValue(true)).toBe("true");
        expect(formatConformanceDisplayValue(null)).toBe("");
        expect(formatConformanceDisplayValue({ a: 1 })).toBe("");
    });

    it("destroys containers when mountForm throws and completes teardown if a sidecar cleanup throws", async () => {
        const destroyed: number[] = [];
        let nextId = 1;

        const failingMount = createAdapterConformanceHarness<
            Map<string, unknown>,
            string,
            { readonly id: number }
        >({
            name: "failing-mount",
            createContainer: () => ({ id: nextId++ }),
            destroyContainer: (c) => {
                destroyed.push(c.id);
            },
            createRegistry: () => new Map(),
            createRenderer: (spec) => spec.id,
            registerRenderer: (r, c, s) => {
                r.set(s.id, c);
            },
            mountForm() {
                throw new Error("boom-mount");
            },
            skipChecks: ADAPTER_CONFORMANCE_CHECK_IDS.filter(
                (id) => id !== "single-subscription",
            ),
            throwOnFailure: false,
        });

        const report = await runAdapterConformance(failingMount);
        expect(report.passed).toBe(false);
        expect(destroyed).toEqual([1]);

        const destroyed2: number[] = [];
        let formUnmounted = false;
        let nextId2 = 1;
        const throwingSidecar = createAdapterConformanceHarness<
            Map<string, unknown>,
            string,
            { readonly id: number }
        >({
            name: "throwing-sidecar",
            createContainer: () => ({ id: nextId2++ }),
            destroyContainer: (c) => {
                destroyed2.push(c.id);
            },
            createRegistry: () => new Map(),
            createRenderer: (spec) => spec.id,
            registerRenderer: (r, c, s) => {
                r.set(s.id, c);
            },
            mountForm() {
                return () => {
                    formUnmounted = true;
                };
            },
            mountEffect() {
                return () => {
                    throw new Error("boom-sidecar");
                };
            },
        });

        const engine = createTestEngine({
            schema: makeOrderSchema(),
        });
        const mounted = throwingSidecar.mount(engine.engine, []);
        mounted.mountEffect!(() => {});
        expect(() => mounted.unmount()).toThrow("boom-sidecar");
        expect(formUnmounted).toBe(true);
        expect(destroyed2).toEqual([2, 1]);
        engine.dispose();
    });
});
