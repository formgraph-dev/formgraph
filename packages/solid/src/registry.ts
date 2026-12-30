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
import type { Accessor, Component, Element as SolidElement } from "solid-js";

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

// ─── Solid-typed Renderer Prop Contracts ─────────────────────────────────────

export type FieldRendererProps<
    V = Json,
    N extends Field = Field,
> = BaseFieldRendererProps<V, N>;

export type GroupRendererProps<N extends Group = Group> =
    BaseGroupRendererProps<SolidElement, N>;

export type ArrayRendererProps<N extends ArrayNode = ArrayNode> = Omit<
    BaseArrayRendererProps<SolidElement, N>,
    "renderRow"
> & {
    readonly renderRow: (index: number | Accessor<number>) => SolidElement;
};

export type DynamicGroupRendererProps<N extends DynamicGroup = DynamicGroup> =
    BaseDynamicGroupRendererProps<SolidElement, N>;

export type ContentRendererProps<N extends Content = Content> =
    BaseContentRendererProps<N>;

export type FallbackRendererProps = BaseFallbackRendererProps<SolidElement>;

export type AnyRendererComponent = Component<any>;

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

/**
 * Creates a ranked SolidJS renderer registry backed by `@formgraph/binding-core`.
 */
export function defineRenderers(
    config: RendererRegistryConfig = {},
): RendererRegistry {
    return defineBaseRenderers<AnyRendererComponent, RendererRegistryConfig>(
        config,
    );
}
