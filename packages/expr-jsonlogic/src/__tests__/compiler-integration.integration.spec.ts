import {
    asDataPath,
    asSchemaPath,
    compileContract,
    type CompileRegistry,
    type EvalScope,
    type FormContract,
} from "@formgraph/contract";
import { describe, expect, it } from "vitest";

import { createFunctionRegistry, createJsonLogicEvaluator } from "../index.js";

describe("compileContract + @formgraph/expr-jsonlogic integration", () => {
    it("compiles json-logic expressions with registered functions, infers DAG edges, and evaluates compiled facets", () => {
        const functions = createFunctionRegistry();
        functions.register(
            "vatAmount",
            (subtotal, rate) => Number(subtotal) * Number(rate),
            { pure: true },
        );

        const jl = createJsonLogicEvaluator({ functions });
        const registry: CompileRegistry = {
            evaluators: new Map([[jl.id, jl]]),
            functions: functions.names(),
        };

        const contract: FormContract = {
            schemaVersion: "1.0",
            formId: "invoice",
            structure: [
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "qty", fieldType: "number" },
                            { kind: "field", id: "price", fieldType: "number" },
                        ],
                    },
                },
                {
                    kind: "field",
                    id: "totalQty",
                    fieldType: "number",
                    computed: {
                        expr: {
                            lang: "json-logic",
                            expr: { sum: { var: "/items[*].qty" } },
                        },
                    },
                },
                {
                    kind: "field",
                    id: "tax",
                    fieldType: "number",
                    computed: {
                        expr: {
                            lang: "json-logic",
                            expr: {
                                vatAmount: [
                                    { var: "/totalQty" },
                                    { var: "$context.rate" },
                                ],
                            },
                        },
                    },
                },
            ],
        };

        const result = compileContract(contract, { registry });
        expect(result.ok).toBe(true);
        if (!result.ok) {
            return;
        }

        const totalQtyNode = result.schema.nodes.get(asSchemaPath("totalQty"));
        const taxNode = result.schema.nodes.get(asSchemaPath("tax"));
        expect(totalQtyNode?.facets.computed).toBeDefined();
        expect(taxNode?.facets.computed).toBeDefined();

        const scope: EvalScope = {
            values: {
                items: [{ qty: 2 }, { qty: 5 }],
                totalQty: 7,
            },
            scopePath: asDataPath(""),
            context: { rate: 0.2 },
            meta: {
                dirty: () => false,
                touched: () => false,
                visible: () => true,
            },
        };

        expect(totalQtyNode?.facets.computed?.(scope)).toBe(7);
        expect(taxNode?.facets.computed?.(scope)).toBeCloseTo(1.4);
    });
});
