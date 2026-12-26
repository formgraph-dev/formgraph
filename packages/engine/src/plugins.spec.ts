import { asDataPath, type FormSchema, type Json } from "@formgraph/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
    createFormEngine,
    createRegistry,
    definePlugin,
    EngineDiagnosticError,
    ORIGIN_POLICY,
} from "./core.js";

const BASIC_SCHEMA: FormSchema = {
    schemaVersion: "0.1",
    formId: "plugin-test",
    structure: [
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
});
