import type { Node } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    readAsyncValidations,
    readComputed,
    readDefaultValue,
    readEffects,
    readValidations,
    withAsyncValidations,
    withComputed,
    withDefaultValue,
    withEffects,
    withValidations,
} from "./fieldBehaviorHelpers";

describe("fieldBehaviorHelpers", () => {
    const base = {
        kind: "field",
        id: "email",
        fieldType: "text",
    } as unknown as Node;

    it("round-trips defaultValue literals and expressions", () => {
        expect(readDefaultValue(base).defined).toBe(false);
        const withLit = withDefaultValue(base, "hello@example.com");
        expect(readDefaultValue(withLit)).toEqual({
            defined: true,
            rawJson: '"hello@example.com"',
        });
        const cleared = withDefaultValue(withLit, undefined);
        expect(readDefaultValue(cleared).defined).toBe(false);
    });

    it("round-trips sync and async validations preserving unknown keys", () => {
        const withSync = withValidations(base, [
            {
                type: "minLength",
                value: 3,
                message: "Too short",
                severity: "error",
                trigger: "blur",
                extra: { when: true },
            },
        ]);
        const parsedSync = readValidations(withSync);
        expect(parsedSync).toHaveLength(1);
        expect(parsedSync[0]?.type).toBe("minLength");
        expect(parsedSync[0]?.value).toBe(3);
        expect(parsedSync[0]?.extra).toEqual({ when: true });

        const withAsync = withAsyncValidations(withSync, [
            {
                sourceId: "checkEmailUnique",
                debounceMs: 300,
                trigger: "blur",
                pendingMessage: "Checking...",
            },
        ]);
        const parsedAsync = readAsyncValidations(withAsync);
        expect(parsedAsync).toHaveLength(1);
        expect(parsedAsync[0]?.sourceId).toBe("checkEmailUnique");
        expect(parsedAsync[0]?.debounceMs).toBe(300);
    });

    it("round-trips computed config and effects", () => {
        const withComp = withComputed(base, {
            expr: { lang: "json-logic", expr: { var: "/firstName" } },
            overridable: true,
        });
        const parsedComp = readComputed(withComp);
        expect(parsedComp?.overridable).toBe(true);
        expect(parsedComp?.exprJson).toContain("/firstName");

        const withEff = withEffects(withComp, [
            { on: "change", target: "/city", action: "clear" },
            {
                on: "blur",
                target: "/country",
                action: "set",
                valueJson: '"US"',
            },
        ]);
        const parsedEff = readEffects(withEff);
        expect(parsedEff).toHaveLength(2);
        expect(parsedEff[0]).toEqual({
            on: "change",
            target: "/city",
            action: "clear",
            valueJson: undefined,
            extra: undefined,
        });
        expect(parsedEff[1]?.valueJson).toBe('"US"');
    });
});
