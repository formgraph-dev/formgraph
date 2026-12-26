import type {
    CompiledNode,
    CompiledSchema,
    DataPath,
    Diagnostic,
    Json,
    RowKey,
    SchemaPath,
} from "@formgraph/schema";

import type { Notice } from "./notices.js";
import type { FieldTypePluginRegistration } from "./plugins.js";
import type { FormStore } from "./store.js";

/**
 * Package-internal bridge symbol shared between `FormEngine` and built-in
 * plugins (`history`, `drafts`, `wizard`, `debug`). Lives in its own
 * zero-dependency module so plugin subpaths never bundle `engine.ts`.
 */
export const INTERNAL_ENGINE: unique symbol = Symbol.for(
    "formgraph.internal.engine",
) as unknown as typeof INTERNAL_ENGINE;

export interface BridgeNodeFlags {
    readonly visible: boolean;
    readonly disabled: boolean;
    readonly readOnly: boolean;
    readonly required: boolean;
}

export interface FieldDebugSnapshot {
    readonly path: DataPath;
    readonly schemaPath: SchemaPath;
    readonly kind: CompiledNode["kind"];
    readonly fieldType?: string;
    readonly visible: boolean;
    readonly enabled: boolean;
    readonly readonly: boolean;
    readonly required: boolean;
    readonly dirty: boolean;
    readonly touched: boolean;
    readonly validating: boolean;
    readonly pending: boolean;
    readonly hasConflict: boolean;
    readonly value: unknown;
    readonly baseline: unknown;
    readonly notices: readonly Notice[];
    readonly options: {
        readonly status: string;
        readonly itemCount: number;
        readonly hasMore: boolean;
    } | null;
}

export interface FormDebugSnapshot {
    readonly formId: string;
    readonly version: string;
    readonly schemaHash: string;
    readonly revision: number;
    readonly dirty: boolean;
    readonly valid: boolean;
    readonly submitting: boolean;
    readonly disposed: boolean;
    readonly locale: string;
    readonly noticeCounts: Readonly<Record<string, number>>;
    readonly conflictCount: number;
    readonly plugins: readonly string[];
}

export interface EngineInternals {
    readonly store: FormStore;
    readonly schema: CompiledSchema;
    readonly formId: string;
    readonly version: string;
    readonly schemaHash: string;
    readonly fieldTypes: ReadonlyMap<string, FieldTypePluginRegistration>;
    now(): number;
    scheduleMicrotask(fn: () => void): void;
    isSubmitting(): boolean;
    isDisposed(): boolean;
    getLoadGen(): number;
    bumpLoadGen(): number;
    getEffectiveNodeForDataPath(path: DataPath): CompiledNode | undefined;
    getFlags(path: DataPath, node: CompiledNode): BridgeNodeFlags;
    getAllConcreteDataPaths(): readonly DataPath[];
    getOptionDeps(): Record<DataPath, Json>;
    stageDynamicGroups(
        readStagedValue: (dp: DataPath) => Json | undefined,
        stagedRows?: Readonly<Record<DataPath, readonly RowKey[]>>,
    ): Promise<{
        readonly resolveNode: (dp: DataPath) => CompiledNode | null | undefined;
        readonly commit: () => void;
    }>;
    reconcileAfterRestore(
        savedOptionDeps?: Readonly<Record<DataPath, Json>>,
    ): void;
    validateStepSubtree(
        stepPrefix: DataPath | ((dp: DataPath) => boolean),
        opts?: { readonly confirm?: boolean },
    ): Promise<{
        readonly valid: boolean;
        readonly reason?: "invalid" | "pending" | "confirm-required";
        readonly notices: readonly (Notice & { readonly path: DataPath })[];
    }>;
    getFieldDebugSnapshot(path: DataPath): FieldDebugSnapshot | null;
    getFormDebugSnapshot(): FormDebugSnapshot;
    getContextSnapshot(): Readonly<Record<string, Json>>;
    emitDiagnostic(diag: Diagnostic): void;
    onReconcile(fn: () => void): () => void;
    onDynamicGroupGraft(fn: () => void): () => void;
}
