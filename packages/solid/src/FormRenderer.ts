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
    For,
    Show,
    createComponent,
    createMemo,
    dynamicComponent,
    type Accessor,
    type Element as SolidElement,
} from "solid-js";

import { ScopeProvider, useFormEngineAccessor } from "./context.js";
import {
    useFormArray,
    useFormContent,
    useFormDynamicGroup,
    useFormField,
    useFormScopeController,
} from "./primitives.js";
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
     * children directly and leaf nodes render `null`.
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

// ─── Node View Components ────────────────────────────────────────────────────

type KeyedShowProps<T> = {
    readonly when: T | undefined | null | false;
    readonly fallback?: SolidElement;
    readonly children: (item: NonNullable<T>) => SolidElement;
};

function createKeyedShow<T>(props: KeyedShowProps<T>): SolidElement {
    return createComponent(
        Show as (
            p: KeyedShowProps<T> & { readonly keyed: true },
        ) => SolidElement,
        {
            keyed: true,
            get when() {
                return props.when;
            },
            get fallback() {
                return props.fallback;
            },
            children: props.children,
        },
    );
}

const PassThroughContainer = (props: {
    readonly children?: SolidElement;
}): SolidElement => props.children;

function FieldNodeView(props: {
    readonly compiled: CompiledNode<Field>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: Accessor<readonly number[]>;
    readonly ctx: Accessor<WalkContext>;
}): SolidElement {
    const dataPath = createMemo(() =>
        resolveDataPath(props.compiled.schemaPath, props.rowIndices()),
    );
    const { state: visible, controller } = useFormField(
        () => props.ctx().engine.field(dataPath()),
        "visible",
    );

    const resolved = createMemo(() => {
        const ctx = props.ctx();
        const res = ctx.renderers.resolve(props.compiled, {
            platform: ctx.platform,
            parent: props.parent,
        });
        if (res.isFallback) {
            emitMissingRendererWarning(
                props.compiled,
                dataPath(),
                ctx.warnedFieldTypes,
                ctx.onWarning,
            );
        }
        return res;
    });

    const Renderer = dynamicComponent(() =>
        visible() || resolved().renderHidden
            ? (resolved().component ?? props.ctx().fallback)
            : undefined,
    );

    return createComponent(Renderer, {
        get controller() {
            return controller() as FieldController;
        },
        get node() {
            return props.compiled.node;
        },
        get compiled() {
            return props.compiled;
        },
        get dev() {
            return props.ctx().dev;
        },
    });
}

function GroupNodeView(props: {
    readonly compiled: CompiledNode<Group>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: Accessor<readonly number[]>;
    readonly ctx: Accessor<WalkContext>;
}): SolidElement {
    const { state, controller } = useFormScopeController(() =>
        props
            .ctx()
            .engine.scope(
                resolveDataPath(props.compiled.schemaPath, props.rowIndices()),
            ),
    );

    const resolved = createMemo(() => {
        const ctx = props.ctx();
        return ctx.renderers.resolve(props.compiled, {
            platform: ctx.platform,
            parent: props.parent,
        });
    });

    const Renderer = dynamicComponent<AnyRendererComponent>(
        () =>
            resolved().component ??
            props.ctx().fallback ??
            (PassThroughContainer as AnyRendererComponent),
    );

    return createComponent(Show, {
        get when() {
            return state().visible || resolved().renderHidden;
        },
        children: (_shown) => {
            const parentAccessor = () => props.compiled;
            const renderBody = (): SolidElement =>
                createComponent(Renderer, {
                    get controller() {
                        return controller() as ScopeController;
                    },
                    get node() {
                        return props.compiled.node;
                    },
                    get compiled() {
                        return props.compiled;
                    },
                    get dev() {
                        return props.ctx().dev;
                    },
                    get children() {
                        return renderChildren(
                            parentAccessor,
                            props.rowIndices,
                            props.ctx,
                        );
                    },
                });

            return createComponent(Show, {
                get when() {
                    return props.compiled.isDataNode;
                },
                get fallback() {
                    return renderBody();
                },
                // Parameter is required so Solid's <Show> sees fn.length > 0
                // and invokes this as a render callback instead of inserting
                // the function itself into a JSX hole (which breaks SSR hydration).
                children: (_scoped) =>
                    createComponent(ScopeProvider, {
                        get scope() {
                            return controller();
                        },
                        get children() {
                            return renderBody();
                        },
                    }),
            });
        },
    });
}

function ArrayNodeView(props: {
    readonly compiled: CompiledNode<ArrayNode>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: Accessor<readonly number[]>;
    readonly ctx: Accessor<WalkContext>;
}): SolidElement {
    const { state, controller } = useFormArray(() =>
        props
            .ctx()
            .engine.array(
                resolveDataPath(props.compiled.schemaPath, props.rowIndices()),
            ),
    );

    const resolved = createMemo(() => {
        const ctx = props.ctx();
        return ctx.renderers.resolve(props.compiled, {
            platform: ctx.platform,
            parent: props.parent,
        });
    });

    const Renderer = dynamicComponent<AnyRendererComponent>(
        () =>
            resolved().component ??
            props.ctx().fallback ??
            (PassThroughContainer as AnyRendererComponent),
    );

    const renderRowReactive = (
        indexAccessor: Accessor<number>,
    ): SolidElement => {
        const nextIndices = createMemo(() => [
            ...props.rowIndices(),
            indexAccessor(),
        ]);
        const parentAccessor = () => props.compiled;
        return createComponent(ScopeProvider, {
            get scope() {
                return controller().row(indexAccessor());
            },
            get children() {
                return renderChildren(parentAccessor, nextIndices, props.ctx);
            },
        });
    };

    const renderRow = (index: number | Accessor<number>): SolidElement =>
        renderRowReactive(typeof index === "function" ? index : () => index);

    const renderRows = (): SolidElement =>
        createComponent(For, {
            get each() {
                return state().rows;
            },
            keyed: (row: { readonly key: string }) => row.key,
            children: (_rowAccessor, indexAccessor) =>
                renderRowReactive(indexAccessor),
        });

    return createComponent(Show, {
        get when() {
            return state().visible || resolved().renderHidden;
        },
        children: (_shown) =>
            createComponent(Renderer, {
                get controller() {
                    return controller() as ArrayController;
                },
                get node() {
                    return props.compiled.node;
                },
                get compiled() {
                    return props.compiled;
                },
                renderRow,
                get dev() {
                    return props.ctx().dev;
                },
                get children() {
                    return renderRows();
                },
            }),
    });
}

function DynamicGroupNodeView(props: {
    readonly compiled: CompiledNode<DynamicGroup>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: Accessor<readonly number[]>;
    readonly ctx: Accessor<WalkContext>;
}): SolidElement {
    const dataPath = createMemo(() =>
        resolveDataPath(props.compiled.schemaPath, props.rowIndices()),
    );
    const { state: dynamicState, controller } = useFormDynamicGroup(() =>
        props.ctx().engine.dynamicGroup(dataPath()),
    );
    const { state: scopeState, controller: scopeController } =
        useFormScopeController(() => props.ctx().engine.scope(dataPath()));

    const resolved = createMemo(() => {
        const ctx = props.ctx();
        return ctx.renderers.resolve(props.compiled, {
            platform: ctx.platform,
            parent: props.parent,
        });
    });

    const Renderer = dynamicComponent<AnyRendererComponent>(
        () =>
            resolved().component ??
            props.ctx().fallback ??
            (PassThroughContainer as AnyRendererComponent),
    );

    return createComponent(Show, {
        get when() {
            return scopeState().visible || resolved().renderHidden;
        },
        children: (_shown) => {
            const liveCompiled = () => {
                const engine = props.ctx().engine;
                return (
                    engine.resolveNode(dataPath()) ??
                    engine.schema.nodes.get(props.compiled.schemaPath) ??
                    props.compiled
                );
            };

            const renderDynChildren = (): SolidElement =>
                createComponent(For, {
                    get each() {
                        return dynamicState().rootChildPaths;
                    },
                    keyed: (p: SchemaPath) => p,
                    children: (childSchemaPath) =>
                        createComponent(ChildNodeSlot, {
                            schemaPath: childSchemaPath,
                            parent: liveCompiled,
                            rowIndices: props.rowIndices,
                            ctx: props.ctx,
                            version: dynamicState,
                        }),
                });

            const body = (): SolidElement =>
                createComponent(Renderer, {
                    get controller() {
                        return resolved().usesScopeController
                            ? (scopeController() as ScopeController)
                            : (controller() as DynamicGroupController);
                    },
                    get node() {
                        return props.compiled.node;
                    },
                    get compiled() {
                        return props.compiled;
                    },
                    get dev() {
                        return props.ctx().dev;
                    },
                    get children() {
                        return renderDynChildren();
                    },
                });

            return createComponent(ScopeProvider, {
                get scope() {
                    return scopeController();
                },
                get children() {
                    return body();
                },
            });
        },
    });
}

function ContentNodeView(props: {
    readonly compiled: CompiledNode<Content>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: Accessor<readonly number[]>;
    readonly ctx: Accessor<WalkContext>;
}): SolidElement {
    const scopePath = createMemo<DataPath | undefined>(() => {
        const indices = props.rowIndices();
        if (indices.length > 0 && props.compiled.dataScope.includes("[*]")) {
            return resolveDataPath(props.compiled.dataScope, indices);
        }
        return undefined;
    });

    const { state: visible, controller } = useFormContent(
        () =>
            props.ctx().engine.content(props.compiled.schemaPath, scopePath()),
        (s) => s.visible,
    );

    const resolved = createMemo(() => {
        const ctx = props.ctx();
        return ctx.renderers.resolve(props.compiled, {
            platform: ctx.platform,
            parent: props.parent,
        });
    });

    const Renderer = dynamicComponent(() =>
        visible() || resolved().renderHidden
            ? (resolved().component ?? props.ctx().fallback)
            : undefined,
    );

    return createComponent(Renderer, {
        get controller() {
            return controller() as ContentController;
        },
        get node() {
            return props.compiled.node;
        },
        get compiled() {
            return props.compiled;
        },
        get dev() {
            return props.ctx().dev;
        },
    });
}

// ─── Recursive Schema Walker ─────────────────────────────────────────────────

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

function renderNode(
    kind: CompiledNode["kind"],
    compiled: Accessor<CompiledNode>,
    parent: Accessor<CompiledNode | undefined>,
    rowIndices: Accessor<readonly number[]>,
    ctx: Accessor<WalkContext>,
): SolidElement {
    const nodeProps = {
        get compiled() {
            return compiled() as never;
        },
        get parent() {
            return parent();
        },
        rowIndices,
        ctx,
    };
    switch (kind) {
        case "field":
            return createComponent(FieldNodeView, nodeProps);
        case "group":
            return createComponent(GroupNodeView, nodeProps);
        case "array":
            return createComponent(ArrayNodeView, nodeProps);
        case "dynamic-group":
            return createComponent(DynamicGroupNodeView, nodeProps);
        case "content":
            return createComponent(ContentNodeView, nodeProps);
    }
}

function ChildNodeSlot(props: {
    readonly schemaPath: Accessor<SchemaPath>;
    readonly parent: Accessor<CompiledNode | undefined>;
    readonly rowIndices: Accessor<readonly number[]>;
    readonly ctx: Accessor<WalkContext>;
    readonly version?: Accessor<unknown>;
}): SolidElement {
    let lastResolved: CompiledNode | undefined;
    const child = createMemo(() => {
        props.version?.();
        const next = resolveCompiledChild(
            props.schemaPath(),
            props.rowIndices(),
            props.ctx(),
        );
        if (next) lastResolved = next;
        return next;
    });
    const childKind = createMemo(() => child()?.kind);
    const compiledAccessor: Accessor<CompiledNode> = () =>
        child() ?? lastResolved!;

    return createKeyedShow({
        get when() {
            return childKind();
        },
        children: (kind) =>
            renderNode(
                kind,
                compiledAccessor,
                props.parent,
                props.rowIndices,
                props.ctx,
            ),
    });
}

function renderChildren(
    parent: Accessor<CompiledNode>,
    rowIndices: Accessor<readonly number[]>,
    ctx: Accessor<WalkContext>,
): SolidElement {
    return createComponent(For, {
        get each() {
            return parent().children;
        },
        keyed: (p: SchemaPath) => p,
        children: (childPath) =>
            createComponent(ChildNodeSlot, {
                schemaPath: childPath,
                parent,
                rowIndices,
                ctx,
            }),
    });
}

// ─── Public FormRenderer ─────────────────────────────────────────────────────

const ROOT_INDICES: Accessor<readonly number[]> = () => [];
const NO_PARENT: Accessor<CompiledNode | undefined> = () => undefined;

/**
 * Headless, platform-agnostic SolidJS `FormRenderer`
 * (`docs/design/11-rendering-and-adapters.md` §4 & §12).
 */
export function FormRenderer(props: FormRendererProps): SolidElement {
    const engineAccessor = useFormEngineAccessor();
    const warnedFieldTypes = new Set<string>();

    const walkCtx = createMemo<WalkContext>(() => ({
        engine: engineAccessor(),
        renderers: props.renderers ?? EMPTY_RENDERERS,
        fallback: props.fallback,
        platform: props.platform ?? "web",
        dev: props.dev,
        warnedFieldTypes,
        onWarning: props.onWarning,
    }));

    return createComponent(For, {
        get each() {
            return walkCtx().engine.schema.rootChildren;
        },
        keyed: (p: SchemaPath) => p,
        children: (rootPath) =>
            createComponent(ChildNodeSlot, {
                schemaPath: rootPath,
                parent: NO_PARENT,
                rowIndices: ROOT_INDICES,
                ctx: walkCtx,
            }),
    });
}
