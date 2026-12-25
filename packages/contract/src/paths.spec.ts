import { describe, expect, it } from "vitest";

import {
    asSchemaPath,
    isRowKey,
    joinSchemaPath,
    parsePathRef,
    resolvePathRef,
    ROOT_SCHEMA_PATH,
} from "./paths.js";

describe("paths — explicit contract path grammar (D11)", () => {
    it("rejects bare names with E_IMPLICIT_PATH", () => {
        for (const raw of ["email", "addresses.city", "items[0].qty"]) {
            const res = parsePathRef(raw);
            expect(res.ok).toBe(false);
            if (!res.ok) {
                expect(res.diagnostic.code).toBe("E_IMPLICIT_PATH");
                expect(res.diagnostic.phase).toBe("compile");
            }
        }
    });

    it("rejects empty path (E_DYNAMIC_PATH in expression, E_IMPLICIT_PATH otherwise)", () => {
        const exprRes = parsePathRef("", { inExpression: true });
        expect(exprRes.ok).toBe(false);
        if (!exprRes.ok) {
            expect(exprRes.diagnostic.code).toBe("E_DYNAMIC_PATH");
        }

        const refRes = parsePathRef("");
        expect(refRes.ok).toBe(false);
        if (!refRes.ok) {
            expect(refRes.diagnostic.code).toBe("E_IMPLICIT_PATH");
        }
    });

    it("rejects fixed indexes and numeric segments", () => {
        const fixed = parsePathRef("/items[0].qty");
        expect(fixed.ok).toBe(false);
        if (!fixed.ok) {
            expect(fixed.diagnostic.code).toBe("E_FIXED_INDEX");
        }

        const numericExpr = parsePathRef("./items.0", { inExpression: true });
        expect(numericExpr.ok).toBe(false);
        if (!numericExpr.ok) {
            expect(numericExpr.diagnostic.code).toBe("E_DYNAMIC_PATH");
        }
    });

    it("rejects reserved keys in segments", () => {
        const res = parsePathRef("/__proto__/x".replace("/x", ".x"));
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(res.diagnostic.code).toBe("E_RESERVED_KEY");
        }
    });

    it("parses absolute, relative, self, wildcard, and $ roots", () => {
        const abs = parsePathRef("/items[*].qty");
        expect(abs.ok).toBe(true);
        if (abs.ok) {
            expect(abs.parsed.kind).toBe("absolute");
            expect(abs.parsed.hasWildcard).toBe(true);
            expect(abs.parsed.readOnly).toBe(true);
        }

        const rel = parsePathRef("../../country");
        expect(rel.ok).toBe(true);
        if (rel.ok) {
            expect(rel.parsed.kind).toBe("relative");
            expect(rel.parsed.upLevels).toBe(2);
            expect(rel.parsed.segments).toEqual([
                { key: "country", wildcards: 0 },
            ]);
        }

        const self = parsePathRef(".");
        expect(self.ok).toBe(true);
        if (self.ok) {
            expect(self.parsed.kind).toBe("self");
        }

        const ctx = parsePathRef("$context.role");
        expect(ctx.ok).toBe(true);
        if (ctx.ok) {
            expect(ctx.parsed.kind).toBe("context");
            expect(ctx.parsed.readOnly).toBe(true);
        }
    });

    it("enforces $option and $selected availability", () => {
        const optDisallowed = parsePathRef("$option.value");
        expect(optDisallowed.ok).toBe(false);
        if (!optDisallowed.ok) {
            expect(optDisallowed.diagnostic.code).toBe("E_ROOT_UNAVAILABLE");
        }

        const optAllowed = parsePathRef("$option.value", {
            allowOptionRoot: true,
        });
        expect(optAllowed.ok).toBe(true);

        const selDisallowed = parsePathRef("$selected.code");
        expect(selDisallowed.ok).toBe(false);
        if (!selDisallowed.ok) {
            expect(selDisallowed.diagnostic.code).toBe("E_ROOT_UNAVAILABLE");
        }

        const selAllowed = parsePathRef("$selected.code", {
            allowSelectedRoot: true,
        });
        expect(selAllowed.ok).toBe(true);

        const unknownRoot = parsePathRef("$foo.bar");
        expect(unknownRoot.ok).toBe(false);
        if (!unknownRoot.ok) {
            expect(unknownRoot.diagnostic.code).toBe("E_ROOT_UNAVAILABLE");
        }
    });

    it("resolves paths across scopes and reports out-of-scope, unknown, and read-only writes", () => {
        const knownPaths = new Set([
            asSchemaPath("country"),
            asSchemaPath("items"),
            asSchemaPath("items[*]"),
            asSchemaPath("items[*].qty"),
            asSchemaPath("items[*].price"),
        ]);
        const rowAncestors = [ROOT_SCHEMA_PATH, asSchemaPath("items[*]")];

        const rel = parsePathRef("../country");
        expect(rel.ok).toBe(true);
        if (rel.ok) {
            const resolved = resolvePathRef(rel.parsed, rowAncestors, {
                knownPaths,
            });
            expect(resolved).toEqual({
                ok: true,
                resolved: {
                    kind: "node",
                    schemaPath: asSchemaPath("country"),
                    hasWildcard: false,
                },
            });
        }

        const tooFar = parsePathRef("../../country");
        expect(tooFar.ok).toBe(true);
        if (tooFar.ok) {
            const resolved = resolvePathRef(tooFar.parsed, rowAncestors, {
                knownPaths,
            });
            expect(resolved.ok).toBe(false);
            if (!resolved.ok) {
                expect(resolved.diagnostic.code).toBe("E_PATH_OUT_OF_SCOPE");
            }
        }

        const missing = parsePathRef("./nonexistent");
        expect(missing.ok).toBe(true);
        if (missing.ok) {
            const resolved = resolvePathRef(missing.parsed, rowAncestors, {
                knownPaths,
            });
            expect(resolved.ok).toBe(false);
            if (!resolved.ok) {
                expect(resolved.diagnostic.code).toBe("E_UNKNOWN_PATH");
            }
        }

        const roWrite = parsePathRef("/items[*].qty");
        expect(roWrite.ok).toBe(true);
        if (roWrite.ok) {
            const resolved = resolvePathRef(roWrite.parsed, rowAncestors, {
                mode: "write",
                knownPaths,
            });
            expect(resolved.ok).toBe(false);
            if (!resolved.ok) {
                expect(resolved.diagnostic.code).toBe("E_READ_ONLY_PATH");
            }
        }

        const idxNonExpr = parsePathRef("$index");
        expect(idxNonExpr.ok).toBe(false);
        if (!idxNonExpr.ok) {
            expect(idxNonExpr.diagnostic.code).toBe("E_ROOT_UNAVAILABLE");
        }

        const idxOutsideRow = parsePathRef("$index", { inExpression: true });
        expect(idxOutsideRow.ok).toBe(true);
        if (idxOutsideRow.ok) {
            const resolved = resolvePathRef(idxOutsideRow.parsed, [
                ROOT_SCHEMA_PATH,
            ]);
            expect(resolved.ok).toBe(false);
            if (!resolved.ok) {
                expect(resolved.diagnostic.code).toBe("E_ROOT_UNAVAILABLE");
            }
        }

        const optWildcard = parsePathRef("$option.meta.tags[*]", {
            allowOptionRoot: true,
        });
        expect(optWildcard.ok).toBe(true);
        if (optWildcard.ok) {
            const resolved = resolvePathRef(optWildcard.parsed, [
                ROOT_SCHEMA_PATH,
            ]);
            expect(resolved).toEqual({
                ok: true,
                resolved: {
                    kind: "synthetic",
                    target: "$option.meta.tags[*]",
                    root: "option",
                },
            });
        }

        const rowInside = parsePathRef("$row.qty");
        expect(rowInside.ok).toBe(true);
        if (rowInside.ok) {
            const resolved = resolvePathRef(rowInside.parsed, rowAncestors, {
                knownPaths,
            });
            expect(resolved).toEqual({
                ok: true,
                resolved: {
                    kind: "node",
                    schemaPath: asSchemaPath("items[*].qty"),
                    hasWildcard: false,
                },
            });
        }
    });

    it("validates RowKey and joins SchemaPaths", () => {
        expect(isRowKey("#k0")).toBe(true);
        expect(isRowKey("#k42")).toBe(true);
        expect(isRowKey("#k01")).toBe(false);
        expect(isRowKey("k1")).toBe(false);

        expect(joinSchemaPath(ROOT_SCHEMA_PATH, "items")).toBe("items");
        expect(joinSchemaPath(asSchemaPath("items"), "[*]")).toBe("items[*]");
        expect(joinSchemaPath(asSchemaPath("items[*]"), "qty")).toBe(
            "items[*].qty",
        );
    });
});
