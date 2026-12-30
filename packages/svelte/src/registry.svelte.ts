import {
    defineRenderers as defineBaseRenderers,
    type BaseArrayRendererProps,
    type BaseContentRendererProps,
    type BaseDynamicGroupRendererProps,
    type BaseFallbackRendererProps,
    type BaseFieldRendererProps,
    type BaseGroupRendererProps,
    type MissingRendererEntry,
    type NodePredicate,
    type PerKindFallbackConfig as BasePerKindFallbackConfig,
    type RegisterRendererOptions,
    type RendererRegistry as BaseRendererRegistry,
    type RendererRegistryConfig as BaseRendererRegistryConfig,
    type ResolvedRenderer as BaseResolvedRenderer,
    type Tester,
    type TesterContext,
} from "@formgraph/binding-core";
import type {
    ArrayNode,
    Content,
    DynamicGroup,
    Field,
    Group,
    Json,
} from "@formgraph/schema";
import type { Component, Snippet } from "svelte";

export {
    and,
    getNodeVariant,
    hasExt,
    hasPluginOption,
    hasVariant,
    isField,
    isFieldType,
    isKind,
    not,
    or,
    rankWith,
} from "@formgraph/binding-core";
export type {
    MissingRendererEntry,
    NodePredicate,
    RegisterRendererOptions,
    Tester,
    TesterContext,
};

// ─── Svelte-typed Renderer Prop Contracts ────────────────────────────────────

export type FieldRendererProps<
    V = Json,
    N extends Field = Field,
> = BaseFieldRendererProps<V, N>;

export type GroupRendererProps<N extends Group = Group> =
    BaseGroupRendererProps<Snippet, N>;

export type ArrayRendererProps<N extends ArrayNode = ArrayNode> = Omit<
    BaseArrayRendererProps<Snippet, N>,
    "renderRow"
> & {
    readonly renderRow: Snippet<[number]>;
};

export type DynamicGroupRendererProps<N extends DynamicGroup = DynamicGroup> =
    BaseDynamicGroupRendererProps<Snippet, N>;

export type ContentRendererProps<N extends Content = Content> =
    BaseContentRendererProps<N>;

export type FallbackRendererProps = Omit<
    BaseFallbackRendererProps<Snippet>,
    "renderRow"
> & {
    readonly renderRow?: Snippet<[number]>;
};

export type AnyRendererComponent = Component<any, any, any>;

export interface PerKindFallbackConfig extends BasePerKindFallbackConfig<AnyRendererComponent> {
    readonly field?: Component<FieldRendererProps>;
    readonly group?: Component<GroupRendererProps>;
    readonly array?: Component<ArrayRendererProps>;
    readonly "dynamic-group"?: Component<DynamicGroupRendererProps>;
    readonly content?: Component<ContentRendererProps>;
    readonly "*"?: Component<FallbackRendererProps>;
}

export type RendererRegistryConfig =
    BaseRendererRegistryConfig<AnyRendererComponent> & {
        readonly fallback?:
            | Component<FallbackRendererProps>
            | PerKindFallbackConfig;
    };

export type ResolvedRenderer = BaseResolvedRenderer<AnyRendererComponent>;

export type RendererRegistry = BaseRendererRegistry<
    AnyRendererComponent,
    RendererRegistryConfig
>;

function wrapReactiveRegistry(base: RendererRegistry): RendererRegistry {
    let version = $state(0);
    const wrapped: RendererRegistry = {
        register(component, tester, opts) {
            base.register(component, tester, opts);
            version += 1;
            return wrapped;
        },
        resolve(node, ctx) {
            return version >= 0
                ? base.resolve(node, ctx)
                : base.resolve(node, ctx);
        },
        missing(schema, platform) {
            return version >= 0
                ? base.missing(schema, platform)
                : base.missing(schema, platform);
        },
        extend(overrides) {
            return wrapReactiveRegistry(base.extend(overrides));
        },
    };
    return wrapped;
}

/**
 * Defines a Svelte ranked-tester renderer registry (`docs/design/11-rendering-and-adapters.md` §4).
 */
export function defineRenderers(
    config: RendererRegistryConfig = {},
): RendererRegistry {
    return wrapReactiveRegistry(
        defineBaseRenderers<AnyRendererComponent, RendererRegistryConfig>(
            config,
        ),
    );
}
