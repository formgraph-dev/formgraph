import type {
    ArrayController,
    ContentController,
    DynamicGroupController,
    FieldController,
    ScopeController,
} from "@formgraph/engine/core";
import type {
    ArrayNode,
    CompiledNode,
    CompiledSchema,
    Content,
    DataPath,
    DynamicGroup,
    Field,
    Group,
    Json,
    Node,
} from "@formgraph/schema";
import type { ComponentType, ReactNode } from "react";

// ─── Renderer Prop Types ─────────────────────────────────────────────────────

export interface FieldRendererProps<V = Json, N extends Field = Field> {
    readonly controller: FieldController<V>;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
}

export interface GroupRendererProps<N extends Group = Group> {
    readonly controller: ScopeController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
    readonly children?: ReactNode;
}

export interface ArrayRendererProps<N extends ArrayNode = ArrayNode> {
    readonly controller: ArrayController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
    readonly renderRow: (index: number) => ReactNode;
    readonly children?: ReactNode;
}

export interface DynamicGroupRendererProps<
    N extends DynamicGroup = DynamicGroup,
> {
    readonly controller: DynamicGroupController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
    readonly children?: ReactNode;
}

export interface ContentRendererProps<N extends Content = Content> {
    readonly controller: ContentController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
}

export interface FallbackRendererProps {
    readonly controller:
        | FieldController
        | ScopeController
        | ArrayController
        | DynamicGroupController
        | ContentController;
    readonly node: Readonly<Node>;
    readonly compiled: CompiledNode;
    readonly children?: ReactNode;
    readonly renderRow?: (index: number) => ReactNode;
}

export type AnyRendererComponent = ComponentType<any>;

// ─── Tester Types & Helpers (docs/design/11-rendering-and-adapters.md §4.1) ──

export interface TesterContext {
    readonly platform: string;
    readonly parent?: CompiledNode | undefined;
}

export type Tester = (node: CompiledNode, ctx: TesterContext) => number;
export type NodePredicate = (node: CompiledNode, ctx: TesterContext) => boolean;

export function rankWith(rank: number, predicate: NodePredicate): Tester {
    return (node, ctx) => (predicate(node, ctx) ? rank : -1);
}

export function and(...predicates: readonly NodePredicate[]): NodePredicate {
    return (node, ctx) => predicates.every((p) => p(node, ctx));
}

export function or(...predicates: readonly NodePredicate[]): NodePredicate {
    return (node, ctx) => predicates.some((p) => p(node, ctx));
}

export function not(predicate: NodePredicate): NodePredicate {
    return (node, ctx) => !predicate(node, ctx);
}

export function isField(
    node: CompiledNode,
    fieldType?: string,
): node is CompiledNode<Field> {
    if (node.kind !== "field") return false;
    if (fieldType === undefined) return true;
    return (node.fieldType ?? (node.node as Field).fieldType) === fieldType;
}

export function isFieldType(fieldType: string): NodePredicate {
    return (node) => isField(node, fieldType);
}

export function isKind(kind: Node["kind"]): NodePredicate {
    return (node) => node.kind === kind;
}

export function getNodeVariant(node: CompiledNode): string | undefined {
    const raw = node.node as { readonly ui?: { readonly variant?: string } };
    return typeof raw.ui?.variant === "string" ? raw.ui.variant : undefined;
}

export function hasVariant(variant: string): NodePredicate {
    return (node) => getNodeVariant(node) === variant;
}

export function hasExt(key: string, value?: unknown): NodePredicate {
    return (node) => {
        const record = node.node as unknown as Record<string, unknown>;
        if (!(key in record)) return false;
        return value === undefined ? true : Object.is(record[key], value);
    };
}

// ─── Registry Configuration & Resolution ─────────────────────────────────────

export interface PerKindFallbackConfig {
    readonly field?: ComponentType<FieldRendererProps>;
    readonly group?: ComponentType<GroupRendererProps>;
    readonly array?: ComponentType<ArrayRendererProps>;
    readonly "dynamic-group"?: ComponentType<DynamicGroupRendererProps>;
    readonly content?: ComponentType<ContentRendererProps>;
    readonly "*"?: ComponentType<FallbackRendererProps>;
}

export interface RendererRegistryConfig {
    readonly field?: Readonly<Record<string, AnyRendererComponent>>;
    readonly group?: Readonly<Record<string, AnyRendererComponent>>;
    readonly array?: Readonly<Record<string, AnyRendererComponent>>;
    readonly "dynamic-group"?: Readonly<Record<string, AnyRendererComponent>>;
    readonly content?: Readonly<Record<string, AnyRendererComponent>>;
    readonly fallback?:
        | ComponentType<FallbackRendererProps>
        | PerKindFallbackConfig;
}

export interface RegisterRendererOptions {
    readonly renderHidden?: boolean;
    readonly isFallback?: boolean;
}

export interface ResolvedRenderer {
    readonly component: AnyRendererComponent | null;
    readonly isFallback: boolean;
    readonly renderHidden: boolean;
}

interface RegisteredEntry {
    readonly component: AnyRendererComponent;
    readonly tester: Tester;
    readonly renderHidden: boolean;
    readonly isFallback: boolean;
    readonly order: number;
}

export interface MissingRendererEntry {
    readonly fieldType: string;
    readonly paths: readonly DataPath[];
}

export interface RendererRegistry {
    register(
        component: AnyRendererComponent,
        tester: Tester,
        opts?: RegisterRendererOptions,
    ): RendererRegistry;
    resolve(node: CompiledNode, ctx?: Partial<TesterContext>): ResolvedRenderer;
    missing(
        schema: CompiledSchema,
        platform?: string,
    ): readonly MissingRendererEntry[];
    extend(overrides: RendererRegistryConfig): RendererRegistry;
}

function getContractFallbackType(node: CompiledNode): string | undefined {
    if (node.kind !== "field") return undefined;
    const raw = node.node as Field & { readonly fallback?: string };
    return typeof raw.fallback === "string" ? raw.fallback : undefined;
}

function isStepGroup(node: CompiledNode): boolean {
    if (node.kind !== "group") return false;
    return (node.node as Group & { readonly step?: boolean }).step === true;
}

function buildEntriesFromConfig(
    config: RendererRegistryConfig,
    startOrder: number,
): RegisteredEntry[] {
    const entries: RegisteredEntry[] = [];
    let order = startOrder;

    const push = (
        component: AnyRendererComponent,
        tester: Tester,
        isFallback = false,
    ) => {
        entries.push({
            component,
            tester,
            renderHidden: false,
            isFallback,
            order: order++,
        });
    };

    // Field entries: exact `fieldType:variant` = 10, `fieldType` = 5, contract fallback = 2
    if (config.field) {
        for (const [key, comp] of Object.entries(config.field)) {
            const colon = key.indexOf(":");
            if (colon !== -1) {
                const ft = key.slice(0, colon);
                const variant = key.slice(colon + 1);
                push(comp, (node) =>
                    isField(node, ft) && getNodeVariant(node) === variant
                        ? 10
                        : -1,
                );
            } else {
                push(comp, (node) => {
                    if (isField(node, key)) return 5;
                    if (getContractFallbackType(node) === key) return 2;
                    return -1;
                });
            }
        }
    }

    // Group entries: `step:variant` = 10, `step` = 5, `variant` = 10, `default` = 5
    // Also serves as secondary lookup for `dynamic-group` at slightly lower rank (9 / 4).
    if (config.group) {
        for (const [key, comp] of Object.entries(config.group)) {
            if (key.startsWith("step:")) {
                const variant = key.slice(5);
                push(comp, (node) =>
                    isStepGroup(node) && getNodeVariant(node) === variant
                        ? 10
                        : -1,
                );
            } else if (key === "step") {
                push(comp, (node) => (isStepGroup(node) ? 5 : -1));
            } else if (key === "default" || key === "*") {
                push(comp, (node) => {
                    if (node.kind === "group") return 5;
                    if (node.kind === "dynamic-group") return 4;
                    return -1;
                });
            } else {
                push(comp, (node) => {
                    if (node.kind === "group" && getNodeVariant(node) === key) {
                        return 10;
                    }
                    if (
                        node.kind === "dynamic-group" &&
                        getNodeVariant(node) === key
                    ) {
                        return 9;
                    }
                    return -1;
                });
            }
        }
    }

    // Dynamic-group entries: `variant` = 10, `default` = 5
    if (config["dynamic-group"]) {
        for (const [key, comp] of Object.entries(config["dynamic-group"])) {
            if (key === "default" || key === "*") {
                push(comp, (node) => (node.kind === "dynamic-group" ? 5 : -1));
            } else {
                push(comp, (node) =>
                    node.kind === "dynamic-group" &&
                    getNodeVariant(node) === key
                        ? 10
                        : -1,
                );
            }
        }
    }

    // Array entries: `variant` = 10, `default` = 5
    if (config.array) {
        for (const [key, comp] of Object.entries(config.array)) {
            if (key === "default" || key === "*") {
                push(comp, (node) => (node.kind === "array" ? 5 : -1));
            } else {
                push(comp, (node) =>
                    node.kind === "array" && getNodeVariant(node) === key
                        ? 10
                        : -1,
                );
            }
        }
    }

    // Content entries: `variant` = 10, `default` = 5
    if (config.content) {
        for (const [key, comp] of Object.entries(config.content)) {
            if (key === "default" || key === "*") {
                push(comp, (node) => (node.kind === "content" ? 5 : -1));
            } else {
                push(comp, (node) =>
                    node.kind === "content" && getNodeVariant(node) === key
                        ? 10
                        : -1,
                );
            }
        }
    }

    // Fallback entries: rank = 0 (isFallback = true)
    if (config.fallback) {
        if (typeof config.fallback === "function") {
            push(config.fallback, () => 0, true);
        } else {
            const fb = config.fallback;
            if (fb["*"]) {
                push(fb["*"], () => 0, true);
            }
            if (fb.group) {
                push(
                    fb.group,
                    (node) =>
                        node.kind === "group" || node.kind === "dynamic-group"
                            ? 0
                            : -1,
                    true,
                );
            }
            if (fb["dynamic-group"]) {
                push(
                    fb["dynamic-group"],
                    (node) => (node.kind === "dynamic-group" ? 0 : -1),
                    true,
                );
            }
            if (fb.field) {
                push(
                    fb.field,
                    (node) => (node.kind === "field" ? 0 : -1),
                    true,
                );
            }
            if (fb.array) {
                push(
                    fb.array,
                    (node) => (node.kind === "array" ? 0 : -1),
                    true,
                );
            }
            if (fb.content) {
                push(
                    fb.content,
                    (node) => (node.kind === "content" ? 0 : -1),
                    true,
                );
            }
        }
    }

    return entries;
}

function createRegistryFromEntries(
    initialEntries: readonly RegisteredEntry[],
): RendererRegistry {
    const entries: RegisteredEntry[] = [...initialEntries];
    let nextOrder = entries.reduce((max, e) => Math.max(max, e.order + 1), 0);
    const cache = new WeakMap<CompiledNode, Map<string, ResolvedRenderer>>();

    const registry: RendererRegistry = {
        register(component, tester, opts) {
            entries.push({
                component,
                tester,
                renderHidden: opts?.renderHidden ?? false,
                isFallback: opts?.isFallback ?? false,
                order: nextOrder++,
            });
            // Clear memoization by replacing per-node cache maps on next access is not
            // needed if we reset via WeakMap—simplest is to only cache after register,
            // or use a version stamp. Let's keep a version stamp!
            cacheVersion++;
            return registry;
        },

        resolve(node, ctx) {
            const platform = ctx?.platform ?? "web";
            const parent = ctx?.parent;
            // Only cache when parent is omitted (standard tree walk) or keyed by platform+version.
            const cacheKey = `${cacheVersion}:${platform}:${parent?.schemaPath ?? ""}`;
            let perNode = cache.get(node);
            if (perNode) {
                const hit = perNode.get(cacheKey);
                if (hit) return hit;
            } else {
                perNode = new Map();
                cache.set(node, perNode);
            }

            const fullCtx: TesterContext = { platform, parent };
            let best: RegisteredEntry | null = null;
            let bestRank = -1;

            for (const entry of entries) {
                const rank = entry.tester(node, fullCtx);
                if (rank < 0) continue;
                // Higher rank wins; on a tie, later registration wins (§4.1).
                if (
                    rank > bestRank ||
                    (rank === bestRank &&
                        best !== null &&
                        entry.order > best.order)
                ) {
                    best = entry;
                    bestRank = rank;
                }
            }

            const resolved: ResolvedRenderer = best
                ? {
                      component: best.component,
                      isFallback: best.isFallback,
                      renderHidden: best.renderHidden,
                  }
                : {
                      component: null,
                      isFallback: true,
                      renderHidden: false,
                  };

            perNode.set(cacheKey, resolved);
            return resolved;
        },

        missing(schema, platform = "web") {
            const byType = new Map<string, DataPath[]>();
            for (const compiled of schema.nodes.values()) {
                if (compiled.kind !== "field") continue;
                const parent = compiled.parent
                    ? schema.nodes.get(compiled.parent)
                    : undefined;
                const res = registry.resolve(compiled, { platform, parent });
                if (res.isFallback) {
                    const ft =
                        compiled.fieldType ??
                        (compiled.node as Field).fieldType;
                    let list = byType.get(ft);
                    if (!list) {
                        list = [];
                        byType.set(ft, list);
                    }
                    list.push(compiled.schemaPath as unknown as DataPath);
                }
            }
            return [...byType.entries()].map(([fieldType, paths]) => ({
                fieldType,
                paths,
            }));
        },

        extend(overrides) {
            const extra = buildEntriesFromConfig(overrides, nextOrder);
            return createRegistryFromEntries([...entries, ...extra]);
        },
    };

    let cacheVersion = 0;

    return registry;
}

/**
 * Defines a ranked-tester renderer registry (`docs/design/11-rendering-and-adapters.md` §4).
 */
export function defineRenderers(
    config: RendererRegistryConfig = {},
): RendererRegistry {
    return createRegistryFromEntries(buildEntriesFromConfig(config, 0));
}
