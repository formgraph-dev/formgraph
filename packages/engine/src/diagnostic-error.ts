import {
    createDiagnostic,
    type Diagnostic,
    type DiagnosticCode,
    type Json,
} from "@formgraph/schema";

export class EngineDiagnosticError extends Error {
    readonly diagnostic: Diagnostic;

    constructor(code: DiagnosticCode, message: string, detail?: Json) {
        super(message);
        this.name = "EngineDiagnosticError";
        this.diagnostic = createDiagnostic(
            code,
            "call",
            message,
            detail !== undefined ? { detail } : undefined,
        );
    }
}
