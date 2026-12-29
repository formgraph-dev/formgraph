import { describe, expect, it } from "vitest";
import { z } from "zod";

import { compileSchema } from "./compile.js";
import { hasErrors } from "./diagnostics.js";
import {
    assertValidMacroId,
    createMacroRegistry,
    defineBuiltinMacro,
    defineMacro,
    expandSchema,
    MacroExpansionError,
    type CachedMacroExpansion,
    type Macro,
    type MacroExpansionProbeEvent,
} from "./macros.js";
import { runSchemaPipeline } from "./pipeline.js";
import type { FormSchemaInput } from "./types.js";

const anyArgs = z.record(z.string(), z.unknown());

describe("MacroRegistry & assertValidMacroId", () => {
    it("rejects custom macros without x- prefix with E_MACRO_PREFIX", () => {
        const badMacro: Macro = {
            id: "custom-widget",
            version: "1.0.0",
            args: anyArgs,
            expand: () => [],
        };
        expect(() => assertValidMacroId(badMacro)).toThrow(MacroExpansionError);
        try {
            assertValidMacroId(badMacro);
        } catch (err) {
            expect((err as MacroExpansionError).code).toBe("E_MACRO_PREFIX");
        }
    });

    it("accepts custom macros with x- prefix and optional @MAJOR suffix", () => {
        const reg = createMacroRegistry();
        const m1: Macro = {
            id: "x-address",
            version: "1.0.0",
            args: anyArgs,
            expand: () => [],
        };
        const m2: Macro = {
            id: "x-address@2",
            version: "2.0.0",
            args: anyArgs,
            expand: () => [],
        };
        reg.register(m1);
        reg.register(m2);
        expect(reg.has("x-address")).toBe(true);
        expect(reg.has("x-address@2")).toBe(true);
    });

    it("allows unprefixed kebab-case ids for defineBuiltinMacro", () => {
        const reg = createMacroRegistry();
        const builtin = defineBuiltinMacro({
            id: "yes-no",
            version: "1.0.0",
            args: z.object({
                macro: z.literal("yes-no"),
                id: z.string().min(1),
                label: z.string().default("Confirm"),
            }),
            expand(node) {
                const label: string = node.label;
                return {
                    kind: "field",
                    id: node.id,
                    fieldType: "boolean",
                    label,
                };
            },
        });
        reg.register(builtin);
        expect(reg.get("yes-no")).toBe(builtin);
    });

    it("infers expand node type from args in defineMacro without granting builtin brand", () => {
        const custom = defineMacro({
            id: "x-tagged",
            version: "1.0.0",
            args: z.object({
                macro: z.literal("x-tagged"),
                id: z.string().min(1),
                count: z.number().int().min(1),
            }),
            expand(node) {
                const maxLength: number = node.count;
                return {
                    kind: "field",
                    id: node.id,
                    fieldType: "text",
                    maxLength,
                };
            },
        });
        expect(() => assertValidMacroId(custom)).not.toThrow();

        const unprefixed = defineMacro({
            id: "not-builtin",
            version: "1.0.0",
            args: anyArgs,
            expand: () => [],
        });
        expect(() => assertValidMacroId(unprefixed)).toThrow(
            MacroExpansionError,
        );
    });
});

describe("expandSchema", () => {
    const xPair: Macro = {
        id: "x-pair",
        version: "1.0.0",
        args: z
            .object({
                macro: z.literal("x-pair"),
                id: z.string().min(1),
                prefix: z.string().min(1),
            })
            .passthrough(),
        expand(node, ctx) {
            const prefix = String(node["prefix"]);
            return [
                {
                    kind: "field",
                    id: ctx.uniqueId("first"),
                    fieldType: "text",
                    label: `${prefix} First`,
                },
                {
                    kind: "field",
                    id: ctx.uniqueId("second"),
                    fieldType: "text",
                    label: `${prefix} Second`,
                },
            ];
        },
    };

    it("expands macros to siblings, remaps shifted pointers, and records sources", () => {
        const input: FormSchemaInput = {
            schemaVersion: "1.0",
            formId: "macro-test",
            nodes: [
                { macro: "x-pair", id: "name", prefix: "Full" },
                { kind: "field", id: "email", fieldType: "text" },
            ],
        };

        const res = expandSchema(input, {
            macros: createMacroRegistry([xPair]),
        });
        expect(hasErrors(res.diagnostics)).toBe(false);
        expect(res.diagnostics).toEqual([]);
        expect(res.schema.nodes).toHaveLength(3);
        expect(res.schema.nodes.map((n) => n.id)).toEqual([
            "name__first",
            "name__second",
            "email",
        ]);
        expect(res.sources.get("/nodes/0")).toEqual({
            pointer: "/nodes/0",
            chain: ["x-pair"],
        });
        expect(res.sources.get("/nodes/1")).toEqual({
            pointer: "/nodes/0",
            chain: ["x-pair"],
        });
        expect(res.sources.has("/nodes/2")).toBe(false);
        expect(res.pointers.get("/nodes/2")).toBe("/nodes/1");
    });

    it("emits E_UNKNOWN_MACRO for unregistered macro ids", () => {
        const res = expandSchema({
            schemaVersion: "1.0",
            formId: "unknown-macro",
            nodes: [{ macro: "x-missing", id: "a" }],
        });
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics[0]?.code).toBe("E_UNKNOWN_MACRO");
    });

    it("emits E_NOT_ALLOWED when allow.macros does not include the macro", () => {
        const reg = createMacroRegistry([xPair]);
        const res = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "not-allowed",
                nodes: [{ macro: "x-pair", id: "a", prefix: "A" }],
            },
            { macros: reg, allow: { macros: ["x-other"] } },
        );
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics[0]?.code).toBe("E_NOT_ALLOWED");
    });

    it("emits E_MACRO_ARGS when Standard Schema args validation fails", () => {
        const reg = createMacroRegistry([xPair]);
        const res = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "bad-args",
                nodes: [{ macro: "x-pair", id: "a" }],
            },
            { macros: reg },
        );
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics.some((d) => d.code === "E_MACRO_ARGS")).toBe(
            true,
        );
    });

    it("emits E_MACRO_NESTED when a macro returns a raw MacroNode", () => {
        const rawNested: Macro = {
            id: "x-raw-nested",
            version: "1.0.0",
            args: anyArgs,
            expand() {
                return [
                    { macro: "x-pair", id: "inner", prefix: "In" } as never,
                ];
            },
        };
        const reg = createMacroRegistry([rawNested, xPair]);
        const res = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "raw-nested",
                nodes: [{ macro: "x-raw-nested", id: "outer" }],
            },
            { macros: reg },
        );
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics[0]?.code).toBe("E_MACRO_NESTED");
    });

    it("emits E_MACRO_ITEM_ARITY when an array.item macro returns != 1 node", () => {
        const reg = createMacroRegistry([xPair]);
        const res = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "item-arity",
                nodes: [
                    {
                        kind: "array",
                        id: "rows",
                        item: { macro: "x-pair", id: "pair", prefix: "Row" },
                    },
                ],
            },
            { macros: reg },
        );
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics[0]?.code).toBe("E_MACRO_ITEM_ARITY");
    });

    it("emits E_MACRO_ID_COLLISION when uniqueId is called twice with the same hint", () => {
        const dupHint: Macro = {
            id: "x-dup-hint",
            version: "1.0.0",
            args: anyArgs,
            expand(_node, ctx) {
                return [
                    { kind: "field", id: ctx.uniqueId("x"), fieldType: "text" },
                    { kind: "field", id: ctx.uniqueId("x"), fieldType: "text" },
                ];
            },
        };
        const reg = createMacroRegistry([dupHint]);
        const res = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "dup-hint",
                nodes: [{ macro: "x-dup-hint", id: "a" }],
            },
            { macros: reg },
        );
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics[0]?.code).toBe("E_MACRO_ID_COLLISION");
    });

    it("tracks nested ctx.expand() source chains and enforces E_MACRO_CALL_DEPTH", () => {
        const inner: Macro = {
            id: "x-inner",
            version: "1.0.0",
            args: anyArgs,
            expand(node) {
                return {
                    kind: "field",
                    id: node.id,
                    fieldType: "text",
                };
            },
        };
        const outer: Macro = {
            id: "x-outer",
            version: "2.0.0",
            args: anyArgs,
            expand(node, ctx) {
                return ctx.expand({ macro: "x-inner", id: `${node.id}_in` });
            },
        };
        const reg = createMacroRegistry([inner, outer]);
        const okRes = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "nested-ok",
                nodes: [{ macro: "x-outer", id: "a" }],
            },
            { macros: reg },
        );
        expect(hasErrors(okRes.diagnostics)).toBe(false);
        expect(okRes.sources.get("/nodes/0")).toEqual({
            pointer: "/nodes/0",
            chain: ["x-outer", "x-inner"],
        });

        const recursive: Macro = {
            id: "x-rec",
            version: "1.0.0",
            args: anyArgs,
            expand(node, ctx) {
                return ctx.expand({ macro: "x-rec", id: `${node.id}_r` });
            },
        };
        const recReg = createMacroRegistry([recursive]);
        const depthRes = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "depth-exceeded",
                nodes: [{ macro: "x-rec", id: "a" }],
            },
            { macros: recReg, limits: { macroCallDepth: 3 } },
        );
        expect(hasErrors(depthRes.diagnostics)).toBe(true);
        expect(depthRes.diagnostics[0]?.code).toBe("E_MACRO_CALL_DEPTH");
    });

    it("enforces limits.macroOutputNodes with E_LIMIT_EXCEEDED", () => {
        const many: Macro = {
            id: "x-many",
            version: "1.0.0",
            args: anyArgs,
            expand(node) {
                return Array.from({ length: 10 }, (_, i) => ({
                    kind: "field" as const,
                    id: `${node.id}_${i}`,
                    fieldType: "text" as const,
                }));
            },
        };
        const reg = createMacroRegistry([many]);
        const res = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "too-many",
                nodes: [{ macro: "x-many", id: "m" }],
            },
            { macros: reg, limits: { macroOutputNodes: 5 } },
        );
        expect(hasErrors(res.diagnostics)).toBe(true);
        expect(res.diagnostics[0]?.code).toBe("E_LIMIT_EXCEEDED");
    });

    it("caches pure macros and emits probe events", () => {
        let calls = 0;
        const pureMacro: Macro = {
            id: "x-cached",
            version: "1.0.0",
            args: anyArgs,
            expand(node) {
                calls++;
                return { kind: "field", id: node.id, fieldType: "text" };
            },
        };
        const cache = new Map<string, CachedMacroExpansion>();
        const probes: MacroExpansionProbeEvent[] = [];
        const reg = createMacroRegistry([pureMacro]);
        const input: FormSchemaInput = {
            schemaVersion: "1.0",
            formId: "cache-test",
            nodes: [{ macro: "x-cached", id: "a" }],
        };

        const r1 = expandSchema(input, {
            macros: reg,
            cache,
            onProbe: (e) => probes.push(e),
        });
        const r2 = expandSchema(input, {
            macros: reg,
            cache,
            onProbe: (e) => probes.push(e),
        });
        expect(hasErrors(r1.diagnostics)).toBe(false);
        expect(hasErrors(r2.diagnostics)).toBe(false);
        expect(calls).toBe(1);
        expect(probes).toHaveLength(2);
        expect(probes[0]?.cached).toBe(false);
        expect(probes[1]?.cached).toBe(true);
    });

    it("propagates location.source through runSchemaPipeline and compileSchema", async () => {
        const badRefEmitter: Macro = {
            id: "x-bad-ref",
            version: "1.0.0",
            args: anyArgs,
            expand() {
                return [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        effects: [{ target: "/missing", action: "clear" }],
                    },
                ];
            },
        };
        const reg = createMacroRegistry([badRefEmitter]);
        const pipeRes = await runSchemaPipeline(
            {
                schemaVersion: "1.0",
                formId: "source-attr",
                nodes: [{ macro: "x-bad-ref", id: "m" }],
            },
            { registry: { macros: reg } },
        );
        expect(pipeRes.ok).toBe(true);
        if (!pipeRes.ok) return;

        const compiled = compileSchema(pipeRes.schema, {
            pointers: pipeRes.pointers,
            sources: pipeRes.sources,
        });
        expect(compiled.ok).toBe(false);
        const refDiag = compiled.diagnostics.find(
            (d) => d.code === "E_UNKNOWN_PATH",
        );
        expect(refDiag?.location?.pointer).toBe("/nodes/0/effects/0/target");
        expect(refDiag?.location?.source).toEqual({
            pointer: "/nodes/0",
            chain: ["x-bad-ref"],
        });
    });

    it("does not falsely attribute a hand-written node after a multi-node macro", async () => {
        const pair: Macro = {
            id: "x-two",
            version: "1.0.0",
            args: anyArgs,
            expand() {
                return [
                    { kind: "field", id: "m1", fieldType: "text" },
                    { kind: "field", id: "m2", fieldType: "text" },
                ];
            },
        };
        const reg = createMacroRegistry([pair]);
        const pipeRes = await runSchemaPipeline(
            {
                schemaVersion: "1.0",
                formId: "no-false-attr",
                nodes: [
                    { macro: "x-two", id: "m" },
                    {
                        kind: "field",
                        id: "hand",
                        fieldType: "text",
                        effects: [{ target: "/nope", action: "clear" }],
                    },
                ],
            },
            { registry: { macros: reg } },
        );
        expect(pipeRes.ok).toBe(true);
        if (!pipeRes.ok) return;

        const compiled = compileSchema(pipeRes.schema, {
            pointers: pipeRes.pointers,
            sources: pipeRes.sources,
        });
        expect(compiled.ok).toBe(false);
        const handDiag = compiled.diagnostics.find(
            (d) => d.code === "E_UNKNOWN_PATH",
        );
        expect(handDiag?.location?.pointer).toBe("/nodes/1/effects/0/target");
        expect(handDiag?.location?.source).toBeUndefined();
    });

    it("enforces allow, nested versions, and limits on cache hits, and validates malformed output", async () => {
        const innerV1: Macro = {
            id: "x-inner",
            version: "1.0.0",
            args: anyArgs,
            expand(node) {
                return { kind: "field", id: node.id, fieldType: "text" };
            },
        };
        const innerV2: Macro = {
            id: "x-inner",
            version: "2.0.0",
            args: anyArgs,
            expand(node) {
                return {
                    kind: "field",
                    id: `${node.id}_v2`,
                    fieldType: "text",
                };
            },
        };
        const outer: Macro = {
            id: "x-outer",
            version: "1.0.0",
            args: anyArgs,
            expand(node, ctx) {
                return ctx.expand({ macro: "x-inner", id: node.id });
            },
        };

        const cache = new Map<string, CachedMacroExpansion>();
        const input: FormSchemaInput = {
            schemaVersion: "1.0",
            formId: "cache-policy",
            nodes: [{ macro: "x-outer", id: "f" }],
        };
        const r1 = expandSchema(input, {
            macros: createMacroRegistry([outer, innerV1]),
            cache,
        });
        expect(hasErrors(r1.diagnostics)).toBe(false);

        // Nested macro disallowed on second load must fail despite warm cache
        const rBlocked = expandSchema(input, {
            macros: createMacroRegistry([outer, innerV1]),
            allow: { macros: ["x-outer"] },
            cache,
        });
        expect(hasErrors(rBlocked.diagnostics)).toBe(true);

        // Nested macro version upgrade must invalidate cache hit
        const rV2 = expandSchema(input, {
            macros: createMacroRegistry([outer, innerV2]),
            cache,
        });
        expect(hasErrors(rV2.diagnostics)).toBe(false);
        expect(
            "id" in (rV2.schema.nodes[0] ?? {})
                ? (rV2.schema.nodes[0] as { id: string }).id
                : "",
        ).toBe("f_v2");

        // Tighter call depth limit on second load must still trigger E_MACRO_CALL_DEPTH
        const rDepth = expandSchema(input, {
            macros: createMacroRegistry([outer, innerV2]),
            limits: { macroCallDepth: 1 },
            cache,
        });
        expect(
            rDepth.diagnostics.some((d) => d.code === "E_MACRO_CALL_DEPTH"),
        ).toBe(true);

        // Shared object references are counted per occurrence
        const sharedRef: Macro = {
            id: "x-shared",
            version: "1.0.0",
            args: anyArgs,
            expand() {
                const leaf = {
                    kind: "field" as const,
                    id: "dup",
                    fieldType: "text" as const,
                };
                return [leaf, leaf, leaf, leaf];
            },
        };
        const rShared = expandSchema(
            {
                schemaVersion: "1.0",
                formId: "shared-ref",
                nodes: [{ macro: "x-shared", id: "s" }],
            },
            {
                macros: createMacroRegistry([sharedRef]),
                limits: { macroOutputNodes: 2 },
            },
        );
        expect(
            rShared.diagnostics.some((d) => d.code === "E_LIMIT_EXCEEDED"),
        ).toBe(true);

        // Malformed custom macro output is caught by pipeline structural validation
        const badOut: Macro = {
            id: "x-bad-out",
            version: "1.0.0",
            args: anyArgs,
            expand() {
                return [
                    {
                        kind: "field",
                        id: "bad",
                        fieldType: "number",
                        min: "not-a-number",
                    } as unknown as {
                        kind: "field";
                        id: string;
                        fieldType: "number";
                    },
                ];
            },
        };
        const pipeBad = await runSchemaPipeline(
            {
                schemaVersion: "1.0",
                formId: "bad-out",
                nodes: [{ macro: "x-bad-out", id: "b" }],
            },
            { registry: { macros: createMacroRegistry([badOut]) } },
        );
        expect(pipeBad.ok).toBe(false);
        expect(pipeBad.diagnostics.some((d) => d.code === "E_SCHEMA")).toBe(
            true,
        );
    });
});
