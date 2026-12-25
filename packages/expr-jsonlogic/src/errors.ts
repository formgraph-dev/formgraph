// Typed error classes carrying Formgraph diagnostic codes for expression
// compilation, function registration, and runtime evaluation (05 §4–§5).

import type { DiagnosticCode } from "@formgraph/contract";

export class ExpressionError extends Error {
    readonly code: DiagnosticCode;

    constructor(
        code: DiagnosticCode,
        message: string,
        options?: { readonly cause?: unknown },
    ) {
        super(message);
        this.name = "ExpressionError";
        this.code = code;
        if (options?.cause !== undefined) {
            (this as { cause?: unknown }).cause = options.cause;
        }
    }
}

export class DynamicPathError extends ExpressionError {
    constructor(message: string) {
        super("E_DYNAMIC_PATH", message);
        this.name = "DynamicPathError";
    }
}

export class EvalBudgetError extends ExpressionError {
    readonly limit: number;

    constructor(limit: number) {
        super(
            "W_EVAL_BUDGET",
            `Expression evaluation exceeded step budget (${String(limit)}).`,
        );
        this.name = "EvalBudgetError";
        this.limit = limit;
    }
}

export class FunctionRegistryError extends ExpressionError {
    readonly functionName: string;

    constructor(
        code:
            | "E_RESERVED_FUNCTION_NAME"
            | "E_ASYNC_FUNCTION"
            | "E_REGISTRY_DUPLICATE"
            | "E_UNKNOWN_REGISTRY_ID",
        functionName: string,
        message: string,
    ) {
        super(code, message);
        this.name = "FunctionRegistryError";
        this.functionName = functionName;
    }
}

export class FunctionRuntimeError extends ExpressionError {
    readonly functionName: string;

    constructor(
        functionName: string,
        message: string,
        options?: { readonly cause?: unknown },
    ) {
        super("W_FUNCTION_THREW", message, options);
        this.name = "FunctionRuntimeError";
        this.functionName = functionName;
    }
}
