import { describe, expect, it } from "vitest";

import { DEFAULT_LIMITS } from "./enums.js";
import {
    checkAllowId,
    checkCompiledAllow,
    checkCompiledLimits,
    measureExpressionStats,
    resolveLimits,
} from "./limits.js";

describe("limits & allow-list enforcement", () => {
    it("merges partial limits with DEFAULT_LIMITS", () => {
        const resolved = resolveLimits({ nodes: 50, exprDepth: 8 });
        expect(resolved.nodes).toBe(50);
        expect(resolved.exprDepth).toBe(8);
        expect(resolved.schemaBytes).toBe(DEFAULT_LIMITS.schemaBytes);
        expect(resolved.tickSteps).toBe(DEFAULT_LIMITS.tickSteps);
    });

    it("enforces allow-list per registry kind", () => {
        expect(
            checkAllowId(
                "optionsProviders",
                "countries",
                undefined,
                "compile",
                "/p",
            ),
        ).toBeNull();
        expect(
            checkAllowId(
                "optionsProviders",
                "countries",
                { optionsProviders: ["countries"] },
                "compile",
                "/p",
            ),
        ).toBeNull();

        const denied = checkAllowId(
            "optionsProviders",
            "secrets",
            { optionsProviders: ["countries"] },
            "compile",
            "/p",
        );
        expect(denied?.code).toBe("E_NOT_ALLOWED");
        expect(denied?.phase).toBe("compile");
    });

    it("rechecks precompiled stats and refs at engine creation (phase: call)", () => {
        const limitDiags = checkCompiledLimits(
            { nodes: 500, exprDepth: 40, exprSize: 20, regexLength: 10 },
            { nodes: 100, exprDepth: 32 },
        );
        expect(limitDiags.map((d) => d.code)).toEqual([
            "E_LIMIT_EXCEEDED",
            "E_LIMIT_EXCEEDED",
        ]);
        expect(limitDiags.every((d) => d.phase === "call")).toBe(true);

        const allowDiags = checkCompiledAllow(
            {
                optionsProviders: ["countries", "internal"],
                submitTargets: ["crm"],
            },
            { optionsProviders: ["countries"], submitTargets: ["crm"] },
        );
        expect(allowDiags).toHaveLength(1);
        expect(allowDiags[0]?.code).toBe("E_NOT_ALLOWED");
        expect(allowDiags[0]?.phase).toBe("call");
    });

    it("measures expression depth and size iteratively", () => {
        const simple = measureExpressionStats({
            "==": [{ var: "./type" }, "business"],
        });
        expect(simple.depth).toBe(4);
        expect(simple.size).toBeGreaterThan(2);

        // Deeply nested expression does not overflow stack
        let deep: Record<string, unknown> = { var: "./x" };
        for (let i = 0; i < 60; i++) {
            deep = { "!": deep };
        }
        const deepStats = measureExpressionStats(deep as never);
        expect(deepStats.depth).toBeGreaterThan(60);
    });
});
