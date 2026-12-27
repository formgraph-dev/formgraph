import {
    createFormEngine,
    type CreateFormEngineOptions,
    type EngineRegistry,
    type EngineState,
    type FieldController,
    type FieldIds,
    type FieldState,
    type FocusDriver,
    type FormEngine,
} from "@formgraph/engine/core";
import { asDataPath, type FormSchema } from "@formgraph/schema";

import { createTestClock, type TestClock } from "./clock.js";

// ─── Adapter Conformance Contracts (docs/design/11-rendering-and-adapters.md §10) ─

export interface AdapterRenderedElement {
    readonly path: string;
    readonly testId?: string;
    readonly ids?: FieldIds;
    focus(): void;
}

export interface AdapterRendererEntry {
    /** Identifier for this renderer (e.g. `"custom-email"`, `"text"`, `"fallback"`). */
    readonly id: string;
    /** Optional field type this renderer handles (e.g. `"string"`). */
    readonly fieldType?: string;
    /** Optional widget name this renderer handles (e.g. `"email-widget"`). */
    readonly widget?: string;
    /** True if this is the catch-all fallback renderer. */
    readonly fallback?: boolean;
    /** Called by the adapter each time a field using this renderer renders. */
    render(ctx: {
        readonly controller: FieldController;
        readonly state: FieldState;
        /** Optional per-component-instance state bag preserved across re-renders of the same mounted instance. */
        readonly instanceState: Record<string, unknown>;
    }): void;
}

export interface MountedAdapter {
    /** Unmount the entire mounted form tree and clean up all subscriptions & elements. */
    unmount(): void;
    /** Flush any pending adapter render work (microtasks / framework batch). */
    flush?(): void | Promise<void>;
    /** Query the currently mounted element for a field data path (if mounted). */
    getElement?(path: string): AdapterRenderedElement | null;
    /** Optional serialized HTML/text snapshot for SSR hydration comparison. */
    getMarkup?(): string;
    /**
     * Optional selector subscription check: subscribe to a derived slice of form/field
     * state and invoke `onRender` when the adapter re-renders the selector consumer.
     * Returns an unsubscribe / cleanup function.
     */
    mountSelector?<T>(
        select: () => T,
        onRender: (value: T) => void,
    ): () => void;
    /**
     * Optional reactive effect check (`03 §2.6` read observer): run `effect` inside the
     * adapter's native computed/effect system so reads tracked via `withReadObserver`
     * re-run on change and stop tracking on cleanup.
     */
    mountEffect?(effect: () => void): () => void;
}

export interface AdapterConformanceOptions {
    /** Adapter name shown in failure messages (e.g. `"react"`, `"vue"`, `"svelte"`). */
    readonly name: string;
    /**
     * Optional engine factory representing the adapter's default setup (e.g., installing
     * the adapter's default `onSubmitFailed` handler). Defaults to `createFormEngine`.
     */
    createEngine?(options: CreateFormEngineOptions<EngineRegistry>): FormEngine;
    /** Mount the engine with the supplied test renderers. */
    mount(
        engine: FormEngine,
        renderers: readonly AdapterRendererEntry[],
        opts?: {
            readonly onWarning?: (code: string, path: string) => void;
        },
    ): MountedAdapter;
    /**
     * SSR renderer for the server-render / client-resume parity check.
     */
    renderServer?(
        engine: FormEngine,
        renderers: readonly AdapterRendererEntry[],
    ): string | Promise<string>;
    /** Throw an error if any conformance check fails. Defaults to `true`. */
    readonly throwOnFailure?: boolean;
}

export interface ConformanceCheckResult {
    readonly id: string;
    readonly title: string;
    readonly passed: boolean;
    readonly error?: string;
}

export interface AdapterConformanceReport {
    readonly adapter: string;
    readonly passed: boolean;
    readonly checks: readonly ConformanceCheckResult[];
}

// ─── Conformance Test Schema ──────────────────────────────────────────────────

function makeConformanceSchema(): FormSchema {
    return {
        schemaVersion: "1.0",
        formId: "adapter-conformance",
        structure: [
            {
                kind: "field",
                id: "alpha",
                fieldType: "text",
                label: "Alpha",
                validations: [{ type: "required" }],
                ui: { variant: "x-custom-alpha" },
            },
            {
                kind: "field",
                id: "beta",
                fieldType: "text",
                label: "Beta",
            },
            {
                kind: "field",
                id: "unknownWidget",
                fieldType: "text",
                label: "Unknown",
                ui: { variant: "x-nonexistent-widget" },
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
                            id: "name",
                            fieldType: "text",
                            label: "Item Name",
                            validations: [{ type: "required" }],
                        },
                    ],
                },
            },
        ],
    };
}

function assertCheck(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error(message);
    }
}

async function flushAdapter(mounted: MountedAdapter): Promise<void> {
    if (mounted.flush) {
        await mounted.flush();
    }
    await Promise.resolve();
}

async function withMounted(
    engine: FormEngine,
    mountFn: () => MountedAdapter,
    body: (mounted: MountedAdapter) => Promise<void>,
): Promise<void> {
    let mounted: MountedAdapter | undefined;
    try {
        mounted = mountFn();
        await body(mounted);
    } finally {
        try {
            mounted?.unmount();
        } finally {
            engine.dispose();
        }
    }
}

async function awaitFocusWithClock(
    focusPromise: Promise<boolean>,
    clock: TestClock,
): Promise<boolean> {
    let settled = false;
    let result = false;
    const tracked = focusPromise.then((ok) => {
        settled = true;
        result = ok;
        return ok;
    });
    await clock.flushMicrotasks();
    if (!settled) {
        await clock.flushNextFrame();
    }
    if (!settled) {
        await clock.advance(32);
    }
    return settled ? result : tracked;
}

/**
 * Run the 12-check adapter conformance suite (`docs/design/11-rendering-and-adapters.md` §10).
 *
 * Every first- and third-party UI adapter runs this suite in CI with its own `mount` function.
 */
export async function runAdapterConformance(
    options: AdapterConformanceOptions,
): Promise<AdapterConformanceReport> {
    const checks: ConformanceCheckResult[] = [];

    const runCheck = async (
        id: string,
        title: string,
        fn: () => void | Promise<void>,
    ): Promise<void> => {
        try {
            await fn();
            checks.push({ id, title, passed: true });
        } catch (err) {
            checks.push({
                id,
                title,
                passed: false,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    };

    const makeRenderers = (
        counts: Map<string, number>,
        usedByPath: Map<string, string>,
        instanceStates: Map<string, Record<string, unknown>>,
    ): AdapterRendererEntry[] => [
        {
            id: "widget-alpha",
            fieldType: "text",
            widget: "x-custom-alpha",
            render({ controller, instanceState }) {
                counts.set(
                    controller.path,
                    (counts.get(controller.path) ?? 0) + 1,
                );
                usedByPath.set(controller.path, "widget-alpha");
                instanceStates.set(controller.path, instanceState);
            },
        },
        {
            id: "type-text",
            fieldType: "text",
            render({ controller, instanceState }) {
                counts.set(
                    controller.path,
                    (counts.get(controller.path) ?? 0) + 1,
                );
                usedByPath.set(controller.path, "type-text");
                instanceStates.set(controller.path, instanceState);
            },
        },
        {
            id: "fallback",
            fallback: true,
            render({ controller, instanceState }) {
                counts.set(
                    controller.path,
                    (counts.get(controller.path) ?? 0) + 1,
                );
                usedByPath.set(controller.path, "fallback");
                instanceStates.set(controller.path, instanceState);
            },
        },
    ];

    // 1. One subscription per mounted field
    await runCheck(
        "single-subscription",
        "One subscription per mounted field",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
            });
            const activeSubs = new Map<string, number>();
            const origField = engine.field.bind(engine);
            (engine as { field: typeof engine.field }).field = ((
                path: string,
            ) => {
                const ctrl = origField(path);
                if (!(ctrl as { __fgWrapped?: boolean }).__fgWrapped) {
                    const origSub = ctrl.subscribe.bind(ctrl);
                    (ctrl as { subscribe: typeof ctrl.subscribe }).subscribe = (
                        listener,
                    ) => {
                        activeSubs.set(
                            ctrl.path,
                            (activeSubs.get(ctrl.path) ?? 0) + 1,
                        );
                        const unsub = origSub(listener);
                        let done = false;
                        return () => {
                            if (done) return;
                            done = true;
                            activeSubs.set(
                                ctrl.path,
                                Math.max(
                                    0,
                                    (activeSubs.get(ctrl.path) ?? 1) - 1,
                                ),
                            );
                            unsub();
                        };
                    };
                    (ctrl as { __fgWrapped?: boolean }).__fgWrapped = true;
                }
                return ctrl;
            }) as typeof engine.field;

            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(new Map(), new Map(), new Map()),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);
                    assertCheck(
                        (activeSubs.get("alpha") ?? 0) === 1,
                        `Expected 1 subscription for 'alpha', got ${String(activeSubs.get("alpha") ?? 0)}.`,
                    );
                    assertCheck(
                        (activeSubs.get("beta") ?? 0) === 1,
                        `Expected 1 subscription for 'beta', got ${String(activeSubs.get("beta") ?? 0)}.`,
                    );
                },
            );
        },
    );

    // 2. No re-render when an unrelated field changes
    await runCheck(
        "no-unrelated-rerender",
        "No re-render when an unrelated field changes",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
            });
            const counts = new Map<string, number>();
            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(counts, new Map(), new Map()),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);
                    const alphaBefore = counts.get("alpha") ?? 0;
                    engine.field("beta").set("hello");
                    await flushAdapter(mounted);
                    const alphaAfter = counts.get("alpha") ?? 0;
                    assertCheck(
                        alphaAfter === alphaBefore,
                        `Field 'alpha' re-rendered (${String(alphaBefore)} -> ${String(alphaAfter)}) when unrelated 'beta' changed.`,
                    );
                },
            );
        },
    );

    // 3. Selector re-renders only on selected changes
    await runCheck(
        "selector-isolation",
        "Selector re-renders only on selected changes",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
            });
            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(new Map(), new Map(), new Map()),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);
                    assertCheck(
                        typeof mounted.mountSelector === "function",
                        "Adapter must implement MountedAdapter.mountSelector to verify selector isolation.",
                    );
                    let renders = 0;
                    const stop = mounted.mountSelector!(
                        () => engine.field("alpha").get().value,
                        () => {
                            renders += 1;
                        },
                    );
                    try {
                        await flushAdapter(mounted);
                        const initial = renders;
                        // Touch alpha without changing its value — selector must not re-render.
                        engine.touch("alpha");
                        await flushAdapter(mounted);
                        assertCheck(
                            renders === initial,
                            `Selector re-rendered on unselected change (touch): ${String(initial)} -> ${String(renders)}.`,
                        );
                        // Now change alpha's value — selector must re-render.
                        engine.field("alpha").set("updated");
                        await flushAdapter(mounted);
                        assertCheck(
                            renders > initial,
                            "Selector did not re-render when selected value changed.",
                        );
                    } finally {
                        stop();
                    }
                },
            );
        },
    );

    // 4. Unsubscribe on unmount and row removal
    await runCheck(
        "unsubscribe-cleanup",
        "Unsubscribe on unmount and row removal",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
            });
            engine.array("items").append({ name: "first" });
            const activeSubs = new Map<string, number>();
            const origField = engine.field.bind(engine);
            (engine as { field: typeof engine.field }).field = ((
                path: string,
            ) => {
                const ctrl = origField(path);
                if (!(ctrl as { __fgWrapped?: boolean }).__fgWrapped) {
                    const origSub = ctrl.subscribe.bind(ctrl);
                    (ctrl as { subscribe: typeof ctrl.subscribe }).subscribe = (
                        listener,
                    ) => {
                        activeSubs.set(
                            ctrl.path,
                            (activeSubs.get(ctrl.path) ?? 0) + 1,
                        );
                        const unsub = origSub(listener);
                        let done = false;
                        return () => {
                            if (done) return;
                            done = true;
                            activeSubs.set(
                                ctrl.path,
                                Math.max(
                                    0,
                                    (activeSubs.get(ctrl.path) ?? 1) - 1,
                                ),
                            );
                            unsub();
                        };
                    };
                    (ctrl as { __fgWrapped?: boolean }).__fgWrapped = true;
                }
                return ctrl;
            }) as typeof engine.field;

            let mounted: MountedAdapter | undefined;
            let unmounted = false;
            try {
                mounted = options.mount(
                    engine,
                    makeRenderers(new Map(), new Map(), new Map()),
                );
                await flushAdapter(mounted);
                assertCheck(
                    (activeSubs.get("items[0].name") ?? 0) === 1,
                    "Expected active subscription for 'items[0].name'.",
                );
                engine.array("items").remove(0);
                await flushAdapter(mounted);
                assertCheck(
                    (activeSubs.get("items[0].name") ?? 0) === 0,
                    "Subscription for removed row 'items[0].name' was not cleaned up.",
                );
                mounted.unmount();
                unmounted = true;
                await flushAdapter(mounted);
                for (const [p, count] of activeSubs.entries()) {
                    assertCheck(
                        count === 0,
                        `Subscription leak after unmount on '${p}': ${String(count)} remaining.`,
                    );
                }
            } finally {
                try {
                    if (mounted && !unmounted) {
                        mounted.unmount();
                    }
                } finally {
                    engine.dispose();
                }
            }
        },
    );

    // 5. Row reorder keeps component state (keyed by RowKey)
    await runCheck(
        "row-reorder-preserves-state",
        "Row reorder keeps component state (keyed by RowKey)",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
            });
            engine.array("items").append({ name: "Row A" });
            engine.array("items").append({ name: "Row B" });

            const instanceStates = new Map<string, Record<string, unknown>>();
            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(new Map(), new Map(), instanceStates),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);

                    const row0State = instanceStates.get("items[0].name");
                    assertCheck(
                        row0State !== undefined,
                        "Expected mounted renderer instance state for 'items[0].name'.",
                    );
                    row0State!["localToken"] = "kept-from-row-A";

                    engine.array("items").move(0, 1);
                    await flushAdapter(mounted);

                    const movedState = instanceStates.get("items[1].name");
                    assertCheck(
                        movedState?.["localToken"] === "kept-from-row-A",
                        "Row reorder did not preserve component instance state keyed by RowKey.",
                    );
                },
            );
        },
    );

    // 6. Server render equals first client render after resume (no mismatch, same ids)
    await runCheck(
        "ssr-resume-parity",
        "Server render equals first client render after resume",
        async () => {
            assertCheck(
                typeof options.renderServer === "function",
                "Adapter must implement renderServer to verify SSR/client markup parity.",
            );
            const schema = makeConformanceSchema();
            const serverEngine = createFormEngine({
                schema,
                server: true,
                idPrefix: "ssr",
                values: { alpha: "A", beta: "B", items: [{ name: "X" }] },
            });
            let serverAlphaIds: FieldIds;
            let serverRowIds: FieldIds;
            let serverMarkup: string;
            let exported: EngineState;
            try {
                serverAlphaIds = serverEngine.field("alpha").ids;
                serverRowIds = serverEngine.field("items[0].name").ids;
                serverMarkup = await options.renderServer!(
                    serverEngine,
                    makeRenderers(new Map(), new Map(), new Map()),
                );
                exported = serverEngine.exportState();
            } finally {
                serverEngine.dispose();
            }

            const clientEngine = createFormEngine({
                schema,
                idPrefix: "ssr",
                resume: exported,
                platform: createTestClock(),
            });
            await withMounted(
                clientEngine,
                () =>
                    options.mount(
                        clientEngine,
                        makeRenderers(new Map(), new Map(), new Map()),
                    ),
                async (mounted) => {
                    const clientAlphaIds = clientEngine.field("alpha").ids;
                    const clientRowIds =
                        clientEngine.field("items[0].name").ids;

                    assertCheck(
                        serverAlphaIds.input === clientAlphaIds.input &&
                            serverAlphaIds.label === clientAlphaIds.label &&
                            serverRowIds.input === clientRowIds.input,
                        "FieldIds diverged between server render and resumed client engine.",
                    );

                    await flushAdapter(mounted);
                    assertCheck(
                        typeof mounted.getMarkup === "function",
                        "Adapter must implement MountedAdapter.getMarkup to verify SSR/client markup parity.",
                    );
                    const clientMarkup = mounted.getMarkup!();
                    assertCheck(
                        serverMarkup === clientMarkup,
                        `SSR/client markup mismatch.\nServer: ${serverMarkup}\nClient: ${clientMarkup}`,
                    );
                },
            );
        },
    );

    // 7. onSubmitFailed default focuses the first invalid node per reason
    await runCheck(
        "submit-failed-focuses-first-invalid",
        "onSubmitFailed focuses first invalid node",
        async () => {
            const focused: unknown[] = [];
            const focusDriver: FocusDriver = {
                focus(el) {
                    focused.push(el);
                    return true;
                },
            };
            const clock = createTestClock();
            const engineOpts: CreateFormEngineOptions<EngineRegistry> = {
                schema: makeConformanceSchema(),
                platform: clock,
                focusDriver,
            };
            const engine = options.createEngine
                ? options.createEngine(engineOpts)
                : createFormEngine(engineOpts);

            const registeredByPath = new Map<string, Map<unknown, number>>();
            const origField = engine.field.bind(engine);
            (engine as { field: typeof engine.field }).field = ((
                path: string,
            ) => {
                const ctrl = origField(path);
                if (
                    !(ctrl as { __fgFocusWrapped?: boolean }).__fgFocusWrapped
                ) {
                    const origReg = ctrl.registerElement.bind(ctrl);
                    (
                        ctrl as {
                            registerElement: typeof ctrl.registerElement;
                        }
                    ).registerElement = (el: unknown) => {
                        let counts = registeredByPath.get(ctrl.path);
                        if (!counts) {
                            counts = new Map();
                            registeredByPath.set(ctrl.path, counts);
                        }
                        counts.set(el, (counts.get(el) ?? 0) + 1);
                        const unreg = origReg(el);
                        let unregistered = false;
                        return () => {
                            if (unregistered) return;
                            unregistered = true;
                            const next = (counts!.get(el) ?? 0) - 1;
                            if (next <= 0) {
                                counts!.delete(el);
                            } else {
                                counts!.set(el, next);
                            }
                            unreg();
                        };
                    };
                    (ctrl as { __fgFocusWrapped?: boolean }).__fgFocusWrapped =
                        true;
                }
                return ctrl;
            }) as typeof engine.field;

            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(new Map(), new Map(), new Map()),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);

                    const res = await engine.submit();
                    await clock.flushMicrotasks();
                    await clock.flushNextFrame();
                    assertCheck(
                        res.status !== "ok",
                        "Expected submit() to fail on missing required field.",
                    );
                    assertCheck(
                        focused.length >= 1,
                        "Expected adapter's default onSubmitFailed to focus the first invalid field element.",
                    );
                    const alphaHandles = registeredByPath.get("alpha");
                    const lastFocused = focused[focused.length - 1];
                    assertCheck(
                        alphaHandles !== undefined &&
                            alphaHandles.has(lastFocused),
                        "Expected focus to target an element registered for the first invalid field ('alpha').",
                    );
                    if (mounted.getElement) {
                        const alphaEl = mounted.getElement("alpha");
                        assertCheck(
                            alphaEl !== null,
                            "Expected 'alpha' element to be mounted.",
                        );
                        if (alphaHandles!.has(alphaEl)) {
                            assertCheck(
                                lastFocused === alphaEl,
                                "Expected focus to target the mounted 'alpha' element.",
                            );
                        }
                    }
                },
            );
        },
    );

    // 8. registerElement stack and unregister on unmount/row removal
    await runCheck(
        "register-element-stack",
        "registerElement stack and unregister on unmount/row removal",
        async () => {
            const focused: unknown[] = [];
            const focusDriver: FocusDriver = {
                focus(el) {
                    focused.push(el);
                    return true;
                },
            };
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
                focusDriver,
            });
            engine.array("items").append({ name: "One" });

            let mounted: MountedAdapter | undefined;
            let unmounted = false;
            try {
                mounted = options.mount(
                    engine,
                    makeRenderers(new Map(), new Map(), new Map()),
                );
                await flushAdapter(mounted);

                const overlayEl = { id: "overlay" };
                const unregOverlay = engine
                    .field("alpha")
                    .registerElement(overlayEl);
                try {
                    const okOverlay = await awaitFocusWithClock(
                        engine.field("alpha").focus(),
                        clock,
                    );
                    assertCheck(
                        okOverlay && focused[focused.length - 1] === overlayEl,
                        "Expected top-of-stack registered element to receive focus.",
                    );
                } finally {
                    unregOverlay();
                }

                // After unregistering overlay, original mounted element should receive focus.
                const okBase = await awaitFocusWithClock(
                    engine.field("alpha").focus(),
                    clock,
                );
                assertCheck(
                    okBase && focused[focused.length - 1] !== overlayEl,
                    "Expected underlying mounted element to receive focus after stack pop.",
                );

                // Row removal should clear registered elements for that row.
                engine.array("items").remove(0);
                await flushAdapter(mounted);
                const focusRemoved = await awaitFocusWithClock(
                    engine.field("items[0].name").focus(),
                    clock,
                );
                assertCheck(
                    !focusRemoved,
                    "Expected removed row's registered element to be unregistered.",
                );

                mounted.unmount();
                unmounted = true;
                await flushAdapter(mounted);
                const focusUnmounted = await awaitFocusWithClock(
                    engine.field("alpha").focus(),
                    clock,
                );
                assertCheck(
                    !focusUnmounted,
                    "Expected unmounted field's element to be unregistered.",
                );
            } finally {
                try {
                    if (mounted && !unmounted) {
                        mounted.unmount();
                    }
                } finally {
                    engine.dispose();
                }
            }
        },
    );

    // 9. Renderer registry ranking and fallbacks
    await runCheck(
        "renderer-ranking",
        "Renderer registry ranking (widget > fieldType > fallback)",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
            });
            const usedByPath = new Map<string, string>();
            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(new Map(), usedByPath, new Map()),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);
                    assertCheck(
                        usedByPath.get("alpha") === "widget-alpha",
                        `Expected 'alpha' to select 'widget-alpha', got '${String(usedByPath.get("alpha"))}'.`,
                    );
                    assertCheck(
                        usedByPath.get("beta") === "type-text",
                        `Expected 'beta' to select 'type-text', got '${String(usedByPath.get("beta"))}'.`,
                    );
                },
            );
        },
    );

    // 10. Built-in fallback and W_NO_RENDERER (§4.2)
    await runCheck(
        "fallback-and-warning",
        "Built-in fallback and W_NO_RENDERER warning",
        async () => {
            // (a) With supplied fallback renderer
            const clock1 = createTestClock();
            const engine1 = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock1,
            });
            const warnings1: Array<{ code: string; path: string }> = [];
            const usedByPath = new Map<string, string>();
            const fallbackOnly: AdapterRendererEntry[] = [
                {
                    id: "fallback",
                    fallback: true,
                    render({ controller }) {
                        usedByPath.set(controller.path, "fallback");
                    },
                },
            ];
            await withMounted(
                engine1,
                () =>
                    options.mount(engine1, fallbackOnly, {
                        onWarning: (code, path) =>
                            warnings1.push({ code, path }),
                    }),
                async (mounted) => {
                    await flushAdapter(mounted);
                    assertCheck(
                        usedByPath.get("unknownWidget") === "fallback",
                        "Expected missing renderer to fall back to supplied fallback renderer.",
                    );
                    assertCheck(
                        warnings1.some((w) => w.code === "W_NO_RENDERER"),
                        "Expected W_NO_RENDERER warning when falling back for unmatched field/widget.",
                    );
                },
            );

            // (b) Without any supplied fallback renderer (built-in fallback must render and emit W_NO_RENDERER)
            const clock2 = createTestClock();
            const engine2 = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock2,
            });
            const warnings2: Array<{ code: string; path: string }> = [];
            await withMounted(
                engine2,
                () =>
                    options.mount(engine2, [], {
                        onWarning: (code, path) =>
                            warnings2.push({ code, path }),
                    }),
                async (mounted) => {
                    await flushAdapter(mounted);
                    assertCheck(
                        typeof mounted.getElement === "function",
                        "Adapter conformance requires MountedAdapter.getElement to verify built-in fallback rendering.",
                    );
                    assertCheck(
                        mounted.getElement!("unknownWidget") !== null,
                        "Expected adapter built-in fallback to render 'unknownWidget' when no fallback renderer is supplied.",
                    );
                    assertCheck(
                        warnings2.some((w) => w.code === "W_NO_RENDERER"),
                        "Expected W_NO_RENDERER warning when using built-in fallback.",
                    );
                },
            );
        },
    );

    // 11. testId passed through and updated on row moves (§8.1)
    await runCheck(
        "testid-row-moves",
        "testId passed through and updated on row moves",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
                testIds: { prefix: "form" },
            });
            engine.array("items").append({ name: "First" });
            engine.array("items").append({ name: "Second" });

            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(new Map(), new Map(), new Map()),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);

                    assertCheck(
                        typeof mounted.getElement === "function",
                        "Adapter conformance requires MountedAdapter.getElement to verify rendered testId propagation and row-move updates.",
                    );
                    const alphaEl = mounted.getElement!("alpha");
                    assertCheck(
                        alphaEl?.testId === "form:alpha",
                        `Expected testId 'form:alpha', got '${String(alphaEl?.testId)}'.`,
                    );
                    const row1Before = mounted.getElement!("items[1].name");
                    assertCheck(
                        row1Before?.testId === "form:items.1.name",
                        `Expected testId 'form:items.1.name', got '${String(row1Before?.testId)}'.`,
                    );

                    engine.array("items").move(1, 0);
                    await flushAdapter(mounted);

                    const row0After = mounted.getElement!("items[0].name");
                    assertCheck(
                        row0After?.testId === "form:items.0.name",
                        `Expected moved row testId 'form:items.0.name', got '${String(row0After?.testId)}'.`,
                    );
                },
            );
        },
    );

    // 12. Native computed/effects re-run on read handle change & stop on cleanup (03 §2.6)
    await runCheck(
        "read-observer-tracking",
        "Reactive reads re-run on change and stop tracking on cleanup",
        async () => {
            const clock = createTestClock();
            const engine = createFormEngine({
                schema: makeConformanceSchema(),
                platform: clock,
            });
            await withMounted(
                engine,
                () =>
                    options.mount(
                        engine,
                        makeRenderers(new Map(), new Map(), new Map()),
                    ),
                async (mounted) => {
                    await flushAdapter(mounted);
                    assertCheck(
                        typeof mounted.mountEffect === "function",
                        "Adapter must implement MountedAdapter.mountEffect to verify reactive read tracking.",
                    );
                    const alphaValue = engine.store.valueReadable(
                        asDataPath("alpha"),
                    );
                    let runs = 0;
                    let stopped = false;
                    const stop = mounted.mountEffect!(() => {
                        runs += 1;
                        void alphaValue.get();
                    });
                    const stopOnce = (): void => {
                        if (stopped) return;
                        stopped = true;
                        stop();
                    };
                    try {
                        await flushAdapter(mounted);
                        const afterInitial = runs;
                        engine.field("alpha").set("v1");
                        await flushAdapter(mounted);
                        assertCheck(
                            runs > afterInitial,
                            "Reactive effect did not re-run when tracked Readable changed.",
                        );
                        const afterChange = runs;
                        stopOnce();
                        engine.field("alpha").set("v2");
                        await flushAdapter(mounted);
                        assertCheck(
                            runs === afterChange,
                            "Reactive effect continued firing after cleanup.",
                        );
                    } finally {
                        stopOnce();
                    }
                },
            );
        },
    );

    const passed = checks.every((c) => c.passed);
    const report: AdapterConformanceReport = {
        adapter: options.name,
        passed,
        checks,
    };

    if (!passed && (options.throwOnFailure ?? true)) {
        const failedList = checks
            .filter((c) => !c.passed)
            .map((c) => `  - [${c.id}] ${c.title}: ${c.error ?? "failed"}`)
            .join("\n");
        throw new Error(
            `Adapter conformance suite failed for '${options.name}':\n${failedList}`,
        );
    }

    return report;
}
