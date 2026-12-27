import {
    emitMissingRendererWarning,
    resolveDataPath,
    type BaseFormRendererProps,
} from "@formgraph/binding-core";
import type {
    ArrayController,
    ContentController,
    DynamicGroupController,
    FieldController,
    FormEngine,
    ScopeController,
} from "@formgraph/engine/core";
import type {
    ArrayNode,
    CompiledNode,
    Content,
    DataPath,
    DynamicGroup,
    Field,
    Group,
    SchemaPath,
} from "@formgraph/schema";
import {
    Fragment,
    defineComponent,
    h,
    type PropType,
    type VNode,
    type VNodeChild,
} from "vue";

import {
    useArray,
    useContent,
    useDynamicGroup,
    useField,
    useScopeController,
} from "./composables.js";
import { ScopeProvider, useFormEngineRef } from "./context.js";
import {
    defineRenderers,
    type AnyRendererComponent,
    type RendererRegistry,
} from "./registry.js";

const EMPTY_RENDERERS: RendererRegistry = defineRenderers({});

export interface FormRendererProps extends BaseFormRendererProps<RendererRegistry> {
    /**
     * Optional platform fallback component rendered when no renderer in
     * `renderers` matches a node. When omitted, container nodes render their
     * children inside a `Fragment` and leaf nodes render `null`.
     */
    readonly fallback?: AnyRendererComponent;
}

interface WalkContext {
    readonly engine: FormEngine;
    readonly renderers: RendererRegistry;
    readonly fallback: AnyRendererComponent | undefined;
    readonly platform: string;
    readonly dev: boolean | undefined;
    readonly warnedFieldTypes: Set<string>;
    readonly onWarning: ((code: string, path: string) => void) | undefined;
}

const FieldNodeView = defineComponent({
    name: "FormGraphFieldNodeView",
    props: {
        compiled: {
            type: Object as PropType<CompiledNode<Field>>,
            required: true,
        },
        parent: {
            type: Object as PropType<CompiledNode | undefined>,
            default: undefined,
        },
        dataPath: {
            type: String as unknown as PropType<DataPath>,
            required: true,
        },
        ctx: {
            type: Object as PropType<WalkContext>,
            required: true,
        },
    },
    setup(props) {
        const { state: visible, controller } = useField(
            () => props.ctx.engine.field(props.dataPath),
            "visible",
        );

        return () => {
            const resolved = props.ctx.renderers.resolve(props.compiled, {
                platform: props.ctx.platform,
                parent: props.parent,
            });

            if (resolved.isFallback) {
                emitMissingRendererWarning(
                    props.compiled,
                    props.dataPath,
                    props.ctx.warnedFieldTypes,
                    props.ctx.onWarning,
                );
            }

            if (!visible.value && !resolved.renderHidden) {
                return null;
            }

            if (resolved.component) {
                return h(resolved.component, {
                    controller: controller.value as FieldController,
                    node: props.compiled.node,
                    compiled: props.compiled,
                });
            }

            if (props.ctx.fallback) {
                return h(props.ctx.fallback, {
                    controller: controller.value as FieldController,
                    node: props.compiled.node,
                    compiled: props.compiled,
                    dev: props.ctx.dev,
                });
            }

            return null;
        };
    },
});

const GroupNodeView = defineComponent({
    name: "FormGraphGroupNodeView",
    props: {
        compiled: {
            type: Object as PropType<CompiledNode<Group>>,
            required: true,
        },
        parent: {
            type: Object as PropType<CompiledNode | undefined>,
            default: undefined,
        },
        rowIndices: {
            type: Array as PropType<readonly number[]>,
            required: true,
        },
        ctx: {
            type: Object as PropType<WalkContext>,
            required: true,
        },
    },
    setup(props) {
        const { state, controller } = useScopeController(() =>
            props.ctx.engine.scope(
                resolveDataPath(props.compiled.schemaPath, props.rowIndices),
            ),
        );

        return () => {
            const resolved = props.ctx.renderers.resolve(props.compiled, {
                platform: props.ctx.platform,
                parent: props.parent,
            });

            if (!state.value.visible && !resolved.renderHidden) {
                return null;
            }

            const renderChildNodes = () =>
                renderChildren(props.compiled, props.rowIndices, props.ctx);

            let content: VNode;
            if (resolved.component) {
                content = h(
                    resolved.component,
                    {
                        controller: controller.value as ScopeController,
                        node: props.compiled.node,
                        compiled: props.compiled,
                    },
                    { default: renderChildNodes },
                );
            } else if (props.ctx.fallback) {
                content = h(
                    props.ctx.fallback,
                    {
                        controller: controller.value as ScopeController,
                        node: props.compiled.node,
                        compiled: props.compiled,
                        dev: props.ctx.dev,
                    },
                    { default: renderChildNodes },
                );
            } else {
                content = h(Fragment, null, renderChildNodes());
            }

            if (props.compiled.isDataNode) {
                return h(
                    ScopeProvider,
                    { controller: controller.value },
                    { default: () => content },
                );
            }
            return content;
        };
    },
});

const ArrayNodeView = defineComponent({
    name: "FormGraphArrayNodeView",
    props: {
        compiled: {
            type: Object as PropType<CompiledNode<ArrayNode>>,
            required: true,
        },
        parent: {
            type: Object as PropType<CompiledNode | undefined>,
            default: undefined,
        },
        rowIndices: {
            type: Array as PropType<readonly number[]>,
            required: true,
        },
        ctx: {
            type: Object as PropType<WalkContext>,
            required: true,
        },
    },
    setup(props) {
        const { state, controller } = useArray(() =>
            props.ctx.engine.array(
                resolveDataPath(props.compiled.schemaPath, props.rowIndices),
            ),
        );

        return () => {
            const resolved = props.ctx.renderers.resolve(props.compiled, {
                platform: props.ctx.platform,
                parent: props.parent,
            });

            if (!state.value.visible && !resolved.renderHidden) {
                return null;
            }

            const renderRow = (index: number): VNodeChild => {
                const rowController = controller.value.row(index);
                const nextIndices = [...props.rowIndices, index];
                return h(
                    ScopeProvider,
                    { controller: rowController },
                    {
                        default: () =>
                            renderChildren(
                                props.compiled,
                                nextIndices,
                                props.ctx,
                            ),
                    },
                );
            };

            const renderRowNodes = () =>
                state.value.rows.map((row) =>
                    h(Fragment, { key: row.key }, [renderRow(row.index)]),
                );

            if (resolved.component) {
                return h(
                    resolved.component,
                    {
                        controller: controller.value as ArrayController,
                        node: props.compiled.node,
                        compiled: props.compiled,
                        renderRow,
                    },
                    { default: renderRowNodes },
                );
            }

            if (props.ctx.fallback) {
                return h(
                    props.ctx.fallback,
                    {
                        controller: controller.value as ArrayController,
                        node: props.compiled.node,
                        compiled: props.compiled,
                        renderRow,
                        dev: props.ctx.dev,
                    },
                    { default: renderRowNodes },
                );
            }

            return h(Fragment, null, renderRowNodes());
        };
    },
});

const DynamicGroupNodeView = defineComponent({
    name: "FormGraphDynamicGroupNodeView",
    props: {
        compiled: {
            type: Object as PropType<CompiledNode<DynamicGroup>>,
            required: true,
        },
        parent: {
            type: Object as PropType<CompiledNode | undefined>,
            default: undefined,
        },
        rowIndices: {
            type: Array as PropType<readonly number[]>,
            required: true,
        },
        ctx: {
            type: Object as PropType<WalkContext>,
            required: true,
        },
    },
    setup(props) {
        const { state: dynamicState, controller } = useDynamicGroup(() =>
            props.ctx.engine.dynamicGroup(
                resolveDataPath(props.compiled.schemaPath, props.rowIndices),
            ),
        );
        const { state: scopeState, controller: scopeController } =
            useScopeController(() =>
                props.ctx.engine.scope(
                    resolveDataPath(
                        props.compiled.schemaPath,
                        props.rowIndices,
                    ),
                ),
            );

        return () => {
            const resolved = props.ctx.renderers.resolve(props.compiled, {
                platform: props.ctx.platform,
                parent: props.parent,
            });

            if (!scopeState.value.visible && !resolved.renderHidden) {
                return null;
            }

            const dataPath = resolveDataPath(
                props.compiled.schemaPath,
                props.rowIndices,
            );
            const liveCompiled =
                props.ctx.engine.resolveNode(dataPath) ??
                props.ctx.engine.schema.nodes.get(props.compiled.schemaPath) ??
                props.compiled;

            const renderChildNodes = () => {
                const out: VNode[] = [];
                for (const childSchemaPath of dynamicState.value
                    .rootChildPaths) {
                    const child = resolveCompiledChild(
                        childSchemaPath,
                        props.rowIndices,
                        props.ctx,
                    );
                    if (child) {
                        const vnode = renderNode(
                            child,
                            liveCompiled,
                            props.rowIndices,
                            props.ctx,
                        );
                        if (vnode) out.push(vnode);
                    }
                }
                return out;
            };

            const rendererController = resolved.usesScopeController
                ? (scopeController.value as ScopeController)
                : (controller.value as DynamicGroupController);

            let content: VNode;
            if (resolved.component) {
                content = h(
                    resolved.component,
                    {
                        controller: rendererController,
                        node: props.compiled.node,
                        compiled: props.compiled,
                    },
                    { default: renderChildNodes },
                );
            } else if (props.ctx.fallback) {
                content = h(
                    props.ctx.fallback,
                    {
                        controller: controller.value as DynamicGroupController,
                        node: props.compiled.node,
                        compiled: props.compiled,
                        dev: props.ctx.dev,
                    },
                    { default: renderChildNodes },
                );
            } else {
                content = h(Fragment, null, renderChildNodes());
            }

            return h(
                ScopeProvider,
                { controller: scopeController.value },
                { default: () => content },
            );
        };
    },
});

const ContentNodeView = defineComponent({
    name: "FormGraphContentNodeView",
    props: {
        compiled: {
            type: Object as PropType<CompiledNode<Content>>,
            required: true,
        },
        parent: {
            type: Object as PropType<CompiledNode | undefined>,
            default: undefined,
        },
        rowIndices: {
            type: Array as PropType<readonly number[]>,
            required: true,
        },
        ctx: {
            type: Object as PropType<WalkContext>,
            required: true,
        },
    },
    setup(props) {
        const { state, controller } = useContent(() => {
            const scopePath =
                props.rowIndices.length > 0 &&
                props.compiled.dataScope.includes("[*]")
                    ? resolveDataPath(
                          props.compiled.dataScope,
                          props.rowIndices,
                      )
                    : undefined;
            return props.ctx.engine.content(
                props.compiled.schemaPath,
                scopePath,
            );
        });

        return () => {
            const resolved = props.ctx.renderers.resolve(props.compiled, {
                platform: props.ctx.platform,
                parent: props.parent,
            });

            if (!state.value.visible && !resolved.renderHidden) {
                return null;
            }

            if (resolved.component) {
                return h(resolved.component, {
                    controller: controller.value as ContentController,
                    node: props.compiled.node,
                    compiled: props.compiled,
                });
            }

            if (props.ctx.fallback) {
                return h(props.ctx.fallback, {
                    controller: controller.value as ContentController,
                    node: props.compiled.node,
                    compiled: props.compiled,
                    dev: props.ctx.dev,
                });
            }

            return null;
        };
    },
});

function renderNode(
    compiled: CompiledNode,
    parent: CompiledNode | undefined,
    rowIndices: readonly number[],
    ctx: WalkContext,
): VNode | null {
    switch (compiled.kind) {
        case "field": {
            const dataPath = resolveDataPath(compiled.schemaPath, rowIndices);
            return h(FieldNodeView, {
                key: compiled.id,
                compiled: compiled as CompiledNode<Field>,
                parent,
                dataPath,
                ctx,
            });
        }
        case "group":
            return h(GroupNodeView, {
                key: compiled.id,
                compiled: compiled as CompiledNode<Group>,
                parent,
                rowIndices,
                ctx,
            });
        case "array":
            return h(ArrayNodeView, {
                key: compiled.id,
                compiled: compiled as CompiledNode<ArrayNode>,
                parent,
                rowIndices,
                ctx,
            });
        case "dynamic-group":
            return h(DynamicGroupNodeView, {
                key: compiled.id,
                compiled: compiled as CompiledNode<DynamicGroup>,
                parent,
                rowIndices,
                ctx,
            });
        case "content":
            return h(ContentNodeView, {
                key: compiled.id,
                compiled: compiled as CompiledNode<Content>,
                parent,
                rowIndices,
                ctx,
            });
        default:
            return null;
    }
}

function resolveCompiledChild(
    childSchemaPath: SchemaPath,
    rowIndices: readonly number[],
    ctx: WalkContext,
): CompiledNode | undefined {
    const dp = resolveDataPath(childSchemaPath, rowIndices);
    return (
        ctx.engine.resolveNode(dp) ??
        ctx.engine.schema.nodes.get(childSchemaPath)
    );
}

function renderChildren(
    parent: CompiledNode,
    rowIndices: readonly number[],
    ctx: WalkContext,
): VNode[] {
    const out: VNode[] = [];
    for (const childPath of parent.children) {
        const child = resolveCompiledChild(childPath, rowIndices, ctx);
        if (child) {
            const vnode = renderNode(child, parent, rowIndices, ctx);
            if (vnode) out.push(vnode);
        }
    }
    return out;
}

/**
 * Walks the compiled schema from `<FormProvider>` and renders each node via
 * the ranked renderer registry (`docs/design/11-rendering-and-adapters.md` §4).
 */
export const FormRenderer = defineComponent({
    name: "FormRenderer",
    props: {
        renderers: {
            type: Object as PropType<RendererRegistry>,
            default: () => EMPTY_RENDERERS,
        },
        fallback: {
            type: [Object, Function] as PropType<
                AnyRendererComponent | undefined
            >,
            default: undefined,
        },
        platform: {
            type: String,
            default: "generic",
        },
        dev: {
            type: Boolean as PropType<boolean | undefined>,
            default: undefined,
        },
        onWarning: {
            type: Function as PropType<
                ((code: string, path: string) => void) | undefined
            >,
            default: undefined,
        },
    },
    setup(props) {
        const engineRef = useFormEngineRef();
        const warnedFieldTypes = new Set<string>();
        let prevEngine = engineRef.value;
        let prevRenderers = props.renderers;

        return () => {
            const engine = engineRef.value;
            const currentRenderers = props.renderers ?? EMPTY_RENDERERS;
            if (prevEngine !== engine || prevRenderers !== currentRenderers) {
                warnedFieldTypes.clear();
                prevEngine = engine;
                prevRenderers = currentRenderers;
            }

            const ctx: WalkContext = {
                engine,
                renderers: currentRenderers,
                fallback: props.fallback,
                platform: props.platform ?? "generic",
                dev: props.dev,
                warnedFieldTypes,
                onWarning: props.onWarning,
            };

            const nodes: VNode[] = [];
            for (const rootPath of engine.schema.rootChildren) {
                const compiled = engine.schema.nodes.get(rootPath);
                if (compiled) {
                    const vnode = renderNode(compiled, undefined, [], ctx);
                    if (vnode) nodes.push(vnode);
                }
            }
            return h(Fragment, null, nodes);
        };
    },
});
