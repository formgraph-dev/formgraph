import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import {
    getLocaleFallbackChain,
    type FormSchema,
    type LocaleBundle,
} from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import {
    coreTextFormat,
    createFormEngine as createCoreEngine,
    createRegistry as createCoreRegistry,
    loadSchema as coreLoadSchema,
    type CoreProbeEvent,
    type LocaleSource,
    type TextFormat,
} from "./core.js";
import {
    createFormEngine as createDefaultEngine,
    loadSchema as defaultLoadSchema,
} from "./index.js";
import { EngineDiagnosticError } from "./origins.js";
import { icu } from "./plugins/icu.js";

describe("Phase 10 — Localization, BCP 47 fallback, interleaved lookup, LocaleSource & setLocale", () => {
    it("normalizes BCP 47 tags and rejects POSIX underscores with E_INVALID_LOCALE", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "bcp47-test",
            nodes: [{ kind: "field", id: "name", fieldType: "text" }],
        };

        expect(() =>
            createCoreEngine({ schema, i18n: { locale: "de_DE" } }),
        ).toThrow(EngineDiagnosticError);

        try {
            createCoreEngine({ schema, i18n: { locale: "de_DE" } });
        } catch (err) {
            // oxlint-disable-next-line vitest/no-conditional-expect
            expect((err as EngineDiagnosticError).diagnostic.code).toBe(
                "E_INVALID_LOCALE",
            );
            // oxlint-disable-next-line vitest/no-conditional-expect
            expect((err as Error).message).toContain("de-DE");
        }

        const engine = createCoreEngine({
            schema,
            i18n: { locale: "zh-hant-tw", fallbackLocales: ["en-us"] },
        });
        expect(engine.locale).toBe("zh-Hant-TW");
        expect(engine.getFormState().locale).toBe("zh-Hant-TW");

        await expect(engine.setLocale("fr_FR")).rejects.toThrow(
            EngineDiagnosticError,
        );
        await engine.setLocale("de-at");
        expect(engine.locale).toBe("de-AT");
        expect(coreTextFormat("Picked {v}", { v: ["red", "blue"] }, "en")).toBe(
            "Picked red,blue",
        );
    });

    it("computes BCP 47 truncation chain without cross-region guessing", () => {
        expect(getLocaleFallbackChain("zh-Hant-TW", ["en"])).toEqual([
            "zh-Hant-TW",
            "zh-Hant",
            "zh",
            "en",
        ]);
        expect(getLocaleFallbackChain("de-AT", ["en"])).toEqual([
            "de-AT",
            "de",
            "en",
        ]);
        expect(getLocaleFallbackChain("de-AT")).not.toContain("de-DE");
    });

    it("interleaves host resolver > loaded LocaleSource > inline bundle > default per locale", async () => {
        const source: LocaleSource = ({ locale }) => {
            if (locale === "de-AT") {
                return {
                    translations: {
                        "field.b": "Loaded de-AT B",
                    },
                };
            }
            if (locale === "de") {
                return {
                    translations: {
                        "field.c": "Loaded de C",
                    },
                };
            }
            return null;
        };

        const reg = createCoreRegistry().localeSource("main", source);
        const engine = createCoreEngine({
            registry: reg,
            i18n: {
                locale: "de-AT",
                fallbackLocales: ["en"],
                resolve: (text, locale) => {
                    if (locale === "de-AT" && text.key === "field.a") {
                        return "Host de-AT A";
                    }
                    if (locale === "de" && text.key === "field.b") {
                        // Should NOT beat loaded de-AT bundle!
                        return "Host de B";
                    }
                    return undefined;
                },
            },
            schema: {
                schemaVersion: "1.0",
                formId: "interleave-test",
                localeSourceId: "main",
                locales: {
                    "de-AT": {
                        translations: {
                            "field.a": "Inline de-AT A",
                            "field.b": "Inline de-AT B",
                        },
                    },
                    de: {
                        translations: {
                            "field.c": "Inline de C",
                            "field.d": "Inline de D",
                        },
                    },
                },
                nodes: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        label: { key: "field.a", default: "Default A" },
                    },
                    {
                        kind: "field",
                        id: "b",
                        fieldType: "text",
                        label: { key: "field.b", default: "Default B" },
                    },
                    {
                        kind: "field",
                        id: "c",
                        fieldType: "text",
                        label: { key: "field.c", default: "Default C" },
                    },
                    {
                        kind: "field",
                        id: "d",
                        fieldType: "text",
                        label: { key: "field.d", default: "Default D" },
                    },
                    {
                        kind: "field",
                        id: "e",
                        fieldType: "text",
                        label: { key: "field.e", default: "Default E" },
                    },
                ],
            },
        });

        await engine.ready;
        expect(engine.field("a").get().label).toBe("Host de-AT A");
        expect(engine.field("b").get().label).toBe("Loaded de-AT B");
        expect(engine.field("c").get().label).toBe("Loaded de C");
        expect(engine.field("d").get().label).toBe("Inline de D");
        expect(engine.field("e").get().label).toBe("Default E");
    });

    it("rejects ICU syntax in core without icu plugin with E_PLUGIN_MISSING and supports it in default entry", async () => {
        const icuSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "icu-gating",
            nodes: [
                {
                    kind: "field",
                    id: "count",
                    fieldType: "number",
                    label: {
                        default: "{n, plural, one {# item} other {# items}}",
                        params: { n: 2 },
                    },
                },
            ],
        };

        // Slim core loadSchema rejects ICU syntax with E_PLUGIN_MISSING naming @formgraph/engine/plugins/icu
        const loaded = await coreLoadSchema(icuSchema);
        expect(loaded.ok).toBe(false);
        const pluginMissing = loaded.diagnostics.find(
            (d) => d.code === "E_PLUGIN_MISSING",
        );
        expect(pluginMissing).toBeDefined();
        expect(pluginMissing?.message).toContain(
            "@formgraph/engine/plugins/icu",
        );

        // Default entry auto-installs icu plugin
        const defaultEngine = createDefaultEngine({ schema: icuSchema });
        expect(defaultEngine.field("count").get().label).toBe("2 items");

        // Opting out of icu in default entry rejects ICU syntax (raw and compiled)
        expect(() =>
            createDefaultEngine({
                schema: icuSchema,
                plugins: { icu: false },
            }),
        ).toThrow(EngineDiagnosticError);

        const defaultLoaded = await defaultLoadSchema(icuSchema);
        expect(defaultLoaded.ok).toBe(true);
        if (!defaultLoaded.ok) return;
        expect(() =>
            createDefaultEngine({
                schema: defaultLoaded.schema,
                plugins: { icu: false },
            }),
        ).toThrow(EngineDiagnosticError);
        expect(() =>
            createCoreEngine({ schema: defaultLoaded.schema }),
        ).toThrow(EngineDiagnosticError);
    });

    it("enforces formatter precedence and revalidates messages when engine formatter overrides load formatter", async () => {
        const customFormat: TextFormat = {
            format: (template, params) =>
                template.replace(/%\((\w+)\)s/g, (_, k: string) => {
                    const v = params[k];
                    return v === null || v === undefined
                        ? ""
                        : typeof v === "object"
                          ? JSON.stringify(v)
                          : String(v);
                }),
            validate: (template) => {
                if (template.includes("BAD_TOKEN")) {
                    throw new EngineDiagnosticError(
                        "E_INVALID_MESSAGE",
                        "Custom formatter rejected BAD_TOKEN.",
                    );
                }
            },
        };

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "fmt-precedence",
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    label: {
                        default: "Hi %(who)s",
                        params: { who: "Ada" },
                    },
                },
            ],
        };

        // loadSchema retains custom textFormat
        const loaded = await coreLoadSchema(schema, {
            textFormat: customFormat,
        });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) return;

        // Even with icu plugin registered, retained custom textFormat wins over icu plugin
        const engine = createCoreEngine({
            schema: loaded.schema,
            registry: createCoreRegistry().plugin(icu),
        });
        expect(engine.field("a").get().label).toBe("Hi Ada");

        // i18n.format overrides retained custom textFormat
        const overrideEngine = createCoreEngine({
            schema: loaded.schema,
            i18n: {
                format: {
                    format: (tpl) => `OVERRIDE:${tpl}`,
                    validate: () => {},
                },
            },
        });
        expect(overrideEngine.field("a").get().label).toBe(
            "OVERRIDE:Hi %(who)s",
        );

        // Creation-time revalidation throws E_INVALID_MESSAGE when active formatter rejects a message
        const badSchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "reval-test",
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    label: "Has BAD_TOKEN",
                },
            ],
        };
        const coreLoaded = await coreLoadSchema(badSchema);
        expect(coreLoaded.ok).toBe(true);
        if (!coreLoaded.ok) return;
        expect(() =>
            createCoreEngine({
                schema: coreLoaded.schema,
                i18n: { format: customFormat },
            }),
        ).toThrow(EngineDiagnosticError);
    });

    it("core formatter handles {name} substitution and {{ / }} escaping", () => {
        expect(
            coreTextFormat(
                "Hello {name}, use {{braces}}",
                { name: "Ada" },
                "en",
            ),
        ).toBe("Hello Ada, use {braces}");
    });

    it("switches locales atomically via LocaleSource, cancels superseded calls, and preserves values/meta/validity", async () => {
        let resolveFr!: (b: LocaleBundle) => void;
        let resolveEs!: (b: LocaleBundle) => void;
        const probes: CoreProbeEvent[] = [];

        const source: LocaleSource = vi.fn<LocaleSource>(({ locale }) => {
            if (locale === "en") {
                return {
                    translations: {
                        "name.label": "Name",
                        "opt.a": "Alpha",
                        "err.req": "Required in EN",
                    },
                };
            }
            if (locale === "fr") {
                return new Promise<LocaleBundle>((res) => {
                    resolveFr = res;
                });
            }
            if (locale === "es") {
                return new Promise<LocaleBundle>((res) => {
                    resolveEs = res;
                });
            }
            return null;
        });

        const reg = createCoreRegistry().localeSource("i18n", source);
        const engine = createCoreEngine({
            registry: reg,
            i18n: { locale: "en" },
            schema: {
                schemaVersion: "1.0",
                formId: "atomic-switch",
                localeSourceId: "i18n",
                nodes: [
                    {
                        kind: "field",
                        id: "name",
                        fieldType: "text",
                        required: true,
                        label: { key: "name.label", default: "Name" },
                        validations: [
                            {
                                type: "required",
                                message: {
                                    key: "err.req",
                                    default: "Required",
                                },
                            },
                        ],
                    },
                    {
                        kind: "field",
                        id: "choice",
                        fieldType: "choice",
                        options: {
                            source: "static",
                            items: [
                                {
                                    value: "a",
                                    label: {
                                        key: "opt.a",
                                        default: "Alpha",
                                    },
                                },
                            ],
                        },
                    },
                ],
            },
        });
        engine.attachProbe((e) => probes.push(e));

        await engine.ready;
        engine.field("choice").set("a");
        engine.field("name").handlers.onBlur();
        engine.validate();

        expect(engine.field("name").get().label).toBe("Name");
        expect(engine.field("name").get().errors[0]?.message).toBe(
            "Required in EN",
        );
        expect(engine.field("choice").get().options?.[0]?.label).toBe("Alpha");
        expect(engine.field("choice").get().dirty).toBe(true);
        expect(engine.field("name").get().touched).toBe(true);

        // Start switching to fr, then supersede with es before fr resolves
        const frPromise = engine.setLocale("fr");
        expect(engine.getFormState().localeStatus).toBe("loading");
        expect(engine.locale).toBe("en"); // old locale remains visible

        const esPromise = engine.setLocale("es");
        resolveFr({
            translations: {
                "name.label": "Nom",
                "opt.a": "Alpha FR",
                "err.req": "Requis",
            },
        });
        await frPromise;
        // Superseded fr must NOT have switched locale
        expect(engine.locale).toBe("en");

        resolveEs({
            translations: {
                "name.label": "Nombre",
                "opt.a": "Alfa",
                "err.req": "Obligatorio",
            },
        });
        await esPromise;

        expect(engine.locale).toBe("es");
        expect(engine.getFormState().localeStatus).toBe("ready");
        expect(engine.field("name").get().label).toBe("Nombre");
        expect(engine.field("name").get().errors[0]?.message).toBe(
            "Obligatorio",
        );
        expect(engine.field("choice").get().options?.[0]?.label).toBe("Alfa");

        // Values, meta, and validity preserved untouched
        expect(engine.field("choice").get().value).toBe("a");
        expect(engine.field("choice").get().dirty).toBe(true);
        expect(engine.field("name").get().touched).toBe(true);
        expect(engine.field("name").get().valid).toBe(false);

        expect(
            probes.some((p) => p.type === "locale:load" && p.locale === "es"),
        ).toBe(true);
        expect(
            probes.some((p) => p.type === "locale:change" && p.locale === "es"),
        ).toBe(true);
    });

    it("omits malformed keys in runtime LocaleSource bundles, emits dev warnings, and restores SSR localeBundles without re-fetching", async () => {
        const source = vi.fn<LocaleSource>(({ locale }) => {
            if (locale === "de") {
                return {
                    translations: {
                        "field.a": "{n, plural, one {#} other {#}}", // invalid under core formatter -> omitted
                        "unused.key": "Unused",
                    },
                };
            }
            return null;
        });

        const reg = createCoreRegistry().localeSource("src", source);
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "runtime-bundle-diag",
            localeSourceId: "src",
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    label: { key: "field.a", default: "Fallback A" },
                },
                {
                    kind: "field",
                    id: "b",
                    fieldType: "text",
                    label: { key: "field.b", default: "Fallback B" },
                },
            ],
        };

        const engine = createCoreEngine({
            registry: reg,
            schema,
            server: true,
            strict: true,
            i18n: { locale: "de" },
        });
        await engine.ready;

        // Invalid key fell through to default
        expect(engine.field("a").get().label).toBe("Fallback A");
        expect(engine.field("b").get().label).toBe("Fallback B");

        const codes = engine.diagnostics.map((d) => d.code);
        expect(codes).toContain("E_PLUGIN_MISSING");
        expect(codes).toContain("W_MISSING_TRANSLATION");
        expect(codes).toContain("W_UNUSED_TRANSLATION");

        // Export & resume SSR state without re-fetching from LocaleSource
        const exported = engine.exportState();
        expect(exported.locale).toBe("de");
        expect(exported.localeBundles?.["de"]).toBeDefined();

        source.mockClear();
        const resumed = createCoreEngine({
            registry: reg,
            schema,
            resume: exported,
        });
        await resumed.ready;
        expect(resumed.locale).toBe("de");
        expect(source).not.toHaveBeenCalled();
    });

    it("evaluates reactive expression params in Text against field scope", () => {
        const reg = createCoreRegistry()
            .evaluator("jsonlogic", createJsonLogicEvaluator())
            .plugin(icu);

        const engine = createCoreEngine({
            registry: reg,
            schema: {
                schemaVersion: "1.0",
                formId: "expr-params",
                nodes: [
                    {
                        kind: "field",
                        id: "count",
                        fieldType: "number",
                        defaultValue: 1,
                        label: {
                            default:
                                "{n, plural, one {# item selected} other {# items selected}}",
                            params: {
                                n: {
                                    lang: "jsonlogic",
                                    expr: { var: "/count" },
                                },
                            },
                        },
                    },
                ],
            },
        });

        expect(engine.field("count").get().label).toBe("1 item selected");
        engine.field("count").set(4);
        expect(engine.field("count").get().label).toBe("4 items selected");
    });

    it("emits locale:error and sets localeStatus to 'error' when LocaleSource throws", async () => {
        const probes: CoreProbeEvent[] = [];
        const source: LocaleSource = () => {
            throw new Error("network down");
        };
        const reg = createCoreRegistry().localeSource("broken", source);
        const engine = createCoreEngine({
            registry: reg,
            schema: {
                schemaVersion: "1.0",
                formId: "locale-error",
                localeSourceId: "broken",
                nodes: [{ kind: "field", id: "x", fieldType: "text" }],
            },
        });
        engine.attachProbe((e) => probes.push(e));
        await engine.setLocale("fr");
        expect(engine.getFormState().localeStatus).toBe("error");
        expect(probes.some((p) => p.type === "locale:error")).toBe(true);
    });

    it("settles superseded setLocale immediately even if LocaleSource ignores abort, handles own-property keys and raw inline locale tags, and re-resolves external errors without re-running validators", async () => {
        expect(getLocaleFallbackChain("en-x-acme")).toEqual([
            "en-x-acme",
            "en",
        ]);

        let validatorCalls = 0;
        const neverSettling = new Promise<LocaleBundle>(() => {});
        const source: LocaleSource = ({ locale }) => {
            if (locale === "fr") return neverSettling;
            if (locale === "es") {
                return {
                    translations: {
                        "ext.err": "Error ES",
                    },
                };
            }
            return null;
        };

        const reg = createCoreRegistry()
            .localeSource("loc", source)
            .validator("countCalls", {
                validate: () => {
                    validatorCalls++;
                    return true;
                },
            });

        const engine = createCoreEngine({
            registry: reg,
            i18n: { locale: "en-US" },
            schema: {
                schemaVersion: "1.0",
                formId: "cr-regressions",
                localeSourceId: "loc",
                locales: {
                    "en-us": {
                        translations: {
                            "lbl.a": "Normalized EN-US",
                            "ext.err": "Error EN",
                        },
                    },
                },
                nodes: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        label: { key: "lbl.a", default: "Default A" },
                        validations: [{ type: "countCalls" }],
                    },
                    {
                        kind: "field",
                        id: "b",
                        fieldType: "text",
                        label: { key: "constructor", default: "Safe Fallback" },
                    },
                ],
            },
        });
        await engine.ready;
        expect(engine.field("a").get().label).toBe("Normalized EN-US");
        expect(engine.field("b").get().label).toBe("Safe Fallback");

        engine.validate();
        const callsBefore = validatorCalls;

        engine.mapExternalErrors([
            {
                path: "/a",
                message: { key: "ext.err", default: "Error Default" },
            },
        ]);
        expect(engine.field("a").get().errors[0]?.message).toBe("Error EN");

        // Superseded setLocale("fr") settles promptly even though source never resolves
        const pFr = engine.setLocale("fr");
        const pEs = engine.setLocale("es");
        await Promise.all([pFr, pEs]);

        expect(engine.locale).toBe("es");
        expect(engine.field("a").get().errors[0]?.message).toBe("Error ES");
        expect(validatorCalls).toBe(callsBefore);
    });

    it("settles superseded setLocale promptly when a form subscriber calls setLocale or dispose reentrantly", async () => {
        const neverSettling = new Promise<LocaleBundle>(() => {});
        const source: LocaleSource = ({ locale }) => {
            if (locale === "fr" || locale === "de") return neverSettling;
            if (locale === "es") {
                return { translations: { "field.a": "Hola" } };
            }
            return null;
        };

        const reg = createCoreRegistry().localeSource("loc", source);
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "reentrant-locale",
            localeSourceId: "loc",
            locales: { en: { translations: { "field.a": "Hello" } } },
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    label: { key: "field.a", default: "Hello" },
                },
            ],
        };

        const engine = createCoreEngine({
            registry: reg,
            i18n: { locale: "en" },
            schema,
        });
        await engine.ready;

        let triggered = false;
        let nested: Promise<void> | null = null;
        const unsub = engine.subscribeForm(() => {
            if (
                engine.getFormState().localeStatus === "loading" &&
                !triggered
            ) {
                triggered = true;
                nested = engine.setLocale("es");
            }
        });

        await engine.setLocale("fr");
        expect(nested).not.toBeNull();
        // oxlint-disable-next-line typescript/await-thenable -- nested is reassigned inside subscribe callback
        await nested;
        unsub();
        expect(engine.locale).toBe("es");
        expect(engine.field("a").get().label).toBe("Hola");

        const engine2 = createCoreEngine({
            registry: reg,
            i18n: { locale: "en" },
            schema,
        });
        await engine2.ready;
        engine2.subscribeForm(() => {
            if (engine2.getFormState().localeStatus === "loading") {
                engine2.dispose();
            }
        });
        await engine2.setLocale("de");
    });
});
