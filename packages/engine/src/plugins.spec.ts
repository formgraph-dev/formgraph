import { asDataPath, type FormSchema, type Json } from "@formgraph/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
    createFormEngine,
    createRegistry,
    definePlugin,
    EngineDiagnosticError,
    loadSchema,
    ORIGIN_POLICY,
    type Slice,
} from "./core.js";

const BASIC_SCHEMA: FormSchema = {
    schemaVersion: "1.0",
    formId: "plugin-test",
    nodes: [
        {
            kind: "field",
            id: "title",
            fieldType: "text",
            defaultValue: "hello",
        },
        { kind: "field", id: "count", fieldType: "number", defaultValue: 1 },
    ],
};

describe("Plugin host API & FormEngineWith (Phase 6)", () => {
    it("installs third-party plugins under engine.plugins, supports disabling, and enforces requires", () => {
        // Non-built-in plugin names must start with "x-".
        expect(() => definePlugin("audit", { setup: () => ({}) })).toThrowError(
            EngineDiagnosticError,
        );

        const auditPlugin = definePlugin("x-audit", {
            setup(ctx, opts: { readonly prefix?: string } | undefined) {
                const log: string[] = [];
                ctx.origins.register("x-audit", {
                    ...ORIGIN_POLICY.host,
                });
                const slice = ctx.meta.slice("x-audit-count", 0);
                return {
                    methods: {
                        record(msg: string): void {
                            log.push(`${opts?.prefix ?? ""}${msg}`);
                            ctx.store.commit("x-audit", (tx) => {
                                tx.slice(slice, slice.get() + 1);
                            });
                        },
                        entries(): readonly string[] {
                            return log;
                        },
                        count(): number {
                            return slice.get();
                        },
                    },
                };
            },
        });

        const dependentPlugin = definePlugin("x-reporter", {
            requires: ["x-audit"],
            setup() {
                return {
                    methods: {
                        ping: (): string => "pong",
                    },
                };
            },
        });

        const reg = createRegistry()
            .plugin(auditPlugin)
            .plugin(dependentPlugin);

        // Duplicate plugin registration throws E_PLUGIN_DUPLICATE.
        expect(() => reg.plugin(auditPlugin)).toThrowError(
            EngineDiagnosticError,
        );

        const engine = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: reg,
            plugins: { "x-audit": { prefix: "[A] " } },
        });

        // oxlint-disable-next-line typescript/unbound-method -- type-only expectTypeOf check
        expectTypeOf(engine.plugins["x-audit"].count).toEqualTypeOf<
            () => number
        >();
        expectTypeOf(engine.plugins["x-reporter"].ping).toEqualTypeOf<
            () => string
        >();

        engine.plugins["x-audit"].record("init");
        expect(engine.plugins["x-audit"].entries()).toEqual(["[A] init"]);
        expect(engine.plugins["x-audit"].count()).toBe(1);
        expect(engine.plugins["x-reporter"].ping()).toBe("pong");

        // Disabling a required plugin throws E_PLUGIN_MISSING.
        expect(() =>
            createFormEngine({
                schema: BASIC_SCHEMA,
                registry: reg,
                plugins: { "x-audit": false },
            }),
        ).toThrowError(EngineDiagnosticError);

        // Disabling a non-required plugin removes it from runtime plugins.
        const withoutReporter = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: reg,
            plugins: { "x-reporter": false },
        });
        expect(
            (withoutReporter.plugins as Record<string, unknown>)["x-reporter"],
        ).toBeUndefined();

        // Unknown plugin in options.plugins throws E_PLUGIN_MISSING.
        expect(() =>
            createFormEngine({
                schema: BASIC_SCHEMA,
                registry: reg,
                plugins: { nonexistent: {} } as never,
            }),
        ).toThrowError(EngineDiagnosticError);
    });

    it("enforces third-party origin, meta-slice prefix, and duplicate-slice boundaries", () => {
        const badOriginPlugin = definePlugin("x-bad-origin", {
            setup(ctx) {
                ctx.origins.register("user", ORIGIN_POLICY.host);
                return {};
            },
        });
        const reg1 = createRegistry().plugin(badOriginPlugin);
        expect(() =>
            createFormEngine({ schema: BASIC_SCHEMA, registry: reg1 }),
        ).toThrowError(EngineDiagnosticError);

        const badSlicePlugin = definePlugin("x-bad-slice", {
            setup(ctx) {
                ctx.meta.slice("other-data" as `x-bad-slice-${string}`, 0);
                return {};
            },
        });
        const reg2 = createRegistry().plugin(badSlicePlugin);
        expect(() =>
            createFormEngine({ schema: BASIC_SCHEMA, registry: reg2 }),
        ).toThrowError(EngineDiagnosticError);
    });

    it("runs plugin commit hooks before host hooks, exposes form notices, extends controllers, and cleans up on dispose", async () => {
        const order: string[] = [];
        let extDisposed = 0;
        let pluginDisposed = 0;
        const revealed: string[] = [];

        const extPlugin = definePlugin("x-ext", {
            setup(ctx) {
                ctx.use({
                    onAfterCommit() {
                        order.push("plugin");
                    },
                });
                ctx.notices.set("banner", [
                    { message: "Plugin notice", severity: "info" },
                ]);
                ctx.controllers.extend(
                    (ctrl) => ({
                        members: {
                            upper: () => {
                                const val = ctrl.get().value;
                                return typeof val === "string"
                                    ? val.toUpperCase()
                                    : "";
                            },
                        },
                        dispose: () => {
                            extDisposed += 1;
                        },
                    }),
                    { fieldTypes: ["text"] },
                );
                ctx.submission.on("before", () => ({
                    stop: true,
                    reason: "x-blocked",
                }));
                ctx.onReveal((p) => {
                    revealed.push(p);
                });
                ctx.onDispose(() => {
                    pluginDisposed += 1;
                });
                return {
                    methods: {
                        clearBanner: () => ctx.notices.set("banner", []),
                    },
                };
            },
        });

        const reg = createRegistry().plugin(extPlugin);
        const engine = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: reg,
        });

        engine.use({
            onAfterCommit() {
                order.push("host");
            },
        });

        engine.setValue("title", "world");
        expect(order).toEqual(["plugin", "host"]);

        // Form notices from plugin.
        expect(engine.getFormState().notices.map((n) => n.message)).toContain(
            "Plugin notice",
        );

        // Controller extension applies to text fields under ctrl.plugins["x-ext"], not number fields.
        const titleCtrl = engine.field("title");
        const countCtrl = engine.field("count");
        const ext = titleCtrl.plugins?.["x-ext"] as
            | { upper?: () => string }
            | undefined;
        expect(ext?.upper?.()).toBe("WORLD");
        expect(countCtrl.plugins?.["x-ext"]).toBeUndefined();

        // Plugin form notices have source "plugin" and coexist with external form notices.
        expect(engine.getFormState().notices[0]?.source).toBe("plugin");
        engine.setExternalErrors([{ message: "Server error" }]);
        expect(engine.getFormState().notices.map((n) => n.source)).toEqual([
            "external",
            "plugin",
        ]);

        // Submit hook & reveal hook.
        const hookRes = await engine.runSubmitHooks("before", {
            mode: "full",
            payload: {} as Json,
        });
        expect(hookRes).toEqual({ stop: true, reason: "x-blocked" });

        await engine.reveal(asDataPath("title"));
        expect(revealed).toEqual(["title"]);

        // Dispose runs plugin & controller extension cleanup and clears only plugin notices (idempotent).
        engine.dispose();
        engine.dispose();
        expect(pluginDisposed).toBe(1);
        expect(extDisposed).toBe(1);
        expect(engine.getFormState().notices.map((n) => n.source)).toEqual([
            "external",
        ]);
    });

    it("throws E_PLUGIN_CONFLICT on duplicate controller extension member within a plugin without leaking disposers", () => {
        let disposed = 0;
        const p1 = definePlugin("x-p1", {
            setup(ctx) {
                ctx.controllers.extend(() => ({
                    members: { shared: () => 1 },
                    dispose() {
                        disposed += 1;
                    },
                }));
                ctx.controllers.extend(() => ({
                    members: { shared: () => 2 },
                }));
                return {};
            },
        });
        const reg = createRegistry().plugin(p1);
        const engine = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: reg,
        });
        expect(() => engine.field("title")).toThrowError(EngineDiagnosticError);
        // First extension's disposer was rolled back immediately on collision, not leaked to engine.dispose().
        expect(disposed).toBe(1);
        engine.dispose();
        expect(disposed).toBe(1);
    });

    it("enforces per-plugin origin ownership and allows privileged built-in origins", () => {
        const pA = definePlugin("x-a", {
            setup(ctx) {
                ctx.origins.register("x-a-origin", {
                    triggersEffects: false,
                    runsReconciler: false,
                    marksTouched: false,
                    clearsComputedOverride: false,
                    setsComputedOverride: false,
                    emitsValueEvent: false,
                    clearsDirty: false,
                    updatesBaseline: false,
                    invalidate: false,
                    targetLayer: "current",
                });
                return {};
            },
        });
        const pB = definePlugin("x-b", {
            setup(ctx) {
                return {
                    methods: {
                        hijack(): void {
                            ctx.store.commit("x-a-origin", (tx) => {
                                tx.set(asDataPath("title"), "hijacked");
                            });
                        },
                    },
                };
            },
        });
        const historyPriv = definePlugin("history", {
            privileged: true,
            setup(ctx) {
                ctx.origins.register("history", {
                    triggersEffects: false,
                    runsReconciler: false,
                    marksTouched: false,
                    clearsComputedOverride: false,
                    setsComputedOverride: false,
                    emitsValueEvent: false,
                    clearsDirty: false,
                    updatesBaseline: false,
                    invalidate: false,
                    targetLayer: "current",
                });
                return {
                    methods: {
                        apply(val: string): void {
                            ctx.store.commit("history", (tx) => {
                                tx.set(asDataPath("title"), val);
                            });
                        },
                    },
                };
            },
        });
        const reg = createRegistry().plugin(pA).plugin(pB).plugin(historyPriv);
        const engine = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: reg,
        });
        expect(() => engine.plugins["x-b"].hijack()).toThrowError(
            EngineDiagnosticError,
        );
        engine.apply("restored");
        expect(engine.getValue("title")).toBe("restored");
    });

    it("attaches built-in plugin members at top level and under engine.plugins", () => {
        const historyPlugin = definePlugin("history", {
            setup() {
                return {
                    methods: {
                        canUndo: (): boolean => false,
                    },
                };
            },
        });
        const reg = createRegistry().plugin(historyPlugin);
        const engine = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: reg,
        });

        expectTypeOf(engine.canUndo).toEqualTypeOf<() => boolean>();
        expectTypeOf(engine.plugins.history.canUndo).toEqualTypeOf<
            () => boolean
        >();
        expect(engine.canUndo()).toBe(false);
        expect(engine.plugins.history.canUndo()).toBe(false);
    });

    it("rejects validators owned by disabled plugins on raw and precompiled schemas", async () => {
        const valPlugin = definePlugin("x-val", {
            registers: {
                validators: {
                    "x-non-empty": {
                        validate: (v: unknown) =>
                            typeof v === "string" && v.length > 0,
                        message: "empty",
                    },
                },
            },
            setup() {
                return { methods: {} };
            },
        });
        const reg = createRegistry().plugin(valPlugin);
        const schemaWithValidator: FormSchema = {
            schemaVersion: "1.0",
            formId: "disabled-val",
            nodes: [
                {
                    kind: "field",
                    id: "code",
                    fieldType: "text",
                    validations: [{ type: "x-non-empty" }],
                },
            ],
        };

        expect(() =>
            createFormEngine({
                schema: schemaWithValidator,
                registry: reg,
                plugins: { "x-val": false },
            }),
        ).toThrow(/E_PLUGIN_MISSING|disabled plugin/);

        const loaded = await loadSchema(schemaWithValidator, { registry: reg });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) return;
        expect(() =>
            createFormEngine({
                schema: loaded.schema,
                registry: reg,
                plugins: { "x-val": false },
            }),
        ).toThrow(/E_PLUGIN_MISSING|disabled plugin/);
    });

    it("connects plugin value commits to the engine scheduler and stages notices until commit", () => {
        const writer = definePlugin("x-writer", {
            setup(ctx) {
                ctx.origins.register("x-writer-op", {
                    ...ORIGIN_POLICY.user,
                });
                return {
                    methods: {
                        setName(val: string) {
                            ctx.store.commit("x-writer-op", (tx) => {
                                tx.set(asDataPath("name"), val);
                            });
                        },
                    },
                };
            },
        });
        const eqEvaluator = {
            id: "x-eq",
            compile: () => (scope: { readonly values: unknown }) =>
                (scope.values as Record<string, unknown> | undefined)?.name ===
                "show",
            collectDeps: () => ["/name"],
        };
        const reg = createRegistry()
            .evaluator("x-eq", eqEvaluator)
            .plugin(writer);
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "plugin-sched",
            nodes: [
                { kind: "field", id: "name", fieldType: "text" },
                {
                    kind: "field",
                    id: "extra",
                    fieldType: "text",
                    conditions: {
                        visible: {
                            lang: "x-eq",
                            expr: "name == show",
                        },
                    },
                },
            ],
        };
        const engine = createFormEngine({ schema, registry: reg });
        let notified = 0;
        engine.field("name").subscribe(() => {
            notified += 1;
        });

        expect(engine.field("extra").get().visible).toBe(false);
        engine.plugins["x-writer"].setName("show");
        expect(engine.field("name").get().value).toBe("show");
        expect(engine.field("extra").get().visible).toBe(true);
        expect(notified).toBeGreaterThan(0);

        // Privileged plugin notices must not leak when a transaction throws or aborts.
        const priv = definePlugin("history", {
            privileged: true,
            setup(ctx) {
                return {
                    methods: {
                        failWithNotice() {
                            ctx.store.commit("host", (tx) => {
                                tx.notices(asDataPath("name"), "plugin", [
                                    { message: "should-rollback" },
                                ]);
                                throw new Error("boom");
                            });
                        },
                        abortWithNotice() {
                            ctx.store.commit("host", (tx) => {
                                tx.set(asDataPath("name"), "aborted");
                                tx.notices(asDataPath("name"), "plugin", [
                                    { message: "should-not-publish" },
                                ]);
                            });
                        },
                        badMeta() {
                            ctx.store.commit("host", (tx) => {
                                tx.meta("rows", asDataPath("name"), []);
                            });
                        },
                    },
                };
            },
        });
        const privReg = createRegistry()
            .evaluator("x-eq", eqEvaluator)
            .plugin(priv);
        const privEngine = createFormEngine({
            schema,
            registry: privReg,
        });
        privEngine.store.addCommitHook({
            onBeforeCommit: () => "abort",
        });
        expect(() => privEngine.failWithNotice()).toThrow("boom");
        expect(privEngine.field("name").get().notices).toHaveLength(0);

        privEngine.abortWithNotice();
        expect(privEngine.field("name").get().notices).toHaveLength(0);

        expect(() => privEngine.badMeta()).toThrow(/not writable/);
    });

    it("enforces slice ownership, cleans up on setup failure, tracks row-keyed extensions, and isolates dispose errors", () => {
        // 1. Slice ownership prevents "x-a" from writing "x-a-extra"'s slice.
        let stolenSlice: Slice<number, `x-a-${string}`> | undefined;
        const pExtra = definePlugin("x-a-extra", {
            setup(ctx) {
                stolenSlice = ctx.meta.slice("x-a-extra-count", 0);
                return { methods: {} };
            },
        });
        const pA = definePlugin("x-a", {
            setup(ctx) {
                ctx.origins.register("x-a-op", {
                    ...ORIGIN_POLICY.host,
                });
                return {
                    methods: {
                        steal() {
                            ctx.store.commit("x-a-op", (tx) => {
                                tx.slice(stolenSlice!, 99);
                            });
                        },
                    },
                };
            },
        });
        const sliceEngine = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: createRegistry().plugin(pExtra).plugin(pA),
        });
        expect(() => sliceEngine.plugins["x-a"].steal()).toThrow(
            /cannot write slice/,
        );

        // 2. Setup failure runs earlier plugin onDispose hooks.
        let cleaned = false;
        const pOk = definePlugin("x-ok", {
            setup(ctx) {
                ctx.onDispose(() => {
                    cleaned = true;
                });
                return { methods: {} };
            },
        });
        const pFail = definePlugin("x-fail", {
            setup() {
                throw new Error("setup-boom");
            },
        });
        expect(() =>
            createFormEngine({
                schema: BASIC_SCHEMA,
                registry: createRegistry().plugin(pOk).plugin(pFail),
            }),
        ).toThrow("setup-boom");
        expect(cleaned).toBe(true);

        // 3. Row-keyed extension lifetime & post-dispose no-op & error isolation.
        let rowDisposed = 0;
        let rowCreated = 0;
        const extPlugin = definePlugin("x-ext", {
            setup(ctx) {
                ctx.controllers.extend(
                    (ctrl) => {
                        rowCreated += 1;
                        const unsub = ctrl.subscribe(() => {});
                        return {
                            members: {
                                tag: rowCreated,
                                readPath: () => ctrl.path,
                                readValue: () => ctrl.get().value,
                                writeValue: (v: string) => ctrl.set(v),
                            },
                            dispose() {
                                unsub();
                                rowDisposed += 1;
                            },
                        };
                    },
                    { fieldTypes: ["text"] },
                );
                ctx.onDispose(() => {
                    throw new Error("dispose-1");
                });
                ctx.onDispose(() => {
                    throw new Error("dispose-2");
                });
                return { methods: {} };
            },
        });
        const arrSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "ext-arr",
            nodes: [
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        nodes: [
                            { kind: "field", id: "label", fieldType: "text" },
                        ],
                    },
                },
            ],
        };
        const extEngine = createFormEngine({
            schema: arrSchema,
            registry: createRegistry().plugin(extPlugin),
            values: { items: [{ label: "A" }, { label: "B" }] },
        });
        const c0 = extEngine.field("items[0].label") as unknown as {
            plugins?: { "x-ext"?: { tag: number } };
        };
        expect(c0.plugins?.["x-ext"]?.tag).toBe(1);
        expect(rowCreated).toBe(1);

        // Moving row 0 -> 1 preserves its row-keyed extension without re-creating or disposing,
        // and extension methods resolve the moved row's live DataPath instead of the stale index.
        extEngine.moveRow("items", 0, 1);
        const c1Moved = extEngine.field("items[1].label") as unknown as {
            plugins?: {
                "x-ext"?: {
                    tag: number;
                    readPath: () => string;
                    readValue: () => unknown;
                    writeValue: (v: string) => void;
                };
            };
        };
        expect(c1Moved.plugins?.["x-ext"]?.tag).toBe(1);
        expect(c1Moved.plugins?.["x-ext"]?.readPath()).toBe("items[1].label");
        expect(c1Moved.plugins?.["x-ext"]?.readValue()).toBe("A");
        c1Moved.plugins?.["x-ext"]?.writeValue("A-moved");
        expect(extEngine.getValue("items[1].label")).toBe("A-moved");
        expect(extEngine.getValue("items[0].label")).toBe("B");
        expect(rowCreated).toBe(1);
        expect(rowDisposed).toBe(0);

        // Removing row 1 disposes its extension immediately.
        extEngine.removeRow("items", 1);
        expect(rowDisposed).toBe(1);

        // dispose() runs all hooks despite errors and throws AggregateError.
        expect(() => extEngine.dispose()).toThrow(AggregateError);

        // Post-dispose writes are no-ops.
        extEngine.setValue("items[0].label", "mutated-after-dispose");
        expect(extEngine.getValue("items[0].label")).toBe("B");
    });

    it("treats retained plugin callbacks and controller writes as no-ops after disposal", () => {
        const retainedPlugin = definePlugin("x-retained", {
            setup(ctx) {
                ctx.origins.register("x-retained-op", {
                    ...ORIGIN_POLICY.host,
                });
                const slice = ctx.meta.slice("x-retained-state", 0);
                return {
                    methods: {
                        writeValue: (v: string) =>
                            ctx.store.commit("x-retained-op", (tx) => {
                                tx.set(asDataPath("title"), v);
                                tx.slice(slice, 42);
                            }),
                        createLateSlice: () =>
                            ctx.meta.slice("x-retained-late", 99),
                        setFormNotice: (msg: string) =>
                            ctx.notices.set("late", [{ message: msg }]),
                        getSlice: () => slice.get(),
                    },
                };
            },
        });

        const engine = createFormEngine({
            schema: BASIC_SCHEMA,
            registry: createRegistry().plugin(retainedPlugin),
            values: { title: "initial" },
        });
        const ctrl = engine.field("title");

        engine.dispose();

        // Retained engine & controller writes are no-ops.
        engine.setValue("title", "after-dispose-engine");
        ctrl.set("after-dispose-ctrl");
        ctrl.handlers.onChange("after-dispose-handler");
        ctrl.setInputError("late-input-error");
        ctrl.report("late-reporter", [{ message: "late-component-notice" }]);
        ctrl.setBusy("late-busy", true);

        // Retained plugin callbacks (store.commit, meta.slice, notices.set) are no-ops.
        engine.plugins["x-retained"].writeValue("after-dispose-plugin");
        engine.plugins["x-retained"].createLateSlice();
        engine.plugins["x-retained"].setFormNotice("late-form-notice");

        expect(engine.getValue("title")).toBe("initial");
        expect(engine.plugins["x-retained"].getSlice()).toBe(0);
        expect("x-retained-late" in engine.store.snapshot().plugins).toBe(
            false,
        );
        expect(engine.getFormState().notices).toEqual([]);
        expect(ctrl.get().notices).toEqual([]);
        expect(ctrl.get().validating).toBe(false);
    });
});
