import type { FieldController, FieldState } from "@formgraph/engine/core";

export interface ConformanceFieldSpec {
    readonly render: (ctx: {
        readonly controller: FieldController;
        readonly state: FieldState;
        readonly instanceState: Record<string, unknown>;
    }) => void;
}

export interface ConformanceFieldHelpers {
    readonly trackElement: (entry: {
        readonly path: string;
        readonly testId: string;
        readonly ids: {
            readonly input: string;
            readonly label: string;
            readonly description: string;
            readonly feedback: string;
        };
        readonly focus: () => void;
    }) => () => void;
    readonly formatDisplayValue: (value: unknown) => string;
}
