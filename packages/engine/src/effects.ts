import type {
    DataPath,
    Effect,
    Json,
    PathRef,
    SchemaPath,
} from "@formgraph/schema";
import { parsePathRef, resolvePathRef } from "@formgraph/schema";

import {
    dataPathToSchemaPath,
    expandSchemaPath,
    extractArrayIndices,
    sharedWildcardPrefixCount,
} from "./graph.js";

// ---------------------------------------------------------------------------
// Custom Effect Handler API (docs/design/07-effects-and-computed.md §2)
// ---------------------------------------------------------------------------

export interface EffectHandlerInput {
    readonly target: DataPath;
    readonly value?: Json;
    readonly source: DataPath;
    readonly effect: Effect;
}

export interface EffectHandlerApi {
    setValue(path: DataPath | string, value: Json): void;
    clear(path: DataPath | string): void;
    validate(path: DataPath | string): void;
    get(path: DataPath | string): Json;
}

export type EffectHandler = (
    input: EffectHandlerInput,
    api: EffectHandlerApi,
) => void;

// ---------------------------------------------------------------------------
// Effect Target Resolution
// ---------------------------------------------------------------------------

/**
 * Resolves an effect `target` PathRef relative to the source node's
 * `scopeAncestors` and concrete `DataPath`, expanding any `[*]` wildcards
 * against live array lengths.
 */
export function resolveEffectTargets(
    sourceDataPath: DataPath,
    scopeAncestors: readonly SchemaPath[],
    targetRef: PathRef,
    getArrayLength: (arrayPath: DataPath) => number,
): readonly DataPath[] {
    const parsed = parsePathRef(targetRef);
    if (!parsed.ok) return [];
    const resolved = resolvePathRef(parsed.parsed, scopeAncestors);
    if (!resolved.ok || resolved.resolved.kind !== "node") return [];
    const sp = resolved.resolved.schemaPath;
    // Absolute PathRefs (starting with `/`) expand all `[*]` wildcards unless
    // the source is inside the same array prefix; relative refs bind enclosing row indices.
    const isAbsoluteWildcard = targetRef.startsWith("/") && sp.includes("[*]");
    let boundIndices: readonly number[];
    if (isAbsoluteWildcard) {
        boundIndices = [];
    } else {
        const shared = sharedWildcardPrefixCount(
            dataPathToSchemaPath(sourceDataPath),
            sp,
        );
        boundIndices = extractArrayIndices(sourceDataPath).slice(0, shared);
    }
    return expandSchemaPath(sp, boundIndices, getArrayLength);
}
