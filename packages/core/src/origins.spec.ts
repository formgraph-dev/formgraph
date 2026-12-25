import { describe, expect, it } from "vitest";

import {
    EngineDiagnosticError,
    isCoreOrigin,
    ORIGIN_POLICY,
    OriginRegistry,
} from "./origins.js";

describe("ORIGIN_POLICY and OriginRegistry", () => {
    it("exposes all 9 core origins with expected layer and effect policies", () => {
        expect(Object.keys(ORIGIN_POLICY).sort()).toEqual([
            "computed",
            "default",
            "effect",
            "external",
            "host",
            "load",
            "reset",
            "resume",
            "user",
        ]);
        expect(ORIGIN_POLICY.user.targetLayer).toBe("current");
        expect(ORIGIN_POLICY.user.triggersEffects).toBe(true);
        expect(ORIGIN_POLICY.user.setsComputedOverride).toBe(true);

        expect(ORIGIN_POLICY.load.targetLayer).toBe("loaded");
        expect(ORIGIN_POLICY.load.triggersEffects).toBe(false);
        expect(ORIGIN_POLICY.load.updatesBaseline).toBe(true);
        expect(ORIGIN_POLICY.load.clearsDirty).toBe(true);

        expect(ORIGIN_POLICY.default.targetLayer).toBe("default");
        expect(ORIGIN_POLICY.external.targetLayer).toBe("loaded");
        expect(ORIGIN_POLICY.external.triggersEffects).toBe(false);
        expect(ORIGIN_POLICY.external.updatesBaseline).toBe(true);
        expect(ORIGIN_POLICY.computed.triggersEffects).toBe(false);
        expect(ORIGIN_POLICY.resume.triggersEffects).toBe(false);
        expect(ORIGIN_POLICY.reset.clearsComputedOverride).toBe(true);
    });

    it("registers custom x- origins extending allowed built-ins", () => {
        const registry = new OriginRegistry([
            {
                name: "x-autofill",
                extends: "host",
                overrides: { triggersEffects: false },
            },
        ]);
        expect(isCoreOrigin("user")).toBe(true);
        expect(isCoreOrigin("x-autofill")).toBe(false);
        expect(registry.isKnown("x-autofill")).toBe(true);

        const policy = registry.resolve("x-autofill");
        expect(policy.targetLayer).toBe("current");
        expect(policy.triggersEffects).toBe(false);
        expect(policy.setsComputedOverride).toBe(true);
    });

    it("rejects invalid custom origin names, reserved base origins, and non-current targetLayer", () => {
        const registry = new OriginRegistry();
        const captureCode = (fn: () => void): string | undefined => {
            try {
                fn();
                return undefined;
            } catch (err) {
                return err instanceof EngineDiagnosticError
                    ? err.diagnostic.code
                    : undefined;
            }
        };

        expect(
            captureCode(() =>
                registry.register({
                    name: "custom" as `x-${string}`,
                    extends: "host",
                }),
            ),
        ).toBe("E_RESERVED_ORIGIN");

        expect(
            captureCode(() =>
                registry.register({
                    name: "x-bad-base",
                    extends: "user" as "host",
                }),
            ),
        ).toBe("E_RESERVED_ORIGIN");

        expect(
            captureCode(() =>
                registry.register({
                    name: "x-bad-resume",
                    extends: "resume" as "host",
                }),
            ),
        ).toBe("E_RESERVED_ORIGIN");

        expect(
            captureCode(() =>
                registry.register({
                    name: "x-bad-layer",
                    extends: "load",
                    overrides: { targetLayer: "loaded" } as Record<
                        string,
                        unknown
                    >,
                }),
            ),
        ).toBe("E_RESERVED_ORIGIN");

        expect(captureCode(() => registry.resolve("x-unregistered"))).toBe(
            "E_UNKNOWN_ORIGIN",
        );
    });
});
