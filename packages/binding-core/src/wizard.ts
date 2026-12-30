import type { Notice } from "@formgraph/engine/core";
import type { Readable } from "@formgraph/engine/interop";
import type { DataPath } from "@formgraph/schema";

/**
 * Structural step metadata compatible with `@formgraph/plugins/wizard`.
 */
export interface StepInfo {
    readonly id: string;
    readonly path: DataPath;
    readonly index: number;
    readonly visible: boolean;
    readonly visited: boolean;
    readonly active: boolean;
    readonly label?: string;
}

/**
 * Structural result returned by `WizardController.next()`.
 */
export interface WizardNextResult {
    readonly ok: boolean;
    readonly reason?: "invalid" | "pending" | "confirm-required" | "last-step";
    readonly step: number;
    readonly notices?: readonly (Notice & { readonly path: DataPath })[];
}

/**
 * Structural wizard controller interface shared by framework adapters so
 * `useFormWizard()` works without a runtime or peer dependency on `@formgraph/plugins`.
 */
export interface WizardController {
    readonly steps: Readable<readonly StepInfo[]>;
    readonly current: Readable<number>;
    readonly canNext: Readable<boolean>;
    readonly canPrev: Readable<boolean>;
    next(opts?: { readonly confirm?: boolean }): Promise<WizardNextResult>;
    prev(): boolean;
    goTo(step: number | DataPath): boolean;
}
