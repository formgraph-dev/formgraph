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
    useArray,
    useContent,
    useDynamicGroup,
    useField,
    useScopeController,
} from "./hooks.js";
import type { RendererRegistry } from "./registry.js";
import { BuiltInFallback } from "./renderers/fallbacks.js";
import { referenceRenderers } from "./renderers/reference.js";

export interface FormRendererProps {
    /** Ranked renderer registry; defaults to unstyled `referenceRenderers`. */
    readonly renderers?: RendererRegistry | undefined;
    /** Platform label passed to renderer testers (default: `"web"`). */
    readonly platform?: string | undefined;
    /** Optional dev-mode override for the built-in field fallback. */
    readonly dev?: boolean | undefined;
    /** Optional callback invoked when a field falls back to a fallback renderer (`W_NO_RENDERER`). */
    readonly onWarning?: ((code: string, path: string) => void) | undefined;
}

function resolveDataPath(
    schemaPath: SchemaPath,
    rowIndices: readonly number[],
): DataPath {
    let idx = 0;
    return schemaPath.replace(/\[\*?\]/g, () => {
        const i = rowIndices[idx++];
        return `[${i ?? 0}]`;
    }) as DataPath;
}

interface WalkContext {
    readonly engine: FormEngine;
    readonly renderers: RendererRegistry;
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
    const { state: visible } = useField(controller, "visible");

    const fieldType = compiled.fieldType ?? compiled.node.fieldType;
    // Emit W_NO_RENDERER synchronously on first fallback render (also works in SSR)
    // and deduplicate per fieldType per FormRenderer mount.
    if (resolved.isFallback && !ctx.warnedFieldTypes.has(fieldType)) {
        ctx.warnedFieldTypes.add(fieldType);
        ctx.onWarning?.("W_NO_RENDERER", dataPath);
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

    return (
        <BuiltInFallback
            controller={controller}
            node={compiled.node}
            compiled={compiled}
            dev={ctx.dev}
        />
    );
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
    const { state } = useScopeController(controller);
    const resolved = ctx.renderers.resolve(compiled, {
        platform: ctx.platform,
        parent,
    });

    if (!state.visible && !resolved.renderHidden) {
        return null;
    }

    const children = renderChildren(compiled, rowIndices, ctx);
    const content = resolved.component ? (
        <resolved.component
            controller={controller}
            node={compiled.node}
            compiled={compiled}
        >
            {children}
        </resolved.component>
    ) : (
        <BuiltInFallback
            controller={controller}
            node={compiled.node}
            compiled={compiled}
            dev={ctx.dev}
        >
            {children}
        </BuiltInFallback>
    );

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
    const { state } = useArray(controller);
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

    if (resolved.component) {
        const Comp = resolved.component;
        return (
            <Comp
                controller={controller}
                node={compiled.node}
                compiled={compiled}
                renderRow={renderRow}
            >
                {state.rows.map((row) => (
                    <Fragment key={row.key}>{renderRow(row.index)}</Fragment>
                ))}
            </Comp>
        );
    }

    return (
        <BuiltInFallback
            controller={controller}
            node={compiled.node}
            compiled={compiled}
            renderRow={renderRow}
            dev={ctx.dev}
        >
            {state.rows.map((row) => (
                <Fragment key={row.key}>{renderRow(row.index)}</Fragment>
            ))}
        </BuiltInFallback>
    );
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
    const { state: dynamicState } = useDynamicGroup(controller);
    const { state: scopeState } = useScopeController(scopeController);
    const resolved = ctx.renderers.resolve(compiled, {
        platform: ctx.platform,
        parent,
    });

    if (!scopeState.visible && !resolved.renderHidden) {
        return null;
    }

    // Re-read the live compiled node from engine.schema and render this
    // instance's exact grafted root children (including content, group,
    // field, array, and nested dynamic-group nodes) so heterogeneous array
    // rows never leak children across rows.
    const liveCompiled =
        ctx.engine.schema.nodes.get(compiled.schemaPath) ?? compiled;
    const children: ReactNode[] = [];
    for (const childSchemaPath of dynamicState.rootChildPaths) {
        const child = ctx.engine.schema.nodes.get(childSchemaPath);
        if (child) {
            children.push(renderNode(child, liveCompiled, rowIndices, ctx));
        }
    }

    const content = resolved.component ? (
        <resolved.component
            controller={controller}
            node={compiled.node}
            compiled={compiled}
        >
            {children}
        </resolved.component>
    ) : (
        <BuiltInFallback
            controller={controller}
            node={compiled.node}
            compiled={compiled}
            dev={ctx.dev}
        >
            {children}
        </BuiltInFallback>
    );

    return (
        <ScopeProvider controller={scopeController}>{content}</ScopeProvider>
    );
}

function ContentNodeView({
    compiled,
    parent,
    ctx,
}: {
    readonly compiled: CompiledNode<Content>;
    readonly parent: CompiledNode | undefined;
    readonly ctx: WalkContext;
}) {
    const controller: ContentController = ctx.engine.content(
        compiled.schemaPath,
    );
    const { state } = useContent(controller);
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

    return (
        <BuiltInFallback
            controller={controller}
            node={compiled.node}
            compiled={compiled}
            dev={ctx.dev}
        />
    );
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
                    ctx={ctx}
                />
            );
        default:
            return null;
    }
}

function renderChildren(
    parent: CompiledNode,
    rowIndices: readonly number[],
    ctx: WalkContext,
): ReactNode[] {
    const out: ReactNode[] = [];
    for (const childPath of parent.children) {
        const child = ctx.engine.schema.nodes.get(childPath);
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
    renderers = referenceRenderers,
    platform = "web",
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
