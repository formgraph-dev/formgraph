import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import type {
    Diagnostic,
    FormSchema,
    Json,
    SelectOption,
} from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    createFormEngine,
    createRegistry,
    type OptionsProvider,
    type SelectedResolver,
} from "./core.js";

function makeBaseRegistry() {
    return createRegistry().evaluator("json-logic", createJsonLogicEvaluator());
}

function makeSchema(nodes: FormSchema["nodes"]): FormSchema {
    return {
        schemaVersion: "1.0",
        formId: "options-test",
        nodes,
    };
}

function staticOptions(items: SelectOption[]) {
    return { source: "static" as const, items };
}

function flushMicrotasks(): Promise<void> {
    return new Promise((resolve) => {
        const g = globalThis as {
            setTimeout?: (fn: () => void, ms: number) => unknown;
        };
        if (typeof g.setTimeout === "function") {
            g.setTimeout(resolve, 0);
        } else {
            void Promise.resolve().then(resolve);
        }
    });
}

describe("Phase 7 — Option sources, cascading selects & provider async options", () => {
    it("supports static options with $option filter, disableWhen + in-options rejection, and validateInOptions: false", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "minTier",
                fieldType: "number",
                defaultValue: 2,
            },
            {
                kind: "field",
                id: "plan",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "free", label: "Free", meta: { tier: 1 } },
                        { value: "pro", label: "Pro", meta: { tier: 2 } },
                        {
                            value: "ent",
                            label: "Enterprise",
                            meta: { tier: 3, legacy: true },
                        },
                    ],
                    filter: {
                        lang: "json-logic",
                        expr: {
                            ">=": [
                                { var: "$option.meta.tier" },
                                { var: "/minTier" },
                            ],
                        },
                    },
                    disableWhen: {
                        lang: "json-logic",
                        expr: { "==": [{ var: "$option.meta.legacy" }, true] },
                    },
                },
            },
            {
                kind: "field",
                id: "customChoice",
                fieldType: "choice",
                validateInOptions: false,
                options: staticOptions([
                    { value: "a", label: "A" },
                    { value: "b", label: "B" },
                ]),
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
        });

        const planCtrl = engine.field("plan");
        const opts = planCtrl.options!.get();
        expect(opts.status).toBe("ready");
        expect(opts.items.map((o) => [o.value, Boolean(o.disabled)])).toEqual([
            ["pro", false],
            ["ent", true],
        ]);

        // Selecting a disabled option fails in-options validation.
        engine.setValue("plan", "ent", { origin: "user" });
        engine.validate();
        expect(
            planCtrl.get().notices.some((n) => n.rule === "in-options"),
        ).toBe(true);

        // Selecting an enabled option passes in-options.
        engine.setValue("plan", "pro", { origin: "user" });
        engine.validate();
        expect(
            planCtrl.get().notices.some((n) => n.rule === "in-options"),
        ).toBe(false);

        // validateInOptions: false allows values outside the option list.
        engine.setValue("customChoice", "other-value", { origin: "user" });
        engine.validate();
        expect(
            engine
                .field("customChoice")
                .get()
                .notices.some((n) => n.rule === "in-options"),
        ).toBe(false);

        engine.dispose();
    });

    it("resolves map sources for single-select, fallback, multi-select union with groupBy: 'parent', and runtime E_AMBIGUOUS_OPTION", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: staticOptions([
                    { value: "US", label: "United States" },
                    { value: "CA", label: "Canada" },
                    { value: "ZZ", label: "Other" },
                ]),
                defaultValue: "US",
            },
            {
                kind: "field",
                id: "state",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/country",
                    map: {
                        US: [
                            { value: "NY", label: "New York" },
                            { value: "CA", label: "California" },
                        ],
                        CA: [{ value: "ON", label: "Ontario" }],
                    },
                    fallback: [{ value: "NONE", label: "N/A" }],
                },
            },
            {
                kind: "field",
                id: "regions",
                fieldType: "multi-choice",
                options: staticOptions([
                    { value: "na", label: "North America" },
                    { value: "eu", label: "Europe" },
                ]),
                defaultValue: ["eu", "na"],
            },
            {
                kind: "field",
                id: "hubs",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/regions",
                    groupBy: "parent",
                    map: {
                        na: [{ value: "nyc", label: "New York" }],
                        eu: [{ value: "fra", label: "Frankfurt" }],
                    },
                },
            },
            {
                kind: "field",
                id: "rawKeys",
                fieldType: "text",
                defaultValue: "a,b",
            },
            {
                kind: "field",
                id: "colliding",
                fieldType: "choice",
                options: {
                    source: "map",
                    // Expression returning an array at runtime (not statically detectable as multi-choice)
                    key: {
                        lang: "json-logic",
                        expr: ["a", "b"],
                    },
                    map: {
                        a: [
                            { value: "dup", label: "Dup A" },
                            { value: "uniqA", label: "Unique A" },
                        ],
                        b: [{ value: "dup", label: "Dup B" }],
                    },
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
        });

        expect(
            engine
                .field("state")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["NY", "CA"]);

        // Fallback when key is absent in map
        engine.setValue("country", "ZZ", { origin: "user" });
        expect(
            engine
                .field("state")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["NONE"]);

        // Multi-select union preserves selection order & parent group labels
        const hubItems = engine.field("hubs").options!.get().items;
        expect(
            hubItems.map((o) => [o.value, o.group?.value, o.group?.label]),
        ).toEqual([
            ["fra", "eu", "Europe"],
            ["nyc", "na", "North America"],
        ]);

        // Runtime E_AMBIGUOUS_OPTION omits colliding values and sets status: 'error'
        const colState = engine.field("colliding").options!.get();
        expect(colState.status).toBe("error");
        expect(colState.items.map((o) => o.value)).toEqual(["uniqA"]);
        expect(
            engine.diagnostics.some((d) => d.code === "E_AMBIGUOUS_OPTION"),
        ).toBe(true);

        engine.dispose();
    });

    it("applies origin-aware cascade invalidation (keep-if-valid, clear, reset, keep), skips load/reset origins, and drains A -> B -> C chains", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "a",
                fieldType: "choice",
                options: staticOptions([
                    { value: "1", label: "One" },
                    { value: "2", label: "Two" },
                ]),
                defaultValue: "1",
            },
            {
                kind: "field",
                id: "bKeepIfValid",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/a",
                    map: {
                        "1": [
                            { value: "shared", label: "Shared" },
                            { value: "only1", label: "Only 1" },
                        ],
                        "2": [{ value: "shared", label: "Shared" }],
                    },
                },
                cascade: { onChange: "keep-if-valid" },
            },
            {
                kind: "field",
                id: "bClear",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/a",
                    map: {
                        "1": [{ value: "x", label: "X" }],
                        "2": [{ value: "x", label: "X" }],
                    },
                },
                cascade: { onChange: "clear" },
            },
            {
                kind: "field",
                id: "bReset",
                fieldType: "choice",
                defaultValue: "def2",
                options: {
                    source: "map",
                    key: "/a",
                    map: {
                        "1": [{ value: "v1", label: "V1" }],
                        "2": [
                            { value: "def2", label: "Def 2" },
                            { value: "other2", label: "Other 2" },
                        ],
                    },
                },
                cascade: { onChange: "reset" },
            },
            {
                kind: "field",
                id: "bKeep",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/a",
                    map: {
                        "1": [{ value: "k1", label: "K1" }],
                        "2": [{ value: "k2", label: "K2" }],
                    },
                },
                cascade: { onChange: "keep" },
            },
            {
                kind: "field",
                id: "cChain",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/bClear",
                    map: {
                        x: [{ value: "leaf", label: "Leaf" }],
                    },
                },
                cascade: { onChange: "clear" },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
            values: {
                a: "1",
                bKeepIfValid: "only1",
                bClear: "x",
                bReset: "v1",
                bKeep: "k1",
                cChain: "leaf",
            },
        });

        // Non-invalidating origin ('load') must NOT clear child values even if invalid
        engine.setValue("a", "2", { origin: "load" });
        expect(engine.getValue("bKeepIfValid")).toBe("only1");
        expect(engine.getValue("bClear")).toBe("x");
        expect(engine.getValue("cChain")).toBe("leaf");

        // Restore a = "1" via load, then change via 'user' (invalidating origin)
        engine.setValue("a", "1", { origin: "load" });
        engine.setValue("a", "2", { origin: "user" });

        // bKeepIfValid had "only1" which is not in map["2"] -> cleared
        expect(engine.getValue("bKeepIfValid")).toBeNull();
        // bClear always clears -> null, which cascades synchronously to cChain -> null
        expect(engine.getValue("bClear")).toBeNull();
        expect(engine.getValue("cChain")).toBeNull();
        // bReset resets to its defaultValue ("def2") which is valid in map["2"]
        expect(engine.getValue("bReset")).toBe("def2");
        // bKeep preserves "k1"
        expect(engine.getValue("bKeep")).toBe("k1");

        // keep-if-valid keeps value when still valid
        engine.setValue("bKeepIfValid", "shared", { origin: "user" });
        engine.setValue("a", "1", { origin: "user" });
        expect(engine.getValue("bKeepIfValid")).toBe("shared");

        engine.dispose();
    });

    it("enforces whenEmpty policies (disable, hide, show-empty, load) and blockedBy", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "parent",
                fieldType: "choice",
                options: staticOptions([{ value: "p1", label: "P1" }]),
            },
            {
                kind: "field",
                id: "cDisable",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/parent",
                    map: { p1: [{ value: "1", label: "1" }] },
                },
                cascade: { whenEmpty: "disable" },
            },
            {
                kind: "field",
                id: "cHide",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/parent",
                    map: { p1: [{ value: "1", label: "1" }] },
                },
                cascade: { whenEmpty: "hide" },
            },
            {
                kind: "field",
                id: "cShowEmpty",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/parent",
                    map: { p1: [{ value: "1", label: "1" }] },
                },
                cascade: { whenEmpty: "show-empty" },
            },
            {
                kind: "field",
                id: "cLoad",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/parent",
                    map: { p1: [{ value: "1", label: "1" }] },
                    fallback: [{ value: "fb", label: "Fallback" }],
                },
                cascade: { whenEmpty: "load" },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
        });

        expect(engine.field("cDisable").get().disabled).toBe(true);
        expect(engine.field("cDisable").options!.get().blockedBy).toEqual([
            "/parent",
        ]);
        expect(engine.field("cHide").get().visible).toBe(false);
        expect(engine.field("cShowEmpty").get().disabled).toBe(false);
        expect(engine.field("cShowEmpty").get().visible).toBe(true);
        expect(engine.field("cShowEmpty").options!.get().items).toEqual([]);
        expect(
            engine
                .field("cLoad")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["fb"]);

        // Once parent is populated, blocked fields unlock
        engine.setValue("parent", "p1", { origin: "user" });
        expect(engine.field("cDisable").get().disabled).toBe(false);
        expect(
            engine.field("cDisable").options!.get().blockedBy,
        ).toBeUndefined();
        expect(engine.field("cHide").get().visible).toBe(true);

        engine.dispose();
    });

    it("supports autoSelectSingle and skips it when loaded layer exists or user cleared the field", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: staticOptions([
                    { value: "SG", label: "Singapore" },
                    { value: "US", label: "United States" },
                ]),
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                autoSelectSingle: true,
                options: {
                    source: "map",
                    key: "/country",
                    map: {
                        SG: [{ value: "sg", label: "Singapore" }],
                        US: [
                            { value: "ny", label: "New York" },
                            { value: "sf", label: "San Francisco" },
                        ],
                    },
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
        });

        // Setting country -> SG yields 1 option -> auto-selects "sg"
        engine.setValue("country", "SG", { origin: "user" });
        expect(engine.getValue("city")).toBe("sg");

        // User explicitly clears city -> stays cleared even after toggling country
        engine.setValue("city", null, { origin: "user" });
        expect(engine.getValue("city")).toBeNull();
        engine.setValue("country", "US", { origin: "user" });
        engine.setValue("country", "SG", { origin: "user" });
        expect(engine.getValue("city")).toBeNull();
        engine.dispose();

        // Loaded layer suppresses autoSelectSingle
        const loadedEngine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
            values: { country: "SG", city: null },
        });
        expect(loadedEngine.getValue("city")).toBeNull();
        loadedEngine.dispose();
    });

    it("handles provider triggers (mount/open/query), ref-counted open/close, loadMore pagination, search debounce, and race cancellation", async () => {
        const calls: Array<{ req: Json; aborted: boolean }> = [];
        let pendingResolve: ((v: unknown) => void) | null = null;

        const openProvider: OptionsProvider = (req, ctx) => {
            const rec = { req, aborted: false };
            calls.push(rec);
            return new Promise((resolve) => {
                pendingResolve = (val) => {
                    rec.aborted = ctx.signal.aborted;
                    resolve(val);
                };
            });
        };

        const pagedProvider: OptionsProvider = (req) => {
            const r = req as { state: number | null };
            if (r.state === null) {
                return {
                    options: [{ value: "1", label: "One" }],
                    nextState: 2,
                };
            }
            return {
                options: [{ value: "2", label: "Two" }],
                nextState: null,
            };
        };

        const resolvers: Array<(v: SelectOption[]) => void> = [];
        const searchProvider: OptionsProvider = () =>
            new Promise((resolve) => {
                resolvers.push(resolve as (v: SelectOption[]) => void);
            });

        const reg = makeBaseRegistry()
            .optionsProvider("openP", openProvider)
            .optionsProvider("pagedP", pagedProvider)
            .optionsProvider("searchP", searchProvider);

        const schema = makeSchema([
            {
                kind: "field",
                id: "lazy",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "openP",
                    trigger: "open",
                    dependsOn: [],
                },
            },
            {
                kind: "field",
                id: "paged",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "pagedP",
                    trigger: "mount",
                    dependsOn: [],
                },
            },
            {
                kind: "field",
                id: "searchable",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "searchP",
                    trigger: "query",
                    dependsOn: [],
                    queryDebounceMs: 0,
                },
            },
        ]);

        const engine = createFormEngine({ schema, registry: reg });

        // 1. Mount trigger + loadMore pagination
        await flushMicrotasks();
        const pagedOpts = engine.field("paged").options!;
        expect(pagedOpts.get().status).toBe("ready");
        expect(pagedOpts.get().items.map((o) => o.value)).toEqual(["1"]);
        expect(pagedOpts.get().hasMore).toBe(true);

        pagedOpts.get().loadMore();
        await flushMicrotasks();
        expect(pagedOpts.get().items.map((o) => o.value)).toEqual(["1", "2"]);
        expect(pagedOpts.get().hasMore).toBe(false);

        // 2. Ref-counted open/close: two opens, one close keeps loading, second close aborts
        const lazyOpts = engine.field("lazy").options!;
        expect(lazyOpts.get().status).toBe("idle");
        lazyOpts.get().open();
        lazyOpts.get().open();
        expect(calls).toHaveLength(1);
        expect(lazyOpts.get().status).toBe("loading");

        lazyOpts.get().close();
        expect(lazyOpts.get().status).toBe("loading");

        lazyOpts.get().close();
        expect(lazyOpts.get().status).toBe("idle");
        pendingResolve!([{ value: "late", label: "Late" }]);
        await flushMicrotasks();
        expect(calls[0]!.aborted).toBe(true);
        expect(lazyOpts.get().items).toEqual([]);

        // 3. Search generation race: earlier slow response must not overwrite later response
        const searchOpts = engine.field("searchable").options!;
        searchOpts.get().search("a");
        searchOpts.get().search("ab");
        expect(resolvers).toHaveLength(2);

        // Resolve the newer ("ab") request first, then the stale ("a") request
        resolvers[1]!([{ value: "ab1", label: "AB 1" }]);
        await flushMicrotasks();
        expect(searchOpts.get().items.map((o) => o.value)).toEqual(["ab1"]);

        resolvers[0]!([{ value: "a1", label: "A 1" }]);
        await flushMicrotasks();
        expect(searchOpts.get().items.map((o) => o.value)).toEqual(["ab1"]);

        engine.dispose();
    });

    it("deduplicates concurrent in-flight requests across array rows, respects cache.ttlMs and varies, and reports E_TRANSFORM_FAILED", async () => {
        let providerCalls = 0;
        let resolveShared: ((v: SelectOption[]) => void) | null = null;

        const sharedProvider: OptionsProvider = () => {
            providerCalls++;
            return new Promise((resolve) => {
                resolveShared = resolve as (v: SelectOption[]) => void;
            });
        };

        let cachedCalls = 0;
        const cachedProvider: OptionsProvider = (_req, ctx) => {
            cachedCalls++;
            const tenant =
                typeof ctx.context.tenant === "string"
                    ? ctx.context.tenant
                    : "default";
            return [
                {
                    value: tenant,
                    label: tenant,
                },
            ];
        };

        const reg = makeBaseRegistry()
            .optionsProvider("sharedP", sharedProvider)
            .optionsProvider("cachedP", cachedProvider, { varies: ["context"] })
            .queryTransformer("skipOnEmpty", ({ deps }) =>
                deps["/gate"] === "skip" ? null : { ok: true },
            )
            .queryTransformer("throwQ", () => {
                throw new Error("bad query");
            })
            .resultTransformer("throwR", () => {
                throw new Error("bad result");
            });

        const schema = makeSchema([
            {
                kind: "array",
                id: "rows",
                item: {
                    kind: "group",
                    id: "row",
                    nodes: [
                        {
                            kind: "field",
                            id: "item",
                            fieldType: "choice",
                            options: {
                                source: "provider",
                                providerId: "sharedP",
                                trigger: "mount",
                                dependsOn: [],
                            },
                        },
                    ],
                },
            },
            {
                kind: "field",
                id: "ctxField",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "cachedP",
                    trigger: "mount",
                    dependsOn: [],
                    cache: { ttlMs: 60_000 },
                },
            },
            {
                kind: "field",
                id: "gate",
                fieldType: "text",
                defaultValue: "skip",
            },
            {
                kind: "field",
                id: "skipped",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "cachedP",
                    trigger: "mount",
                    dependsOn: ["/gate"],
                    queryTransformerId: "skipOnEmpty",
                },
            },
            {
                kind: "field",
                id: "badQ",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "cachedP",
                    trigger: "mount",
                    dependsOn: [],
                    queryTransformerId: "throwQ",
                },
            },
            {
                kind: "field",
                id: "badR",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "cachedP",
                    trigger: "mount",
                    dependsOn: [],
                    resultTransformerId: "throwR",
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { rows: [{ item: null }, { item: null }] },
            context: { tenant: "t1" },
        });

        // Two array rows share a single in-flight call
        expect(providerCalls).toBe(1);
        resolveShared!([{ value: "v1", label: "V1" }]);
        await flushMicrotasks();

        expect(
            engine
                .field("rows[0].item")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["v1"]);
        expect(
            engine
                .field("rows[1].item")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["v1"]);

        // queryTransformer returning null skips provider call and stays idle
        expect(engine.field("skipped").options!.get().status).toBe("idle");

        // Context change invalidates provider with varies: ['context']
        expect(
            engine
                .field("ctxField")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["t1"]);
        const callsBeforeCtx = cachedCalls;
        engine.setContext({ tenant: "t2" });
        await flushMicrotasks();
        expect(cachedCalls).toBeGreaterThan(callsBeforeCtx);
        expect(
            engine
                .field("ctxField")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["t2"]);

        // E_TRANSFORM_FAILED emitted for both query and result transformer throws
        const transformDiags = engine.diagnostics.filter(
            (d) => d.code === "E_TRANSFORM_FAILED",
        );
        expect(transformDiags.length).toBeGreaterThanOrEqual(2);
        expect(engine.field("badQ").options!.get().status).toBe("error");
        expect(engine.field("badR").options!.get().status).toBe("error");

        engine.dispose();
    });

    it("verifies paginated/search selections via selectedResolverId + pendingValidity and falls back with W_CASCADE_UNVERIFIABLE when absent", async () => {
        const diagnostics: Diagnostic[] = [];
        const resolveSelected: SelectedResolver = async ({ values, deps }) => {
            if (deps["/country"] === "US" && values.includes("ny")) {
                return [{ value: "ny", label: "New York" }];
            }
            return [];
        };

        const searchP: OptionsProvider = () => ({
            options: [{ value: "la", label: "Los Angeles" }],
            nextState: 2,
        });

        const reg = makeBaseRegistry()
            .optionsProvider("searchP", searchP)
            .selectedResolver("resolveCity", resolveSelected);

        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "text",
                defaultValue: "US",
            },
            {
                kind: "field",
                id: "verifiedCity",
                fieldType: "choice",
                selectedResolverId: "resolveCity",
                options: {
                    source: "provider",
                    providerId: "searchP",
                    trigger: "query",
                    dependsOn: ["/country"],
                },
                cascade: { onChange: "keep-if-valid" },
            },
            {
                kind: "field",
                id: "unverifiedCity",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "searchP",
                    trigger: "query",
                    dependsOn: ["/country"],
                },
                cascade: { onChange: "keep-if-valid" },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                country: "US",
                verifiedCity: "ny",
                unverifiedCity: "ny",
            },
        });
        engine.attachProbe((ev) => {
            if (ev.type === "diagnostic" && ev.diagnostic) {
                diagnostics.push(ev.diagnostic);
            }
        });

        // Change country to CA: verifiedCity checks resolver -> invalid -> cleared;
        // unverifiedCity has no resolver -> clears immediately + emits W_CASCADE_UNVERIFIABLE
        engine.setValue("country", "CA", { origin: "user" });
        expect(
            engine.field("verifiedCity").options!.get().pendingValidity,
        ).toBe(true);
        expect(engine.getValue("unverifiedCity")).toBeNull();
        expect(
            diagnostics.some((d) => d.code === "W_CASCADE_UNVERIFIABLE"),
        ).toBe(true);

        await engine.awaitPendingValidity();
        expect(
            engine.field("verifiedCity").options!.get().pendingValidity,
        ).toBe(false);
        expect(engine.getValue("verifiedCity")).toBeNull();

        // Set verifiedCity = "ny" and country = "US" -> resolver keeps "ny"
        engine.setValue("verifiedCity", "ny", { origin: "user" });
        engine.setValue("country", "US", { origin: "user" });
        await engine.awaitPendingValidity();
        expect(engine.getValue("verifiedCity")).toBe("ny");

        engine.dispose();
    });

    it("supports reverse fill (onSelect with $selected) with batch-scoped cascade suppression while still invalidating unrelated dependents", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: staticOptions([
                    { value: "US", label: "United States" },
                    { value: "CA", label: "Canada" },
                ]),
                defaultValue: "US",
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/country",
                    map: {
                        US: [
                            {
                                value: "tor",
                                label: "Toronto (cross-listed)",
                                meta: { country: "CA" },
                            },
                            {
                                value: "nyc",
                                label: "New York",
                                meta: { country: "US" },
                            },
                        ],
                        CA: [
                            {
                                value: "tor",
                                label: "Toronto",
                                meta: { country: "CA" },
                            },
                        ],
                    },
                },
                cascade: { onChange: "clear" },
                onSelect: [
                    {
                        on: "change",
                        action: "set",
                        target: "/country",
                        value: {
                            lang: "json-logic",
                            expr: { var: "$selected.meta.country" },
                        },
                    },
                ],
            },
            {
                kind: "field",
                id: "otherChild",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/country",
                    map: {
                        US: [{ value: "u1", label: "U1" }],
                        CA: [{ value: "c1", label: "C1" }],
                    },
                },
                cascade: { onChange: "clear" },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
            values: { country: "US", otherChild: "u1" },
        });

        // Selecting "tor" triggers onSelect -> sets country = "CA".
        // city is protected from cascade clear, while otherChild is NOT in the batch and clears.
        engine.setValue("city", "tor", { origin: "user" });
        expect(engine.getValue("country")).toBe("CA");
        expect(engine.getValue("city")).toBe("tor");
        expect(engine.getValue("otherChild")).toBeNull();

        // An independent parent write in the same outer batch overrides reverse-fill suppression.
        engine.setValue("country", "US", { origin: "user" });
        engine.batch(() => {
            engine.setValue("city", "tor", { origin: "user" });
            engine.setValue("country", null, { origin: "user" });
        });
        expect(engine.getValue("city")).toBeNull();

        engine.dispose();

        // A later reverse-fill batch writing the same parent must not inherit an earlier batch's protection.
        const overlapSchema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "US", label: "US" },
                        { value: "CA", label: "CA" },
                    ],
                },
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        {
                            value: "nyc",
                            label: "NYC",
                            meta: { country: "US" },
                        },
                        {
                            value: "tor",
                            label: "Toronto",
                            meta: { country: "CA" },
                        },
                    ],
                },
                cascade: { dependsOn: ["/country"], onChange: "clear" },
                onSelect: [
                    {
                        action: "set",
                        target: "/country",
                        value: {
                            lang: "json-logic",
                            expr: { var: "$selected.meta.country" },
                        },
                    },
                ],
            },
            {
                kind: "field",
                id: "otherChild",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "u1", label: "U1", meta: { country: "US" } },
                        { value: "c1", label: "C1", meta: { country: "CA" } },
                    ],
                },
                cascade: { dependsOn: ["/country"], onChange: "clear" },
                onSelect: [
                    {
                        action: "set",
                        target: "/country",
                        value: {
                            lang: "json-logic",
                            expr: { var: "$selected.meta.country" },
                        },
                    },
                ],
            },
        ]);
        const overlapEngine = createFormEngine({
            schema: overlapSchema,
            registry: makeBaseRegistry(),
            values: { country: "US", city: "nyc", otherChild: "c1" },
        });
        overlapEngine.batch(() => {
            overlapEngine.setValue("city", "tor", { origin: "user" });
            overlapEngine.setValue("otherChild", "u1", { origin: "user" });
        });
        expect(overlapEngine.getValue("country")).toBe("US");
        expect(overlapEngine.getValue("otherChild")).toBe("u1");
        expect(overlapEngine.getValue("city")).toBeNull();
        overlapEngine.dispose();
    });

    it("refreshes options on reset(), keeps disableWhen-disabled values on cascade, guards search() when blocked, and keys cache by deps-query", async () => {
        let searchCalls = 0;
        const reg = makeBaseRegistry()
            .optionsProvider("qProvider", () => {
                searchCalls++;
                return [{ value: `r${String(searchCalls)}`, label: "R" }];
            })
            .queryTransformer("constReq", () => ({ fixed: true }));

        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: staticOptions([
                    { value: "US", label: "US" },
                    { value: "CA", label: "CA" },
                ]),
                defaultValue: "US",
            },
            {
                kind: "field",
                id: "state",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/country",
                    map: {
                        US: [{ value: "NY", label: "NY" }],
                        CA: [{ value: "ON", label: "ON" }],
                    },
                },
            },
            {
                kind: "field",
                id: "lock",
                fieldType: "boolean",
                defaultValue: false,
            },
            {
                kind: "field",
                id: "tier",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [{ value: "pro", label: "Pro" }],
                    disableWhen: {
                        lang: "json-logic",
                        expr: { "==": [{ var: "/lock" }, true] },
                    },
                },
                cascade: { onChange: "keep-if-valid" },
            },
            {
                kind: "field",
                id: "gate",
                fieldType: "text",
            },
            {
                kind: "field",
                id: "gatedSearch",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "qProvider",
                    trigger: "query",
                    dependsOn: ["/gate"],
                    queryDebounceMs: 0,
                    queryTransformerId: "constReq",
                    cache: { ttlMs: 60_000, key: "deps-query" },
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { country: "US", tier: "pro" },
        });

        // 1. reset() refreshes map options
        expect(
            engine
                .field("state")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["NY"]);
        engine.reset({ country: "CA" });
        expect(
            engine
                .field("state")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["ON"]);

        // 2. disableWhen keeps selected value on cascade; in-options flags it
        engine.setValue("tier", "pro", { origin: "user" });
        engine.setValue("lock", true, { origin: "user" });
        expect(engine.getValue("tier")).toBe("pro");
        engine.validate();
        expect(
            engine
                .field("tier")
                .get()
                .notices.some((n) => n.rule === "in-options"),
        ).toBe(true);

        // 3. search() does not invoke provider while blockedBy is non-empty
        engine.field("gatedSearch").options!.get().search("abc");
        await flushMicrotasks();
        expect(searchCalls).toBe(0);

        // 4. Once unblocked, cache.key: "deps-query" separates distinct queries despite constReq
        engine.setValue("gate", "open", { origin: "user" });
        engine.field("gatedSearch").options!.get().search("q1");
        await flushMicrotasks();
        engine.field("gatedSearch").options!.get().search("q2");
        await flushMicrotasks();
        expect(searchCalls).toBe(2);

        engine.dispose();
    });

    it("handles async in-options refresh, batch rollback/isolation, prototype map keys, item.group, row-local labels, malformed responses, and selectedResolver varies", async () => {
        let resolveMount: ((v: SelectOption[]) => void) | null = null;
        let selectedCalls = 0;

        const reg = makeBaseRegistry()
            .optionsProvider("mountP", () => {
                return new Promise((resolve) => {
                    resolveMount = resolve as (v: SelectOption[]) => void;
                });
            })
            .optionsProvider("badP", () => [null] as unknown as SelectOption[])
            .optionsProvider("openP", () => [
                { value: "valid", label: "Valid" },
            ])
            .selectedResolver(
                "ctxSelected",
                ({ values }, ctx) => {
                    selectedCalls++;
                    const tenant =
                        typeof ctx.context.tenant === "string"
                            ? ctx.context.tenant
                            : "t0";
                    return values.map((v) => ({
                        value: v,
                        label: `${String(v)}-${tenant}`,
                    }));
                },
                { varies: ["context"] },
            );

        const schema = makeSchema([
            {
                kind: "field",
                id: "asyncChoice",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "mountP",
                    trigger: "mount",
                    dependsOn: [],
                },
            },
            {
                kind: "field",
                id: "openChoice",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "openP",
                    trigger: "open",
                    dependsOn: [],
                },
            },
            {
                kind: "field",
                id: "badChoice",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "badP",
                    trigger: "mount",
                    dependsOn: [],
                },
            },
            {
                kind: "field",
                id: "ctxSelectedField",
                fieldType: "choice",
                selectedResolverId: "ctxSelected",
                options: {
                    source: "provider",
                    providerId: "openP",
                    trigger: "query",
                    dependsOn: [],
                },
            },
            {
                kind: "field",
                id: "protoKey",
                fieldType: "text",
                defaultValue: "toString",
            },
            {
                kind: "field",
                id: "protoMap",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/protoKey",
                    map: { ok: [{ value: "1", label: "One" }] },
                    fallback: [{ value: "fb", label: "Fallback" }],
                },
            },
            {
                kind: "field",
                id: "grouped",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        {
                            value: "a",
                            label: "A",
                            group: { value: "g1", label: "Group 1" },
                        },
                    ],
                },
            },
            {
                kind: "array",
                id: "rows",
                item: {
                    kind: "group",
                    id: "row",
                    nodes: [
                        { kind: "field", id: "name", fieldType: "text" },
                        {
                            kind: "field",
                            id: "pick",
                            fieldType: "choice",
                            options: {
                                source: "static",
                                items: [
                                    {
                                        value: "x",
                                        label: {
                                            key: "row.x",
                                            default: "Pick {n}",
                                            params: {
                                                n: {
                                                    lang: "json-logic",
                                                    expr: { var: "./name" },
                                                },
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    ],
                },
            },
            {
                kind: "field",
                id: "parentA",
                fieldType: "choice",
                options: staticOptions([
                    { value: "1", label: "1" },
                    { value: "2", label: "2" },
                ]),
                defaultValue: "1",
            },
            {
                kind: "field",
                id: "childA",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: "/parentA",
                    map: {
                        "1": [{ value: "x", label: "X" }],
                        "2": [{ value: "y", label: "Y" }],
                    },
                },
                cascade: { onChange: "clear" },
            },
            { kind: "field", id: "unrelated", fieldType: "text" },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                asyncChoice: "stale",
                openChoice: "bad-val",
                ctxSelectedField: "s1",
                parentA: "1",
                childA: "x",
                rows: [{ name: "Alpha" }, { name: "Beta" }],
            },
            context: { tenant: "t1" },
        });

        // 1. Prototype map key ("toString") falls back cleanly instead of throwing
        expect(
            engine
                .field("protoMap")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["fb"]);

        // 2. Static item.group is preserved
        expect(engine.field("grouped").options!.get().items[0]!.group).toEqual({
            value: "g1",
            label: "Group 1",
        });

        // 3. Row-local label params are not collapsed across rows by static memo
        expect(
            engine.field("rows[0].pick").options!.get().items[0]!.label,
        ).toBe("Pick Alpha");
        expect(
            engine.field("rows[1].pick").options!.get().items[0]!.label,
        ).toBe("Pick Beta");

        // 4. Malformed provider response ([null]) transitions to status: "error"
        await flushMicrotasks();
        expect(engine.field("badChoice").options!.get().status).toBe("error");

        // 5. Mixed load + user batch does not invalidate childA whose parent wrote with origin "load"
        engine.batch(() => {
            engine.setValue("parentA", "2", { origin: "load" });
            engine.setValue("unrelated", "edited", { origin: "user" });
        });
        expect(engine.getValue("childA")).toBe("x");

        // 6. Validate while mountP is loading and openP is idle; settling refreshes in-options notices
        engine.validate();
        await engine.awaitPendingValidity();
        expect(
            engine
                .field("openChoice")
                .get()
                .notices.some((n) => n.rule === "in-options"),
        ).toBe(true);
        expect(selectedCalls).toBe(1);

        resolveMount!([{ value: "ok", label: "OK" }]);
        await flushMicrotasks();
        expect(
            engine
                .field("asyncChoice")
                .get()
                .notices.some((n) => n.rule === "in-options"),
        ).toBe(true);

        // 7. Context change triggers selectedResolver with varies: ["context"] even when provider does not vary
        engine.setContext({ tenant: "t2" });
        await engine.awaitPendingValidity();
        expect(selectedCalls).toBe(2);

        engine.dispose();
    });

    it("rejects unverifiable idle query providers without selectedResolverId on validate()", () => {
        const reg = makeBaseRegistry().optionsProvider("qOnly", () => [
            { value: "a", label: "A" },
        ]);
        const schema = makeSchema([
            {
                kind: "field",
                id: "qField",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "qOnly",
                    trigger: "query",
                    dependsOn: [],
                },
            },
            {
                kind: "field",
                id: "qTags",
                fieldType: "multi-choice",
                options: {
                    source: "provider",
                    providerId: "qOnly",
                    trigger: "query",
                    dependsOn: [],
                },
            },
        ]);
        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { qField: "unverified", qTags: [] },
        });

        const res = engine.validate();
        expect(res.valid).toBe(false);
        expect(
            engine
                .field("qField")
                .get()
                .notices.some((n) => n.rule === "in-options"),
        ).toBe(true);
        expect(
            engine
                .field("qTags")
                .get()
                .notices.some((n) => n.rule === "in-options"),
        ).toBe(false);

        engine.dispose();
    });

    it("does not recursively reload on repeated validate() when queryTransformer returns null", () => {
        let queryCalls = 0;
        const reg = makeBaseRegistry()
            .queryTransformer("alwaysNull", () => {
                queryCalls++;
                return null;
            })
            .optionsProvider("openProv", () => [{ value: "a", label: "A" }]);
        const schema = makeSchema([
            {
                kind: "field",
                id: "item",
                fieldType: "choice",
                options: {
                    source: "provider",
                    providerId: "openProv",
                    trigger: "open",
                    queryTransformerId: "alwaysNull",
                    dependsOn: [],
                },
            },
        ]);
        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { item: "a" },
        });

        // Repeated validate() must not recurse or stack-overflow
        expect(engine.validate().valid).toBe(true);
        expect(engine.validate().valid).toBe(true);
        expect(queryCalls).toBe(1);

        engine.dispose();
    });

    it("preserves pending cascade invalidation when environment change restarts selectedResolver", async () => {
        let resolveFirst!: (items: readonly SelectOption[]) => void;
        let resolveSecond!: (items: readonly SelectOption[]) => void;
        let resolverCalls = 0;

        const reg = makeBaseRegistry()
            .optionsProvider(
                "pagedCities",
                () => ({
                    options: [{ value: "p1", label: "Page 1" }],
                    nextState: "page2",
                }),
                { varies: [] },
            )
            .selectedResolver(
                "ctxResolver",
                () => {
                    resolverCalls++;
                    return new Promise<readonly SelectOption[]>((r) => {
                        if (resolverCalls === 1) resolveFirst = r;
                        else resolveSecond = r;
                    });
                },
                { varies: ["context"] },
            );

        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "US", label: "US" },
                        { value: "CA", label: "CA" },
                    ],
                },
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                selectedResolverId: "ctxResolver",
                options: {
                    source: "provider",
                    providerId: "pagedCities",
                    trigger: "query",
                    dependsOn: ["/country"],
                },
                cascade: {
                    dependsOn: ["/country"],
                    onChange: "keep-if-valid",
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { country: "US", city: "nyc" },
            context: { tenant: "t1" },
        });

        // Parent change starts a keep-if-valid check
        engine.setValue("country", "CA", { origin: "user" });
        expect(resolverCalls).toBe(1);

        // Context change cancels the first resolver and restarts a second check
        engine.setContext({ tenant: "t2" });
        expect(resolverCalls).toBe(2);

        // First resolver resolving is ignored; second resolver returning [] must clear city
        resolveFirst([{ value: "nyc", label: "NYC" }]);
        resolveSecond([]);
        await engine.awaitPendingValidity();

        expect(engine.getValue("city")).toBeNull();
        engine.dispose();
    });

    it("resolves selected value when search() on an open provider omits it with nextState: null", async () => {
        let resolverCalls = 0;
        const reg = makeBaseRegistry()
            .optionsProvider("openSearchProv", (req) => {
                const q = (req as { query?: string }).query;
                if (q === "zzz") {
                    return {
                        options: [{ value: "z", label: "Z" }],
                        nextState: null,
                    };
                }
                return {
                    options: [
                        { value: "a", label: "A" },
                        { value: "z", label: "Z" },
                    ],
                    nextState: null,
                };
            })
            .selectedResolver("selRes", ({ values }) => {
                resolverCalls++;
                return values.includes("a") ? [{ value: "a", label: "A" }] : [];
            });

        const schema = makeSchema([
            {
                kind: "field",
                id: "item",
                fieldType: "choice",
                selectedResolverId: "selRes",
                options: {
                    source: "provider",
                    providerId: "openSearchProv",
                    trigger: "open",
                    queryDebounceMs: 0,
                    dependsOn: [],
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { item: "a" },
        });

        engine.field("item").options!.get().search("zzz");
        // Let the search provider promise resolve and start selected-value resolution.
        await Promise.resolve();
        await Promise.resolve();
        await engine.awaitPendingValidity();

        expect(engine.field("item").options!.get().pendingValidity).toBe(false);
        expect(resolverCalls).toBe(1);
        expect(engine.validate().valid).toBe(true);

        engine.dispose();
    });

    it("does not overwrite newer selections during delayed reset or subscriber mutations in validity checks", async () => {
        // Case 1: delayed `reset` resolver must not overwrite a newer selection
        let resolveReset!: (items: readonly SelectOption[]) => void;
        const reg1 = makeBaseRegistry()
            .optionsProvider("qProv", () => ({ options: [], nextState: null }))
            .selectedResolver(
                "resetRes",
                () =>
                    new Promise<readonly SelectOption[]>((r) => {
                        resolveReset = r;
                    }),
            );

        const schema1 = makeSchema([
            {
                kind: "field",
                id: "parent",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "p1", label: "P1" },
                        { value: "p2", label: "P2" },
                    ],
                },
            },
            {
                kind: "field",
                id: "child",
                fieldType: "choice",
                defaultValue: "def",
                selectedResolverId: "resetRes",
                options: {
                    source: "provider",
                    providerId: "qProv",
                    trigger: "query",
                    dependsOn: ["/parent"],
                },
                cascade: { dependsOn: ["/parent"], onChange: "reset" },
            },
        ]);

        const e1 = createFormEngine({
            schema: schema1,
            registry: reg1,
            values: { parent: "p1", child: "old" },
        });

        e1.setValue("parent", "p2", { origin: "user" });
        // User picks a newer value while reset resolver is in-flight
        e1.setValue("child", "newer", { origin: "user" });
        resolveReset([{ value: "def", label: "Default" }]);
        await e1.awaitPendingValidity();
        expect(e1.getValue("child")).toBe("newer");
        e1.dispose();

        // Case 2: subscriber changing selection during #notifyEntry must not be overwritten
        let resolveKeep!: (items: readonly SelectOption[]) => void;
        const reg2 = makeBaseRegistry()
            .optionsProvider("qProv2", () => ({ options: [], nextState: null }))
            .selectedResolver(
                "keepRes",
                () =>
                    new Promise<readonly SelectOption[]>((r) => {
                        resolveKeep = r;
                    }),
            );

        const schema2 = makeSchema([
            {
                kind: "field",
                id: "parent",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "p1", label: "P1" },
                        { value: "p2", label: "P2" },
                    ],
                },
            },
            {
                kind: "field",
                id: "child",
                fieldType: "choice",
                selectedResolverId: "keepRes",
                options: {
                    source: "provider",
                    providerId: "qProv2",
                    trigger: "query",
                    dependsOn: ["/parent"],
                },
                cascade: { dependsOn: ["/parent"], onChange: "keep-if-valid" },
            },
        ]);

        const e2 = createFormEngine({
            schema: schema2,
            registry: reg2,
            values: { parent: "p1", child: "old" },
        });

        let swapped = false;
        const unsub = e2.field("child").options!.subscribe(() => {
            if (!swapped && !e2.field("child").options!.get().pendingValidity) {
                swapped = true;
                e2.setValue("child", "from-subscriber", { origin: "user" });
            }
        });

        e2.setValue("parent", "p2", { origin: "user" });
        resolveKeep([]);
        await e2.awaitPendingValidity();
        unsub();

        expect(e2.getValue("child")).toBe("from-subscriber");
        e2.dispose();
    });

    it("preserves blur-triggered validation errors when async option updates refresh in-options", async () => {
        let resolveSel!: (items: readonly SelectOption[]) => void;
        const reg = makeBaseRegistry()
            .optionsProvider("qProv", () => ({ options: [], nextState: null }))
            .selectedResolver(
                "sel",
                () =>
                    new Promise<readonly SelectOption[]>((r) => {
                        resolveSel = r;
                    }),
            );

        const schema = makeSchema([
            {
                kind: "field",
                id: "item",
                fieldType: "choice",
                selectedResolverId: "sel",
                options: {
                    source: "provider",
                    providerId: "qProv",
                    trigger: "query",
                    dependsOn: [],
                },
                validations: [
                    {
                        type: "min-length",
                        value: 5,
                        trigger: "blur",
                        message: "Too short on blur",
                    },
                ],
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { item: "ab" },
        });

        engine.touch("item");
        expect(
            engine
                .field("item")
                .get()
                .notices.some((n) => n.message === "Too short on blur"),
        ).toBe(true);

        resolveSel([{ value: "ab", label: "AB" }]);
        await engine.awaitPendingValidity();

        expect(
            engine
                .field("item")
                .get()
                .notices.some((n) => n.message === "Too short on blur"),
        ).toBe(true);
        engine.dispose();
    });

    it("aborts pending cascades when onBeforeCommit returns 'abort' inside batch()", () => {
        const schema = makeSchema([
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "us", label: "US" },
                        { value: "ca", label: "CA" },
                    ],
                },
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "map",
                    key: { lang: "json-logic", expr: { var: "/country" } },
                    map: {
                        us: [{ value: "nyc", label: "NYC" }],
                        ca: [{ value: "tor", label: "Toronto" }],
                    },
                },
                cascade: { dependsOn: ["/country"], onChange: "clear" },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
            values: { country: "us", city: "nyc" },
        });

        const unhook = engine.store.addCommitHook({
            onBeforeCommit: () => "abort",
        });

        engine.batch(() => {
            engine.setValue("country", "ca", { origin: "user" });
        });
        unhook();

        expect(engine.getValue("country")).toBe("us");
        expect(engine.getValue("city")).toBe("nyc");
        engine.dispose();
    });

    it("preserves origin:'load' non-invalidating semantics on array setValue()", () => {
        const schema = makeSchema([
            {
                kind: "array",
                id: "rows",
                item: {
                    kind: "group",
                    id: "row",
                    nodes: [
                        {
                            kind: "field",
                            id: "country",
                            fieldType: "choice",
                            options: {
                                source: "static",
                                items: [{ value: "us", label: "US" }],
                            },
                        },
                        {
                            kind: "field",
                            id: "city",
                            fieldType: "choice",
                            options: {
                                source: "map",
                                key: {
                                    lang: "json-logic",
                                    expr: { var: "./country" },
                                },
                                map: {
                                    us: [{ value: "nyc", label: "NYC" }],
                                },
                            },
                            cascade: {
                                dependsOn: ["./country"],
                                onChange: "clear",
                            },
                        },
                    ],
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
            values: { rows: [] },
        });

        engine.setValue("rows", [{ country: "us", city: "nyc" }], {
            origin: "load",
        });

        expect(engine.getValue("rows[0].city")).toBe("nyc");
        engine.dispose();
    });

    it("fails validation on selectedResolver rejection/malformed items, flushes waiters, and recovers via retry()", async () => {
        let attempt = 0;
        const reg = makeBaseRegistry()
            .optionsProvider("qProv", () => ({ options: [], nextState: null }))
            .selectedResolver("flaky", () => {
                attempt += 1;
                if (attempt === 1) {
                    return Promise.reject(new Error("network down"));
                }
                if (attempt === 2) {
                    return Promise.resolve([null as unknown as SelectOption]);
                }
                return Promise.resolve([{ value: "a", label: "Option A" }]);
            });

        const schema = makeSchema([
            {
                kind: "field",
                id: "item",
                fieldType: "choice",
                selectedResolverId: "flaky",
                options: {
                    source: "provider",
                    providerId: "qProv",
                    trigger: "query",
                    dependsOn: [],
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { item: "a" },
        });

        // First validate starts selectedResolver, which rejects.
        engine.validate();
        await engine.awaitPendingValidity();
        expect(engine.validate().valid).toBe(false);

        // Retry #1 returns malformed `[null]`: must not hang awaitPendingValidity, stays invalid.
        engine.field("item").options!.get().retry();
        await engine.awaitPendingValidity();
        expect(engine.validate().valid).toBe(false);

        // Retry #2 succeeds: validation now passes.
        engine.field("item").options!.get().retry();
        await engine.awaitPendingValidity();
        expect(engine.validate().valid).toBe(true);
        engine.dispose();
    });

    it("skips stale invalidation when a subscriber mutates the parent during validity notification", async () => {
        let resolveFirst!: (items: readonly SelectOption[]) => void;
        let resolveSecond!: (items: readonly SelectOption[]) => void;
        let callCount = 0;
        const reg = makeBaseRegistry()
            .optionsProvider("qProv", () => ({ options: [], nextState: null }))
            .selectedResolver(
                "res",
                () =>
                    new Promise<readonly SelectOption[]>((r) => {
                        callCount += 1;
                        if (callCount === 1) resolveFirst = r;
                        else resolveSecond = r;
                    }),
            );

        const schema = makeSchema([
            {
                kind: "field",
                id: "parent",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        { value: "p1", label: "P1" },
                        { value: "p2", label: "P2" },
                        { value: "p3", label: "P3" },
                    ],
                },
            },
            {
                kind: "field",
                id: "child",
                fieldType: "choice",
                selectedResolverId: "res",
                options: {
                    source: "provider",
                    providerId: "qProv",
                    trigger: "query",
                    dependsOn: ["/parent"],
                },
                cascade: { dependsOn: ["/parent"], onChange: "keep-if-valid" },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { parent: "p1", child: "keep" },
        });

        let triggered = false;
        const unsub = engine.field("child").options!.subscribe(() => {
            if (
                !triggered &&
                !engine.field("child").options!.get().pendingValidity
            ) {
                triggered = true;
                engine.setValue("parent", "p3", { origin: "user" });
            }
        });

        engine.setValue("parent", "p2", { origin: "user" });
        resolveFirst([]);
        await Promise.resolve();
        await Promise.resolve();
        // Child must not have been cleared by the stale p2 check after subscriber moved to p3.
        expect(engine.getValue("child")).toBe("keep");

        resolveSecond([{ value: "keep", label: "Keep" }]);
        await engine.awaitPendingValidity();
        unsub();
        expect(engine.getValue("child")).toBe("keep");
        engine.dispose();
    });

    it("throws E_ROW_BASELINE_UNKNOWN on reverse-fill revert when row provenance is unresolved", () => {
        const schema = makeSchema([
            {
                kind: "array",
                id: "rows",
                item: {
                    kind: "group",
                    id: "row",
                    nodes: [
                        {
                            kind: "field",
                            id: "parent",
                            fieldType: "choice",
                            options: {
                                source: "static",
                                items: [
                                    { value: "p1", label: "P1" },
                                    { value: "p2", label: "P2" },
                                ],
                            },
                        },
                        {
                            kind: "field",
                            id: "child",
                            fieldType: "choice",
                            options: {
                                source: "map",
                                key: {
                                    lang: "json-logic",
                                    expr: { var: "./parent" },
                                },
                                map: {
                                    p1: [
                                        { value: "c1", label: "C1" },
                                        { value: "c2", label: "C2" },
                                    ],
                                    p2: [
                                        { value: "c1", label: "C1" },
                                        { value: "c2", label: "C2" },
                                    ],
                                },
                            },
                            onSelect: [
                                {
                                    action: "revert",
                                    target: "./parent",
                                },
                            ],
                        },
                    ],
                },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
            values: { rows: [{ parent: "p1", child: "c1" }] },
        });

        engine.setValue("rows[0].parent", "p2", { origin: "user" });
        engine.store.load(
            { rows: [{ parent: "p1", child: "c1" }] },
            { preserveCurrent: true },
        );

        let caught: unknown;
        try {
            engine.setValue("rows[0].child", "c2", { origin: "user" });
        } catch (err) {
            caught = err;
        }
        expect(
            (caught as { diagnostic?: { code?: string } })?.diagnostic?.code,
        ).toBe("E_ROW_BASELINE_UNKNOWN");
        expect(engine.getValue("rows[0].parent")).toBe("p2");
        engine.dispose();
    });

    it("refreshes option labels when a label parameter changes without triggering cascade invalidation", () => {
        const schema = makeSchema([
            { kind: "field", id: "tag", fieldType: "text" },
            {
                kind: "field",
                id: "country",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [{ value: "us", label: "US" }],
                },
            },
            {
                kind: "field",
                id: "city",
                fieldType: "choice",
                options: {
                    source: "static",
                    items: [
                        {
                            value: "nyc",
                            label: {
                                key: "city.nyc",
                                default: "NYC ({t})",
                                params: {
                                    t: {
                                        lang: "json-logic",
                                        expr: { var: "/tag" },
                                    },
                                },
                            },
                        },
                    ],
                },
                cascade: { dependsOn: ["/country"], onChange: "clear" },
            },
        ]);

        const engine = createFormEngine({
            schema,
            registry: makeBaseRegistry(),
            values: { tag: "v1", country: "us", city: "nyc" },
        });

        expect(engine.field("city").options!.get().items[0]?.label).toBe(
            "NYC (v1)",
        );

        engine.setValue("tag", "v2", { origin: "user" });
        expect(engine.field("city").options!.get().items[0]?.label).toBe(
            "NYC (v2)",
        );
        expect(engine.getValue("city")).toBe("nyc");
        engine.dispose();
    });
});
