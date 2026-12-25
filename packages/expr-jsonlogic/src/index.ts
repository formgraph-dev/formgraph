// @formgraph/expr-jsonlogic — Built-in synchronous JSON Logic & `fn` evaluators
// and function registry (docs/design/05, 07 §3.2).

export {
    DynamicPathError,
    EvalBudgetError,
    ExpressionError,
    FunctionRegistryError,
    FunctionRuntimeError,
} from "./errors.js";

export {
    createFunctionRegistry,
    invokeRegisteredFunction,
    RESERVED_OPERATOR_NAMES,
    type FunctionOptions,
    type FunctionRegistry,
    type RegisteredFn,
    type RegisteredFunctionEntry,
} from "./functions.js";

export {
    createJsonLogicEvaluator,
    type JsonLogicEvaluatorOptions,
} from "./json-logic.js";

export { createFnEvaluator, type FnEvaluatorOptions } from "./fn-evaluator.js";
