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
import { shallowRef, type Component, type VNodeChild } from "vue";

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

// ─── Vue-typed Renderer Prop Contracts ───────────────────────────────────────

export type FieldRendererProps<
    V = Json,
    N extends Field = Field,
> = BaseFieldRendererProps<V, N>;

export type GroupRendererProps<N extends Group = Group> =
    BaseGroupRendererProps<VNodeChild, N>;

export type ArrayRendererProps<N extends ArrayNode = ArrayNode> =
    BaseArrayRendererProps<VNodeChild, N>;

export type DynamicGroupRendererProps<N extends DynamicGroup = DynamicGroup> =
    BaseDynamicGroupRendererProps<VNodeChild, N>;

export type ContentRendererProps<N extends Content = Content> =
    BaseContentRendererProps<N>;

export type FallbackRendererProps = BaseFallbackRendererProps<VNodeChild>;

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

function wrapReactiveRegistry(base: RendererRegistry): RendererRegistry {
    const version = shallowRef(0);
    const wrapped: RendererRegistry = {
        register(component, tester, opts) {
            base.register(component, tester, opts);
            version.value += 1;
            return wrapped;
        },
        resolve(node, ctx) {
            // oxlint-disable-next-line typescript/no-meaningless-void-operator -- track Vue shallowRef dependency
            void version.value;
            return base.resolve(node, ctx);
        },
        missing(schema, platform) {
            // oxlint-disable-next-line typescript/no-meaningless-void-operator -- track Vue shallowRef dependency
            void version.value;
            return base.missing(schema, platform);
        },
        extend(overrides) {
            return wrapReactiveRegistry(base.extend(overrides));
        },
    };
    return wrapped;
}

/**
 * Defines a Vue ranked-tester renderer registry (`docs/design/11-rendering-and-adapters.md` §4).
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
