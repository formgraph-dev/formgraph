import { asRowKeyPath } from "@formgraph/contract";
import { describe, expect, it } from "vitest";

import { NoticeStore, SeverityRegistry } from "./notices.js";
import { EngineDiagnosticError } from "./origins.js";

describe("SeverityRegistry & NoticeStore (06 §5, §7)", () => {
    it("enforces x- prefix and warning-only gates on custom severities", () => {
        const reg = new SeverityRegistry();
        expect(() =>
            reg.register("compliance", { extends: "warning" }),
        ).toThrowError(EngineDiagnosticError);
        expect(() =>
            reg.register("x-info-gate", { extends: "info", gate: "custom" }),
        ).toThrowError(EngineDiagnosticError);

        reg.register("x-compliance", {
            extends: "warning",
            rank: 10,
            gate: "compliance",
        });
        expect(reg.base("x-compliance")).toBe("warning");
        expect(reg.gateOf("x-compliance")).toBe("compliance");
        expect(reg.compare("error", "x-compliance")).toBeGreaterThan(0);
        expect(reg.compare("x-compliance", "warning")).toBeGreaterThan(0);
        expect(reg.compare("warning", "info")).toBeGreaterThan(0);
    });

    it("computes strongest-wins feedback, counts, and confirmation gates", () => {
        const reg = new SeverityRegistry();
        reg.register("x-compliance", {
            extends: "warning",
            rank: 5,
            gate: "compliance",
        });
        const store = new NoticeStore(reg, {
            warnings: "allow",
            compliance: "confirm",
        });
        const fieldKey = asRowKeyPath("amount");

        store.setSource(fieldKey, "sync", [
            {
                source: "sync",
                rule: "r1",
                message: "FYI",
                severity: "info",
            },
            {
                source: "sync",
                rule: "r2",
                message: "Compliance review needed",
                severity: "x-compliance",
            },
        ]);

        const summary = store.getSummary(fieldKey);
        expect(summary.notices).toHaveLength(2);
        expect(summary.feedback).toHaveLength(1);
        expect(summary.feedback[0]?.severity).toBe("x-compliance");
        expect(summary.errors).toHaveLength(0);
        expect(summary.severity).toBe("x-compliance");

        const m1 = store.computeFormMetrics(() => true);
        expect(m1.counts).toEqual({
            error: 0,
            warning: 1,
            info: 1,
            custom: { "x-compliance": 1 },
        });
        expect(m1.gates["compliance"]).toEqual({
            policy: "confirm",
            count: 1,
            confirmed: false,
        });

        store.confirm("compliance", () => true);
        expect(
            store.computeFormMetrics(() => true).gates["compliance"]?.confirmed,
        ).toBe(true);

        // Adding a new compliance notice invalidates the prior confirmation.
        store.setSource(asRowKeyPath("other"), "sync", [
            {
                source: "sync",
                rule: "r3",
                message: "New compliance warning",
                severity: "x-compliance",
            },
        ]);
        expect(
            store.computeFormMetrics(() => true).gates["compliance"]?.confirmed,
        ).toBe(false);
    });
});
