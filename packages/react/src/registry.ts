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
import type { ComponentType, ReactNode } from "react";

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

// ─── React-typed Renderer Prop Contracts ─────────────────────────────────────

export type FieldRendererProps<
    V = Json,
    N extends Field = Field,
> = BaseFieldRendererProps<V, N>;

export type GroupRendererProps<N extends Group = Group> =
    BaseGroupRendererProps<ReactNode, N>;

export type ArrayRendererProps<N extends ArrayNode = ArrayNode> =
    BaseArrayRendererProps<ReactNode, N>;

export type DynamicGroupRendererProps<N extends DynamicGroup = DynamicGroup> =
    BaseDynamicGroupRendererProps<ReactNode, N>;

export type ContentRendererProps<N extends Content = Content> =
    BaseContentRendererProps<N>;

export type FallbackRendererProps = BaseFallbackRendererProps<ReactNode>;

export type AnyRendererComponent = ComponentType<any>;

export interface PerKindFallbackConfig extends BasePerKindFallbackConfig<AnyRendererComponent> {
    readonly field?: ComponentType<FieldRendererProps>;
    readonly group?: ComponentType<GroupRendererProps>;
    readonly array?: ComponentType<ArrayRendererProps>;
    readonly "dynamic-group"?: ComponentType<DynamicGroupRendererProps>;
    readonly content?: ComponentType<ContentRendererProps>;
    readonly "*"?: ComponentType<FallbackRendererProps>;
}

export type RendererRegistryConfig =
    BaseRendererRegistryConfig<AnyRendererComponent> & {
        readonly fallback?:
            | ComponentType<FallbackRendererProps>
            | PerKindFallbackConfig;
    };

export type ResolvedRenderer = BaseResolvedRenderer<AnyRendererComponent>;

export type RendererRegistry = BaseRendererRegistry<
    AnyRendererComponent,
    RendererRegistryConfig
>;

/**
 * Defines a React ranked-tester renderer registry (`docs/design/11-rendering-and-adapters.md` §4).
 */
export function defineRenderers(
    config: RendererRegistryConfig = {},
): RendererRegistry {
    return defineBaseRenderers<AnyRendererComponent, RendererRegistryConfig>(
        config,
    );
}
