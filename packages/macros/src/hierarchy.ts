import {
    defineBuiltinMacro,
    MacroExpansionError,
    type CascadeConfig,
    type Macro,
    type MacroOutputNode,
    type OptionsSource,
    type Scalar,
    type SelectOption,
    type Text,
} from "@formgraph/schema";
import { z } from "zod";

const MAX_HIERARCHY_LEVELS = 10;
const MAX_HIERARCHY_TREE_NODES = 5_000;

const ScalarArgSchema = z.union([z.string(), z.number(), z.boolean()]);
const TextArgSchema: z.ZodType<Text> = z.union([
    z.string(),
    z.record(z.string(), z.unknown()),
]) as z.ZodType<Text>;

export interface HierarchyTreeNode {
    readonly value: Scalar;
    readonly label: Text;
    readonly disabled?: boolean | undefined;
    readonly meta?: Record<string, unknown> | undefined;
    readonly children?: readonly HierarchyTreeNode[] | undefined;
}

const HierarchyTreeNodeSchema: z.ZodType<HierarchyTreeNode> = z.lazy(() =>
    z
        .object({
            value: ScalarArgSchema,
            label: TextArgSchema,
            disabled: z.boolean().optional(),
            meta: z.record(z.string(), z.unknown()).optional(),
            children: z.array(HierarchyTreeNodeSchema).optional(),
        })
        .passthrough(),
);

const HierarchyLevelSchema = z
    .object({
        id: z.string().min(1),
        fieldType: z.enum(["choice", "multi-choice"]).optional(),
        groupBy: z.union([z.literal("parent"), z.literal(false)]).optional(),
        cascade: z.record(z.string(), z.unknown()).optional(),
        validations: z.array(z.record(z.string(), z.unknown())).optional(),
        conditions: z.record(z.string(), z.unknown()).optional(),
        effects: z.array(z.record(z.string(), z.unknown())).optional(),
    })
    .passthrough();

const HierarchyArgsSchema = z.object({
    macro: z.literal("hierarchy"),
    id: z.string().min(1),
    levels: z.array(HierarchyLevelSchema).min(1).max(MAX_HIERARCHY_LEVELS),
    tree: z.array(HierarchyTreeNodeSchema),
    cascade: z.record(z.string(), z.unknown()).optional(),
    keySeparator: z.string().min(1).optional(),
});

export type HierarchyArgs = z.infer<typeof HierarchyArgsSchema>;

function toSelectOption(n: HierarchyTreeNode): SelectOption {
    return {
        value: n.value,
        label: n.label,
        ...(n.disabled !== undefined ? { disabled: n.disabled } : {}),
        ...(n.meta !== undefined
            ? { meta: n.meta as Record<string, never> }
            : {}),
    };
}

/**
 * Standard macro `hierarchy` (docs/design/15-macros.md §7.1).
 *
 * Expands a static `tree` + `levels` definition into cascading `choice` /
 * `multi-choice` sibling fields using `static` options for level 0 and `map`
 * option sources keyed by compound ancestor paths (or immediate parent PathRef
 * below any `multi-choice` level).
 */
export const hierarchy: Macro = defineBuiltinMacro({
    id: "hierarchy",
    version: "1.0.0",
    args: HierarchyArgsSchema,
    expand(node): MacroOutputNode[] {
        const args = node as unknown as HierarchyArgs;
        const levels = args.levels;
        const sep = args.keySeparator ?? "/";

        // Track the first multi-choice level index; every deeper level uses
        // immediate-parent PathRef keying and level-wide value uniqueness.
        const firstMultiIdx = levels.findIndex(
            (l) => l.fieldType === "multi-choice",
        );

        const level0Items: SelectOption[] = [];
        const levelMaps: Array<Record<string, SelectOption[]>> = levels.map(
            () => Object.create(null) as Record<string, SelectOption[]>,
        );
        const levelWideSeen: Array<Set<string>> = levels.map(() => new Set());
        const levelCompoundPaths: Array<Map<string, string>> = levels.map(
            () => new Map<string, string>(),
        );
        let totalNodes = 0;

        const walk = (
            nodes: readonly HierarchyTreeNode[],
            depth: number,
            ancestorStrings: readonly string[],
        ): void => {
            if (nodes.length === 0) {
                return;
            }
            if (depth >= levels.length) {
                throw new MacroExpansionError(
                    "E_MACRO_TREE_DEPTH",
                    `Hierarchy tree depth ${String(depth + 1)} exceeds levels.length (${String(levels.length)}).`,
                    { depth: depth + 1, levels: levels.length },
                );
            }

            const siblingSeen = new Set<string>();
            const isBelowMulti = firstMultiIdx >= 0 && depth > firstMultiIdx;
            const useCompoundKey = depth >= 2 && !isBelowMulti;

            // Key for this sibling group in levelMaps[depth]
            const mapKey =
                depth === 0
                    ? ""
                    : useCompoundKey
                      ? ancestorStrings.join(sep)
                      : (ancestorStrings[ancestorStrings.length - 1] ?? "");

            if (depth > 0 && useCompoundKey) {
                const canonicalAncestors = JSON.stringify(ancestorStrings);
                const seenPaths = levelCompoundPaths[depth];
                const prev = seenPaths?.get(mapKey);
                if (prev !== undefined && prev !== canonicalAncestors) {
                    throw new MacroExpansionError(
                        "E_MACRO_SEPARATOR",
                        `Ambiguous compound key '${mapKey}' at level '${levels[depth]?.id ?? String(depth)}' with keySeparator '${sep}'.`,
                        { mapKey, keySeparator: sep, depth },
                    );
                }
                seenPaths?.set(mapKey, canonicalAncestors);
            }

            const bucket: SelectOption[] = [];

            for (const item of nodes) {
                totalNodes++;
                if (totalNodes > MAX_HIERARCHY_TREE_NODES) {
                    throw new MacroExpansionError(
                        "E_LIMIT_EXCEEDED",
                        `Hierarchy tree exceeds maximum of ${String(MAX_HIERARCHY_TREE_NODES)} nodes.`,
                        {
                            limit: "hierarchyTreeNodes",
                            max: MAX_HIERARCHY_TREE_NODES,
                            actual: totalNodes,
                        },
                    );
                }

                const valStr = String(item.value);
                if (valStr.includes(sep)) {
                    throw new MacroExpansionError(
                        "E_MACRO_SEPARATOR",
                        `Hierarchy value '${valStr}' at level '${levels[depth]?.id ?? String(depth)}' contains keySeparator '${sep}'.`,
                        { value: valStr, keySeparator: sep, depth },
                    );
                }

                if (siblingSeen.has(valStr)) {
                    throw new MacroExpansionError(
                        "E_MACRO_DUPLICATE_VALUE",
                        `Duplicate sibling value '${valStr}' at level '${levels[depth]?.id ?? String(depth)}'.`,
                        { value: valStr, depth },
                    );
                }
                siblingSeen.add(valStr);

                // Levels strictly below a multi-select level must have unique
                // values across the entire level when keyed by immediate parent
                if (
                    firstMultiIdx >= 0 &&
                    depth > firstMultiIdx &&
                    levelWideSeen[depth]?.has(valStr)
                ) {
                    throw new MacroExpansionError(
                        "E_MACRO_DUPLICATE_VALUE",
                        `Duplicate value '${valStr}' across level '${levels[depth]?.id ?? String(depth)}' (required unique for multi-select parent keying).`,
                        { value: valStr, depth },
                    );
                }
                levelWideSeen[depth]?.add(valStr);

                bucket.push(toSelectOption(item));

                if (item.children && item.children.length > 0) {
                    walk(item.children, depth + 1, [
                        ...ancestorStrings,
                        valStr,
                    ]);
                }
            }

            if (depth === 0) {
                level0Items.push(...bucket);
            } else {
                const map = levelMaps[depth];
                if (map) {
                    const existing = map[mapKey];
                    if (existing) {
                        existing.push(...bucket);
                    } else {
                        map[mapKey] = bucket;
                    }
                }
            }
        };

        walk(args.tree, 0, []);

        return levels.map((level, depth): MacroOutputNode => {
            const {
                id,
                fieldType,
                groupBy,
                cascade: levelCascade,
                ...restFieldKeys
            } = level;

            const resolvedFieldType = fieldType ?? "choice";
            const isBelowMulti = firstMultiIdx >= 0 && depth > firstMultiIdx;
            const isDirectlyBelowMulti =
                depth > 0 && levels[depth - 1]?.fieldType === "multi-choice";

            let options: OptionsSource;
            if (depth === 0) {
                options = {
                    source: "static",
                    items: level0Items,
                };
            } else {
                const useCompoundKey = depth >= 2 && !isBelowMulti;
                let key: OptionsSource extends { key: infer K } ? K : unknown;
                if (useCompoundKey) {
                    const catArgs: unknown[] = [];
                    for (let i = 0; i < depth; i++) {
                        if (i > 0) {
                            catArgs.push(sep);
                        }
                        catArgs.push({ var: `./${levels[i]?.id ?? ""}` });
                    }
                    key = {
                        lang: "json-logic",
                        expr: { cat: catArgs },
                    };
                } else {
                    key = `./${levels[depth - 1]?.id ?? ""}`;
                }

                // Preserve null-prototype dictionary so keys like "__proto__"
                // remain own data properties without invoking Object.prototype setter.
                const safeMap = Object.create(null) as Record<
                    string,
                    SelectOption[]
                >;
                const rawMap = levelMaps[depth];
                if (rawMap) {
                    for (const k of Object.keys(rawMap)) {
                        const items = rawMap[k];
                        if (items) {
                            safeMap[k] = items;
                        }
                    }
                }

                const emitGroupBy =
                    groupBy === "parent" ||
                    (isDirectlyBelowMulti && groupBy !== false);

                options = {
                    source: "map",
                    key: key as never,
                    map: safeMap,
                    ...(emitGroupBy ? { groupBy: "parent" as const } : {}),
                } as unknown as OptionsSource;
            }

            const effectiveCascade =
                depth === 0
                    ? (levelCascade as CascadeConfig | undefined)
                    : ((levelCascade ?? args.cascade) as
                          | CascadeConfig
                          | undefined);

            return {
                ...restFieldKeys,
                kind: "field",
                id,
                fieldType: resolvedFieldType,
                options,
                ...(effectiveCascade !== undefined
                    ? { cascade: effectiveCascade }
                    : {}),
            } as unknown as MacroOutputNode;
        });
    },
});
