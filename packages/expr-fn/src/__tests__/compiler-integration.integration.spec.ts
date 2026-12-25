import {
    asDataPath,
    asSchemaPath,
    compileContract,
    type CompileRegistry,
    type EvalScope,
    type FormContract,
} from "@formgraph/contract";
import { describe, expect, it } from "vitest";

import { createFnEvaluator, createFunctionRegistry } from "../index.js";

describe("compileContract + @formgraph/expr-fn integration", () => {
    it("compiles fn expressions, infers DAG edges, and evaluates compiled facets", () => {
        const functions = createFunctionRegistry();
        functions.register(
            "vatAmount",
            (subtotal, rate) => Number(subtotal) * Number(rate),
            { pure: true },
        );

        const fnEval = createFnEvaluator({ functions });
        const registry: CompileRegistry = {
            evaluators: new Map([[fnEval.id, fnEval]]),
            functions: functions.names(),
        };

        const contract: FormContract = {
            schemaVersion: "1.0",
            formId: "invoice",
            structure: [
                { kind: "field", id: "subtotal", fieldType: "number" },
                {
                    kind: "field",
                    id: "tax",
                    fieldType: "number",
                    computed: {
                        expr: {
                            lang: "fn",
                            expr: {
                                name: "vatAmount",
                                args: [
                                    { var: "/subtotal" },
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

        const taxNode = result.schema.nodes.get(asSchemaPath("tax"));
        expect(taxNode?.facets.computed).toBeDefined();

        const scope: EvalScope = {
            values: { subtotal: 7 },
            scopePath: asDataPath(""),
            context: { rate: 0.2 },
            meta: {
                dirty: () => false,
                touched: () => false,
                visible: () => true,
            },
        };

        expect(taxNode?.facets.computed?.(scope)).toBeCloseTo(1.4);
    });
});
