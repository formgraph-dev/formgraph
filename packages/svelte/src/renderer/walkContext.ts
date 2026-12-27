import { resolveDataPath } from "@formgraph/binding-core";
import type { FormEngine } from "@formgraph/engine/core";
import type { CompiledNode, SchemaPath } from "@formgraph/schema";

import type {
    AnyRendererComponent,
    RendererRegistry,
} from "../registry.svelte.js";

export interface WalkContext {
    readonly engine: FormEngine;
    readonly renderers: RendererRegistry;
    readonly fallback: AnyRendererComponent | undefined;
    readonly platform: string;
    readonly dev: boolean | undefined;
    readonly warnedFieldTypes: Set<string>;
    readonly onWarning: ((code: string, path: string) => void) | undefined;
}

export function resolveCompiledChild(
    childSchemaPath: SchemaPath,
    rowIndices: readonly number[],
    ctx: WalkContext,
): CompiledNode | undefined {
    const childDataPath = resolveDataPath(childSchemaPath, rowIndices);
    return (
        ctx.engine.resolveNode(childDataPath) ??
        ctx.engine.schema.nodes.get(childSchemaPath)
    );
}
