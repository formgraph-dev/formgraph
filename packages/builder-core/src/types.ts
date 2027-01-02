import type {
    CompiledSchema,
    ContainerColumns,
    Diagnostic,
    FormSchema,
    LayoutAlignment,
    LayoutBreakpoint,
    Node,
    SpanValue,
} from "@formgraph/schema";

export type NodePath = readonly string[];

export type FieldNode = Extract<Node, { readonly kind: "field" }>;
export type GroupNode = Extract<Node, { readonly kind: "group" }>;
export type ArrayNode = Extract<Node, { readonly kind: "array" }>;
export type ContentNode = Extract<Node, { readonly kind: "content" }>;

export type BuilderFieldType =
    | "text"
    | "number"
    | "boolean"
    | "date-time"
    | "choice"
    | "multi-choice"
    | "asset"
    | "multi-asset";

export type BuilderAddKind =
    | BuilderFieldType
    | "group"
    | "step"
    | "array"
    | "content";

export interface BuilderOption {
    readonly value: string;
    readonly label: string;
}

export interface BuilderLayoutDraft {
    readonly spanAll?: SpanValue | undefined;
    readonly spanXs?: SpanValue | undefined;
    readonly spanSm?: SpanValue | undefined;
    readonly spanMd?: SpanValue | undefined;
    readonly spanLg?: SpanValue | undefined;
    readonly spanXl?: SpanValue | undefined;
    readonly startAll?: number | undefined;
    readonly startXs?: number | undefined;
    readonly startSm?: number | undefined;
    readonly startMd?: number | undefined;
    readonly startLg?: number | undefined;
    readonly startXl?: number | undefined;
    readonly newRow?: boolean | undefined;
    readonly justify?: LayoutAlignment | undefined;
    readonly align?: LayoutAlignment | undefined;
    readonly order?: number | undefined;
}

export interface BuilderFieldDraft {
    readonly id: string;
    readonly fieldType: BuilderFieldType;
    readonly label: string;
    readonly description: string;
    readonly placeholder: string;
    readonly required: boolean;
    readonly readOnly?: boolean;
    readonly disabled?: boolean;
    readonly variant: string;
    readonly options: readonly BuilderOption[];
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly min?: number | undefined;
    readonly max?: number | undefined;
    readonly step?: number | undefined;
    readonly precision?: number | undefined;
    readonly minLength?: number | undefined;
    readonly maxLength?: number | undefined;
    readonly granularity?: "date" | "time" | "date-time" | undefined;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderGroupDraft {
    readonly id: string;
    readonly label: string;
    readonly step: boolean;
    readonly dataScope: boolean;
    readonly tracks?: number | undefined;
    readonly columns?: ContainerColumns | undefined;
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderContentDraft {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly tone: "neutral" | "info" | "warning" | "error" | "success";
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export interface BuilderArrayDraft {
    readonly id: string;
    readonly label: string;
    readonly minItems?: number | undefined;
    readonly maxItems?: number | undefined;
    readonly itemIsGroup: boolean;
    readonly itemTracks?: number | undefined;
    readonly itemColumns?: ContainerColumns | undefined;
    readonly visibleWhenPath: string;
    readonly visibleWhenValue: string;
    readonly layout?: BuilderLayoutDraft | undefined;
}

export type BuilderNodeDraft =
    | { readonly kind: "field"; readonly draft: BuilderFieldDraft }
    | { readonly kind: "group"; readonly draft: BuilderGroupDraft }
    | { readonly kind: "array"; readonly draft: BuilderArrayDraft }
    | { readonly kind: "content"; readonly draft: BuilderContentDraft };

export interface BuilderSchemaState {
    readonly formId: string;
    readonly title: string;
    readonly tracks?: number | undefined;
    readonly columns?: ContainerColumns | undefined;
    readonly nodes: readonly Node[];
}

export interface FoundNodeInfo {
    readonly node: Node;
    readonly siblings: readonly Node[];
    readonly parentPath: NodePath;
    readonly index: number;
}

export type CanvasDropPayload =
    | {
          readonly kind: "node";
          readonly parentPath: NodePath;
          readonly nodeId: string;
      }
    | {
          readonly kind: "palette";
          readonly addKind: string;
      };

export type NodeDropEdge = "before" | "after" | "swap";

export interface ContainerDropOptions {
    readonly newRow?: boolean;
    readonly afterNodeId?: string;
    readonly span?: number;
    readonly maxSpan?: number;
    readonly breakpoint?: LayoutBreakpoint;
}

export interface RowTrailingSpace {
    readonly row: number;
    readonly cssRow: number;
    readonly startCol: number;
    readonly remainingTracks: number;
    readonly defaultSpan: number;
    readonly gridColumns: number;
    readonly afterNodeId: string;
    readonly isLastRow: boolean;
    readonly maxOrder: number;
}

export interface ContainerDropGeometry {
    readonly gridColumns: number;
    readonly defaultSpan: number;
    readonly maxOrder: number;
    readonly lastNodeId: string | null;
    readonly lastRowItemCount: number;
    readonly itemSpans: ReadonlyMap<string, number>;
    readonly trailingSpaces: readonly RowTrailingSpace[];
}

export interface DesignSchemaResult {
    readonly schema: FormSchema;
    readonly conditionalPaths: ReadonlySet<string>;
}

export interface SchemaValidationResult {
    readonly ok: boolean;
    readonly schema?: FormSchema;
    readonly compiled?: CompiledSchema;
    readonly diagnostics: readonly Diagnostic[];
    readonly parseError?: string;
}

export type NoticeSeverity = "error" | "warning" | "info";

export interface SchemaNotice {
    readonly id: string;
    readonly severity: NoticeSeverity;
    readonly code: string;
    readonly message: string;
    readonly hint?: string;
    readonly pointer?: string;
    readonly schemaPath?: string;
    readonly nodePath: NodePath | null;
    readonly nodePathKey: string | null;
}

export interface NodeNoticeSummary {
    readonly count: number;
    readonly highestSeverity: NoticeSeverity;
}

export interface InsertNodeOptions {
    readonly index?: number | null;
}

export type BuilderFailureReason =
    | "node-not-found"
    | "invalid-target"
    | "invalid-id"
    | "duplicate-id"
    | "unknown-template"
    | "blocked-by-guard"
    | "no-op"
    | (string & {});

export type LayoutDraftScope = "all" | LayoutBreakpoint;

export interface NodeMoveCapabilities {
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
}

export interface OutlineTreeNode {
    readonly value: string;
    readonly label: string;
    readonly node: Node;
    readonly path: NodePath;
    readonly parentPath: NodePath;
    readonly siblings: readonly Node[];
    readonly siblingIndex: number;
    readonly children?: readonly OutlineTreeNode[];
}

export interface OutlineTreeResult {
    readonly items: readonly OutlineTreeNode[];
    readonly pathByValue: ReadonlyMap<string, NodePath>;
}

export type BuilderCommandResult<TMeta = void> =
    | ([TMeta] extends [void]
          ? { readonly ok: true; readonly activePath: NodePath | null }
          : {
                readonly ok: true;
                readonly activePath: NodePath | null;
                readonly meta: TMeta;
            })
    | {
          readonly ok: false;
          readonly reason: BuilderFailureReason;
          readonly message?: string;
      };
