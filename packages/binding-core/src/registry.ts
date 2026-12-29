import type {
    ArrayController,
    ContentController,
    DynamicGroupController,
    FieldController,
    ScopeController,
} from "@formgraph/engine/core";
import type {
    ArrayNode,
    ArrayUiVariant,
    BuiltinFieldType,
    BuiltinUiVariant,
    CompiledNode,
    CompiledSchema,
    Content,
    ContentUiVariant,
    DataPath,
    DynamicGroup,
    Field,
    Group,
    GroupUiVariant,
    Json,
    Node,
} from "@formgraph/schema";

// ─── Portable Base Renderer Prop Contracts ───────────────────────────────────

export interface BaseFieldRendererProps<V = Json, N extends Field = Field> {
    readonly controller: FieldController<V>;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
}

export interface BaseGroupRendererProps<
    Child = unknown,
    N extends Group = Group,
> {
    readonly controller: ScopeController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
    readonly children?: Child;
}

export interface BaseArrayRendererProps<
    Child = unknown,
    N extends ArrayNode = ArrayNode,
> {
    readonly controller: ArrayController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
    readonly renderRow: (index: number) => Child;
    readonly children?: Child;
}

export interface BaseDynamicGroupRendererProps<
    Child = unknown,
    N extends DynamicGroup = DynamicGroup,
> {
    readonly controller: DynamicGroupController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
    readonly children?: Child;
}

export interface BaseContentRendererProps<N extends Content = Content> {
    readonly controller: ContentController;
    readonly node: Readonly<N>;
    readonly compiled: CompiledNode<N>;
}

export interface BaseFallbackRendererProps<Child = unknown> {
    readonly controller:
        | FieldController
        | ScopeController
        | ArrayController
        | DynamicGroupController
        | ContentController;
    readonly node: Readonly<Node>;
    readonly compiled: CompiledNode;
    readonly children?: Child;
    readonly renderRow?: (index: number) => Child;
}

export type FieldTypeQuery = BuiltinFieldType | (string & {});
export type UiVariantQuery = BuiltinUiVariant | (string & {});
export type PlatformQuery = "web" | "native" | "pdf" | (string & {});
export type ExtKeyQuery = `x-${string}` | (string & {});

export interface BaseFormRendererProps<Reg> {
    /** Ranked renderer registry; defaults to the adapter's reference renderers. */
    readonly renderers?: Reg | undefined;
    /** Platform label passed to renderer testers (default: `"web"`). */
    readonly platform?: PlatformQuery | undefined;
    /** Optional dev-mode override for the built-in field fallback. */
    readonly dev?: boolean | undefined;
    /** Optional callback invoked when a field falls back to a fallback renderer (`W_NO_RENDERER`). */
    readonly onWarning?: ((code: string, path: string) => void) | undefined;
}

// ─── Tester Types & Helpers (docs/design/11-rendering-and-adapters.md §4.1) ──

export interface TesterContext {
    readonly platform: PlatformQuery;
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
    fieldType?: FieldTypeQuery,
): node is CompiledNode<Field> {
    if (node.kind !== "field") return false;
    if (fieldType === undefined) return true;
    return (node.fieldType ?? (node.node as Field).fieldType) === fieldType;
}

export function isFieldType(fieldType: FieldTypeQuery): NodePredicate {
    return (node) => isField(node, fieldType);
}

export function isKind(kind: Node["kind"]): NodePredicate {
    return (node) => node.kind === kind;
}

export function getNodeVariant(node: CompiledNode): string | undefined {
    const raw = node.node as { readonly ui?: { readonly variant?: string } };
    return typeof raw.ui?.variant === "string" ? raw.ui.variant : undefined;
}

export function hasVariant(variant: UiVariantQuery): NodePredicate {
    return (node) => getNodeVariant(node) === variant;
}

export function hasExt(key: ExtKeyQuery, value?: unknown): NodePredicate {
    return (node) => {
        const record = node.node as unknown as Record<string, unknown>;
        if (!(key in record)) return false;
        return value === undefined ? true : Object.is(record[key], value);
    };
}

// ─── Generic Registry Configuration & Resolution ─────────────────────────────

export type FieldRendererKey =
    | BuiltinFieldType
    | `${BuiltinFieldType}:${BuiltinUiVariant}`;
export type GroupRendererKey =
    | "default"
    | "*"
    | "step"
    | `step:${BuiltinUiVariant}`
    | GroupUiVariant;
export type ArrayRendererKey = "default" | "*" | ArrayUiVariant;
export type DynamicGroupRendererKey = "default" | "*" | GroupUiVariant;
export type ContentRendererKey = "default" | "*" | ContentUiVariant;

export type OpenRendererMap<K extends string, Comp> = Partial<Record<K, Comp>> &
    Readonly<Record<string, Comp | undefined>>;

export interface PerKindFallbackConfig<Comp = unknown> {
    readonly field?: Comp;
    readonly group?: Comp;
    readonly array?: Comp;
    readonly "dynamic-group"?: Comp;
    readonly content?: Comp;
    readonly "*"?: Comp;
}

export interface RendererRegistryConfig<Comp = unknown> {
    readonly field?: OpenRendererMap<FieldRendererKey, Comp>;
    readonly group?: OpenRendererMap<GroupRendererKey, Comp>;
    readonly array?: OpenRendererMap<ArrayRendererKey, Comp>;
    readonly "dynamic-group"?: OpenRendererMap<DynamicGroupRendererKey, Comp>;
    readonly content?: OpenRendererMap<ContentRendererKey, Comp>;
    readonly fallback?: Comp | PerKindFallbackConfig<Comp>;
}

export interface RegisterRendererOptions {
    readonly renderHidden?: boolean;
    readonly isFallback?: boolean;
}

export interface ResolvedRenderer<Comp = unknown> {
    readonly component: Comp | null;
    readonly isFallback: boolean;
    readonly renderHidden: boolean;
    /** True when a `group` or `fallback.group` entry matched a `dynamic-group` node and expects a `ScopeController`. */
    readonly usesScopeController?: boolean;
}

interface RegisteredEntry<Comp> {
    readonly component: Comp;
    readonly tester: Tester;
    readonly renderHidden: boolean;
    readonly isFallback: boolean;
    readonly isGroupEntry: boolean;
    readonly order: number;
}

export interface MissingRendererEntry {
    readonly fieldType: string;
    readonly paths: readonly DataPath[];
}

export interface RendererRegistry<
    Comp = unknown,
    Config extends RendererRegistryConfig<Comp> = RendererRegistryConfig<Comp>,
> {
    register(
        component: Comp,
        tester: Tester,
        opts?: RegisterRendererOptions,
    ): RendererRegistry<Comp, Config>;
    resolve(
        node: CompiledNode,
        ctx?: Partial<TesterContext>,
    ): ResolvedRenderer<Comp>;
    missing(
        schema: CompiledSchema,
        platform?: PlatformQuery,
    ): readonly MissingRendererEntry[];
    extend(overrides: Config): RendererRegistry<Comp, Config>;
}

function getContractFallbackType(node: CompiledNode): string | undefined {
    if (node.kind !== "field") return undefined;
    const raw = node.node as Field & {
        readonly fallback?: string | { readonly fieldType?: string };
    };
    if (typeof raw.fallback === "string") return raw.fallback;
    if (
        raw.fallback &&
        typeof raw.fallback === "object" &&
        typeof raw.fallback.fieldType === "string"
    ) {
        return raw.fallback.fieldType;
    }
    return undefined;
}

function isStepGroup(node: CompiledNode): boolean {
    if (node.kind !== "group") return false;
    return (node.node as Group & { readonly step?: boolean }).step === true;
}

const PER_KIND_FALLBACK_KEYS = new Set<string>([
    "field",
    "group",
    "array",
    "dynamic-group",
    "content",
    "*",
]);

function isPerKindFallback<Comp>(
    value: Comp | PerKindFallbackConfig<Comp>,
): value is PerKindFallbackConfig<Comp> {
    if (typeof value !== "object" || value === null) return false;
    const proto = Object.getPrototypeOf(value) as unknown;
    if (proto !== Object.prototype && proto !== null) return false;
    if ("$$typeof" in value) return false;
    const keys = Object.keys(value as Record<string, unknown>);
    return keys.every((key) => PER_KIND_FALLBACK_KEYS.has(key));
}

function buildEntriesFromConfig<Comp>(
    config: RendererRegistryConfig<Comp>,
    startOrder: number,
): RegisteredEntry<Comp>[] {
    const entries: RegisteredEntry<Comp>[] = [];
    let order = startOrder;

    const push = (
        component: Comp,
        tester: Tester,
        isFallback = false,
        isGroupEntry = false,
    ) => {
        entries.push({
            component,
            tester,
            renderHidden: false,
            isFallback,
            isGroupEntry,
            order: order++,
        });
    };

    // Field entries: exact `fieldType:variant` = 10, `fieldType` = 5, contract fallback = 2
    if (config.field) {
        for (const [key, comp] of Object.entries(config.field)) {
            if (comp === undefined) continue;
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

    // Group entries: `step:variant` = 12, `step` = 11, `variant` = 10, `default` = 5
    // Also serves as secondary lookup for `dynamic-group` at slightly lower rank (9 / 4).
    if (config.group) {
        for (const [key, comp] of Object.entries(config.group)) {
            if (comp === undefined) continue;
            if (key.startsWith("step:")) {
                const variant = key.slice(5);
                push(comp, (node) =>
                    isStepGroup(node) && getNodeVariant(node) === variant
                        ? 12
                        : -1,
                );
            } else if (key === "step") {
                push(comp, (node) => (isStepGroup(node) ? 11 : -1));
            } else if (key === "default" || key === "*") {
                push(
                    comp,
                    (node) => {
                        if (node.kind === "group") return 5;
                        if (node.kind === "dynamic-group") return 4;
                        return -1;
                    },
                    false,
                    true,
                );
            } else {
                push(
                    comp,
                    (node) => {
                        if (
                            node.kind === "group" &&
                            getNodeVariant(node) === key
                        ) {
                            return 10;
                        }
                        if (
                            node.kind === "dynamic-group" &&
                            getNodeVariant(node) === key
                        ) {
                            return 9;
                        }
                        return -1;
                    },
                    false,
                    true,
                );
            }
        }
    }

    // Dynamic-group entries: `variant` = 10, `default` = 5
    if (config["dynamic-group"]) {
        for (const [key, comp] of Object.entries(config["dynamic-group"])) {
            if (comp === undefined) continue;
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
            if (comp === undefined) continue;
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
            if (comp === undefined) continue;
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
    if (config.fallback !== undefined) {
        if (isPerKindFallback(config.fallback)) {
            const fb = config.fallback;
            if (fb["*"] !== undefined) {
                push(fb["*"], () => 0, true);
            }
            if (fb.group !== undefined) {
                push(
                    fb.group,
                    (node) =>
                        node.kind === "group" || node.kind === "dynamic-group"
                            ? 0
                            : -1,
                    true,
                    true,
                );
            }
            if (fb["dynamic-group"] !== undefined) {
                push(
                    fb["dynamic-group"],
                    (node) => (node.kind === "dynamic-group" ? 0 : -1),
                    true,
                );
            }
            if (fb.field !== undefined) {
                push(
                    fb.field,
                    (node) => (node.kind === "field" ? 0 : -1),
                    true,
                );
            }
            if (fb.array !== undefined) {
                push(
                    fb.array,
                    (node) => (node.kind === "array" ? 0 : -1),
                    true,
                );
            }
            if (fb.content !== undefined) {
                push(
                    fb.content,
                    (node) => (node.kind === "content" ? 0 : -1),
                    true,
                );
            }
        } else {
            push(config.fallback, () => 0, true);
        }
    }

    return entries;
}

function createRegistryFromEntries<
    Comp,
    Config extends RendererRegistryConfig<Comp> = RendererRegistryConfig<Comp>,
>(
    initialEntries: readonly RegisteredEntry<Comp>[],
): RendererRegistry<Comp, Config> {
    const entries: RegisteredEntry<Comp>[] = [...initialEntries];
    let nextOrder = entries.reduce((max, e) => Math.max(max, e.order + 1), 0);
    const cache = new WeakMap<
        CompiledNode,
        Map<string, ResolvedRenderer<Comp>>
    >();
    let cacheVersion = 0;

    const registry: RendererRegistry<Comp, Config> = {
        register(component, tester, opts) {
            entries.push({
                component,
                tester,
                renderHidden: opts?.renderHidden ?? false,
                isFallback: opts?.isFallback ?? false,
                isGroupEntry: false,
                order: nextOrder++,
            });
            cacheVersion++;
            return registry;
        },

        resolve(node, ctx) {
            const platform = ctx?.platform ?? "web";
            const parent = ctx?.parent;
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
            let best: RegisteredEntry<Comp> | null = null;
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

            const resolved: ResolvedRenderer<Comp> = best
                ? {
                      component: best.component,
                      isFallback: best.isFallback,
                      renderHidden: best.renderHidden,
                      ...(best.isGroupEntry && node.kind === "dynamic-group"
                          ? { usesScopeController: true }
                          : {}),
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
            return createRegistryFromEntries<Comp, Config>([
                ...entries,
                ...extra,
            ]);
        },
    };

    return registry;
}

/**
 * Defines a framework-agnostic ranked-tester renderer registry (`docs/design/11-rendering-and-adapters.md` §4).
 */
export function defineRenderers<
    Comp = unknown,
    Config extends RendererRegistryConfig<Comp> = RendererRegistryConfig<Comp>,
>(config: Config = {} as Config): RendererRegistry<Comp, Config> {
    return createRegistryFromEntries<Comp, Config>(
        buildEntriesFromConfig(config, 0),
    );
}
