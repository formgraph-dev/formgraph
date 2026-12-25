// @formgraph/expr-fn — Built-in synchronous `fn` expression evaluator
// (`{ lang: "fn", expr: { name, args } }`, docs/design/05 §2, §5).

export { createFnEvaluator, type FnEvaluatorOptions } from "./fn-evaluator.js";

export {
    createFunctionRegistry,
    DynamicPathError,
    EvalBudgetError,
    ExpressionError,
    FunctionRegistryError,
    FunctionRuntimeError,
    RESERVED_OPERATOR_NAMES,
    type FunctionOptions,
    type FunctionRegistry,
    type RegisteredFn,
    type RegisteredFunctionEntry,
} from "@formgraph/expr-jsonlogic";
