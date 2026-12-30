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
import { Fragment, useRef, type ReactNode } from "react";

import { ScopeProvider, useFormEngine } from "./context.js";
import {
    useFormArray,
    useFormContent,
    useFormDynamicGroup,
    useFormField,
    useFormScopeController,
} from "./hooks.js";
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

function FieldNodeView({
    compiled,
    parent,
    dataPath,
    ctx,
}: {
    readonly compiled: CompiledNode<Field>;
    readonly parent: CompiledNode | undefined;
    readonly dataPath: DataPath;
    readonly ctx: WalkContext;
}) {
    const controller: FieldController = ctx.engine.field(dataPath);
    const resolved = ctx.renderers.resolve(compiled, {
        platform: ctx.platform,
        parent,
    });
    const { state: visible } = useFormField(controller, "visible");

    // Emit W_NO_RENDERER synchronously on first fallback render (also works in SSR)
    // and deduplicate per fieldType per FormRenderer mount.
    if (resolved.isFallback) {
        emitMissingRendererWarning(
            compiled,
            dataPath,
            ctx.warnedFieldTypes,
            ctx.onWarning,
        );
    }

    if (!visible && !resolved.renderHidden) {
        return null;
    }

    if (resolved.component) {
        const Comp = resolved.component;
        return (
            <Comp
                controller={controller}
                node={compiled.node}
                compiled={compiled}
            />
        );
    }

    if (ctx.fallback) {
        const Fallback = ctx.fallback;
        return (
            <Fallback
                controller={controller}
                node={compiled.node}
                compiled={compiled}
                dev={ctx.dev}
            />
        );
    }

    return null;
}

function GroupNodeView({
    compiled,
    parent,
    rowIndices,
    ctx,
}: {
    readonly compiled: CompiledNode<Group>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}) {
    const dataPath = resolveDataPath(compiled.schemaPath, rowIndices);
    const controller: ScopeController = ctx.engine.scope(dataPath);
    const { state } = useFormScopeController(controller);
    const resolved = ctx.renderers.resolve(compiled, {
        platform: ctx.platform,
        parent,
    });

    if (!state.visible && !resolved.renderHidden) {
        return null;
    }

    const children = renderChildren(compiled, rowIndices, ctx);
    let content: ReactNode;
    if (resolved.component) {
        const Comp = resolved.component;
        content = (
            <Comp
                controller={controller}
                node={compiled.node}
                compiled={compiled}
            >
                {children}
            </Comp>
        );
    } else if (ctx.fallback) {
        const Fallback = ctx.fallback;
        content = (
            <Fallback
                controller={controller}
                node={compiled.node}
                compiled={compiled}
                dev={ctx.dev}
            >
                {children}
            </Fallback>
        );
    } else {
        content = <Fragment>{children}</Fragment>;
    }

    if (compiled.isDataNode) {
        return <ScopeProvider controller={controller}>{content}</ScopeProvider>;
    }
    return content;
}

function ArrayNodeView({
    compiled,
    parent,
    rowIndices,
    ctx,
}: {
    readonly compiled: CompiledNode<ArrayNode>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}) {
    const dataPath = resolveDataPath(compiled.schemaPath, rowIndices);
    const controller: ArrayController = ctx.engine.array(dataPath);
    const { state } = useFormArray(controller);
    const resolved = ctx.renderers.resolve(compiled, {
        platform: ctx.platform,
        parent,
    });

    if (!state.visible && !resolved.renderHidden) {
        return null;
    }

    const renderRow = (index: number): ReactNode => {
        const rowController = controller.row(index);
        const nextIndices = [...rowIndices, index];
        return (
            <ScopeProvider controller={rowController}>
                {renderChildren(compiled, nextIndices, ctx)}
            </ScopeProvider>
        );
    };

    const rowNodes = state.rows.map((row) => (
        <Fragment key={row.key}>{renderRow(row.index)}</Fragment>
    ));

    if (resolved.component) {
        const Comp = resolved.component;
        return (
            <Comp
                controller={controller}
                node={compiled.node}
                compiled={compiled}
                renderRow={renderRow}
            >
                {rowNodes}
            </Comp>
        );
    }

    if (ctx.fallback) {
        const Fallback = ctx.fallback;
        return (
            <Fallback
                controller={controller}
                node={compiled.node}
                compiled={compiled}
                renderRow={renderRow}
                dev={ctx.dev}
            >
                {rowNodes}
            </Fallback>
        );
    }

    return <Fragment>{rowNodes}</Fragment>;
}

function DynamicGroupNodeView({
    compiled,
    parent,
    rowIndices,
    ctx,
}: {
    readonly compiled: CompiledNode<DynamicGroup>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}) {
    const dataPath = resolveDataPath(compiled.schemaPath, rowIndices);
    const controller: DynamicGroupController =
        ctx.engine.dynamicGroup(dataPath);
    const scopeController = ctx.engine.scope(dataPath);
    const { state: dynamicState } = useFormDynamicGroup(controller);
    const { state: scopeState } = useFormScopeController(scopeController);
    const resolved = ctx.renderers.resolve(compiled, {
        platform: ctx.platform,
        parent,
    });

    if (!scopeState.visible && !resolved.renderHidden) {
        return null;
    }

    // Re-read the live compiled node for this row and render this instance's
    // exact grafted root children (including content, group, field, array, and
    // nested dynamic-group nodes) so heterogeneous array rows resolve their
    // own compiled nodes and never leak children across rows.
    const liveCompiled =
        ctx.engine.resolveNode(dataPath) ??
        ctx.engine.schema.nodes.get(compiled.schemaPath) ??
        compiled;
    const children: ReactNode[] = [];
    for (const childSchemaPath of dynamicState.rootChildPaths) {
        const child = resolveCompiledChild(childSchemaPath, rowIndices, ctx);
        if (child) {
            children.push(renderNode(child, liveCompiled, rowIndices, ctx));
        }
    }

    const rendererController = resolved.usesScopeController
        ? scopeController
        : controller;

    let content: ReactNode;
    if (resolved.component) {
        const Comp = resolved.component;
        content = (
            <Comp
                controller={rendererController}
                node={compiled.node}
                compiled={compiled}
            >
                {children}
            </Comp>
        );
    } else if (ctx.fallback) {
        const Fallback = ctx.fallback;
        content = (
            <Fallback
                controller={controller}
                node={compiled.node}
                compiled={compiled}
                dev={ctx.dev}
            >
                {children}
            </Fallback>
        );
    } else {
        content = <Fragment>{children}</Fragment>;
    }

    return (
        <ScopeProvider controller={scopeController}>{content}</ScopeProvider>
    );
}

function ContentNodeView({
    compiled,
    parent,
    rowIndices,
    ctx,
}: {
    readonly compiled: CompiledNode<Content>;
    readonly parent: CompiledNode | undefined;
    readonly rowIndices: readonly number[];
    readonly ctx: WalkContext;
}) {
    const scopePath =
        rowIndices.length > 0 && compiled.dataScope.includes("[*]")
            ? resolveDataPath(compiled.dataScope, rowIndices)
            : undefined;
    const controller: ContentController = ctx.engine.content(
        compiled.schemaPath,
        scopePath,
    );
    const { state } = useFormContent(controller);
    const resolved = ctx.renderers.resolve(compiled, {
        platform: ctx.platform,
        parent,
    });

    if (!state.visible && !resolved.renderHidden) {
        return null;
    }

    if (resolved.component) {
        const Comp = resolved.component;
        return (
            <Comp
                controller={controller}
                node={compiled.node}
                compiled={compiled}
            />
        );
    }

    if (ctx.fallback) {
        const Fallback = ctx.fallback;
        return (
            <Fallback
                controller={controller}
                node={compiled.node}
                compiled={compiled}
                dev={ctx.dev}
            />
        );
    }

    return null;
}

function renderNode(
    compiled: CompiledNode,
    parent: CompiledNode | undefined,
    rowIndices: readonly number[],
    ctx: WalkContext,
): ReactNode {
    switch (compiled.kind) {
        case "field": {
            const dataPath = resolveDataPath(compiled.schemaPath, rowIndices);
            return (
                <FieldNodeView
                    key={compiled.id}
                    compiled={compiled as CompiledNode<Field>}
                    parent={parent}
                    dataPath={dataPath}
                    ctx={ctx}
                />
            );
        }
        case "group":
            return (
                <GroupNodeView
                    key={compiled.id}
                    compiled={compiled as CompiledNode<Group>}
                    parent={parent}
                    rowIndices={rowIndices}
                    ctx={ctx}
                />
            );
        case "array":
            return (
                <ArrayNodeView
                    key={compiled.id}
                    compiled={compiled as CompiledNode<ArrayNode>}
                    parent={parent}
                    rowIndices={rowIndices}
                    ctx={ctx}
                />
            );
        case "dynamic-group":
            return (
                <DynamicGroupNodeView
                    key={compiled.id}
                    compiled={compiled as CompiledNode<DynamicGroup>}
                    parent={parent}
                    rowIndices={rowIndices}
                    ctx={ctx}
                />
            );
        case "content":
            return (
                <ContentNodeView
                    key={compiled.id}
                    compiled={compiled as CompiledNode<Content>}
                    parent={parent}
                    rowIndices={rowIndices}
                    ctx={ctx}
                />
            );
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
): ReactNode[] {
    const out: ReactNode[] = [];
    for (const childPath of parent.children) {
        const child = resolveCompiledChild(childPath, rowIndices, ctx);
        if (child) {
            out.push(renderNode(child, parent, rowIndices, ctx));
        }
    }
    return out;
}

/**
 * Walks the compiled schema from `<FormProvider>` and renders each node via
 * the ranked renderer registry (`docs/design/11-rendering-and-adapters.md` §4).
 */
export function FormRenderer({
    renderers = EMPTY_RENDERERS,
    fallback,
    platform = "generic",
    dev,
    onWarning,
}: FormRendererProps) {
    const engine = useFormEngine();
    const warnedRef = useRef<Set<string>>(new Set());
    const prevDepsRef = useRef<{
        engine: FormEngine;
        renderers: RendererRegistry;
    }>({ engine, renderers });

    // Reset deduplicated W_NO_RENDERER set synchronously before rendering
    // whenever engine or registry identity changes.
    if (
        prevDepsRef.current.engine !== engine ||
        prevDepsRef.current.renderers !== renderers
    ) {
        warnedRef.current.clear();
        prevDepsRef.current = { engine, renderers };
    }

    const ctx: WalkContext = {
        engine,
        renderers,
        fallback,
        platform,
        dev,
        warnedFieldTypes: warnedRef.current,
        onWarning,
    };

    const nodes: ReactNode[] = [];
    for (const rootPath of engine.schema.rootChildren) {
        const compiled = engine.schema.nodes.get(rootPath);
        if (compiled) {
            nodes.push(renderNode(compiled, undefined, [], ctx));
        }
    }

    return <Fragment>{nodes}</Fragment>;
}
