import type { Node } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    buildSimpleConditionExpr,
    countActiveConditions,
    getAvailableConditionSlots,
    parseConditionSlot,
    withConditionSlot,
} from "./conditionHelpers";

describe("conditionHelpers", () => {
    it("filters available slots by node kind", () => {
        const field = {
            kind: "field",
            id: "f",
            fieldType: "text",
        } as unknown as Node;
        const group = { kind: "group", id: "g", nodes: [] } as unknown as Node;
        const content = { kind: "content", id: "c" } as unknown as Node;

        expect(getAvailableConditionSlots(field)).toEqual([
            "visible",
            "required",
            "disabled",
            "readOnly",
        ]);
        expect(getAvailableConditionSlots(group)).toEqual([
            "visible",
            "disabled",
            "readOnly",
        ]);
        expect(getAvailableConditionSlots(content)).toEqual(["visible"]);
    });

    it("round-trips simple rules, booleans, and complex expressions without clobbering other slots", () => {
        const base = {
            kind: "field",
            id: "taxId",
            fieldType: "text",
        } as unknown as Node;

        const expr = buildSimpleConditionExpr({
            path: "accountType",
            operator: "==",
            value: "business",
        });
        expect(expr).toEqual({
            lang: "json-logic",
            expr: { "==": [{ var: "/accountType" }, "business"] },
        });

        let node = withConditionSlot(base, "visible", expr);
        node = withConditionSlot(node, "required", true);
        node = withConditionSlot(node, "disabled", {
            lang: "json-logic",
            expr: { and: [{ "==": [{ var: "/locked" }, true] }, true] },
        });

        expect(countActiveConditions(node)).toBe(3);
        expect(parseConditionSlot(node, "visible")).toEqual({
            kind: "simple",
            rule: {
                path: "/accountType",
                operator: "==",
                value: "business",
                typedValue: "business",
            },
        });
        expect(parseConditionSlot(node, "required")).toEqual({
            kind: "boolean",
            value: true,
        });
        expect(parseConditionSlot(node, "disabled").kind).toBe("expression");

        const cleared = withConditionSlot(node, "required", undefined);
        expect(countActiveConditions(cleared)).toBe(2);
        expect(parseConditionSlot(cleared, "visible").kind).toBe("simple");
    });

    it("preserves relative/$ paths and string-typed compare values", () => {
        expect(
            buildSimpleConditionExpr({
                path: "./qty",
                operator: ">",
                value: "1",
            }),
        ).toEqual({
            lang: "json-logic",
            expr: { ">": [{ var: "./qty" }, 1] },
        });
        expect(
            buildSimpleConditionExpr({
                path: "$context.role",
                operator: "==",
                value: "admin",
            }),
        ).toEqual({
            lang: "json-logic",
            expr: { "==": [{ var: "$context.role" }, "admin"] },
        });
        expect(
            buildSimpleConditionExpr({
                path: "/zip",
                operator: "==",
                value: "01234",
                typedValue: "01234",
            }),
        ).toEqual({
            lang: "json-logic",
            expr: { "==": [{ var: "/zip" }, "01234"] },
        });
    });
});
