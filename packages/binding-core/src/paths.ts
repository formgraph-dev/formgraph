import type { ScopeController } from "@formgraph/engine/core";
import type { DataPath, SchemaPath } from "@formgraph/schema";

/**
 * Resolves a relative data path (`"."`, `"./child"`, `"../sibling"`, or a plain
 * child segment) against a scope's base `DataPath`.
 */
export function resolveRelativeDataPath(basePath: string, rel: string): string {
    if (rel === ".") return basePath;
    const segments = basePath ? basePath.split(".") : [];
    let rest = rel;
    while (rest.startsWith("./") || rest.startsWith("../") || rest === "..") {
        if (rest.startsWith("./")) {
            rest = rest.slice(2);
        } else if (rest.startsWith("../")) {
            segments.pop();
            rest = rest.slice(3);
        } else {
            segments.pop();
            rest = "";
        }
    }
    if (rest && rest !== ".") {
        segments.push(rest);
    }
    return segments.join(".");
}

/**
 * Resolves a path string against an optional enclosing `ScopeController`.
 */
export function resolveScopedPath(
    scope: ScopeController | null | undefined,
    path: string,
): string {
    return scope ? resolveRelativeDataPath(scope.path, path) : path;
}

/**
 * Substitutes `[*]` / `[]` wildcards in a `SchemaPath` with concrete row indices
 * to produce the corresponding `DataPath`.
 */
export function resolveDataPath(
    schemaPath: SchemaPath,
    rowIndices: readonly number[],
): DataPath {
    let idx = 0;
    return schemaPath.replace(/\[\*?\]/g, () => {
        const i = rowIndices[idx++];
        return `[${i ?? 0}]`;
    }) as DataPath;
}
