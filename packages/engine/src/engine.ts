// FormEngine: DAG scheduler, conditions, hidden/disabled policy, sync validation,
// controllers (Field, Content, Scope, Array), and probes (docs/design/04, 06, 07 §4, 11 §2, 18, 22).

import {
    asDataPath,
    asRowKeyPath,
    checkCompiledAllow,
    checkCompiledLimits,
    checkCompiledPluginOptions,
    collectSchemaMessages,
    compileSchema,
    createDiagnostic,
    DEFAULT_LIMITS,
    getLocaleFallbackChain,
    isErrorDiagnostic,
    isValidBcp47Tag,
    joinSchemaPath,
    normalizeBcp47Tag,
    parsePathRef,
    resolveLimits,
    resolvePathRef,
    ROOT_DATA_PATH,
    type AllowList,
    type CompiledExpr,
    type CompiledNode,
    type CompiledSchema,
    type Content,
    type DataPath,
    type Diagnostic,
    type Effect,
    type EvalScope,
    type Evaluator,
    type Expression,
    type Facet,
    type Field,
    type FormSchema,
    type FormSchemaInput,
    type Json,
    type Limits,
    type LoadConfig,
    type LocaleBundle,
    type LocaleTag,
    type PatchOf,
    type PatchPayloadOf,
    type PathRef,
    type PathsOf,
    type PayloadOf,
    type RegexEngine,
    type RowKey,
    type RowKeyPath,
    type SchemaPath,
    type SubmissionConfig,
    type Text,
    type ValidationConfig,
    type ValidationTrigger,
    type ValueAt,
    type ValuesOf,
} from "@formgraph/schema";

import type { BaselineRowKeys } from "./arrays.js";
import {
    DEFAULT_VALIDATION_CACHE_SIZE,
    AsyncValidationManager,
    type ValidationSource,
    type ValidationSourceRegistration,
} from "./async-validation.js";
import {
    DynamicGroupManager,
    hashJson,
    type DynamicGroupController,
    type ExportedSubSchema,
    type SchemaSource,
} from "./dynamic-groups.js";
import {
    resolveEffectTargets,
    type EffectHandler,
    type EffectHandlerApi,
} from "./effects.js";
import {
    dataPathToSchemaPath,
    expandSchemaPath,
    extractArrayIndices,
    RuntimeGraph,
    sharedWildcardPrefixCount,
    type DirtyTarget,
} from "./graph.js";
import { CoreInspectionHost, type CoreProbeEvent } from "./inspection.js";
import {
    INTERNAL_ENGINE,
    type EngineInternals,
    type FieldDebugSnapshot,
    type FormDebugSnapshot,
} from "./internal-bridge.js";
import { deepEqual, parseDataPath } from "./layers.js";
import { buildCompileRegistry } from "./load.js";
import {
    attachNoticeConfirmationMeta,
    NoticeStore,
    reResolveNoticeList,
    SeverityRegistry,
    type AbortSignalLike,
    type ComponentNotice,
    type ComponentValidate,
    type GatePolicy,
    type GateState,
    type Notice,
    type NoticeCounts,
    type NoticeInput,
    type Severity,
} from "./notices.js";
import {
    DEFAULT_PROVIDER_VARIES,
    isOptionDepEmpty,
    normalizeOptionsSource,
    OptionsManager,
    type OptionsProvider,
    type OptionsState,
    type ProviderRegistration,
    type QueryTransformer,
    type ResolvedOption,
    type ResultTransformer,
    type ReverseFillSuppression,
    type SelectedResolver,
    type SelectedResolverRegistration,
} from "./options.js";
import {
    EngineDiagnosticError,
    isCoreOrigin,
    type CustomOrigin,
    type OriginPolicy,
    type WriteOrigin,
} from "./origins.js";
import {
    encodeFieldIds,
    formatTestId,
    resolvePlatform,
    type FieldIds,
    type FocusDriver,
    type Platform,
    type TestIdsOptions,
} from "./platform.js";
import {
    createPluginStore,
    isBuiltInPluginName,
    type ControllerExtensionRegistration,
    type FieldPendingState,
    type FieldTypePluginRegistration,
    type FormEngineWith,
    type PluginContext,
    type PluginFactory,
    type PluginInstance,
    type PluginOptionsOf,
    type RequiredPluginNames,
    type Slice,
    type SubmitHook,
    type SubmitHookEvent,
    type SubmitHookPayload,
    type SubmitHookResult,
} from "./plugins.js";
import { trackRead, type Readable } from "./readable.js";
import { createDefaultRegexEngine, type CompiledRegex } from "./regex.js";
import {
    isRegistry,
    type AnyRegistry,
    type OutboundTransformerFn,
} from "./registry.js";
import {
    applyReverseSerializeAs,
    dataPathToWireSegments,
    emptyValueForType,
    fillMissingEmptyValues,
    mapWirePathToDataPath,
    serializeAssetValue,
    setNestedValue,
    type ApplyExternalOptions,
    type Conflict,
    type EntitySource,
    type ExternalChange,
    type ExternalErrors,
    type InboundTransformer,
    type ReloadOptions,
    type ReloadPolicy,
    type SerializeOptions,
    type SubmitTarget,
    type SubmitTargetResult,
} from "./serialization.js";
import { FormStore, type CommitHooks, type FormStoreOptions } from "./store.js";
import {
    coreTextFormat,
    isTextFormat,
    resolveTextDetailed,
    toTextFormatChecker,
    validateTextMessage,
    type I18nOptions,
    type I18nResolver,
    type LocaleSource,
    type LocaleStatus,
    type TextBundleLookup,
    type TextFormat,
    type TextResolver,
} from "./text.js";
import { cloneJson } from "./utils.js";
import { runSyncValidation, ValidatorRegistry } from "./validation.js";

export type EngineListener = () => void;
export type EngineUnsubscribe = () => void;

export {
    INTERNAL_ENGINE,
    type EngineInternals,
    type FieldDebugSnapshot,
    type FormDebugSnapshot,
};

export interface EngineRegistry {
    readonly evaluators?: ReadonlyMap<string, Evaluator>;
    readonly validators?: ValidatorRegistry;
    readonly severities?: SeverityRegistry;
    readonly regex?: RegexEngine;
    readonly textResolver?: TextResolver;
    readonly optionsProviders?: ReadonlyMap<
        string,
        OptionsProvider | ProviderRegistration
    >;
    readonly queryTransformers?: ReadonlyMap<string, QueryTransformer>;
    readonly resultTransformers?: ReadonlyMap<string, ResultTransformer>;
    readonly selectedResolvers?: ReadonlyMap<
        string,
        SelectedResolver | SelectedResolverRegistration
    >;
    readonly validationSources?: ReadonlyMap<
        string,
        ValidationSource | ValidationSourceRegistration
    >;
    readonly schemaSources?: ReadonlyMap<string, SchemaSource>;
    readonly entitySources?: ReadonlyMap<string, EntitySource>;
    readonly submitTargets?: ReadonlyMap<string, SubmitTarget>;
    readonly inboundTransformers?: ReadonlyMap<string, InboundTransformer>;
    readonly outboundTransformers?: ReadonlyMap<
        string,
        OutboundTransformerFn<any, any>
    >;
    readonly effectHandlers?: ReadonlyMap<string, EffectHandler>;
    readonly fieldTypes?: ReadonlyMap<string, FieldTypePluginRegistration>;
    readonly assetStores?: ReadonlyMap<string, unknown>;
    readonly localeSources?: ReadonlyMap<string, LocaleSource>;
}

export type FormPhase =
    | "loading"
    | "ready"
    | "error"
    | "submitting"
    | "submitted";

type EngineTimerHandle = unknown;

interface EngineAbortControllerLike {
    readonly signal: AbortSignalLike;
    abort(): void;
}

const engineRuntimeGlobals = globalThis as {
    AbortController?: new () => EngineAbortControllerLike;
    setTimeout?: (cb: () => void, delay: number) => EngineTimerHandle;
    clearTimeout?: (id: EngineTimerHandle) => void;
};

export interface SubmitOptions {
    readonly mode?: "full" | "patch";
    readonly confirmed?: readonly string[];
    readonly signal?: AbortSignalLike;
}

export type SubmitResult<Payload = Json> =
    | {
          readonly status: "ok";
          readonly payload: Payload;
          readonly response?: SubmitTargetResult;
      }
    | {
          readonly status: "invalid";
          readonly notices: ReadonlyArray<Notice & { readonly path: DataPath }>;
      }
    | {
          readonly status: "confirm";
          readonly gates: readonly string[];
          readonly notices: ReadonlyArray<Notice & { readonly path: DataPath }>;
      }
    | {
          readonly status: "error";
          readonly error: unknown;
          readonly reconciliationId?: string;
          readonly notices?: ReadonlyArray<
              Notice & { readonly path: DataPath }
          >;
      }
    | {
          readonly status: "aborted";
          readonly reason: "cancelled" | "timeout" | "disposed";
          readonly reconciliationId?: string;
      }
    | {
          readonly status: "skipped";
          readonly reason:
              | "clean"
              | "already-submitting"
              | "validating"
              | "pending";
      };

export interface ReconcileSubmitOptions {
    readonly signal?: AbortSignalLike;
}

export interface SubmitReconciliation {
    readonly status: "confirmed" | "rejected" | "pending";
    readonly entity?: Json;
    readonly errors?: ExternalErrors;
}

export interface ExportStateOptions {
    readonly subSchemas?: "inline" | "ref";
}

export interface EngineState {
    readonly formatVersion: 1;
    readonly schemaId: string;
    readonly schemaVersion: string;
    readonly schemaHash: string;
    readonly revision: number;
    readonly layers: {
        readonly default: Record<string, Json>;
        readonly loaded: Record<string, Json>;
        readonly current: Record<string, Json>;
        readonly acknowledged?: Record<string, Json>;
    };
    readonly meta: {
        readonly touched: readonly DataPath[];
        readonly overridden: readonly DataPath[];
        readonly stash: Record<string, Json>;
        readonly conflict: Record<DataPath, Conflict>;
        readonly rows: Record<DataPath, readonly RowKey[]>;
        readonly baselineRows: Record<DataPath, BaselineRowKeys>;
        readonly loadedBaselineRows?: Record<DataPath, BaselineRowKeys>;
        readonly defaultCells?: Record<string, Json>;
    };
    readonly subSchemas?: Record<string, ExportedSubSchema>;
    readonly plugins?: Record<string, Json>;
    readonly locale?: LocaleTag;
    readonly localeBundles?: Readonly<Record<LocaleTag, LocaleBundle>>;
}

export interface ParentScopeOptions {
    /** Parent FormEngine whose root values and commit lifecycle back this child engine. */
    readonly parent: FormEngine;
    /** Concrete DataPath of the array in `parent` (e.g. `"items"` or `"sections[0].items"`). */
    readonly arrayPath: DataPath | string;
    /** Stable RowKey of the row being edited, or `null` when drafting a new row to append. */
    readonly rowKey: RowKey | null;
}

export interface CreateFormEngineOptions<
    R extends AnyRegistry | EngineRegistry = AnyRegistry | EngineRegistry,
    C = unknown,
    O = unknown,
> {
    readonly schema: FormSchema | FormSchemaInput | CompiledSchema<C>;
    readonly values?: Readonly<Record<string, Json>>;
    readonly context?: Readonly<Record<string, Json>>;
    readonly params?: Readonly<Record<string, Json>>;
    readonly registry?: R;
    readonly plugins?: O;
    readonly i18n?: I18nOptions;
    readonly limits?: Limits;
    readonly allow?: AllowList;
    readonly strict?: boolean;
    readonly onMissingPlugin?: "error" | "warning";
    readonly server?: boolean;
    readonly resume?: EngineState;
    readonly gates?: Readonly<Record<string, GatePolicy>>;
    readonly onSubmitFailed?: (result: SubmitResult) => void;
    readonly platform?: Partial<Platform>;
    readonly focusDriver?: FocusDriver;
    readonly idPrefix?: string;
    readonly testIds?: TestIdsOptions | false;
    readonly storeOptions?: Omit<FormStoreOptions, "limits" | "inspection">;
    readonly parentScope?: ParentScopeOptions;
}

export interface FieldState<V = Json> {
    readonly path: DataPath;
    readonly schemaPath: SchemaPath;
    readonly testId: string;
    readonly value: V;
    readonly visible: boolean;
    readonly disabled: boolean;
    readonly readOnly: boolean;
    readonly required: boolean;
    readonly overridden: boolean;
    readonly dirty: boolean;
    readonly touched: boolean;
    readonly focused: boolean;
    readonly validating: boolean;
    readonly valid: boolean;
    readonly errors: readonly Notice[];
    readonly feedback: readonly Notice[];
    readonly notices: readonly Notice[];
    readonly severity: Severity | null;
    readonly label: string;
    readonly description: string;
    readonly placeholder: string;
    readonly options?: readonly ResolvedOption[];
    readonly conflict: Conflict | null;
}

export interface ContentState {
    readonly id: string;
    readonly schemaPath: SchemaPath;
    readonly kind: "content";
    readonly visible: boolean;
    readonly label: string;
    readonly description: string;
    readonly ui?: Content["ui"];
}

export interface ScopeState {
    readonly path: DataPath;
    readonly schemaPath: SchemaPath;
    readonly testId: string;
    readonly visible: boolean;
    readonly disabled: boolean;
    readonly readOnly: boolean;
    readonly valid: boolean;
    readonly errors: readonly Notice[];
    readonly feedback: readonly Notice[];
    readonly notices: readonly Notice[];
    readonly severity: Severity | null;
}

export interface ArrayRowInfo {
    readonly index: number;
    readonly key: RowKey;
    readonly path: DataPath;
}

export interface ArrayState {
    readonly path: DataPath;
    readonly schemaPath: SchemaPath;
    readonly testId: string;
    readonly rows: readonly ArrayRowInfo[];
    readonly length: number;
    readonly visible: boolean;
    readonly disabled: boolean;
    readonly readOnly: boolean;
    readonly valid: boolean;
    readonly errors: readonly Notice[];
    readonly feedback: readonly Notice[];
    readonly notices: readonly Notice[];
    readonly severity: Severity | null;
}

export interface FormState {
    readonly phase: FormPhase;
    readonly locale: LocaleTag;
    readonly localeStatus: LocaleStatus;
    readonly dirty: boolean;
    readonly valid: boolean;
    readonly validating: boolean;
    readonly submitting: boolean;
    readonly submitted: boolean;
    readonly submitCount: number;
    readonly conflictCount: number;
    readonly lastSubmitError: unknown;
    readonly counts: NoticeCounts;
    readonly severity: Severity | null;
    readonly gates: Readonly<Record<string, GateState>>;
    readonly notices: readonly Notice[];
}

export interface FieldController<V = Json> {
    readonly path: DataPath;
    readonly ids: FieldIds;
    get(): FieldState<V>;
    subscribe(listener: EngineListener): EngineUnsubscribe;
    readonly options?: Readable<OptionsState>;
    set(value: V): void;
    setInputError(
        message: string | null,
        opts?: { readonly code?: string },
    ): void;
    report(reporter: string, notices: readonly ComponentNotice[] | null): void;
    onValidate(reporter: string, fn: ComponentValidate): EngineUnsubscribe;
    setBusy(reporter: string, busy: boolean): void;
    resolveConflict(choice: "local" | "external"): void;
    registerElement(el: unknown): EngineUnsubscribe;
    focus(): Promise<boolean>;
    readonly handlers: {
        readonly onChange: (value: V) => void;
        readonly onBlur: () => void;
        readonly onFocus: () => void;
    };
    readonly plugins?: Readonly<
        Record<string, Readonly<Record<string, unknown>>>
    >;
}

export interface ContentController {
    readonly id: string;
    readonly schemaPath: SchemaPath;
    get(): ContentState;
    subscribe(listener: EngineListener): EngineUnsubscribe;
}

export interface ScopeController {
    readonly path: DataPath;
    get(): ScopeState;
    subscribe(listener: EngineListener): EngineUnsubscribe;
    field(relativePath: string): FieldController;
    array(relativePath: string): ArrayController;
    scope(relativePath: string): ScopeController;
    registerElement(el: unknown): EngineUnsubscribe;
    focus(): Promise<boolean>;
}

export interface ArrayMutationOptions {
    readonly runEffects?: boolean;
}

export interface ArrayController {
    readonly path: DataPath;
    get(): ArrayState;
    subscribe(listener: EngineListener): EngineUnsubscribe;
    keyAt(index: number): RowKey | undefined;
    indexOf(key: RowKey): number;
    set(
        target: number | RowKey,
        value: Json,
        opts?: ArrayMutationOptions,
    ): void;
    append(row?: Json, opts?: ArrayMutationOptions): void;
    insert(index: number, row?: Json, opts?: ArrayMutationOptions): void;
    remove(index: number, opts?: ArrayMutationOptions): void;
    move(from: number, to: number, opts?: ArrayMutationOptions): void;
    swap(a: number, b: number, opts?: ArrayMutationOptions): void;
    row(index: number): ScopeController;
    registerElement(el: unknown): EngineUnsubscribe;
    focus(): Promise<boolean>;
}

export interface ValidateResult {
    readonly valid: boolean;
    readonly counts: NoticeCounts;
    readonly notices: ReadonlyArray<Notice & { readonly path: DataPath }>;
}

export interface SubtreeValidationResult {
    readonly valid: boolean;
    readonly reason?: "invalid" | "pending" | "confirm-required";
    readonly notices: readonly (Notice & { readonly path: DataPath })[];
}

interface NodeFlags {
    visible: boolean;
    disabled: boolean;
    readOnly: boolean;
    required: boolean;
}

function isCompiledSchema(
    input: FormSchema | FormSchemaInput | CompiledSchema,
): input is CompiledSchema {
    return (
        "nodes" in input &&
        input.nodes instanceof Map &&
        "topoOrder" in input &&
        Array.isArray(input.topoOrder)
    );
}

const engineSourceRegistries = new WeakMap<
    object,
    AnyRegistry | EngineRegistry
>();

export function getEngineSourceRegistry(
    engine: object,
): AnyRegistry | EngineRegistry | undefined {
    return engineSourceRegistries.get(engine);
}

function readPathFromObject(root: Json, path: DataPath): Json {
    if (path === "") {
        return root;
    }
    const segs = path.replace(/\[(\d+)\]/g, ".$1").split(".");
    let cur: unknown = root;
    for (const seg of segs) {
        if (cur === null || cur === undefined || typeof cur !== "object") {
            return undefined as unknown as Json;
        }
        if (Array.isArray(cur)) {
            const idx = Number(seg);
            cur = Number.isInteger(idx) ? cur[idx] : undefined;
        } else {
            cur = (cur as Record<string, unknown>)[seg];
        }
    }
    return cur as Json;
}

function readWildcardPathFromObject(root: Json, schemaPath: SchemaPath): Json {
    if (schemaPath === "") return root;
    const rawSegs = schemaPath.replace(/\[\*\]/g, ".*").split(".");
    const walk = (cur: unknown, idx: number): unknown => {
        if (idx >= rawSegs.length) return cur;
        if (cur === null || cur === undefined || typeof cur !== "object") {
            return undefined;
        }
        const seg = rawSegs[idx]!;
        if (seg === "*") {
            if (!Array.isArray(cur)) return [];
            const out: unknown[] = [];
            const hasMoreWildcards = rawSegs.slice(idx + 1).includes("*");
            for (const item of cur) {
                const sub = walk(item, idx + 1);
                if (hasMoreWildcards) {
                    if (Array.isArray(sub)) out.push(...sub);
                } else {
                    out.push(sub);
                }
            }
            return out;
        }
        return walk((cur as Record<string, unknown>)[seg], idx + 1);
    };
    return walk(root, 0) as Json;
}

function overlayArrayRow(
    root: Json,
    arrayPath: DataPath,
    index: number | null,
    draftRow: Json,
): { readonly values: Json; readonly resolvedIndex: number } {
    const rawSegs = arrayPath.replace(/\[(\d+)\]/g, ".$1").split(".");
    let resolvedIndex = 0;

    const cloneAt = (cur: unknown, segIdx: number): unknown => {
        const seg = rawSegs[segIdx]!;
        if (segIdx === rawSegs.length - 1) {
            const container =
                cur !== null && typeof cur === "object" && !Array.isArray(cur)
                    ? { ...(cur as Record<string, unknown>) }
                    : Array.isArray(cur)
                      ? cur.slice()
                      : {};
            const existing = (container as Record<string, unknown>)[seg];
            const nextArr = Array.isArray(existing) ? existing.slice() : [];
            if (index !== null && index >= 0 && index < nextArr.length) {
                nextArr[index] = draftRow;
                resolvedIndex = index;
            } else {
                resolvedIndex = nextArr.length;
                nextArr.push(draftRow);
            }
            (container as Record<string, unknown>)[seg] = nextArr;
            return container;
        }
        const nextCur =
            cur !== null && typeof cur === "object"
                ? (cur as Record<string, unknown>)[seg]
                : undefined;
        const replaced = cloneAt(nextCur, segIdx + 1);
        if (Array.isArray(cur)) {
            const copy = cur.slice();
            copy[Number(seg)] = replaced;
            return copy;
        }
        const copy =
            cur !== null && typeof cur === "object"
                ? { ...(cur as Record<string, unknown>) }
                : {};
        copy[seg] = replaced;
        return copy;
    };

    const values = cloneAt(root, 0) as Json;
    return { values, resolvedIndex };
}

function isDescendantOrSelf(path: DataPath, prefix: DataPath): boolean {
    if (prefix === "" || path === prefix) return true;
    return path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[`);
}

function ancestorDataPaths(path: DataPath): DataPath[] {
    const out: DataPath[] = [];
    let cur: string = path;
    while (cur.length > 0) {
        const lastDot = cur.lastIndexOf(".");
        const lastBracket = cur.lastIndexOf("[");
        const cut = Math.max(lastDot, lastBracket);
        if (cut <= 0) {
            break;
        }
        cur = cur.slice(0, cut);
        out.push(asDataPath(cur));
    }
    return out;
}

function emptyValueForFieldType(fieldType: string | undefined): Json {
    switch (fieldType) {
        case "text":
        case "date-time":
            return "";
        case "boolean":
            return false;
        case "multi-choice":
            return [];
        default:
            return null;
    }
}

function isExpressionValue(value: unknown): value is Expression {
    return (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        typeof (value as Record<string, unknown>)["lang"] === "string" &&
        "expr" in (value as Record<string, unknown>)
    );
}

function setNestedDefault(
    root: Record<string, Json>,
    segments: readonly string[],
    value: Json,
): void {
    let cur: Record<string, Json> = root;
    for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i]!;
        const existing = cur[seg];
        if (
            existing === null ||
            existing === undefined ||
            typeof existing !== "object" ||
            Array.isArray(existing)
        ) {
            const next: Record<string, Json> = {};
            cur[seg] = next;
            cur = next;
        } else {
            cur = existing as Record<string, Json>;
        }
    }
    const leaf = segments[segments.length - 1]!;
    if (!Object.prototype.hasOwnProperty.call(cur, leaf)) {
        cur[leaf] = cloneJson(value);
    }
}

declare const DISPOSE_SYMBOL: typeof Symbol extends {
    readonly dispose: infer S extends symbol;
}
    ? S
    : never;

export class FormEngine<
    V = Json,
    Paths extends string = string,
    Payload = Json,
    PatchPayload = PatchOf<Payload>,
    Plugins extends object = Record<string, Record<string, unknown>>,
> {
    schema: CompiledSchema;
    graph: RuntimeGraph;
    readonly store: FormStore;
    readonly limits: Required<Limits>;
    readonly diagnostics: readonly Diagnostic[];
    readonly ready: Promise<void>;
    readonly plugins: Plugins = {} as Plugins;

    /** Phantom type markers for `Payload` / `PatchPayload` inference. */
    declare readonly __payloadType?: Payload;
    declare readonly __patchPayloadType?: PatchPayload;

    private readonly _baseSchema: CompiledSchema;
    private readonly _schemaHash: string;
    private readonly _diagnosticsMut: Diagnostic[];
    /** @internal */
    readonly _effectiveGates: Readonly<Record<string, GatePolicy>>;
    private readonly _subtreeRootGroupNode: CompiledNode | undefined;
    private readonly _compileRegistry: ReturnType<typeof buildCompileRegistry>;
    private readonly _allow: AllowList | undefined;
    private readonly _serverMode: boolean;
    private readonly _onMissingPlugin: "error" | "warning";
    private readonly _params: Record<string, Json>;
    private readonly _onSubmitFailed:
        | ((result: SubmitResult) => void)
        | undefined;
    private _phase: FormPhase = "ready";
    private _lastSubmitError: unknown = null;
    private _submitLocked = false;
    private _awaitingPendingFields = false;
    private _pendingFieldWroteDuringSubmit = false;
    private _submitAbort: EngineAbortControllerLike | null = null;
    private _submitAbortReason: "cancelled" | "timeout" | "disposed" | null =
        null;
    private _loadGen = 0;
    private _loadAbort: EngineAbortControllerLike | null = null;
    private readonly _queuedExternalOps: Array<() => void> = [];
    private readonly _pendingReconciliations = new Map<
        string,
        {
            readonly serializedPaths: readonly DataPath[];
            readonly ackPaths: readonly DataPath[];
            readonly snapshotValues: ReadonlyArray<{
                readonly path: DataPath;
                readonly value: unknown;
            }>;
            readonly topologyArrays: ReadonlyArray<{
                readonly path: DataPath;
                readonly keys: readonly RowKey[];
            }>;
            readonly mode: "full" | "patch";
        }
    >();
    private _reconcileSeq = 0;
    private readonly _pluginInstances = new Map<
        string,
        PluginInstance<Record<string, unknown>>
    >();
    private readonly _attachedSubSchemas = new Map<
        RowKeyPath,
        {
            readonly groupSchemaPath: SchemaPath;
            readonly rowScopePrefix: string | null;
            readonly nodes: ReadonlyMap<SchemaPath, CompiledNode>;
            readonly edges: readonly CompiledSchema["edges"][number][];
            readonly childSchemaPaths: readonly SchemaPath[];
        }
    >();
    private readonly _validationSources = new Map<
        string,
        ValidationSourceRegistration
    >();
    private readonly _effectHandlers = new Map<string, EffectHandler>();
    private readonly _fieldTypes = new Map<
        string,
        FieldTypePluginRegistration
    >();
    private readonly _assetStores = new Map<string, unknown>();
    private readonly _pendingEffectQueue: Array<{
        readonly path: DataPath;
        readonly depth: number;
        readonly chain: readonly DataPath[];
    }> = [];
    private readonly _pendingFieldWaiters = new Set<() => void>();
    private readonly _schemaSources = new Map<string, SchemaSource>();
    private readonly _entitySources = new Map<string, EntitySource>();
    private readonly _submitTargets = new Map<string, SubmitTarget>();
    private readonly _inboundTransformers = new Map<
        string,
        InboundTransformer
    >();
    private readonly _outboundTransformers = new Map<
        string,
        OutboundTransformerFn<any, any>
    >();
    private readonly _asyncValidation: AsyncValidationManager;
    private readonly _dynamicGroups: DynamicGroupManager;

    private readonly _validators: ValidatorRegistry;
    private readonly _severities: SeverityRegistry;
    private readonly _regexEngine: RegexEngine;
    private readonly _regexCache = new Map<string, CompiledRegex>();
    private readonly _evaluators?: ReadonlyMap<string, Evaluator>;
    private readonly _exprCache = new WeakMap<Expression, CompiledExpr>();
    private readonly _textResolver?: TextResolver;
    private readonly _inspection = new CoreInspectionHost();
    private readonly _notices: NoticeStore;
    private readonly _validationConfig: Required<ValidationConfig>;

    // Plugin host state (docs/design/18-api-reference.md §10)
    private readonly _registeredPluginSlices = new Map<string, string>();
    private readonly _pluginFormNotices = new Map<string, readonly Notice[]>();
    private _externalFormNotices: readonly Notice[] = [];
    private readonly _controllerExtensions: ControllerExtensionRegistration[] =
        [];
    private readonly _extensionDisposers = new Map<
        RowKeyPath,
        Array<() => void>
    >();
    private readonly _rowExtensions = new Map<
        RowKeyPath,
        Record<string, Record<string, unknown>>
    >();
    private readonly _submitHooks: Record<SubmitHookEvent, SubmitHook[]> = {
        before: [],
        success: [],
        failure: [],
    };
    private readonly _revealHooks: Array<
        (path: DataPath) => void | Promise<void>
    > = [];
    private readonly _disposeHooks: Array<() => void> = [];
    private readonly _reconcileListeners = new Set<() => void>();
    private readonly _dynamicGroupGraftListeners = new Set<() => void>();
    private _textFormat: TextFormat | undefined;
    private readonly _pluginMessages: Record<string, Text> = {};
    private _disposed = false;

    private _context: Record<string, Json>;
    private _flags = new Map<DataPath, NodeFlags>();
    private _validatedTrigger = new Map<
        RowKeyPath,
        ValidationTrigger | "validate"
    >();
    private _componentValidators = new Map<
        RowKeyPath,
        Map<string, ComponentValidate>
    >();
    private _busyReporters = new Map<RowKeyPath, Set<string>>();
    private _focusedPath: DataPath | null = null;
    private _submitted = false;
    private _submitting = false;
    private _submitCount = 0;

    private _tickSeq = 0;
    private _batchDepth = 0;
    private _pendingSeeds = new Map<
        string,
        {
            readonly dataPath: DataPath;
            readonly schemaPath: SchemaPath;
            readonly facet: Facet;
        }
    >();
    private _pendingChangedPaths = new Set<DataPath>();
    private _pendingContextKeys = new Set<string>();
    private _pendingValidatePaths = new Set<DataPath>();
    private _pendingClearNoticePaths = new Set<DataPath>();
    private _pendingAllowsEffects = false;
    private _pendingInvalidatingSeeds = new Map<
        string,
        {
            readonly dataPath: DataPath;
            readonly schemaPath: SchemaPath;
            readonly facet: Facet;
        }
    >();
    private readonly _pendingSeedSuppressionBatch = new Map<
        string,
        number | null
    >();
    private readonly _pendingSuppressions: ReverseFillSuppression[] = [];
    private _inTick = false;
    private _reverseFillBatchSeq = 0;
    private _deferredTargets: DirtyTarget[] = [];
    private readonly _groupChildNotices = new Map<
        RowKeyPath,
        Map<RowKeyPath, Notice[]>
    >();
    private readonly _providers = new Map<string, ProviderRegistration>();
    private readonly _queryTransformers = new Map<string, QueryTransformer>();
    private readonly _resultTransformers = new Map<string, ResultTransformer>();
    private readonly _selectedResolvers = new Map<
        string,
        SelectedResolverRegistration
    >();
    private readonly _userCleared = new Set<RowKeyPath>();
    private readonly _options: OptionsManager;
    private readonly _localeSources = new Map<string, LocaleSource>();
    private readonly _loadedLocaleBundles = new Map<LocaleTag, LocaleBundle>();
    private readonly _inlineLocales = new Map<LocaleTag, LocaleBundle>();
    private readonly _i18nResolve?: I18nResolver;
    private readonly _i18nFormat?: TextFormat;
    private readonly _compiledTextFormat?: TextFormat;
    private readonly _compiledTextFormatIsCustom: boolean = false;
    private readonly _fallbackLocales: readonly LocaleTag[];
    private _referencedTextKeys: ReadonlySet<string> = new Set();
    private _locale: LocaleTag = "en";
    private _localeStatus: LocaleStatus = "ready";
    private _localeGen = 0;
    private _localeAbort: EngineAbortControllerLike | null = null;
    private _localeCancelWaiter: (() => void) | null = null;

    private readonly _platform: Platform;
    private readonly _hasTimer: boolean;
    private readonly _focusDriver: FocusDriver | undefined;
    private readonly _idPrefix: string;
    private readonly _testIds: TestIdsOptions | false | undefined;
    private readonly _elements = new Map<
        RowKeyPath,
        Array<{ readonly token: symbol; readonly element: unknown }>
    >();
    private _pendingElementPrune = false;

    // Cached lazy controllers & snapshots
    private readonly _fieldControllers = new Map<DataPath, FieldController>();
    private readonly _contentControllers = new Map<string, ContentController>();
    private readonly _scopeControllers = new Map<DataPath, ScopeController>();
    private readonly _arrayControllers = new Map<DataPath, ArrayController>();
    private readonly _fieldSubs = new Map<DataPath, Set<EngineListener>>();
    private readonly _contentSubs = new Map<string, Set<EngineListener>>();
    private readonly _scopeSubs = new Map<DataPath, Set<EngineListener>>();
    private readonly _arraySubs = new Map<DataPath, Set<EngineListener>>();
    private readonly _formSubs = new Set<EngineListener>();
    private readonly _fieldSnapshots = new Map<DataPath, FieldState>();
    private readonly _contentSnapshots = new Map<string, ContentState>();
    private readonly _pendingContentSubKeys = new Set<string>();
    private readonly _scopeSnapshots = new Map<DataPath, ScopeState>();
    private readonly _arraySnapshots = new Map<DataPath, ArrayState>();
    private _formSnapshot: FormState | null = null;
    private readonly _contentById = new Map<string, CompiledNode<Content>>();
    private readonly _parentScope?: {
        readonly parent: FormEngine;
        readonly arrayPath: DataPath;
        readonly rowKey: RowKey | null;
    };

    constructor(options: CreateFormEngineOptions) {
        if (options.parentScope) {
            this._parentScope = {
                parent: options.parentScope.parent,
                arrayPath: asDataPath(options.parentScope.arrayPath),
                rowKey: options.parentScope.rowKey,
            };
        }
        const resolvedLimits = resolveLimits(options.limits);
        this.limits = resolvedLimits;
        this._platform = resolvePlatform(options.platform);
        this._hasTimer =
            typeof options.platform?.setTimeout === "function" ||
            typeof (globalThis as { setTimeout?: unknown }).setTimeout ===
                "function";
        this._focusDriver = options.focusDriver;
        this._idPrefix = options.idPrefix ?? "fg";
        this._testIds = options.testIds;

        const reg =
            options.registry ??
            (options.parentScope
                ? engineSourceRegistries.get(options.parentScope.parent)
                : undefined);
        if (reg !== undefined) {
            engineSourceRegistries.set(this, reg);
        }
        const typedReg = isRegistry(reg) ? reg : undefined;
        const plainReg = typedReg
            ? undefined
            : (reg as EngineRegistry | undefined);
        const disabledPlugins = new Set<string>();
        if (options.plugins) {
            for (const [pluginName, pluginCfg] of Object.entries(
                options.plugins as Record<string, unknown>,
            )) {
                if (pluginCfg === false) {
                    disabledPlugins.add(pluginName);
                }
            }
        }

        if (typedReg) {
            const wrappedTextResolver = (
                typedReg as unknown as { readonly textResolver?: TextResolver }
            ).textResolver;
            if (wrappedTextResolver) {
                this._textResolver = wrappedTextResolver;
            }
            this._validators = new ValidatorRegistry();
            for (const [id, fn] of typedReg.validators.entries()) {
                const owner = typedReg.getValidatorOwner(id);
                if (owner !== undefined && disabledPlugins.has(owner)) {
                    continue;
                }
                this._validators.register(id, fn);
            }
            this._severities = new SeverityRegistry();
            for (const [id, def] of typedReg.severities.entries()) {
                this._severities.register(id, def);
            }
            this._regexEngine =
                typedReg.regexEngine ??
                createDefaultRegexEngine(resolvedLimits.regexLength);
            const evEntries = typedReg.evaluators.entries();
            if (evEntries.length > 0) {
                const map = new Map<string, Evaluator>();
                for (const [id, ev] of evEntries) {
                    map.set(id, ev);
                }
                this._evaluators = map;
            }
            for (const [id, regEntry] of typedReg.optionsProviders.entries()) {
                this._providers.set(id, regEntry);
            }
            for (const [id, fn] of typedReg.queryTransformers.entries()) {
                this._queryTransformers.set(id, fn);
            }
            for (const [id, fn] of typedReg.resultTransformers.entries()) {
                this._resultTransformers.set(id, fn);
            }
            for (const [id, regEntry] of typedReg.selectedResolvers.entries()) {
                this._selectedResolvers.set(id, regEntry);
            }
            for (const [id, regEntry] of typedReg.validationSources.entries()) {
                this._validationSources.set(id, regEntry);
            }
            for (const [id, fn] of typedReg.schemaSources.entries()) {
                this._schemaSources.set(id, fn);
            }
            for (const [id, fn] of typedReg.entitySources.entries()) {
                this._entitySources.set(id, fn);
            }
            for (const [id, fn] of typedReg.submitTargets.entries()) {
                this._submitTargets.set(id, fn);
            }
            for (const [id, fn] of typedReg.inboundTransformers.entries()) {
                this._inboundTransformers.set(id, fn);
            }
            for (const [id, fn] of typedReg.outboundTransformers.entries()) {
                this._outboundTransformers.set(id, fn);
            }
            for (const [id, fn] of typedReg.effectHandlers.entries()) {
                this._effectHandlers.set(id, fn);
            }
            for (const [id, def] of typedReg.fieldTypes.entries()) {
                this._fieldTypes.set(id, def);
            }
            for (const [id, store] of typedReg.assetStores.entries()) {
                this._assetStores.set(id, store);
            }
            for (const [id, src] of typedReg.localeSources.entries()) {
                this._localeSources.set(id, src as LocaleSource);
            }
        } else {
            this._validators = plainReg?.validators
                ? plainReg.validators.clone()
                : new ValidatorRegistry();
            this._severities = plainReg?.severities
                ? plainReg.severities.clone()
                : new SeverityRegistry();
            this._regexEngine =
                plainReg?.regex ??
                createDefaultRegexEngine(resolvedLimits.regexLength);
            if (plainReg?.evaluators) {
                this._evaluators = plainReg.evaluators;
            }
            if (plainReg?.textResolver) {
                this._textResolver = plainReg.textResolver;
            }
            if (plainReg?.optionsProviders) {
                for (const [id, entry] of plainReg.optionsProviders) {
                    this._providers.set(
                        id,
                        typeof entry === "function"
                            ? { fn: entry, varies: DEFAULT_PROVIDER_VARIES }
                            : entry,
                    );
                }
            }
            if (plainReg?.queryTransformers) {
                for (const [id, fn] of plainReg.queryTransformers) {
                    this._queryTransformers.set(id, fn);
                }
            }
            if (plainReg?.resultTransformers) {
                for (const [id, fn] of plainReg.resultTransformers) {
                    this._resultTransformers.set(id, fn);
                }
            }
            if (plainReg?.selectedResolvers) {
                for (const [id, entry] of plainReg.selectedResolvers) {
                    this._selectedResolvers.set(
                        id,
                        typeof entry === "function"
                            ? { fn: entry, varies: DEFAULT_PROVIDER_VARIES }
                            : entry,
                    );
                }
            }
            if (plainReg?.validationSources) {
                for (const [id, entry] of plainReg.validationSources) {
                    this._validationSources.set(
                        id,
                        typeof entry === "function"
                            ? {
                                  fn: entry,
                                  cacheSize: DEFAULT_VALIDATION_CACHE_SIZE,
                              }
                            : entry,
                    );
                }
            }
            if (plainReg?.schemaSources) {
                for (const [id, fn] of plainReg.schemaSources) {
                    this._schemaSources.set(id, fn);
                }
            }
            if (plainReg?.entitySources) {
                for (const [id, fn] of plainReg.entitySources) {
                    this._entitySources.set(id, fn);
                }
            }
            if (plainReg?.submitTargets) {
                for (const [id, fn] of plainReg.submitTargets) {
                    this._submitTargets.set(id, fn);
                }
            }
            if (plainReg?.inboundTransformers) {
                for (const [id, fn] of plainReg.inboundTransformers) {
                    this._inboundTransformers.set(id, fn);
                }
            }
            if (plainReg?.outboundTransformers) {
                for (const [id, fn] of plainReg.outboundTransformers) {
                    this._outboundTransformers.set(id, fn);
                }
            }
            if (plainReg?.effectHandlers) {
                for (const [id, fn] of plainReg.effectHandlers) {
                    this._effectHandlers.set(id, fn);
                }
            }
            if (plainReg?.fieldTypes) {
                for (const [id, def] of plainReg.fieldTypes) {
                    this._fieldTypes.set(id, def);
                }
            }
            if (plainReg?.assetStores) {
                for (const [id, store] of plainReg.assetStores) {
                    this._assetStores.set(id, store);
                }
            }
            if (plainReg?.localeSources) {
                for (const [id, src] of plainReg.localeSources) {
                    this._localeSources.set(id, src);
                }
            }
        }

        // Validate & normalize i18n options (docs/design/10-localization.md §3.2).
        const validateLocaleTag = (tag: string, label: string): LocaleTag => {
            if (!isValidBcp47Tag(tag)) {
                const hint = tag.includes("_")
                    ? ` Use '-' instead of '_' (e.g. '${tag.replace(/_/g, "-")}').`
                    : "";
                throw new EngineDiagnosticError(
                    "E_INVALID_LOCALE",
                    `Invalid BCP 47 ${label} '${tag}'.${hint}`,
                    { locale: tag },
                );
            }
            return normalizeBcp47Tag(tag);
        };
        if (options.i18n?.locale !== undefined) {
            this._locale = validateLocaleTag(options.i18n.locale, "locale tag");
        } else if (options.resume?.locale !== undefined) {
            this._locale = validateLocaleTag(
                options.resume.locale,
                "resumed locale tag",
            );
        }
        this._fallbackLocales = (options.i18n?.fallbackLocales ?? []).map((t) =>
            validateLocaleTag(t, "fallback locale tag"),
        );
        if (options.i18n?.resolve) {
            this._i18nResolve = options.i18n.resolve;
        }
        if (options.i18n?.format) {
            this._i18nFormat = options.i18n.format;
        }

        this._serverMode = options.server === true;
        this._allow = options.allow;
        this._onMissingPlugin = options.onMissingPlugin ?? "error";
        this._params = { ...options.params };
        this._onSubmitFailed = options.onSubmitFailed;
        const compileRegistry = buildCompileRegistry(
            reg,
            resolvedLimits,
            typedReg
                ? new Set(typedReg.validators.keys())
                : this._validators.names(),
        );
        this._compileRegistry = compileRegistry;

        const diags: Diagnostic[] = [];
        const wasRawSchema = !isCompiledSchema(options.schema);
        if (isCompiledSchema(options.schema)) {
            const limitDiags = checkCompiledLimits(
                options.schema.stats,
                resolvedLimits,
                "call",
            );
            const firstLimitErr = limitDiags.find((d) =>
                d.code.startsWith("E_"),
            );
            if (firstLimitErr) {
                throw new EngineDiagnosticError(
                    firstLimitErr.code,
                    firstLimitErr.message,
                    firstLimitErr.detail,
                );
            }
            const allowDiags = checkCompiledAllow(
                options.schema.refs,
                options.allow,
                "call",
            );
            const firstAllowErr = allowDiags.find((d) =>
                d.code.startsWith("E_"),
            );
            if (firstAllowErr) {
                throw new EngineDiagnosticError(
                    firstAllowErr.code,
                    firstAllowErr.message,
                    firstAllowErr.detail,
                );
            }
            const pluginOptDiags = checkCompiledPluginOptions(
                options.schema,
                compileRegistry,
                {
                    onMissingPlugin: this._onMissingPlugin,
                    phase: "call",
                },
            );
            const firstPluginOptErr = pluginOptDiags.find((d) =>
                isErrorDiagnostic(d, options.strict),
            );
            if (firstPluginOptErr) {
                throw new EngineDiagnosticError(
                    firstPluginOptErr.code,
                    firstPluginOptErr.message,
                    firstPluginOptErr.detail,
                );
            }
            for (const d of pluginOptDiags) {
                diags.push(d);
            }
            this.schema = options.schema;
        } else {
            let loadTextFormat: TextFormat = coreTextFormat;
            if (options.i18n?.format) {
                loadTextFormat = options.i18n.format;
            } else if (typedReg && !disabledPlugins.has("icu")) {
                const icuPlugin = typedReg.plugins.get("icu") as
                    | { readonly textFormat?: unknown }
                    | undefined;
                if (isTextFormat(icuPlugin?.textFormat)) {
                    loadTextFormat = icuPlugin.textFormat;
                }
            }
            const compiled = compileSchema(options.schema as FormSchema, {
                registry: compileRegistry,
                limits: resolvedLimits,
                ...(options.allow ? { allow: options.allow } : {}),
                textFormat: loadTextFormat,
                ...(loadTextFormat !== coreTextFormat
                    ? {
                          textFormatChecker:
                              toTextFormatChecker(loadTextFormat),
                      }
                    : {}),
                ...(options.strict !== undefined
                    ? { strict: options.strict }
                    : {}),
                ...(options.onMissingPlugin !== undefined
                    ? { onMissingPlugin: options.onMissingPlugin }
                    : {}),
                ...(this._parentScope
                    ? {
                          subtree: this._resolveRootSubtreeMount(),
                      }
                    : {}),
            });
            diags.push(...compiled.diagnostics);
            if (!compiled.ok) {
                const firstErr = compiled.diagnostics.find((d) =>
                    d.code.startsWith("E_"),
                );
                throw new EngineDiagnosticError(
                    firstErr?.code ?? "E_SCHEMA",
                    firstErr?.message ?? "Schema compilation failed.",
                );
            }
            this.schema = compiled.schema;
        }

        if (typedReg && disabledPlugins.size > 0) {
            for (const validatorId of this.schema.refs.validators ?? []) {
                const owner = typedReg.getValidatorOwner(validatorId);
                if (owner !== undefined && disabledPlugins.has(owner)) {
                    throw new EngineDiagnosticError(
                        "E_PLUGIN_MISSING",
                        `Schema references validator '${validatorId}' from disabled plugin '${owner}'.`,
                        { validator: validatorId, plugin: owner },
                    );
                }
            }
        }

        this._baseSchema = this.schema;
        this._schemaHash = hashJson(this.schema.schema);
        if (isTextFormat(this.schema.textFormat)) {
            this._compiledTextFormat = this.schema.textFormat;
            this._compiledTextFormatIsCustom =
                this.schema.textFormatCustom === true;
        }
        const collectedMessages = collectSchemaMessages(this.schema.schema);
        this._referencedTextKeys = collectedMessages.referencedKeys;
        if (this.schema.schema.locales) {
            for (const [rawTag, bundle] of Object.entries(
                this.schema.schema.locales,
            )) {
                const tag = isValidBcp47Tag(rawTag)
                    ? normalizeBcp47Tag(rawTag)
                    : rawTag;
                if (wasRawSchema && this._inlineLocales.has(tag)) {
                    throw new EngineDiagnosticError(
                        "E_INVALID_LOCALE",
                        `Duplicate locale key '${rawTag}' after BCP 47 normalization to '${tag}'.`,
                        { locale: rawTag, normalized: tag },
                    );
                }
                this._inlineLocales.set(tag, bundle);
            }
        }
        this._diagnosticsMut = diags;
        this.diagnostics = diags;
        this.graph = new RuntimeGraph(this.schema);
        const mergedGates: Readonly<Record<string, GatePolicy>> = {
            ...(this._parentScope
                ? this._parentScope.parent._effectiveGates
                : undefined),
            ...this.schema.schema.submission?.gates,
            ...options.gates,
        };
        this._effectiveGates = mergedGates;
        this._notices = new NoticeStore(
            this._severities,
            Object.keys(mergedGates).length > 0 ? mergedGates : undefined,
        );
        if (this._parentScope && this.schema.subtreeMount) {
            const rootMount = this._resolveRootSubtreeMount();
            const parentRowNode = rootMount.parent.nodes.get(
                this.schema.subtreeMount.rowScope,
            );
            if (
                parentRowNode?.kind === "group" &&
                parentRowNode.rules.length > 0
            ) {
                this._subtreeRootGroupNode = {
                    ...parentRowNode,
                    schemaPath: "" as SchemaPath,
                    isDataNode: true,
                    dataScope: "" as SchemaPath,
                    scopeAncestors: ["" as SchemaPath],
                };
            }
        }
        this._context = {
            ...(this._parentScope
                ? this._parentScope.parent.getContext()
                : undefined),
            ...options.context,
        };

        const vc = this.schema.schema.validation;
        this._validationConfig = {
            mode: vc?.mode ?? "touched",
            revalidate: vc?.revalidate ?? "change",
            bail: vc?.bail ?? true,
        };

        // Index content nodes by id and schemaPath.
        for (const [sp, compiledNode] of this.schema.nodes) {
            if (compiledNode.kind === "content") {
                const cNode = compiledNode as CompiledNode<Content>;
                this._contentById.set(cNode.node.id, cNode);
                this._contentById.set(sp, cNode);
            }
        }

        const defaultValues: Record<string, Json> = {};
        this._applyStaticDefaults(defaultValues);
        const loadedValues: Record<string, Json> | undefined = options.values
            ? (this._prepareInboundEntity(
                  options.values as Json,
                  this.schema.schema.load,
              ) as Record<string, Json>)
            : undefined;

        this.store = new FormStore({
            ...options.storeOptions,
            defaultValues,
            ...(loadedValues !== undefined ? { loadedValues } : {}),
        });

        this._asyncValidation = new AsyncValidationManager({
            platform: this._platform,
            isDisposed: () => this._disposed,
            isServerMode: () => this._serverMode,
            getFormId: () => this._baseSchema.formId,
            getContext: () => this._context,
            getLocale: () => this._locale,
            getTextResolver: () => this._textResolver,
            getTextLookup: () => this._createTextLookup(),
            getTextFormat: () => this._getActiveTextFormat(),
            getValue: (dp) => this.store.getValue(dp) as Json,
            readPathRef: (dp, node, ref) => this._readByPathRef(dp, node, ref),
            toRowKeyPath: (dp) => this._toRowKeyPath(dp),
            fromRowKeyPath: (rk) => this._fromRowKeyPath(rk),
            buildEvalScope: (dp, node) => this._buildEvalScope(dp, node),
            evaluateExpr: (expr, scope) => this._evalExpr(expr, scope),
            hasSyncError: (rk) =>
                this._notices
                    .getSummary(rk)
                    .errors.some((n) => n.source === "sync"),
            isFieldEligible: (dp, node) => this._isNodeEligible(dp, node),
            getValidationSource: (id) => this._validationSources.get(id),
            setAsyncNotices: (rk, notices) => {
                this._notices.setSource(rk, "async", notices);
            },
            onValidatingChanged: (dp) => {
                this._invalidateField(dp);
                this._notifyField(dp);
                this._notifyForm();
            },
            onDiagnostic: (diag) => {
                this._diagnosticsMut.push(diag);
                this._emitProbe({ type: "diagnostic", diagnostic: diag });
            },
            onProbe: (type, dp, sourceId, noticeCount) => {
                this._emitProbe({
                    type,
                    dataPath: dp,
                    sourceId,
                    ...(noticeCount !== undefined ? { noticeCount } : {}),
                });
            },
            normalizeSeverity: (sev) =>
                sev && this._severities.has(sev) ? (sev as Severity) : "error",
        });

        this._dynamicGroups = new DynamicGroupManager({
            isDisposed: () => this._disposed,
            getBaseSchema: () => this._baseSchema,
            getCompiledSchema: () => this.schema,
            getCompileRegistry: () => this._compileRegistry,
            getOnMissingPlugin: () => this._onMissingPlugin,
            getLimits: () => this.limits,
            getAllow: () => this._allow,
            getContext: () => this._context,
            getLocale: () => this._locale,
            getTextFormatChecker: () => {
                const fmt = this._getActiveTextFormat();
                return fmt !== coreTextFormat
                    ? toTextFormatChecker(fmt)
                    : undefined;
            },
            getValue: (dp) => this.store.getValue(dp) as Json,
            readDiscriminator: (dp, node) => {
                const raw = node.node as { readonly discriminator?: PathRef };
                if (!raw.discriminator) return null;
                return this._readByPathRef(dp, node, raw.discriminator);
            },
            toRowKeyPath: (dp) => this._toRowKeyPath(dp),
            fromRowKeyPath: (rk) => this._fromRowKeyPath(rk),
            getSchemaSource: (id) => this._schemaSources.get(id),
            graftSubSchema: (
                groupSp,
                subNodes,
                subEdges,
                rootChildPaths,
                defaultChildSps,
                groupDp,
                groupRk,
                deferNotify,
            ) => {
                this._graftSubSchema(
                    groupSp,
                    subNodes,
                    subEdges,
                    rootChildPaths,
                    defaultChildSps,
                    groupDp,
                    groupRk,
                    deferNotify,
                );
            },
            flushGraftNotifications: () => {
                this._notifyAll();
            },
            expandSchemaPath: (sp) => this._expandSchemaPath(sp),
            getEffectiveNodeForDataPath: (dp) =>
                this._getEffectiveNodeForDataPath(dp),
            applyOrphanPolicy: (
                groupDp,
                policy,
                oldKey,
                newKey,
                oldChildDps,
            ) => {
                this._applyDynamicGroupOrphanPolicy(
                    groupDp,
                    policy,
                    oldKey,
                    newKey,
                    oldChildDps,
                );
            },
            seedSubSchemaDefaults: (groupDp, childSps) => {
                this._seedDynamicGroupDefaults(groupDp, childSps);
            },
            onDiagnostic: (diag) => {
                this._diagnosticsMut.push(diag);
                this._emitProbe({ type: "diagnostic", diagnostic: diag });
            },
            onProbe: (type, dp, sourceId, diagnostic) => {
                if (type === "dynamic-group:graft") {
                    for (const fn of Array.from(
                        this._dynamicGroupGraftListeners,
                    )) {
                        fn();
                    }
                }
                this._emitProbe({
                    type,
                    dataPath: dp,
                    sourceId,
                    ...(diagnostic !== undefined ? { diagnostic } : {}),
                });
            },
        });

        this._options = new OptionsManager({
            platform: this._platform,
            formId: this.schema.formId,
            getLocale: () => this._locale,
            getContext: () => this._context,
            isDisposed: () => this._disposed,
            getNode: (sp) => this.graph.getNode(sp),
            toRowKeyPath: (dp) => this._toRowKeyPath(dp),
            fromRowKeyPath: (rk) => this._fromRowKeyPath(rk),
            getValue: (dp) => this.store.getValue(dp) as Json,
            hasLoadedValue: (dp) =>
                this.store.getLayerValue("loaded", dp) !== undefined,
            getDefaultValue: (dp, node) => {
                const def = this.store.getLayerValue("default", dp);
                if (def !== undefined) return def as Json;
                return emptyValueForFieldType(node.fieldType);
            },
            readPathRef: (dp, node, ref) => this._readByPathRef(dp, node, ref),
            resolvePathRef: (dp, node, ref) =>
                this._resolveChildRef(dp, node, ref),
            buildEvalScope: (dp, node) => this._buildEvalScope(dp, node),
            evalExpr: (expr, scope) => this._evalExpr(expr, scope),
            collectExprDeps: (expr) => {
                const evaluator = this._evaluators?.get(expr.lang);
                return evaluator ? evaluator.collectDeps(expr.expr) : [];
            },
            getTextResolver: () => this._textResolver,
            getTextLookup: () => this._createTextLookup(),
            getTextFormat: () => this._getActiveTextFormat(),
            getProvider: (id) => this._providers.get(id),
            getQueryTransformer: (id) => this._queryTransformers.get(id),
            getResultTransformer: (id) => this._resultTransformers.get(id),
            getSelectedResolver: (id) => this._selectedResolvers.get(id),
            isUserCleared: (rk) => this._userCleared.has(rk),
            writeEffectValue: (dp, value) => {
                this._writeCascadeEffect(dp, value);
            },
            onOptionsUpdated: (dp) => {
                if (!this._inTick) {
                    const rk = this._toRowKeyPath(dp);
                    const prevTrigger = this._validatedTrigger.get(rk);
                    if (prevTrigger !== undefined) {
                        this._runSyncForPath(dp, prevTrigger);
                    }
                }
                this._invalidateField(dp);
                this._notifyField(dp);
                this._notifyForm();
            },
            onDiagnostic: (diag) => {
                diags.push(diag);
                this._emitProbe({ type: "diagnostic", diagnostic: diag });
            },
        });

        // Initial evaluation of expression defaults, computed values, option sources, and conditions.
        this._evaluateAllExpressionDefaultsAndComputeds();
        this._initializeAllOptions();
        this._evaluateAllConditions();

        // Install enabled registry plugins (docs/design/18-api-reference.md §10).
        this._initPlugins(
            typedReg,
            options.plugins as Readonly<Record<string, unknown>> | undefined,
        );

        // Validate all schema/default/inline-bundle messages when a raw schema
        // was passed directly (bypassing loadSchema) or when the active engine
        // formatter differs from the load-time formatter (10 §2.1).
        const activeTextFormat = this._getActiveTextFormat();
        if (wasRawSchema || activeTextFormat !== this._compiledTextFormat) {
            for (const entry of collectedMessages.messages) {
                validateTextMessage(activeTextFormat, entry.message);
            }
        }

        // Hydrate resumed SSR locale bundles through the same validation and
        // null-prototype storage path as runtime LocaleSource bundles.
        if (options.resume?.localeBundles) {
            for (const [rawTag, bundle] of Object.entries(
                options.resume.localeBundles,
            )) {
                const tag = isValidBcp47Tag(rawTag)
                    ? normalizeBcp47Tag(rawTag)
                    : rawTag;
                this._installRuntimeLocaleBundle(tag, bundle);
            }
        }

        // Kick off initial LocaleSource bundle loading when configured (10 §3.3),
        // including in server mode so SSR renders localized strings and exportState()
        // includes `localeBundles`.
        const initialLocalePromise = this.schema.schema.localeSourceId
            ? this._loadLocaleChain(this._locale, true)
            : null;

        // Resume persisted state or perform initial entity load (09 §2, §7).
        if (options.resume !== undefined) {
            this._applyResumeState(options.resume);
            this._dynamicGroups.init();
            if (this._dynamicGroups.hasPending()) {
                this._phase = "loading";
                this.ready = this._dynamicGroups.awaitPending().then(() => {
                    if (this._disposed) return;
                    this._phase = "ready";
                    this._invalidateAll();
                    this._notifyAll();
                });
            } else {
                this._phase = "ready";
                this.ready = Promise.resolve();
            }
        } else {
            this._dynamicGroups.init();
            const loadCfg = this.schema.schema.load;
            if (
                loadCfg &&
                loadCfg.entitySourceId &&
                options.values === undefined
            ) {
                this._phase = "loading";
                this.ready = this._performInitialLoad(loadCfg);
            } else if (this._dynamicGroups.hasPending()) {
                this._phase = "loading";
                this.ready = this._dynamicGroups.awaitPending().then(() => {
                    if (this._disposed) return;
                    this._phase = "ready";
                    this._invalidateAll();
                    this._notifyAll();
                });
            } else {
                this._phase = "ready";
                this.ready = Promise.resolve();
            }
        }
        if (initialLocalePromise !== null) {
            const baseReady = this.ready;
            this.ready = Promise.all([baseReady, initialLocalePromise]).then(
                () => undefined,
            );
        }

        if (this._parentScope) {
            this._attachParentScopeSync(this._parentScope);
        }
    }

    private _initPlugins(
        registry: AnyRegistry | undefined,
        pluginOptions: Readonly<Record<string, unknown>> | undefined,
    ): void {
        if (pluginOptions) {
            for (const [name, opt] of Object.entries(pluginOptions)) {
                if (opt === false) continue;
                if (!registry || !registry.plugins.has(name)) {
                    throw new EngineDiagnosticError(
                        "E_PLUGIN_MISSING",
                        `Plugin '${name}' was configured in options.plugins but is not registered in the registry.`,
                        { plugin: name },
                    );
                }
            }
        }
        const installedBuiltInMembers = new Set<string>();
        if (registry) {
            // Collect enabled plugins in registration order.
            const enabled: Array<
                readonly [
                    string,
                    PluginFactory<string, unknown, Record<string, unknown>>,
                ]
            > = [];
            const enabledNames = new Set<string>();
            for (const [name, factory] of registry.plugins.entries()) {
                const opt = pluginOptions?.[name];
                if (opt === false) continue;
                enabled.push([
                    name,
                    factory as PluginFactory<
                        string,
                        unknown,
                        Record<string, unknown>
                    >,
                ]);
                enabledNames.add(name);
            }

            // Verify `requires` dependencies before instantiating any plugin.
            for (const [name, factory] of enabled) {
                if (!factory.requires) continue;
                for (const req of factory.requires) {
                    if (!enabledNames.has(req)) {
                        throw new EngineDiagnosticError(
                            "E_PLUGIN_MISSING",
                            `Plugin '${name}' requires plugin '${req}', which is not registered or was disabled.`,
                            { plugin: name, required: req },
                        );
                    }
                }
            }

            // Instantiate each enabled plugin with its scoped PluginContext.
            try {
                for (const [name, factory] of enabled) {
                    const privileged = Boolean(
                        factory.privileged && isBuiltInPluginName(name),
                    );
                    const rawOpt = pluginOptions?.[name];
                    const pluginOpt = rawOpt === true ? undefined : rawOpt;
                    const ownedOrigins = new Set<string>();

                    const pluginStore = createPluginStore(name, privileged, {
                        store: this.store,
                        isDisposed: () => this._disposed,
                        isOriginRegistered: (origin) => {
                            if (privileged && isCoreOrigin(origin)) return true;
                            return ownedOrigins.has(origin);
                        },
                        getSlice: (sliceName) =>
                            (this.store.snapshot().plugins[sliceName] as
                                | Json
                                | undefined) ?? null,
                        setSlice: (sliceName, next, origin) => {
                            this.store.setPluginSlice(sliceName, next, origin);
                        },
                        getSliceOwner: (sliceName) =>
                            this._registeredPluginSlices.get(sliceName),
                        onValuesCommitted: (paths, origin) => {
                            for (const p of paths) {
                                this._afterDataWrite(p, origin);
                            }
                        },
                        setNotices: (path, source, list) => {
                            const rk = this._toRowKeyPath(path);
                            const resolved: Notice[] = list.map((n) => {
                                const detail = this._resolveTextDetailed(
                                    n.message,
                                );
                                const notice: Notice = {
                                    source,
                                    rule: `plugin:${name}`,
                                    message: detail.text,
                                    severity: n.severity ?? "error",
                                    ...(n.code !== undefined
                                        ? { code: n.code }
                                        : {}),
                                    ...(n.subPath !== undefined
                                        ? { subPath: n.subPath }
                                        : {}),
                                };
                                attachNoticeConfirmationMeta(notice, {
                                    template: n.message,
                                    ...(detail.params
                                        ? { params: detail.params }
                                        : {}),
                                });
                                return notice;
                            });
                            const changed =
                                source === "component" || source === "plugin"
                                    ? this._notices.setComponent(
                                          rk,
                                          `plugin:${name}`,
                                          resolved,
                                      )
                                    : this._notices.setSource(
                                          rk,
                                          source,
                                          resolved,
                                      );
                            if (changed) {
                                this._invalidateNode(path);
                                this._notifyNode(path);
                                this._notifyForm();
                            }
                        },
                    });

                    const ctx: PluginContext = {
                        engine: this as unknown as FormEngine,
                        store: pluginStore as unknown as PluginContext["store"],
                        origins: {
                            register: (
                                originName: string,
                                policy: OriginPolicy,
                            ) => {
                                if (this._disposed) return;
                                if (
                                    !privileged &&
                                    !originName.startsWith("x-")
                                ) {
                                    throw new EngineDiagnosticError(
                                        "E_PLUGIN_CONFLICT",
                                        `Plugin '${name}' may only register origins starting with 'x-' (got '${originName}').`,
                                        { plugin: name, origin: originName },
                                    );
                                }
                                const cfg = {
                                    name: originName as CustomOrigin,
                                    extends: "host" as const,
                                    overrides: {
                                        triggersEffects: policy.triggersEffects,
                                        runsReconciler: policy.runsReconciler,
                                        marksTouched: policy.marksTouched,
                                        clearsComputedOverride:
                                            policy.clearsComputedOverride,
                                        setsComputedOverride:
                                            policy.setsComputedOverride,
                                        emitsValueEvent: policy.emitsValueEvent,
                                        clearsDirty: policy.clearsDirty,
                                        updatesBaseline: policy.updatesBaseline,
                                        ...(policy.invalidate !== undefined
                                            ? { invalidate: policy.invalidate }
                                            : {}),
                                        ...(policy.history !== undefined
                                            ? { history: policy.history }
                                            : {}),
                                    },
                                };
                                if (
                                    privileged &&
                                    !originName.startsWith("x-")
                                ) {
                                    this.store.origins.registerPrivileged(cfg);
                                } else {
                                    this.store.origins.register(cfg);
                                }
                                ownedOrigins.add(originName);
                            },
                        },
                        meta: {
                            slice: <T extends Json>(
                                sliceName: `${string}-${string}`,
                                init: T,
                            ): Slice<T, `${string}-${string}`> => {
                                if (this._disposed) {
                                    return {
                                        name: sliceName,
                                        init,
                                        get: (): T => {
                                            const plugins =
                                                this.store.snapshot().plugins;
                                            return (
                                                Object.hasOwn(
                                                    plugins,
                                                    sliceName,
                                                )
                                                    ? plugins[sliceName]
                                                    : init
                                            ) as T;
                                        },
                                    };
                                }
                                if (
                                    !privileged &&
                                    !sliceName.startsWith(`${name}-`)
                                ) {
                                    throw new EngineDiagnosticError(
                                        "E_PLUGIN_CONFLICT",
                                        `Plugin '${name}' meta slice '${sliceName}' must be prefixed with '${name}-'.`,
                                        { plugin: name, slice: sliceName },
                                    );
                                }
                                if (
                                    this._registeredPluginSlices.has(sliceName)
                                ) {
                                    throw new EngineDiagnosticError(
                                        "E_PLUGIN_CONFLICT",
                                        `Meta slice '${sliceName}' is already registered.`,
                                        { plugin: name, slice: sliceName },
                                    );
                                }
                                this._registeredPluginSlices.set(
                                    sliceName,
                                    name,
                                );
                                this.store.setPluginSlice(
                                    sliceName,
                                    init,
                                    "host",
                                );
                                return {
                                    name: sliceName,
                                    init,
                                    get: (): T => {
                                        const plugins =
                                            this.store.snapshot().plugins;
                                        return (
                                            Object.hasOwn(plugins, sliceName)
                                                ? plugins[sliceName]
                                                : init
                                        ) as T;
                                    },
                                };
                            },
                        },
                        use: (hooks: CommitHooks) => {
                            if (this._disposed) return;
                            const off = this.store.addCommitHook(hooks);
                            this._disposeHooks.push(off);
                        },
                        submission: {
                            on: (event: SubmitHookEvent, fn: SubmitHook) => {
                                if (this._disposed) return;
                                const list = this._submitHooks[event];
                                list.push(fn);
                                this._disposeHooks.push(() => {
                                    const idx = list.indexOf(fn);
                                    if (idx !== -1) list.splice(idx, 1);
                                });
                            },
                        },
                        notices: {
                            set: (
                                key: string,
                                list: readonly NoticeInput[],
                            ) => {
                                if (this._disposed) return;
                                const ownerKey = `${name}:${key}`;
                                if (list.length === 0) {
                                    this._pluginFormNotices.delete(ownerKey);
                                } else {
                                    const resolved: Notice[] = list.map((n) => {
                                        const detail =
                                            this._resolveTextDetailed(
                                                n.message,
                                            );
                                        const notice: Notice = {
                                            source: "plugin",
                                            rule: ownerKey,
                                            message: detail.text,
                                            severity: n.severity ?? "error",
                                            ...(n.code !== undefined
                                                ? { code: n.code }
                                                : {}),
                                            ...(n.subPath !== undefined
                                                ? { subPath: n.subPath }
                                                : {}),
                                        };
                                        attachNoticeConfirmationMeta(notice, {
                                            template: n.message,
                                            ...(detail.params
                                                ? { params: detail.params }
                                                : {}),
                                        });
                                        return notice;
                                    });
                                    this._pluginFormNotices.set(
                                        ownerKey,
                                        resolved,
                                    );
                                }
                                this._refreshPluginFormNotices();
                            },
                        },
                        controllers: {
                            extend: (create, opts) => {
                                if (this._disposed) return;
                                this._controllerExtensions.push({
                                    pluginName: name,
                                    ...(opts?.fieldTypes
                                        ? { fieldTypes: opts.fieldTypes }
                                        : {}),
                                    create,
                                });
                            },
                        },
                        text: {
                            setFormat: (f: TextFormat) => {
                                if (this._disposed) return;
                                if (this._textFormat !== undefined) {
                                    throw new EngineDiagnosticError(
                                        "E_PLUGIN_CONFLICT",
                                        `Text formatter already registered; plugin '${name}' cannot register a second formatter.`,
                                        { plugin: name },
                                    );
                                }
                                this._textFormat = f;
                            },
                            messages: (m: Readonly<Record<string, Text>>) => {
                                if (this._disposed) return;
                                for (const [k, v] of Object.entries(m)) {
                                    this._pluginMessages[k] = v;
                                }
                            },
                        },
                        onReveal: (
                            fn: (path: DataPath) => void | Promise<void>,
                        ) => {
                            if (this._disposed) return;
                            this._revealHooks.push(fn);
                            this._disposeHooks.push(() => {
                                const idx = this._revealHooks.indexOf(fn);
                                if (idx !== -1)
                                    this._revealHooks.splice(idx, 1);
                            });
                        },
                        onReconcile: (fn: () => void) => {
                            if (this._disposed) return () => {};
                            this._reconcileListeners.add(fn);
                            const off = (): void => {
                                this._reconcileListeners.delete(fn);
                                const idx = this._disposeHooks.indexOf(off);
                                if (idx !== -1)
                                    this._disposeHooks.splice(idx, 1);
                            };
                            this._disposeHooks.push(off);
                            return off;
                        },
                        emitDiagnostic: (diag: Diagnostic) => {
                            if (this._disposed) return;
                            this._diagnosticsMut.push(diag);
                            this._emitProbe({
                                type: "diagnostic",
                                diagnostic: diag,
                            });
                        },
                        isDisposed: () => this._disposed,
                        onDispose: (fn: () => void) => {
                            if (this._disposed) return;
                            this._disposeHooks.push(fn);
                        },
                    };

                    const instance = factory.setup(
                        ctx,
                        pluginOpt,
                    ) as PluginInstance<Record<string, unknown>> | void;
                    if (instance) {
                        this._pluginInstances.set(name, instance);
                    }
                    const methods = instance?.methods ?? {};
                    (this.plugins as Record<string, Record<string, unknown>>)[
                        name
                    ] = methods;

                    if (isBuiltInPluginName(name)) {
                        for (const [memberKey, memberVal] of Object.entries(
                            methods,
                        )) {
                            if (
                                installedBuiltInMembers.has(memberKey) ||
                                memberKey in this
                            ) {
                                throw new EngineDiagnosticError(
                                    "E_PLUGIN_CONFLICT",
                                    `Built-in plugin '${name}' member '${memberKey}' collides with an existing engine member.`,
                                    { plugin: name, member: memberKey },
                                );
                            }
                            installedBuiltInMembers.add(memberKey);
                            (this as unknown as Record<string, unknown>)[
                                memberKey
                            ] = memberVal;
                        }
                    }
                }
            } catch (err) {
                for (const fn of this._disposeHooks.splice(0)) {
                    try {
                        fn();
                    } catch {
                        // Preserve the original plugin installation error.
                    }
                }
                throw err;
            }
        }

        // Install runtime E_PLUGIN_MISSING stubs for uninstalled built-in plugin
        // members (docs/design/18-api-reference.md §5).
        const missingStubs: ReadonlyArray<
            readonly [string, string, string, "getter" | "method"]
        > = [
            [
                "history",
                "history",
                "@formgraph/engine/plugins/history",
                "getter",
            ],
            [
                "snapshot",
                "drafts",
                "@formgraph/engine/plugins/drafts",
                "method",
            ],
            ["restore", "drafts", "@formgraph/engine/plugins/drafts", "method"],
            ["wizard", "wizard", "@formgraph/plugins/wizard", "method"],
            ["debug", "debug", "@formgraph/engine/plugins/debug", "getter"],
        ];
        for (const [member, pluginName, importPath, kind] of missingStubs) {
            if (installedBuiltInMembers.has(member) || member in this) continue;
            const throwMissing = (): never => {
                throw new EngineDiagnosticError(
                    "E_PLUGIN_MISSING",
                    `Built-in plugin '${pluginName}' is not registered. Import it from '${importPath}' and register it on the registry.`,
                    { plugin: pluginName, member, import: importPath },
                );
            };
            if (kind === "getter") {
                Object.defineProperty(this, member, {
                    configurable: true,
                    enumerable: false,
                    get: throwMissing,
                });
            } else {
                Object.defineProperty(this, member, {
                    configurable: true,
                    enumerable: false,
                    value: throwMissing,
                });
            }
        }
    }

    private _refreshPluginFormNotices(): void {
        this._syncFormNotices();
        this._formSnapshot = null;
        this._notifyForm();
    }

    private _syncFormNotices(): void {
        const combined: Notice[] = [...this._externalFormNotices];
        for (const list of this._pluginFormNotices.values()) {
            for (const n of list) {
                combined.push(n);
            }
        }
        this._notices.setFormNotices(combined);
    }

    private _applyStaticDefaults(target: Record<string, Json>): void {
        // Collect literal defaults for both fields and arrays, ordered by wildcard
        // depth so parent arrays are populated before nested arrays and fields
        // inside nested array rows (e.g. orders -> orders[*].lines -> orders[*].lines[*].sku).
        const byDepth = new Map<
            number,
            Array<{ schemaPath: SchemaPath; value: Json }>
        >();
        let maxDepth = 0;

        for (const node of this.schema.nodes.values()) {
            if (!node.isDataNode) continue;
            if (node.kind !== "field" && node.kind !== "array") continue;
            const dv = (node.node as { readonly defaultValue?: unknown })
                .defaultValue;
            if (dv === undefined || isExpressionValue(dv)) continue;

            let depth = 0;
            let idx = 0;
            while (true) {
                const found = node.schemaPath.indexOf("[*]", idx);
                if (found === -1) break;
                depth += 1;
                idx = found + 3;
            }
            if (depth > maxDepth) maxDepth = depth;
            let list = byDepth.get(depth);
            if (!list) {
                list = [];
                byDepth.set(depth, list);
            }
            list.push({ schemaPath: node.schemaPath, value: dv as Json });
        }

        for (let depth = 0; depth <= maxDepth; depth++) {
            const entries = byDepth.get(depth);
            if (!entries) continue;
            for (const entry of entries) {
                if (depth === 0) {
                    setNestedDefault(
                        target,
                        entry.schemaPath.split("."),
                        entry.value,
                    );
                } else {
                    this._applyWildcardDefault(
                        target,
                        entry.schemaPath,
                        entry.value,
                    );
                }
            }
        }
    }

    private _applyWildcardDefault(
        root: Record<string, Json>,
        schemaPath: string,
        value: Json,
    ): void {
        const starIdx = schemaPath.indexOf("[*]");
        if (starIdx === -1) {
            if (schemaPath.length > 0) {
                setNestedDefault(root, schemaPath.split("."), value);
            }
            return;
        }
        const arrPath = schemaPath.slice(0, starIdx);
        const rest = schemaPath.slice(starIdx + 3);
        const arr = readPathFromObject(root, asDataPath(arrPath));
        if (!Array.isArray(arr)) return;
        const subPath = rest.startsWith(".") ? rest.slice(1) : rest;
        if (!subPath) return;
        for (const row of arr) {
            if (
                row !== null &&
                typeof row === "object" &&
                !Array.isArray(row)
            ) {
                this._applyWildcardDefault(
                    row as Record<string, Json>,
                    subPath,
                    value,
                );
            }
        }
    }

    // ─── Probes & Inspection ──────────────────────────────────────────

    attachProbe(listener: (event: CoreProbeEvent) => void): EngineUnsubscribe {
        const offEngine = this._inspection.attachProbe(listener);
        const offStore = this.store.inspection.attachProbe(listener);
        return () => {
            offEngine();
            offStore();
        };
    }

    private _emitProbe(
        event: Omit<
            CoreProbeEvent,
            "revision" | "version" | "origin" | "entryCount"
        >,
    ): void {
        if (!this._inspection.active) return;
        this._inspection.emit({
            ...event,
            revision: this.store.getRevision(),
            version: this.store.getVersion(),
            origin: "host",
            entryCount: 0,
        });
    }

    // ─── Context & Values ─────────────────────────────────────────────

    getContext(): Readonly<Record<string, Json>> {
        return this._context;
    }

    setContext(patch: Readonly<Record<string, Json>>): void {
        if (this._disposed) return;
        const changed: string[] = [];
        for (const key of Object.keys(patch)) {
            if (this._context[key] !== patch[key]) {
                this._context[key] = patch[key]!;
                changed.push(key);
            }
        }
        if (changed.length === 0) {
            return;
        }
        this._asyncValidation.clearCache();
        for (const k of changed) {
            this._pendingContextKeys.add(k);
        }
        this._options.onEnvironmentChange("context");
        this._flushIfNotBatched();
    }

    getValues(): V {
        return this.store.getValue(ROOT_DATA_PATH) as V;
    }

    getValue<P extends Paths>(path: P): ValueAt<V, P> | undefined;
    getValue(path: DataPath | string): Json;
    getValue(path: DataPath | string): unknown {
        return this.store.getValue(asDataPath(path)) as Json;
    }

    setValue<P extends Paths>(
        path: P,
        value: ValueAt<V, P>,
        opts?: { readonly origin?: WriteOrigin; readonly runEffects?: boolean },
    ): void;
    setValue<P extends DataPath | string>(
        path: P extends Paths ? never : P,
        value: Json,
        opts?: { readonly origin?: WriteOrigin; readonly runEffects?: boolean },
    ): void;
    setValue(
        path: DataPath | string,
        value: unknown,
        opts?: { readonly origin?: WriteOrigin; readonly runEffects?: boolean },
    ): void {
        if (this._disposed) return;
        const origin: WriteOrigin = opts?.origin ?? "user";
        const dp = asDataPath(path);
        const node = this._getEffectiveNodeForDataPath(dp);
        if (this._submitLocked) {
            const isPendingPluginWrite =
                origin === "host" &&
                this._awaitingPendingFields &&
                node?.kind === "field" &&
                Boolean(
                    node.fieldType &&
                    this._fieldTypes.get(node.fieldType)?.pending,
                );
            if (!isPendingPluginWrite) {
                this._assertNotSubmitLocked();
            } else {
                this._pendingFieldWroteDuringSubmit = true;
            }
        }
        const runEffects = opts?.runEffects !== false;
        const prev = this.store.getValue(dp);
        // Non-overridable computed fields are implicitly read-only (07 §4).
        if (
            node?.kind === "field" &&
            node.facets.computed &&
            !(node.node as Field).computed?.overridable &&
            (origin === "user" || origin === "host" || origin === "effect")
        ) {
            return;
        }
        const onSelectEffects =
            runEffects &&
            (origin === "user" || origin === "host") &&
            node?.kind === "field" &&
            !isOptionDepEmpty(value)
                ? (
                      node.node as Field & {
                          readonly onSelect?: readonly Effect[];
                      }
                  ).onSelect
                : undefined;

        if (onSelectEffects && onSelectEffects.length > 0 && node) {
            const selectedOpt = this._options.getResolvedOptionByValue(
                dp,
                node,
                value as Json,
            );
            if (selectedOpt !== undefined) {
                this._runReverseFillBatch(
                    dp,
                    node,
                    value,
                    origin,
                    selectedOpt,
                    onSelectEffects,
                );
                return;
            }
        }

        const prevOverridden = this.store.isOverridden(dp);
        this.store.setValue(dp, value, origin);
        const next = this.store.getValue(dp);
        if (origin === "user") {
            const rk = this._toRowKeyPath(dp);
            if (!isOptionDepEmpty(prev) && isOptionDepEmpty(next)) {
                this._userCleared.add(rk);
            } else if (!isOptionDepEmpty(next)) {
                this._userCleared.delete(rk);
            }
        }
        if (prev === next) {
            const overriddenChanged =
                prevOverridden !== this.store.isOverridden(dp);
            if (this._batchDepth > 0) {
                this._pendingClearNoticePaths.add(dp);
                this._pendingChangedPaths.add(dp);
            } else {
                const rk = this._toRowKeyPath(dp);
                const cleared = this._notices.setSource(rk, "input", []);
                if (cleared || overriddenChanged) {
                    this._invalidateNode(dp);
                    this._notifyNode(dp);
                    this._notifyForm();
                }
            }
            return;
        }
        this._afterDataWrite(dp, origin, undefined, runEffects);
    }

    awaitPendingValidity(): Promise<void> {
        return this._options.awaitPendingValidity();
    }

    batch(fn: () => void): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const savedUserCleared =
            this._batchDepth === 0 ? new Set(this._userCleared) : null;
        this._batchDepth++;
        let committed = false;
        try {
            this.store.batch(fn);
            committed = !this.store.lastTransactionAborted;
        } finally {
            this._batchDepth--;
            if (this._batchDepth === 0) {
                if (committed) {
                    if (this._pendingElementPrune) {
                        this._pendingElementPrune = false;
                        this._pruneRemovedElements();
                    }
                    this._runTick();
                } else {
                    this._pendingElementPrune = false;
                    if (savedUserCleared !== null) {
                        this._userCleared.clear();
                        for (const rk of savedUserCleared) {
                            this._userCleared.add(rk);
                        }
                    }
                    this._discardPendingTick();
                }
            }
        }
    }

    touch(
        path: DataPath | string,
        opts?: { readonly validate?: boolean },
    ): void {
        if (this._disposed) return;
        const dp = asDataPath(path);
        this.store.setTouched(dp, true);
        if (opts?.validate !== false) {
            this._validateOnBlur(dp);
        }
        this._invalidateNode(dp);
        this._notifyNode(dp);
        this._notifyForm();
    }

    focus(path: DataPath | string | null): void {
        if (this._disposed) return;
        const next = path === null ? null : asDataPath(path);
        if (this._focusedPath === next) return;
        const prev = this._focusedPath;
        this._focusedPath = next;
        this.store.setFocused(next);
        if (prev !== null) {
            this._invalidateField(prev);
            this._notifyField(prev);
        }
        if (next !== null) {
            this._invalidateField(next);
            this._notifyField(next);
        }
    }

    reset(nextValues?: Readonly<Record<string, Json>>): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        if (nextValues !== undefined) {
            this.store.load({ ...nextValues });
            this.store.setFocused(null);
        } else {
            this.store.reset(ROOT_DATA_PATH);
        }
        for (const disposers of this._extensionDisposers.values()) {
            for (const fn of disposers) {
                try {
                    fn();
                } catch {
                    // Best-effort cleanup on reset.
                }
            }
        }
        this._extensionDisposers.clear();
        this._rowExtensions.clear();
        this._fieldControllers.clear();
        this._focusedPath = null;
        this._externalFormNotices = [];
        this._pluginFormNotices.clear();
        this._notices.clearAll();
        this._groupChildNotices.clear();
        this._busyReporters.clear();
        this._deferredTargets = [];
        this._validatedTrigger.clear();
        this._submitted = false;
        this._lastSubmitError = null;
        this._phase = "ready";
        this._userCleared.clear();
        this._asyncValidation.resetAll();
        this._options.resetAll();
        this._flags.clear();
        this._evaluateAllExpressionDefaultsAndComputeds();
        this._initializeAllOptions();
        this._evaluateAllConditions();
        this._invalidateAll();
        this._options.notifyAll();
        this._notifyAll();
    }

    revert(path?: DataPath | string): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        if (path !== undefined) {
            const dp = asDataPath(path);
            this.store.revert(dp);
            this._afterDataWrite(dp, "host");
        } else {
            this.store.revert(ROOT_DATA_PATH);
            this._externalFormNotices = [];
            this._pluginFormNotices.clear();
            this._notices.clearAll();
            this._groupChildNotices.clear();
            this._deferredTargets = [];
            this._validatedTrigger.clear();
            this._options.resetAll();
            this._evaluateAllExpressionDefaultsAndComputeds();
            this._initializeAllOptions();
            this._flags.clear();
            this._evaluateAllConditions();
            this._invalidateAll();
            this._options.notifyAll();
            this._notifyAll();
        }
    }

    isOverridden(path: DataPath | string): boolean {
        return this.store.isOverridden(asDataPath(path));
    }

    getAssetStore(id: string): unknown {
        return this._assetStores.get(id);
    }

    // ─── Array Operations ─────────────────────────────────────────────

    setRow(
        path: DataPath | string,
        target: number | RowKey,
        value: Json,
        opts?: ArrayMutationOptions,
    ): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const dp = asDataPath(path);
        const handle = this.store.array(dp);
        const index =
            typeof target === "string" ? handle.indexOf(target) : target;
        if (index < 0) {
            throw new EngineDiagnosticError(
                "E_UNKNOWN_PATH",
                `Array row '${String(target)}' not found in '${dp}'.`,
                { path: dp, target },
            );
        }
        handle.set(index, value);
        if (this.store.lastTransactionAborted) return;
        const runEffects = opts?.runEffects !== false;
        const rowDp = asDataPath(`${dp}[${String(index)}]`);
        const prevDepth = this._batchDepth;
        this._batchDepth += 1;
        try {
            this._afterArrayChange(dp, true, runEffects);
            this._afterDataWrite(rowDp, "user", null, runEffects);
        } finally {
            this._batchDepth = prevDepth;
        }
        this._flushIfNotBatched();
    }

    appendRow(
        path: DataPath | string,
        row?: Json,
        opts?: ArrayMutationOptions,
    ): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const dp = asDataPath(path);
        const handle = this.store.array(dp);
        handle.insert(handle.rows().length, row !== undefined ? row : {});
        if (this.store.lastTransactionAborted) return;
        this._afterArrayChange(dp, true, opts?.runEffects !== false);
    }

    insertRow(
        path: DataPath | string,
        index: number,
        row?: Json,
        opts?: ArrayMutationOptions,
    ): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const dp = asDataPath(path);
        this.store.array(dp).insert(index, row !== undefined ? row : {});
        if (this.store.lastTransactionAborted) return;
        this._afterArrayChange(dp, true, opts?.runEffects !== false);
    }

    removeRow(
        path: DataPath | string,
        index: number,
        opts?: ArrayMutationOptions,
    ): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const dp = asDataPath(path);
        this.store.array(dp).remove(index);
        this._afterArrayChange(dp, true, opts?.runEffects !== false);
    }

    moveRow(
        path: DataPath | string,
        from: number,
        to: number,
        opts?: ArrayMutationOptions,
    ): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const dp = asDataPath(path);
        this.store.array(dp).move(from, to);
        this._afterArrayChange(dp, true, opts?.runEffects !== false);
    }

    swapRows(
        path: DataPath | string,
        a: number,
        b: number,
        opts?: ArrayMutationOptions,
    ): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const dp = asDataPath(path);
        if (a === b) return;
        const arr = this.store.getValue(dp);
        if (
            !Array.isArray(arr) ||
            a < 0 ||
            b < 0 ||
            a >= arr.length ||
            b >= arr.length
        ) {
            return;
        }
        const handle = this.store.array(dp);
        this.store.batch(() => {
            const lo = Math.min(a, b);
            const hi = Math.max(a, b);
            handle.move(hi, lo);
            if (hi - lo > 1) {
                handle.move(lo + 1, hi);
            }
        });
        this._afterArrayChange(dp, true, opts?.runEffects !== false);
    }

    // ─── External Notices & Confirmation Gates ────────────────────────

    setExternalErrors(
        errors: ReadonlyArray<{
            readonly path?: DataPath | string;
            readonly message: string;
            readonly severity?: Severity;
            readonly code?: string;
            readonly subPath?: string;
            readonly _template?: Text;
            readonly _params?: Readonly<Record<string, Json>>;
        }>,
    ): void {
        if (this._disposed) return;
        const byKey = new Map<RowKeyPath, Notice[]>();
        const formNotices: Notice[] = [];
        const touchedPaths = new Set<DataPath>();

        for (const err of errors) {
            const notice: Notice = {
                source: "external",
                rule: "external",
                message: err.message,
                severity: err.severity ?? "error",
                ...(err.code !== undefined ? { code: err.code } : {}),
                ...(err.subPath !== undefined ? { subPath: err.subPath } : {}),
            };
            if (err._template !== undefined) {
                attachNoticeConfirmationMeta(notice, {
                    template: err._template,
                    ...(err._params !== undefined
                        ? { params: err._params }
                        : {}),
                });
            }
            if (!err.path) {
                formNotices.push(notice);
            } else {
                const dp = asDataPath(err.path);
                const rk = this._toRowKeyPath(dp);
                let list = byKey.get(rk);
                if (!list) {
                    list = [];
                    byKey.set(rk, list);
                }
                list.push(notice);
                touchedPaths.add(dp);
            }
        }

        // Clear prior field-level external notices not present in the new set.
        this._notices.clearExternalMatching((rk) => {
            if (byKey.has(rk)) return false;
            const candidate = this._fromRowKeyPath(rk);
            if (candidate !== null) touchedPaths.add(candidate);
            return true;
        });

        this._externalFormNotices = formNotices;
        this._syncFormNotices();
        for (const [rk, list] of byKey) {
            this._notices.setSource(rk, "external", list);
        }
        for (const dp of touchedPaths) {
            this._invalidateNode(dp);
        }
        this._formSnapshot = null;
        for (const dp of touchedPaths) {
            this._notifyNode(dp);
        }
        this._notifyForm();
    }

    confirmGate(gate: string): void {
        if (this._disposed) return;
        this._notices.confirm(gate, (rk) => this._isRowKeyEligible(rk));
        this._notifyForm();
    }

    unconfirmGate(gate: string): void {
        if (this._disposed) return;
        this._notices.unconfirm(gate);
        this._notifyForm();
    }

    // ─── Validation Entry Points ──────────────────────────────────────

    validate(path?: DataPath | string): ValidateResult {
        const targets: DataPath[] =
            path !== undefined
                ? [asDataPath(path)]
                : this._allConcreteDataPaths();

        for (const dp of targets) {
            this._runSyncForPath(dp, "validate");
            this._runSyncComponentValidators(dp);
        }
        for (const dp of targets) {
            this._invalidateNode(dp);
        }
        this._formSnapshot = null;
        for (const dp of targets) {
            this._notifyNode(dp);
        }
        this._notifyForm();

        const metrics = this._notices.computeFormMetrics((rk) =>
            this._isRowKeyEligible(rk),
        );
        const allNotices = this.summary();
        return {
            valid: metrics.counts.error === 0,
            counts: metrics.counts,
            notices: allNotices,
        };
    }

    async validateSubtree(
        predicate: (path: DataPath) => boolean,
        opts?: { readonly confirm?: boolean },
    ): Promise<SubtreeValidationResult> {
        if (this._disposed) {
            return { valid: false, reason: "invalid", notices: [] };
        }
        const signal: { aborted: boolean } = { aborted: false };
        let resolveDisposed!: () => void;
        const disposedPromise = new Promise<"disposed">((resolve) => {
            resolveDisposed = () => resolve("disposed");
        });
        const onDisposeHook = (): void => {
            signal.aborted = true;
            resolveDisposed();
        };
        this._disposeHooks.push(onDisposeHook);
        const removeDisposeHook = (): void => {
            const idx = this._disposeHooks.indexOf(onDisposeHook);
            if (idx !== -1) this._disposeHooks.splice(idx, 1);
        };
        const awaitUnlessDisposed = async <T>(
            promise: Promise<T>,
        ): Promise<boolean> => {
            const outcome = await Promise.race([
                promise.then(() => "done" as const),
                disposedPromise,
            ]);
            return outcome === "disposed" || this._disposed;
        };

        try {
            const isRowKeyUnderStep = (rk: RowKeyPath): boolean => {
                const dp = this._fromRowKeyPath(rk);
                return dp !== null && predicate(dp);
            };

            if (
                this._dynamicGroups.hasPending() &&
                (await awaitUnlessDisposed(this._dynamicGroups.awaitPending()))
            ) {
                return { valid: false, reason: "invalid", notices: [] };
            }
            const dgErrors = this._dynamicGroups
                .getBlockingErrors()
                .filter((e) => predicate(e.path));
            if (dgErrors.length > 0) {
                const notices = dgErrors.map((e) => ({
                    path: e.path,
                    severity: "error" as const,
                    source: "group" as const,
                    rule: "schema",
                    message: e.diagnostic.message,
                    code: e.diagnostic.code,
                }));
                return { valid: false, reason: "invalid", notices };
            }

            const snapshotStepValues = (
                targets: readonly DataPath[],
            ): ReadonlyArray<readonly [DataPath, unknown]> =>
                targets.map((dp) => [dp, this.store.getValue(dp)] as const);

            let settled = false;
            for (let pass = 0; pass < 3; pass++) {
                const passEpoch = this._asyncValidation.getCacheEpoch();
                const stepTargets =
                    this._allConcreteDataPaths().filter(predicate);
                const before = snapshotStepValues(stepTargets);
                for (const dp of stepTargets) {
                    this._runSyncForPath(dp, "validate");
                }
                if (
                    await awaitUnlessDisposed(
                        this._runAsyncComponentValidators(
                            signal,
                            predicate,
                            "next",
                        ),
                    )
                ) {
                    return { valid: false, reason: "invalid", notices: [] };
                }
                for (const dp of stepTargets) {
                    this._invalidateNode(dp);
                }
                this._formSnapshot = null;
                for (const dp of stepTargets) {
                    this._notifyNode(dp);
                }
                this._notifyForm();

                if (
                    await awaitUnlessDisposed(
                        this._options.awaitPendingValidity(isRowKeyUnderStep),
                    )
                ) {
                    return { valid: false, reason: "invalid", notices: [] };
                }
                if (
                    await awaitUnlessDisposed(
                        this._asyncValidation.awaitPending(
                            undefined,
                            isRowKeyUnderStep,
                        ),
                    )
                ) {
                    return { valid: false, reason: "invalid", notices: [] };
                }
                if (
                    this._fieldTypes.size > 0 &&
                    (await awaitUnlessDisposed(
                        this._awaitPendingFields(signal, predicate),
                    ))
                ) {
                    return { valid: false, reason: "invalid", notices: [] };
                }

                const afterTargets =
                    this._allConcreteDataPaths().filter(predicate);
                const changed =
                    afterTargets.length !== before.length ||
                    before.some(
                        ([dp, val], i) =>
                            afterTargets[i] !== dp ||
                            !deepEqual(this.store.getValue(dp), val),
                    );
                const invalidated =
                    this._asyncValidation.getCacheEpoch() !== passEpoch;
                if (!changed && !invalidated) {
                    settled = true;
                    break;
                }
            }
            if (!settled) {
                return { valid: false, reason: "pending", notices: [] };
            }

            if (this._fieldTypes.size > 0) {
                const scan = this._scanPendingFields();
                const stepFailed = scan.failed.filter(predicate);
                if (stepFailed.length > 0) {
                    const failedNotices: Array<
                        Notice & { readonly path: DataPath }
                    > = stepFailed.map((dp) => ({
                        path: dp,
                        severity: "error",
                        source: "sync",
                        rule: "asset",
                        message: "Upload failed.",
                        code: "E_ASSET_FAILED",
                    }));
                    return {
                        valid: false,
                        reason: "invalid",
                        notices: failedNotices,
                    };
                }
            }

            const stepNotices = this.summary().filter((n) => predicate(n.path));
            const metrics = this._notices.computeFormMetrics((rk) => {
                const dp = this._fromRowKeyPath(rk);
                return (
                    dp !== null && predicate(dp) && this._isRowKeyEligible(rk)
                );
            });
            let hasBlocking = metrics.counts.error > 0;
            let needsConfirm = false;
            for (const state of Object.values(metrics.gates)) {
                if (state.count === 0) continue;
                if (state.policy === "block") {
                    hasBlocking = true;
                } else if (state.policy === "confirm" && !state.confirmed) {
                    needsConfirm = true;
                }
            }

            if (hasBlocking) {
                const touchedPaths: DataPath[] = [];
                for (const dp of this._allConcreteDataPaths()) {
                    if (predicate(dp)) {
                        const node = this._getEffectiveNodeForDataPath(dp);
                        if (node?.kind === "field") {
                            this.store.setTouched(dp, true, "host");
                            touchedPaths.push(dp);
                        }
                    }
                }
                for (const dp of touchedPaths) {
                    this._invalidateNode(dp);
                }
                this._formSnapshot = null;
                for (const dp of touchedPaths) {
                    this._notifyNode(dp);
                }
                this._notifyForm();
                return {
                    valid: false,
                    reason: "invalid",
                    notices: stepNotices,
                };
            }
            if (needsConfirm && !opts?.confirm) {
                return {
                    valid: false,
                    reason: "confirm-required",
                    notices: stepNotices,
                };
            }
            return { valid: true, notices: stepNotices };
        } finally {
            removeDisposeHook();
        }
    }

    private _runSyncComponentValidators(dp: DataPath): void {
        const rk = this._toRowKeyPath(dp);
        const compMap = this._componentValidators.get(rk);
        if (!compMap || compMap.size === 0) {
            return;
        }
        const sp = dataPathToSchemaPath(dp);
        const node = this.graph.getNode(sp);
        if (node) {
            const flags = this._getFlags(dp, node);
            const skipHidden = !flags.visible && !node.policies.validateHidden;
            const skipDisabled =
                flags.disabled && !node.policies.validateDisabled;
            if (skipHidden || skipDisabled) {
                for (const reporter of compMap.keys()) {
                    this._notices.setComponent(rk, reporter, []);
                }
                return;
            }
        }
        const scope = node ? this._buildEvalScope(dp, node) : undefined;
        for (const [reporter, fn] of compMap) {
            try {
                const raw = fn({
                    trigger: "validate",
                    signal: { aborted: false },
                });
                if (
                    raw !== null &&
                    (typeof raw === "object" || typeof raw === "function") &&
                    typeof (raw as { then?: unknown }).then === "function"
                ) {
                    (raw as PromiseLike<unknown>).then(undefined, () => {});
                    this._notices.setComponent(rk, reporter, [
                        {
                            source: "component",
                            rule: reporter,
                            message: "Validation failed",
                            severity: "error",
                        },
                    ]);
                    continue;
                }
                const list = raw as ComponentNotice[] | null | undefined;
                if (!list || list.length === 0) {
                    this._notices.setComponent(rk, reporter, []);
                } else {
                    const mapped: Notice[] = list.map((item) => {
                        const resolved = this._resolveTextDetailed(
                            item.message,
                            scope,
                        );
                        const notice: Notice = {
                            source: "component",
                            rule: reporter,
                            message: resolved.text,
                            severity: item.severity ?? "error",
                            ...(item.code !== undefined
                                ? { code: item.code }
                                : {}),
                            ...(item.subPath !== undefined
                                ? { subPath: item.subPath }
                                : {}),
                        };
                        attachNoticeConfirmationMeta(notice, {
                            ...(resolved.template !== undefined
                                ? { template: resolved.template }
                                : {}),
                            ...(resolved.params !== undefined
                                ? { params: resolved.params }
                                : {}),
                        });
                        return notice;
                    });
                    this._notices.setComponent(rk, reporter, mapped);
                }
            } catch (err) {
                const msg =
                    err instanceof Error ? err.message : "Validation failed";
                this._emitProbe({
                    type: "diagnostic",
                    diagnostic: createDiagnostic(
                        "W_FUNCTION_THREW",
                        "runtime",
                        `Component validator '${reporter}' at '${dp}' threw: ${msg}`,
                    ),
                });
                this._notices.setComponent(rk, reporter, [
                    {
                        source: "component",
                        rule: reporter,
                        message: "Validation failed",
                        severity: "error",
                    },
                ]);
            }
        }
    }

    private _validateSyncForSubmit(): void {
        const targets = this._allConcreteDataPaths();
        for (const dp of targets) {
            this._runSyncForPath(dp, "validate");
        }
        for (const dp of targets) {
            this._invalidateNode(dp);
        }
        this._formSnapshot = null;
        for (const dp of targets) {
            this._notifyNode(dp);
        }
        this._notifyForm();
    }

    private async _runAsyncComponentValidators(
        signal: AbortSignalLike,
        targetFilter?: (dp: DataPath) => boolean,
        trigger: "submit" | "next" | "validate" = "submit",
    ): Promise<boolean> {
        const allTargets = this._allConcreteDataPaths();
        const targets = targetFilter
            ? allTargets.filter(targetFilter)
            : allTargets;
        const tasks: Array<Promise<void>> = [];
        const touchedPaths: DataPath[] = [];
        let staleDiscarded = false;

        for (const dp of targets) {
            const rk = this._toRowKeyPath(dp);
            const compMap = this._componentValidators.get(rk);
            if (!compMap || compMap.size === 0) continue;

            const sp = dataPathToSchemaPath(dp);
            const node = this.graph.getNode(sp);
            if (node) {
                const flags = this._getFlags(dp, node);
                const skipHidden =
                    !flags.visible && !node.policies.validateHidden;
                const skipDisabled =
                    flags.disabled && !node.policies.validateDisabled;
                if (skipHidden || skipDisabled) {
                    for (const reporter of compMap.keys()) {
                        this._notices.setComponent(rk, reporter, []);
                    }
                    touchedPaths.push(dp);
                    continue;
                }
            }
            const scope = node ? this._buildEvalScope(dp, node) : undefined;
            const valueAtStart = this.store.getValue(dp);
            for (const [reporter, fn] of compMap) {
                touchedPaths.push(dp);
                tasks.push(
                    (async () => {
                        try {
                            const list = await fn({
                                trigger,
                                signal,
                            });
                            if (signal.aborted || this._disposed) {
                                return;
                            }
                            if (
                                !deepEqual(
                                    this.store.getValue(dp),
                                    valueAtStart,
                                )
                            ) {
                                staleDiscarded = true;
                                return;
                            }
                            if (!list || list.length === 0) {
                                this._notices.setComponent(rk, reporter, []);
                                return;
                            }
                            const mapped: Notice[] = list.map((item) => {
                                const resolved = this._resolveTextDetailed(
                                    item.message,
                                    scope,
                                );
                                const notice: Notice = {
                                    source: "component",
                                    rule: reporter,
                                    message: resolved.text,
                                    severity: item.severity ?? "error",
                                    ...(item.code !== undefined
                                        ? { code: item.code }
                                        : {}),
                                    ...(item.subPath !== undefined
                                        ? { subPath: item.subPath }
                                        : {}),
                                };
                                attachNoticeConfirmationMeta(notice, {
                                    ...(resolved.template !== undefined
                                        ? { template: resolved.template }
                                        : {}),
                                    ...(resolved.params !== undefined
                                        ? { params: resolved.params }
                                        : {}),
                                });
                                return notice;
                            });
                            this._notices.setComponent(rk, reporter, mapped);
                            if (!this._disposed) {
                                this._invalidateNode(dp);
                                this._formSnapshot = null;
                                this._notifyNode(dp);
                                this._notifyForm();
                            }
                        } catch (err) {
                            if (signal.aborted || this._disposed) {
                                return;
                            }
                            if (
                                !deepEqual(
                                    this.store.getValue(dp),
                                    valueAtStart,
                                )
                            ) {
                                staleDiscarded = true;
                                return;
                            }
                            const msg =
                                err instanceof Error
                                    ? err.message
                                    : "Validation failed";
                            this._emitProbe({
                                type: "diagnostic",
                                diagnostic: createDiagnostic(
                                    "W_FUNCTION_THREW",
                                    "runtime",
                                    `Component validator '${reporter}' at '${dp}' threw: ${msg}`,
                                ),
                            });
                            this._notices.setComponent(rk, reporter, [
                                {
                                    source: "component",
                                    rule: reporter,
                                    message: "Validation failed",
                                    severity: "error",
                                },
                            ]);
                            if (!this._disposed) {
                                this._invalidateNode(dp);
                                this._formSnapshot = null;
                                this._notifyNode(dp);
                                this._notifyForm();
                            }
                        }
                    })(),
                );
            }
        }

        if (tasks.length > 0) {
            await Promise.all(tasks);
        }
        if (touchedPaths.length > 0 && !this._disposed) {
            for (const dp of touchedPaths) {
                this._invalidateNode(dp);
            }
            this._formSnapshot = null;
            for (const dp of touchedPaths) {
                this._notifyNode(dp);
            }
            this._notifyForm();
        }
        return staleDiscarded;
    }

    firstInvalid(): DataPath | null {
        for (const dp of this._allConcreteDataPaths()) {
            const rk = this._toRowKeyPath(dp);
            if (!this._isRowKeyEligible(rk)) continue;
            if (this._notices.getSummary(rk).errors.length > 0) {
                return dp;
            }
        }
        return null;
    }

    summary(): ReadonlyArray<Notice & { readonly path: DataPath }> {
        const out: Array<Notice & { readonly path: DataPath }> = [];
        for (const dp of this._allConcreteDataPaths()) {
            const rk = this._toRowKeyPath(dp);
            if (!this._isRowKeyEligible(rk)) continue;
            for (const n of this._notices.getSummary(rk).notices) {
                out.push({ ...n, path: dp });
            }
        }
        return out;
    }

    // ─── Controllers & Subscriptions ──────────────────────────────────

    resolveNode(
        path: DataPath | SchemaPath | string,
    ): CompiledNode | undefined {
        const dp = asDataPath(path);
        return (
            this._getEffectiveNodeForDataPath(dp) ??
            this.graph.getNode(dataPathToSchemaPath(dp)) ??
            this.graph.getNode(path as SchemaPath)
        );
    }

    resolveText(text: Text | undefined, path?: DataPath | string): string {
        if (text === undefined) return "";
        let scope: EvalScope | undefined;
        if (path !== undefined) {
            const dp = asDataPath(path);
            const node = this.resolveNode(dp);
            if (node) {
                scope = this._buildEvalScope(dp, node);
            }
        }
        return this._resolveText(text, scope);
    }

    getFormState(): FormState {
        if (this._formSnapshot !== null) {
            return this._formSnapshot;
        }
        const metrics = this._notices.computeFormMetrics((rk) =>
            this._isRowKeyEligible(rk),
        );
        let busyCount = 0;
        for (const set of this._busyReporters.values()) {
            busyCount += set.size;
        }
        this._formSnapshot = {
            phase: this._phase,
            locale: this._locale,
            localeStatus: this._localeStatus,
            dirty: this.store.isDirty(),
            valid: metrics.counts.error === 0,
            validating: busyCount > 0 || this._asyncValidation.hasPending(),
            submitting: this._submitting,
            submitted: this._submitted,
            submitCount: this._submitCount,
            conflictCount: this.store.getConflictCount(),
            lastSubmitError: this._lastSubmitError,
            counts: metrics.counts,
            severity: metrics.severity,
            gates: metrics.gates,
            notices: this._notices.getFormNotices(),
        };
        return this._formSnapshot;
    }

    subscribeForm(listener: EngineListener): EngineUnsubscribe {
        this._formSubs.add(listener);
        return () => {
            this._formSubs.delete(listener);
        };
    }

    private _createBaseFieldController(
        resolveDp: () => DataPath,
    ): FieldController {
        const busyKeyByReporter = new Map<string, RowKeyPath>();
        const initialDp = resolveDp();
        const initialNode = this.graph.getNode(dataPathToSchemaPath(initialDp));
        const hasOptions =
            initialNode?.kind === "field" &&
            normalizeOptionsSource(
                (initialNode.node as Field & { readonly options?: unknown })
                    .options,
            ) !== undefined;
        const optionsReadable =
            hasOptions && initialNode
                ? this._options.getReadable(resolveDp, initialNode)
                : undefined;

        // oxlint-disable-next-line typescript/no-this-alias
        const self = this;
        let cachedIdsRk: RowKeyPath | null = null;
        let cachedIds: FieldIds | null = null;

        const ctrl: FieldController<any> = {
            get path(): DataPath {
                return resolveDp();
            },
            get ids(): FieldIds {
                const rk = self._toRowKeyPath(resolveDp());
                if (cachedIds === null || cachedIdsRk !== rk) {
                    cachedIdsRk = rk;
                    cachedIds = encodeFieldIds(rk, self._idPrefix);
                }
                return cachedIds;
            },
            get: () => {
                trackRead(ctrl);
                return this._getFieldState(resolveDp());
            },
            subscribe: (listener) => {
                const dp = resolveDp();
                let set = this._fieldSubs.get(dp);
                if (!set) {
                    set = new Set();
                    this._fieldSubs.set(dp, set);
                }
                set.add(listener);
                return () => {
                    set!.delete(listener);
                    if (set!.size === 0) this._fieldSubs.delete(dp);
                };
            },
            ...(optionsReadable !== undefined
                ? { options: optionsReadable }
                : {}),
            set: (value) =>
                (this.setValue as (p: DataPath, v: unknown) => void)(
                    resolveDp(),
                    value,
                ),
            setInputError: (message, opts) => {
                if (this._disposed) return;
                const dp = resolveDp();
                const rk = this._toRowKeyPath(dp);
                const list: Notice[] =
                    message === null
                        ? []
                        : [
                              {
                                  source: "input",
                                  rule: "input",
                                  message,
                                  severity: "error",
                                  ...(opts?.code !== undefined
                                      ? { code: opts.code }
                                      : {}),
                              },
                          ];
                if (this._notices.setSource(rk, "input", list)) {
                    this._invalidateField(dp);
                    this._notifyField(dp);
                    this._notifyForm();
                }
            },
            report: (reporter, notices) => {
                if (this._disposed) return;
                const dp = resolveDp();
                const rk = this._toRowKeyPath(dp);
                const mapped: Notice[] | null =
                    notices === null
                        ? null
                        : notices.map((n) => {
                              const resolvedText = this._resolveTextDetailed(
                                  n.message,
                              );
                              const notice: Notice = {
                                  source: "component",
                                  rule: reporter,
                                  message: resolvedText.text,
                                  severity: n.severity ?? "error",
                                  ...(n.code !== undefined
                                      ? { code: n.code }
                                      : {}),
                                  ...(n.subPath !== undefined
                                      ? { subPath: n.subPath }
                                      : {}),
                              };
                              attachNoticeConfirmationMeta(notice, {
                                  ...(resolvedText.template !== undefined
                                      ? { template: resolvedText.template }
                                      : {}),
                                  ...(resolvedText.params !== undefined
                                      ? { params: resolvedText.params }
                                      : {}),
                              });
                              return notice;
                          });
                if (this._notices.setComponent(rk, reporter, mapped)) {
                    this._invalidateField(dp);
                    this._notifyField(dp);
                    this._notifyForm();
                }
            },
            onValidate: (reporter, fn) => {
                if (this._disposed) {
                    return () => {};
                }
                const dp = resolveDp();
                const rk = this._toRowKeyPath(dp);
                let map = this._componentValidators.get(rk);
                if (!map) {
                    map = new Map();
                    this._componentValidators.set(rk, map);
                }
                map.set(reporter, fn);
                return () => {
                    map!.delete(reporter);
                    if (map!.size === 0) {
                        this._componentValidators.delete(rk);
                    }
                };
            },
            setBusy: (reporter, busy) => {
                if (this._disposed) return;
                const dp = resolveDp();
                if (busy) {
                    const rk = this._toRowKeyPath(dp);
                    const prevRk = busyKeyByReporter.get(reporter);
                    if (prevRk !== undefined && prevRk !== rk) {
                        const prevSet = this._busyReporters.get(prevRk);
                        if (prevSet) {
                            prevSet.delete(reporter);
                            if (prevSet.size === 0)
                                this._busyReporters.delete(prevRk);
                        }
                    }
                    busyKeyByReporter.set(reporter, rk);
                    let set = this._busyReporters.get(rk);
                    if (!set) {
                        set = new Set();
                        this._busyReporters.set(rk, set);
                    }
                    set.add(reporter);
                } else {
                    const rk =
                        busyKeyByReporter.get(reporter) ??
                        this._toRowKeyPath(dp);
                    busyKeyByReporter.delete(reporter);
                    const set = this._busyReporters.get(rk);
                    if (set) {
                        set.delete(reporter);
                        if (set.size === 0) this._busyReporters.delete(rk);
                    }
                }
                this._invalidateNode(dp);
                this._notifyNode(dp);
                this._notifyForm();
            },
            resolveConflict: (choice) => {
                this.resolveConflict(resolveDp(), choice);
            },
            registerElement: (el) => this._registerElement(resolveDp(), el),
            focus: () => this._focusPath(resolveDp()),
            handlers: {
                onChange: (value) =>
                    (this.setValue as (p: DataPath, v: unknown) => void)(
                        resolveDp(),
                        value,
                    ),
                onBlur: () => {
                    const dp = resolveDp();
                    if (this._focusedPath === dp) {
                        this.focus(null);
                    }
                    this.touch(dp);
                    this._runBlurEffects(dp);
                },
                onFocus: () => this.focus(resolveDp()),
            },
        };
        return ctrl;
    }

    field<P extends Paths>(path: P): FieldController<ValueAt<V, P>>;
    field(path: DataPath | string): FieldController;
    field(path: DataPath | string): FieldController<any> {
        const dp = asDataPath(path);
        let ctrl = this._fieldControllers.get(dp);
        if (ctrl) return ctrl;

        ctrl = this._createBaseFieldController(() => dp);

        // Apply matching plugin controller extensions (docs/design/03-state-model.md §8.1).
        // Third-party plugin members attach under `ctrl.plugins[pluginName]`.
        if (this._controllerExtensions.length > 0) {
            const rk = this._toRowKeyPath(dp);
            const existingRowExt = this._rowExtensions.get(rk);
            if (existingRowExt) {
                (ctrl as { plugins?: Record<string, unknown> }).plugins =
                    existingRowExt;
            } else {
                const sp = dataPathToSchemaPath(dp);
                const node = this.graph.getNode(sp);
                const fieldType =
                    node?.kind === "field"
                        ? (node.node as { readonly fieldType?: string })
                              .fieldType
                        : undefined;
                const pluginExtensions: Record<
                    string,
                    Record<string, unknown>
                > = Object.create(null) as Record<
                    string,
                    Record<string, unknown>
                >;
                const extCtrl = this._createBaseFieldController(
                    () => this._fromRowKeyPath(rk) ?? dp,
                );
                const pendingDisposers: Array<() => void> = [];
                let hasPluginExtensions = false;
                try {
                    for (const ext of this._controllerExtensions) {
                        const allowedTypes = ext.fieldTypes;
                        if (
                            allowedTypes &&
                            (fieldType === undefined ||
                                !allowedTypes.includes(fieldType))
                        ) {
                            continue;
                        }
                        const extra = ext.create(extCtrl);
                        if (!extra) continue;
                        let bucket = pluginExtensions[ext.pluginName];
                        if (!bucket) {
                            bucket = Object.create(null) as Record<
                                string,
                                unknown
                            >;
                            pluginExtensions[ext.pluginName] = bucket;
                        }
                        for (const [key, val] of Object.entries(
                            extra.members,
                        )) {
                            if (key in bucket) {
                                if (extra.dispose) {
                                    try {
                                        extra.dispose();
                                    } catch {
                                        // Preserve collision error.
                                    }
                                }
                                throw new EngineDiagnosticError(
                                    "E_PLUGIN_CONFLICT",
                                    `Controller extension from plugin '${ext.pluginName}' collides on member '${key}' at '${dp}'.`,
                                    {
                                        plugin: ext.pluginName,
                                        member: key,
                                        path: dp,
                                    },
                                );
                            }
                            bucket[key] = val;
                            hasPluginExtensions = true;
                        }
                        if (extra.dispose) {
                            pendingDisposers.push(extra.dispose.bind(extra));
                        }
                    }
                } catch (err) {
                    for (const fn of pendingDisposers) {
                        try {
                            fn();
                        } catch {
                            // Preserve the original extension creation error.
                        }
                    }
                    throw err;
                }
                if (hasPluginExtensions) {
                    (ctrl as { plugins?: Record<string, unknown> }).plugins =
                        pluginExtensions;
                    this._rowExtensions.set(rk, pluginExtensions);
                }
                if (pendingDisposers.length > 0) {
                    const list = this._extensionDisposers.get(rk);
                    if (list) {
                        list.push(...pendingDisposers);
                    } else {
                        this._extensionDisposers.set(rk, pendingDisposers);
                    }
                }
            }
        }

        this._fieldControllers.set(dp, ctrl);
        return ctrl;
    }

    content(idOrSchemaPath: string, scopePath?: string): ContentController {
        const cacheKey =
            scopePath !== undefined && scopePath.length > 0
                ? `${scopePath}::${idOrSchemaPath}`
                : idOrSchemaPath;
        let ctrl = this._contentControllers.get(cacheKey);
        if (ctrl) return ctrl;
        const compiled = this._contentById.get(idOrSchemaPath);
        if (!compiled) {
            throw new EngineDiagnosticError(
                "E_UNKNOWN_PATH",
                `Unknown content node '${idOrSchemaPath}'.`,
            );
        }
        const key = compiled.node.id;
        const subKey = cacheKey;
        let hiddenState: ContentState | null = null;
        ctrl = {
            id: key,
            schemaPath: compiled.schemaPath,
            get: () => {
                trackRead(ctrl!);
                const live = this._contentById.get(idOrSchemaPath);
                if (!live) {
                    if (hiddenState === null) {
                        hiddenState = {
                            id: compiled.node.id,
                            schemaPath: compiled.schemaPath,
                            kind: "content",
                            visible: false,
                            label: "",
                            description: "",
                            ...(compiled.node.ui !== undefined
                                ? { ui: compiled.node.ui }
                                : {}),
                        };
                    }
                    return hiddenState;
                }
                const evalPath =
                    scopePath !== undefined && scopePath.length > 0
                        ? asDataPath(`${scopePath}::${live.schemaPath}`)
                        : asDataPath(live.schemaPath);
                return this._getContentState(live, evalPath);
            },
            subscribe: (listener) => {
                let set = this._contentSubs.get(subKey);
                if (!set) {
                    set = new Set();
                    this._contentSubs.set(subKey, set);
                }
                set.add(listener);
                return () => {
                    set!.delete(listener);
                    if (set!.size === 0) this._contentSubs.delete(subKey);
                };
            },
        };
        this._contentControllers.set(cacheKey, ctrl);
        if (cacheKey === key) {
            this._contentControllers.set(key, ctrl);
        }
        return ctrl;
    }

    scope(path: DataPath | string): ScopeController {
        const dp = asDataPath(path);
        let ctrl = this._scopeControllers.get(dp);
        if (ctrl) return ctrl;

        const joinRel = (rel: string): DataPath =>
            dp === "" ? asDataPath(rel) : asDataPath(`${dp}.${rel}`);

        ctrl = {
            path: dp,
            get: () => {
                trackRead(ctrl!);
                return this._getScopeState(dp);
            },
            subscribe: (listener) => {
                let set = this._scopeSubs.get(dp);
                if (!set) {
                    set = new Set();
                    this._scopeSubs.set(dp, set);
                }
                set.add(listener);
                return () => {
                    set!.delete(listener);
                    if (set!.size === 0) this._scopeSubs.delete(dp);
                };
            },
            field: (rel) => this.field(joinRel(rel)),
            array: (rel) => this.array(joinRel(rel)),
            scope: (rel) => this.scope(joinRel(rel)),
            registerElement: (el) => this._registerElement(dp, el),
            focus: () => this._focusPath(dp),
        };
        this._scopeControllers.set(dp, ctrl);
        return ctrl;
    }

    array(path: DataPath | string): ArrayController {
        const dp = asDataPath(path);
        let ctrl = this._arrayControllers.get(dp);
        if (ctrl) return ctrl;

        ctrl = {
            path: dp,
            get: () => {
                trackRead(ctrl!);
                return this._getArrayState(dp);
            },
            subscribe: (listener) => {
                let set = this._arraySubs.get(dp);
                if (!set) {
                    set = new Set();
                    this._arraySubs.set(dp, set);
                }
                set.add(listener);
                return () => {
                    set!.delete(listener);
                    if (set!.size === 0) this._arraySubs.delete(dp);
                };
            },
            keyAt: (index) => {
                trackRead(ctrl!);
                return this.store.array(dp).keyAt(index);
            },
            indexOf: (key) => {
                trackRead(ctrl!);
                return this.store.array(dp).indexOf(key);
            },
            set: (target, value, opts) => this.setRow(dp, target, value, opts),
            append: (row, opts) => this.appendRow(dp, row, opts),
            insert: (index, row, opts) => this.insertRow(dp, index, row, opts),
            remove: (index, opts) => this.removeRow(dp, index, opts),
            move: (from, to, opts) => this.moveRow(dp, from, to, opts),
            swap: (a, b, opts) => this.swapRows(dp, a, b, opts),
            row: (index) => this.scope(`${dp}[${String(index)}]`),
            registerElement: (el) => this._registerElement(dp, el),
            focus: () => this._focusPath(dp),
        };
        this._arrayControllers.set(dp, ctrl);
        return ctrl;
    }

    private _pruneRemovedElements(): void {
        for (const rk of Array.from(this._elements.keys())) {
            if (this._fromRowKeyPath(rk) === null) {
                this._elements.delete(rk);
            }
        }
    }

    private _registerElement(dp: DataPath, el: unknown): EngineUnsubscribe {
        if (this._disposed) return () => {};
        const rk = this._toRowKeyPath(dp);
        let stack = this._elements.get(rk);
        if (!stack) {
            stack = [];
            this._elements.set(rk, stack);
        }
        const token = Symbol("element-registration");
        stack.push({ token, element: el });
        let active = true;
        return () => {
            if (!active) return;
            active = false;
            const current = this._elements.get(rk);
            if (!current) return;
            const idx = current.findIndex((entry) => entry.token === token);
            if (idx !== -1) {
                current.splice(idx, 1);
            }
            if (current.length === 0) {
                this._elements.delete(rk);
            }
        };
    }

    private async _focusPath(dp: DataPath): Promise<boolean> {
        if (this._disposed) return false;
        const rk = this._toRowKeyPath(dp);
        const invokeFocus = (el: unknown): boolean | Promise<boolean> => {
            if (this._focusDriver) {
                return this._focusDriver.focus(el);
            }
            if (
                el !== null &&
                typeof el === "object" &&
                typeof (el as { focus?: unknown }).focus === "function"
            ) {
                (el as { focus: () => void }).focus();
                return true;
            }
            return false;
        };
        const lookupTop = (): unknown => {
            if (this._fromRowKeyPath(rk) === null) return undefined;
            const stack = this._elements.get(rk);
            return stack && stack.length > 0
                ? stack[stack.length - 1]!.element
                : undefined;
        };

        const immediate = lookupTop();
        if (immediate !== undefined) {
            const ok = await invokeFocus(immediate);
            if (ok) return true;
        }
        if (this._revealHooks.length > 0) {
            const livePath = this._fromRowKeyPath(rk);
            if (livePath === null) return false;
            await this.reveal(livePath);
            if (this._disposed) return false;
            const afterReveal = lookupTop();
            if (afterReveal !== undefined) {
                const ok = await invokeFocus(afterReveal);
                if (ok) return true;
            }
        }
        if (this._fromRowKeyPath(rk) === null) return false;
        await new Promise<void>((resolve) => {
            this._platform.nextFrame(() => resolve());
        });
        if (this._disposed) return false;
        const deferred = lookupTop();
        if (deferred === undefined) return false;
        return Boolean(await invokeFocus(deferred));
    }

    // ─── Internal Scheduler (04 §6) ───────────────────────────────────

    private _clearNoticesForWrite(dp: DataPath): DataPath[] {
        const clearedPaths: DataPath[] = [];
        const ancestors = new Set(ancestorDataPaths(dp));
        this._notices.clearExternalMatching((rk) => {
            const candidate = this._fromRowKeyPath(rk);
            if (candidate === null) return false;
            const match =
                isDescendantOrSelf(candidate, dp) || ancestors.has(candidate);
            if (match) clearedPaths.push(candidate);
            return match;
        });
        const rk = this._toRowKeyPath(dp);
        if (this._notices.setSource(rk, "input", [])) {
            clearedPaths.push(dp);
        }
        return clearedPaths;
    }

    private _discardPendingTick(): void {
        this._pendingSeeds.clear();
        this._pendingInvalidatingSeeds.clear();
        this._pendingSeedSuppressionBatch.clear();
        this._pendingContextKeys.clear();
        this._pendingChangedPaths.clear();
        this._pendingValidatePaths.clear();
        this._pendingClearNoticePaths.clear();
        this._pendingAllowsEffects = false;
        this._pendingSuppressions.length = 0;
        this._pendingEffectQueue.length = 0;
    }

    private _afterDataWrite(
        dp: DataPath,
        origin: WriteOrigin,
        suppressionBatchId: number | null = null,
        runEffects = true,
    ): void {
        const sp = dataPathToSchemaPath(dp);
        const policy = this.store.origins.resolve(origin);
        const shouldTriggerEffects = policy.triggersEffects && runEffects;
        if (shouldTriggerEffects) {
            this._pendingAllowsEffects = true;
        }
        // Clear stale external/input notices for user/host/effect writes (06 §5).
        // When inside a batch, defer until the batch commits so aborted batches keep notices.
        if (origin === "user" || origin === "host" || origin === "effect") {
            if (this._batchDepth > 0) {
                this._pendingClearNoticePaths.add(dp);
            } else {
                for (const cp of this._clearNoticesForWrite(dp)) {
                    this._pendingChangedPaths.add(cp);
                }
            }
        }

        const node = this._getEffectiveNodeForDataPath(dp);
        if (node?.kind === "array") {
            this._afterArrayChange(dp, policy.invalidate, shouldTriggerEffects);
            return;
        }
        if (node?.kind === "group") {
            const prefixDot = `${dp}.`;
            const prefixBracket = `${dp}[`;
            const getRowCount = (arrPath: DataPath): number =>
                this.store.getRows(arrPath).length;
            const schemaPrefixDot = `${sp}.`;
            const schemaPrefixBracket = `${sp}[`;
            for (const descSp of this.graph.nodeOrder) {
                if (
                    !descSp.startsWith(schemaPrefixDot) &&
                    !descSp.startsWith(schemaPrefixBracket)
                ) {
                    continue;
                }
                const descNode = this.graph.getNode(descSp);
                if (!descNode || !descNode.isDataNode) continue;
                for (const descDp of expandSchemaPath(
                    descSp,
                    [],
                    getRowCount,
                )) {
                    if (
                        descDp.startsWith(prefixDot) ||
                        descDp.startsWith(prefixBracket)
                    ) {
                        this._addSeed(
                            descDp,
                            descSp,
                            "value",
                            policy.invalidate,
                            suppressionBatchId,
                        );
                        this._pendingChangedPaths.add(descDp);
                        this._pendingValidatePaths.add(descDp);
                        if (
                            origin === "user" ||
                            origin === "host" ||
                            origin === "effect"
                        ) {
                            if (this._batchDepth > 0) {
                                this._pendingClearNoticePaths.add(descDp);
                            } else {
                                this._clearNoticesForWrite(descDp);
                            }
                        }
                    }
                }
            }
        }

        if (shouldTriggerEffects) {
            this._pendingEffectQueue.push({
                path: dp,
                depth: 0,
                chain: [dp],
            });
        }
        this._addSeed(dp, sp, "value", policy.invalidate, suppressionBatchId);
        this._pendingChangedPaths.add(dp);
        this._pendingValidatePaths.add(dp);
        this._flushIfNotBatched();
    }

    private _afterArrayChange(
        dp: DataPath,
        invalidate = true,
        runEffects = true,
    ): void {
        const sp = dataPathToSchemaPath(dp);
        if (runEffects) {
            this._pendingAllowsEffects = true;
            this._pendingEffectQueue.push({
                path: dp,
                depth: 0,
                chain: [dp],
            });
        }
        this._reconcileArrayLifecycle(
            dp,
            sp,
            (descDp, descSp) => {
                this._addSeed(descDp, descSp, "value", invalidate);
                this._pendingChangedPaths.add(descDp);
            },
            (emptySp) => {
                this._addSeed(dp, emptySp, "value", invalidate);
            },
            (staleDp) => {
                this._pendingChangedPaths.add(staleDp);
            },
        );

        this._addSeed(dp, sp, "value", invalidate);
        this._pendingChangedPaths.add(dp);
        this._pendingValidatePaths.add(dp);
        this._flushIfNotBatched();
    }

    private _reconcileArrayLifecycle(
        dp: DataPath,
        sp: SchemaPath,
        onDescendant: (descDp: DataPath, descSp: SchemaPath) => void,
        onEmptyDescendant: (descSp: SchemaPath) => void,
        onStalePath: (staleDp: DataPath) => void,
    ): void {
        const prefix = `${dp}[`;

        // Clear stale index-keyed flags & snapshots under this array.
        for (const key of Array.from(this._flags.keys())) {
            if (key.startsWith(prefix)) {
                this._flags.delete(key);
            }
        }
        for (const key of Array.from(this._fieldSnapshots.keys())) {
            if (key.startsWith(prefix)) {
                this._fieldSnapshots.delete(key);
                onStalePath(key);
            }
        }
        for (const key of Array.from(this._scopeSnapshots.keys())) {
            if (key.startsWith(prefix)) {
                this._scopeSnapshots.delete(key);
            }
        }
        for (const key of Array.from(this._arraySnapshots.keys())) {
            if (key.startsWith(prefix)) {
                this._arraySnapshots.delete(key);
            }
        }
        for (const key of Array.from(this._contentSnapshots.keys())) {
            if (key.startsWith(prefix)) {
                this._contentSnapshots.delete(key);
            }
        }
        for (const key of this._contentSubs.keys()) {
            if (key.startsWith(prefix)) {
                this._pendingContentSubKeys.add(key);
            }
        }
        for (const key of this._fieldSubs.keys()) {
            if (key.startsWith(prefix)) {
                onStalePath(key);
            }
        }
        // Release busy tokens and registered elements belonging to removed rows.
        for (const rk of Array.from(this._busyReporters.keys())) {
            if (this._fromRowKeyPath(rk) === null) {
                this._busyReporters.delete(rk);
            }
        }
        if (this._batchDepth > 0) {
            this._pendingElementPrune = true;
        } else {
            this._pruneRemovedElements();
        }
        // Dispose controller extensions belonging to removed rows and evict
        // stale index-keyed field controllers under this array.
        for (const [rk, disposers] of Array.from(
            this._extensionDisposers.entries(),
        )) {
            if (this._fromRowKeyPath(rk) === null) {
                this._extensionDisposers.delete(rk);
                this._rowExtensions.delete(rk);
                for (const fn of disposers) {
                    try {
                        fn();
                    } catch {
                        // Best-effort cleanup for removed rows.
                    }
                }
            }
        }
        for (const rk of Array.from(this._rowExtensions.keys())) {
            if (this._fromRowKeyPath(rk) === null) {
                this._rowExtensions.delete(rk);
            }
        }
        for (const key of Array.from(this._fieldControllers.keys())) {
            if (key.startsWith(prefix)) {
                this._fieldControllers.delete(key);
            }
        }
        this._options.pruneRemovedRows();
        this._asyncValidation.pruneRemovedRows();

        // Evaluate expression defaults and computeds for newly added/reordered rows
        // in topological order before initializing options and conditions.
        this._evaluateAllExpressionDefaultsAndComputeds(prefix);

        // Re-evaluate flags and seed descendant schema paths (for external aggregates).
        const getRowCount = (arrPath: DataPath): number =>
            this.store.getRows(arrPath).length;
        const schemaPrefix = `${sp}[*]`;
        for (const descSp of this.graph.nodeOrder) {
            if (!descSp.startsWith(schemaPrefix)) continue;
            const descNode = this.graph.getNode(descSp);
            if (!descNode) continue;
            const expanded = expandSchemaPath(descSp, [], getRowCount);
            let matchedUnderEditedArray = 0;
            for (const descDp of expanded) {
                if (descDp.startsWith(prefix)) {
                    matchedUnderEditedArray += 1;
                    this._options.initializeField(descDp, descNode);
                    this._evaluateNodeFlags(descNode, descDp);
                    onDescendant(descDp, descSp);
                }
            }
            if (matchedUnderEditedArray === 0) {
                // Seed schema path even when this edited array is empty (including when a
                // sibling parent row still has descendants) so aggregate readers re-evaluate.
                onEmptyDescendant(descSp);
            }
        }

        this._invalidateArray(dp);
    }

    private _addSeed(
        dataPath: DataPath,
        schemaPath: SchemaPath,
        facet: Facet,
        invalidate = false,
        suppressionBatchId: number | null = null,
    ): void {
        const key = `${dataPath}::${schemaPath}::${facet}`;
        if (!this._pendingSeeds.has(key)) {
            this._pendingSeeds.set(key, { dataPath, schemaPath, facet });
        }
        if (invalidate) {
            if (!this._pendingInvalidatingSeeds.has(key)) {
                this._pendingInvalidatingSeeds.set(key, {
                    dataPath,
                    schemaPath,
                    facet,
                });
            }
            // Record the latest writer's suppression batch (or null for unsuppressed writes).
            this._pendingSeedSuppressionBatch.set(key, suppressionBatchId);
        }
    }

    private _flushIfNotBatched(): void {
        if (this._batchDepth === 0) {
            this._runTick();
        }
    }

    private _runTick(): void {
        if (
            this._pendingSeeds.size === 0 &&
            this._pendingContextKeys.size === 0 &&
            this._pendingValidatePaths.size === 0 &&
            this._pendingClearNoticePaths.size === 0 &&
            this._pendingEffectQueue.length === 0 &&
            this._deferredTargets.length === 0
        ) {
            this._pendingSuppressions.length = 0;
            this._pendingInvalidatingSeeds.clear();
            this._pendingSeedSuppressionBatch.clear();
            return;
        }

        const tickId = ++this._tickSeq;
        this._emitProbe({ type: "tick:start", tickId });
        this._inTick = true;
        this._options.beginTick();
        let tickCompleted = false;
        try {
            const seeds = Array.from(this._pendingSeeds.values());
            const invalidatingEntries = Array.from(
                this._pendingInvalidatingSeeds.entries(),
            );
            const invalidatingSeeds = invalidatingEntries.map(([, s]) => s);
            const seedBatches = new Map(this._pendingSeedSuppressionBatch);
            const contextKeys = Array.from(this._pendingContextKeys);
            const changedPaths = new Set(this._pendingChangedPaths);
            const directValidate = new Set(this._pendingValidatePaths);
            const clearNoticePaths = Array.from(this._pendingClearNoticePaths);
            const allowsEffects = this._pendingAllowsEffects;
            const suppressions = this._pendingSuppressions.slice();
            const deferred = this._deferredTargets;
            const initialEffectQueue = this._pendingEffectQueue.splice(0);

            this._pendingSeeds.clear();
            this._pendingInvalidatingSeeds.clear();
            this._pendingSeedSuppressionBatch.clear();
            this._pendingContextKeys.clear();
            this._pendingChangedPaths.clear();
            this._pendingValidatePaths.clear();
            this._pendingClearNoticePaths.clear();
            this._pendingAllowsEffects = false;
            this._pendingSuppressions.length = 0;
            this._deferredTargets = [];

            for (const dp of clearNoticePaths) {
                for (const cp of this._clearNoticesForWrite(dp)) {
                    changedPaths.add(cp);
                }
            }

            const getRowCount = (arrPath: DataPath): number =>
                this.store.getRows(arrPath).length;

            const invalidatingOptionTargets = new Set<DataPath>();
            if (invalidatingSeeds.length > 0) {
                for (const t of this.graph.collectReachable(
                    invalidatingSeeds,
                    getRowCount,
                )) {
                    if (t.facet === "options") {
                        invalidatingOptionTargets.add(t.dataPath);
                    }
                }
            }
            const suppressionsByBatchId = new Map<
                number,
                ReverseFillSuppression
            >();
            for (const s of suppressions) {
                suppressionsByBatchId.set(s.batchId, s);
            }
            const optionTargetWriters = new Map<DataPath, Set<number | null>>();
            if (suppressions.length > 0 && invalidatingEntries.length > 0) {
                const groupedSeeds = new Map<
                    number | null,
                    {
                        readonly dataPath: DataPath;
                        readonly schemaPath: SchemaPath;
                        readonly facet: Facet;
                    }[]
                >();
                for (const [k, s] of invalidatingEntries) {
                    const batchId = seedBatches.get(k) ?? null;
                    let list = groupedSeeds.get(batchId);
                    if (!list) {
                        list = [];
                        groupedSeeds.set(batchId, list);
                    }
                    list.push(s);
                }
                for (const [batchId, group] of groupedSeeds) {
                    for (const t of this.graph.collectReachable(
                        group,
                        getRowCount,
                    )) {
                        if (t.facet !== "options") continue;
                        let writers = optionTargetWriters.get(t.dataPath);
                        if (!writers) {
                            writers = new Set();
                            optionTargetWriters.set(t.dataPath, writers);
                        }
                        writers.add(batchId);
                    }
                }
            }

            const dirtyTargets = this.graph.collectReachable(
                seeds,
                getRowCount,
            );
            const seen = new Set(
                dirtyTargets.map(
                    (t) => `${t.dataPath}::${t.schemaPath}::${t.facet}`,
                ),
            );
            if (deferred.length > 0) {
                const deferredTransitive = this.graph.collectReachable(
                    deferred,
                    getRowCount,
                );
                for (const t of [...deferred, ...deferredTransitive]) {
                    const k = `${t.dataPath}::${t.schemaPath}::${t.facet}`;
                    if (!seen.has(k)) {
                        seen.add(k);
                        dirtyTargets.push(t);
                    }
                }
            }
            if (contextKeys.length > 0) {
                const ctxTargets = this.graph.getContextDependents(
                    contextKeys,
                    getRowCount,
                );
                const ctxTransitive = this.graph.collectReachable(
                    ctxTargets,
                    getRowCount,
                );
                for (const t of [...ctxTargets, ...ctxTransitive]) {
                    const k = `${t.dataPath}::${t.schemaPath}::${t.facet}`;
                    if (!seen.has(k)) {
                        seen.add(k);
                        dirtyTargets.push(t);
                    }
                }
            }
            dirtyTargets.sort((a, b) => a.topoIndex - b.topoIndex);

            let steps = 0;
            const maxSteps = this.limits.tickSteps ?? DEFAULT_LIMITS.tickSteps;
            const touchedFields = new Set<DataPath>(changedPaths);
            const touchedContent = new Map<
                DataPath,
                { readonly schemaPath: SchemaPath; readonly id: string }
            >();
            const touchedArrays = new Set<DataPath>();
            const touchedScopes = new Set<DataPath>();
            const depValidate = new Set<DataPath>();
            const effectQueue = initialEffectQueue;
            const cascadeSeeds: Array<{
                readonly dataPath: DataPath;
                readonly schemaPath: SchemaPath;
                readonly facet: Facet;
            }> = [];

            const processDirtyTargets = (
                targets: typeof dirtyTargets,
                passAllowsEffects: boolean,
            ): void => {
                const evaluatedDefaults = new Set<DataPath>();
                const evaluatedComputeds = new Set<DataPath>();

                for (let i = 0; i < targets.length; i++) {
                    const target = targets[i]!;
                    if (++steps > maxSteps) {
                        this._deferredTargets.push(...targets.slice(i));
                        const diag = createDiagnostic(
                            "E_LIMIT_EXCEEDED",
                            "runtime",
                            `Tick ${String(tickId)} exceeded limits.tickSteps (${String(maxSteps)}).`,
                            { detail: { limit: "tickSteps", max: maxSteps } },
                        );
                        this._emitProbe({
                            type: "diagnostic",
                            tickId,
                            diagnostic: diag,
                        });
                        break;
                    }

                    const node = this._getEffectiveNodeForDataPath(
                        target.dataPath,
                    );
                    if (!node) continue;

                    if (node.kind === "content") {
                        const cNode = node as CompiledNode<Content>;
                        this._evaluateNodeFlags(cNode, target.dataPath);
                        touchedContent.set(target.dataPath, {
                            schemaPath: cNode.schemaPath,
                            id: cNode.node.id,
                        });
                        this._emitProbe({
                            type: "facet:eval",
                            tickId,
                            schemaPath: target.schemaPath,
                            dataPath: target.dataPath,
                            facet: target.facet,
                        });
                        continue;
                    }

                    if (
                        target.facet === "default" ||
                        (target.facet === "value" &&
                            node.facets.default !== undefined)
                    ) {
                        if (!evaluatedDefaults.has(target.dataPath)) {
                            evaluatedDefaults.add(target.dataPath);
                            const changed =
                                this._evaluateExpressionDefaultForPath(
                                    target.dataPath,
                                    node,
                                );
                            this._emitProbe({
                                type: "facet:eval",
                                tickId,
                                schemaPath: target.schemaPath,
                                dataPath: target.dataPath,
                                facet: "default",
                            });
                            if (changed) {
                                touchedFields.add(target.dataPath);
                                depValidate.add(target.dataPath);
                            }
                        }
                        if (target.facet === "default") continue;
                    }

                    if (
                        target.facet === "computed" ||
                        (target.facet === "value" &&
                            node.facets.computed !== undefined)
                    ) {
                        if (!evaluatedComputeds.has(target.dataPath)) {
                            evaluatedComputeds.add(target.dataPath);
                            const prevDirty = this.store.isDirty(
                                target.dataPath,
                            );
                            const changed = this._evaluateComputedForPath(
                                target.dataPath,
                                node,
                            );
                            const dirtyChanged =
                                prevDirty !==
                                this.store.isDirty(target.dataPath);
                            this._emitProbe({
                                type: "facet:eval",
                                tickId,
                                schemaPath: target.schemaPath,
                                dataPath: target.dataPath,
                                facet: "computed",
                            });
                            if (changed) {
                                touchedFields.add(target.dataPath);
                                depValidate.add(target.dataPath);
                                // ORIGIN_POLICY.computed.invalidate === true
                                for (const t of this.graph.collectReachable(
                                    [
                                        {
                                            dataPath: target.dataPath,
                                            schemaPath: target.schemaPath,
                                            facet: "value",
                                        },
                                    ],
                                    getRowCount,
                                )) {
                                    if (t.facet === "options") {
                                        invalidatingOptionTargets.add(
                                            t.dataPath,
                                        );
                                    }
                                }
                            } else if (dirtyChanged) {
                                touchedFields.add(target.dataPath);
                            }
                        }
                        if (
                            target.facet === "computed" ||
                            target.facet === "value"
                        ) {
                            continue;
                        }
                    }

                    if (
                        target.facet === "visible" ||
                        target.facet === "disabled" ||
                        target.facet === "read-only" ||
                        target.facet === "required"
                    ) {
                        const prev = this._getFlags(target.dataPath, node);
                        const next = this._evaluateNodeFlags(
                            node,
                            target.dataPath,
                        );
                        this._emitProbe({
                            type: "facet:eval",
                            tickId,
                            schemaPath: target.schemaPath,
                            dataPath: target.dataPath,
                            facet: target.facet,
                        });
                        if (
                            prev.visible !== next.visible ||
                            prev.disabled !== next.disabled ||
                            prev.readOnly !== next.readOnly ||
                            prev.required !== next.required
                        ) {
                            touchedFields.add(target.dataPath);
                            if (node.kind === "array")
                                touchedArrays.add(target.dataPath);
                            if (node.kind === "group")
                                touchedScopes.add(target.dataPath);

                            // Enforce whenHidden: "clear" (07 §4) only for effect-triggering origins.
                            if (
                                passAllowsEffects &&
                                prev.visible &&
                                !next.visible &&
                                node.policies.whenHidden === "clear" &&
                                node.kind === "field"
                            ) {
                                const beforeClear = this.store.getValue(
                                    target.dataPath,
                                );
                                const emptyVal = this._emptyValueForFieldType(
                                    node.fieldType,
                                );
                                this.store.setValue(
                                    target.dataPath,
                                    emptyVal,
                                    "effect",
                                );
                                const afterClear = this.store.getValue(
                                    target.dataPath,
                                );
                                for (const cp of this._clearNoticesForWrite(
                                    target.dataPath,
                                )) {
                                    touchedFields.add(cp);
                                }
                                if (!deepEqual(beforeClear, afterClear)) {
                                    cascadeSeeds.push({
                                        dataPath: target.dataPath,
                                        schemaPath: target.schemaPath,
                                        facet: "value",
                                    });
                                    effectQueue.push({
                                        path: target.dataPath,
                                        depth: 1,
                                        chain: [target.dataPath],
                                    });
                                }
                            }
                            if (prev.required !== next.required) {
                                depValidate.add(target.dataPath);
                            }
                        }
                    } else if (target.facet === "options") {
                        const prevFlags = this._getFlags(target.dataPath, node);
                        const targetRk = this._toRowKeyPath(target.dataPath);
                        let matchingSuppression: ReverseFillSuppression | null =
                            null;
                        if (suppressions.length > 0) {
                            const writers = optionTargetWriters.get(
                                target.dataPath,
                            );
                            if (writers && writers.size > 0) {
                                let allProtected = true;
                                let chosen: ReverseFillSuppression | null =
                                    null;
                                for (const writerBatchId of writers) {
                                    const writerSup =
                                        writerBatchId === null
                                            ? undefined
                                            : suppressionsByBatchId.get(
                                                  writerBatchId,
                                              );
                                    if (
                                        !writerSup ||
                                        !writerSup.protectedPaths.has(targetRk)
                                    ) {
                                        allProtected = false;
                                        break;
                                    }
                                    chosen = writerSup;
                                }
                                if (allProtected) {
                                    matchingSuppression = chosen;
                                }
                            }
                        }
                        this._batchDepth++;
                        try {
                            this._options.onDependencyChange(
                                target.dataPath,
                                node,
                                {
                                    invalidate: invalidatingOptionTargets.has(
                                        target.dataPath,
                                    ),
                                    suppression: matchingSuppression,
                                },
                            );
                        } finally {
                            this._batchDepth--;
                        }
                        const nextFlags = this._evaluateNodeFlags(
                            node,
                            target.dataPath,
                        );
                        this._emitProbe({
                            type: "facet:eval",
                            tickId,
                            schemaPath: target.schemaPath,
                            dataPath: target.dataPath,
                            facet: target.facet,
                        });
                        touchedFields.add(target.dataPath);
                        depValidate.add(target.dataPath);
                        if (
                            passAllowsEffects &&
                            prevFlags.visible &&
                            !nextFlags.visible &&
                            node.policies.whenHidden === "clear" &&
                            node.kind === "field"
                        ) {
                            const beforeClear = this.store.getValue(
                                target.dataPath,
                            );
                            this.store.setValue(
                                target.dataPath,
                                this._emptyValueForFieldType(node.fieldType),
                                "effect",
                            );
                            const afterClear = this.store.getValue(
                                target.dataPath,
                            );
                            for (const cp of this._clearNoticesForWrite(
                                target.dataPath,
                            )) {
                                touchedFields.add(cp);
                            }
                            if (!deepEqual(beforeClear, afterClear)) {
                                cascadeSeeds.push({
                                    dataPath: target.dataPath,
                                    schemaPath: target.schemaPath,
                                    facet: "value",
                                });
                                effectQueue.push({
                                    path: target.dataPath,
                                    depth: 1,
                                    chain: [target.dataPath],
                                });
                            }
                        }
                    } else if (target.facet === "label") {
                        if (node.kind === "field") {
                            this._options.refreshLabels(target.dataPath, node);
                        }
                        touchedFields.add(target.dataPath);
                    } else if (target.facet === "validation") {
                        depValidate.add(target.dataPath);
                    }
                }
            };

            // Process reachable facet updates in topological order, then run queued
            // declarative `on: "change"` effects and cascade until quiescent.
            processDirtyTargets(dirtyTargets, allowsEffects);
            while (effectQueue.length > 0 || cascadeSeeds.length > 0) {
                if (steps > maxSteps) break;
                if (effectQueue.length > 0) {
                    const batchEffects = effectQueue.splice(0);
                    for (const item of batchEffects) {
                        this._executeNodeEffects(
                            item.path,
                            "change",
                            item.depth,
                            item.chain,
                            touchedFields,
                            depValidate,
                            cascadeSeeds,
                            effectQueue,
                            tickId,
                        );
                    }
                }
                if (cascadeSeeds.length > 0) {
                    const nextSeeds = cascadeSeeds.splice(0);
                    for (const s of nextSeeds) {
                        for (const t of this.graph.collectReachable(
                            [s],
                            getRowCount,
                        )) {
                            if (t.facet === "options") {
                                invalidatingOptionTargets.add(t.dataPath);
                            }
                        }
                    }
                    const nextTargets = this.graph.collectReachable(
                        nextSeeds,
                        getRowCount,
                    );
                    nextTargets.sort((a, b) => a.topoIndex - b.topoIndex);
                    processDirtyTargets(nextTargets, true);
                }
            }

            // Direct change validation (respecting mode/revalidate).
            for (const dp of directValidate) {
                if (this._shouldValidateOnChange(dp)) {
                    this._runSyncForPath(dp, "change", tickId);
                    touchedFields.add(dp);
                } else {
                    const sp = dataPathToSchemaPath(dp);
                    const node = this.graph.getNode(sp);
                    if (node && node.kind === "field") {
                        this._asyncValidation.invalidateFieldForValueChange(
                            dp,
                            node,
                        );
                    }
                }
            }

            // Dependency-triggered validation (only if target was already validated once).
            for (const dp of depValidate) {
                const rk = this._toRowKeyPath(dp);
                if (this._validatedTrigger.has(rk)) {
                    this._runSyncForPath(dp, "change", tickId);
                    touchedFields.add(dp);
                }
            }

            // Pass 1: invalidate all affected snapshots before invoking any subscriber.
            for (const dp of touchedFields) {
                this._invalidateField(dp);
                if (this._arraySnapshots.has(dp) || this._arraySubs.has(dp)) {
                    touchedArrays.add(dp);
                }
                if (this._scopeSnapshots.has(dp) || this._scopeSubs.has(dp)) {
                    touchedScopes.add(dp);
                }
            }
            for (const dp of touchedArrays) {
                this._invalidateArray(dp);
            }
            for (const dp of touchedScopes) {
                this._invalidateScope(dp);
            }
            for (const [dp, info] of touchedContent) {
                const suffix = `::${info.schemaPath}`;
                this._contentSnapshots.delete(dp);
                this._contentSnapshots.delete(info.schemaPath);
                for (const key of Array.from(this._contentSnapshots.keys())) {
                    if (key.endsWith(suffix)) {
                        this._contentSnapshots.delete(key);
                    }
                }
                for (const key of Array.from(this._flags.keys())) {
                    if (key.endsWith(suffix)) {
                        this._flags.delete(key);
                    }
                }
            }
            this._formSnapshot = null;

            // Pass 2: notify subscribers now that all snapshots are consistent.
            tickCompleted = true;
            this._inTick = false;
            this._options.endTick();
            for (const dp of touchedFields) {
                this._notifyField(dp);
            }
            for (const dp of touchedArrays) {
                this._notifyArray(dp);
            }
            for (const dp of touchedScopes) {
                this._notifyScope(dp);
            }
            const notifiedContentListeners = new Set<EngineListener>();
            for (const [dp, info] of touchedContent) {
                const suffix = `::${info.schemaPath}`;
                const idSuffix = `::${info.id}`;
                for (const [subKey, subs] of this._contentSubs) {
                    if (
                        subKey !== dp &&
                        subKey !== info.schemaPath &&
                        subKey !== info.id &&
                        !subKey.endsWith(suffix) &&
                        !subKey.endsWith(idSuffix)
                    ) {
                        continue;
                    }
                    for (const fn of Array.from(subs)) {
                        if (notifiedContentListeners.has(fn)) continue;
                        notifiedContentListeners.add(fn);
                        fn();
                    }
                }
            }
            if (this._pendingContentSubKeys.size > 0) {
                const pendingKeys = Array.from(this._pendingContentSubKeys);
                this._pendingContentSubKeys.clear();
                for (const subKey of pendingKeys) {
                    const subs = this._contentSubs.get(subKey);
                    if (!subs) continue;
                    for (const fn of Array.from(subs)) {
                        if (notifiedContentListeners.has(fn)) continue;
                        notifiedContentListeners.add(fn);
                        fn();
                    }
                }
            }
            this._notifyForm();
            this._wakePendingFieldWaiters();

            this._emitProbe({
                type: "tick:end",
                tickId,
                steps,
                staleCount: dirtyTargets.length,
            });
        } finally {
            if (!tickCompleted) {
                this._inTick = false;
                this._options.discardTick();
            }
        }

        // Drain synchronous cascade writes emitted during this tick (e.g. A -> B -> C).
        if (
            this._batchDepth === 0 &&
            (this._pendingSeeds.size > 0 || this._pendingValidatePaths.size > 0)
        ) {
            this._runTick();
            return;
        }

        // Check dynamic-group discriminators once the synchronous tick has settled.
        this._dynamicGroups.checkDiscriminators();
    }

    // ─── Computed Values, Expression Defaults & Effects (07 §1–§4) ────

    private _readFromLayer(
        layer: Readonly<Record<string, unknown>>,
        dp: DataPath,
    ): unknown {
        const segs = parseDataPath(dp);
        let cur: unknown = layer;
        for (const seg of segs) {
            if (cur === null || cur === undefined) return undefined;
            if (typeof seg === "number") {
                if (!Array.isArray(cur)) return undefined;
                cur = cur[seg];
            } else {
                if (typeof cur !== "object" || Array.isArray(cur)) {
                    return undefined;
                }
                if (!Object.prototype.hasOwnProperty.call(cur, seg)) {
                    return undefined;
                }
                cur = (cur as Record<string, unknown>)[seg];
            }
        }
        return cur;
    }

    private _emptyValueForFieldType(fieldType: string | undefined): Json {
        if (fieldType) {
            const ft = this._fieldTypes.get(fieldType);
            if (ft && ft.empty !== undefined) {
                return cloneJson(ft.empty as Json);
            }
        }
        return emptyValueForFieldType(fieldType);
    }

    private _evaluateAllExpressionDefaultsAndComputeds(prefix?: string): void {
        const getRowCount = (arrPath: DataPath): number =>
            this.store.getRows(arrPath).length;

        // Build topological order over ALL derived field facets (including
        // zero-dependency constant/context expressions and dynamic sub-schema
        // nodes) so dependencies always evaluate before their dependents.
        type DerivedFacet = "default" | "computed";
        const derivedNodes = new Map<
            string,
            { readonly sp: SchemaPath; readonly facet: DerivedFacet }
        >();
        const hasDefault = new Set<SchemaPath>();
        const hasComputed = new Set<SchemaPath>();
        for (const sp of this.graph.nodeOrder) {
            const node = this.graph.getNode(sp);
            if (!node || node.kind !== "field") continue;
            if (node.facets.default) {
                hasDefault.add(sp);
                derivedNodes.set(`${sp}::default`, { sp, facet: "default" });
            }
            if (node.facets.computed) {
                hasComputed.add(sp);
                derivedNodes.set(`${sp}::computed`, { sp, facet: "computed" });
            }
        }
        if (derivedNodes.size === 0) return;

        const adj = new Map<string, Set<string>>();
        const inDegree = new Map<string, number>();
        for (const key of derivedNodes.keys()) {
            adj.set(key, new Set());
            inDegree.set(key, 0);
        }
        const addDep = (fromKey: string, toKey: string): void => {
            if (fromKey === toKey) return;
            const outs = adj.get(fromKey);
            if (!outs || outs.has(toKey) || !inDegree.has(toKey)) return;
            outs.add(toKey);
            inDegree.set(toKey, (inDegree.get(toKey) ?? 0) + 1);
        };
        for (const sp of hasDefault) {
            if (hasComputed.has(sp)) {
                addDep(`${sp}::default`, `${sp}::computed`);
            }
        }
        for (const edge of this.schema.edges) {
            if (edge.toFacet !== "default" && edge.toFacet !== "computed") {
                continue;
            }
            const toKey = `${edge.to}::${edge.toFacet}`;
            if (!derivedNodes.has(toKey)) continue;
            const fromSp = edge.from as SchemaPath;
            if (hasDefault.has(fromSp)) {
                addDep(`${fromSp}::default`, toKey);
            }
            if (hasComputed.has(fromSp)) {
                addDep(`${fromSp}::computed`, toKey);
            }
        }

        const queue: string[] = [];
        for (const [key, deg] of inDegree) {
            if (deg === 0) queue.push(key);
        }
        const ordered: string[] = [];
        for (let i = 0; i < queue.length; i++) {
            const k = queue[i]!;
            ordered.push(k);
            for (const nxt of adj.get(k) ?? []) {
                const d = (inDegree.get(nxt) ?? 0) - 1;
                inDegree.set(nxt, d);
                if (d === 0) queue.push(nxt);
            }
        }
        if (ordered.length < derivedNodes.size) {
            const seen = new Set(ordered);
            for (const key of derivedNodes.keys()) {
                if (!seen.has(key)) ordered.push(key);
            }
        }

        for (const key of ordered) {
            const entry = derivedNodes.get(key)!;
            const node = this.graph.getNode(entry.sp);
            if (!node || node.kind !== "field") continue;
            for (const dp of expandSchemaPath(entry.sp, [], getRowCount)) {
                if (prefix && !dp.startsWith(prefix)) continue;
                const effNode = this._getEffectiveNodeForDataPath(dp) ?? node;
                if (entry.facet === "default") {
                    this._evaluateExpressionDefaultForPath(dp, effNode);
                } else {
                    this._evaluateComputedForPath(dp, effNode);
                }
            }
        }
    }

    private _evaluateExpressionDefaultForPath(
        dp: DataPath,
        node: CompiledNode,
    ): boolean {
        if (node.kind !== "field" || !node.facets.default) return false;
        // Expression defaults re-evaluate ONLY while untouched and not overridden by loaded/current (07 §3).
        if (this.store.isTouched(dp)) return false;
        const snap = this.store.snapshot();
        if (this._readFromLayer(snap.values.current, dp) !== undefined) {
            return false;
        }
        if (this._readFromLayer(snap.values.loaded, dp) !== undefined) {
            return false;
        }
        const prev = this.store.getValue(dp);
        const scope = this._buildEvalScope(dp, node);
        let nextVal: Json;
        try {
            nextVal = node.facets.default(scope);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this._emitProbe({
                type: "diagnostic",
                diagnostic: createDiagnostic(
                    "W_FUNCTION_THREW",
                    "runtime",
                    `Expression default at '${dp}' threw: ${msg}`,
                    {
                        location: {
                            pointer: node.pointer,
                            schemaPath: node.schemaPath,
                        },
                    },
                ),
            });
            return false;
        }
        if (nextVal === undefined) return false;
        this.store.setDefaultCell(dp, nextVal);
        const after = this.store.getValue(dp);
        return !deepEqual(prev, after);
    }

    private _evaluateComputedForPath(
        dp: DataPath,
        node: CompiledNode,
    ): boolean {
        if (node.kind !== "field" || !node.facets.computed) return false;
        const overridable = Boolean((node.node as Field).computed?.overridable);
        const scope = this._buildEvalScope(dp, node);
        let nextVal: Json;
        try {
            nextVal = node.facets.computed(scope);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this._emitProbe({
                type: "diagnostic",
                diagnostic: createDiagnostic(
                    "W_FUNCTION_THREW",
                    "runtime",
                    `Computed expression at '${dp}' threw: ${msg}`,
                    {
                        location: {
                            pointer: node.pointer,
                            schemaPath: node.schemaPath,
                        },
                    },
                ),
            });
            return false;
        }
        return this.store.setComputedValue(dp, nextVal as Json, {
            overridable,
        });
    }

    private _runBlurEffects(dp: DataPath): void {
        if (this._disposed || this._submitLocked) return;
        const node = this._getEffectiveNodeForDataPath(dp);
        if (!node || node.kind !== "field") return;
        const effects = (node.node as Field).effects;
        if (!effects || effects.length === 0) return;
        const hasBlur = effects.some((e) => e.on === "blur");
        if (!hasBlur) return;

        const tickId = ++this._tickSeq;
        const touchedFields = new Set<DataPath>();
        const depValidate = new Set<DataPath>();
        const cascadeSeeds: Array<{
            readonly dataPath: DataPath;
            readonly schemaPath: SchemaPath;
            readonly facet: Facet;
        }> = [];
        const effectQueue: Array<{
            readonly path: DataPath;
            readonly depth: number;
            readonly chain: readonly DataPath[];
        }> = [];

        this._executeNodeEffects(
            dp,
            "blur",
            0,
            [dp],
            touchedFields,
            depValidate,
            cascadeSeeds,
            effectQueue,
            tickId,
        );

        for (const s of cascadeSeeds) {
            this._addSeed(s.dataPath, s.schemaPath, s.facet, true);
        }
        for (const q of effectQueue) {
            this._pendingEffectQueue.push(q);
        }
        for (const td of touchedFields) {
            this._pendingChangedPaths.add(td);
        }
        for (const dv of depValidate) {
            this._pendingValidatePaths.add(dv);
        }
        if (
            this._pendingSeeds.size > 0 ||
            this._pendingEffectQueue.length > 0 ||
            this._pendingChangedPaths.size > 0 ||
            this._pendingValidatePaths.size > 0
        ) {
            this._flushIfNotBatched();
        }
    }

    private _executeNodeEffects(
        sourceDp: DataPath,
        trigger: "change" | "blur",
        depth: number,
        chain: readonly DataPath[],
        touchedFields: Set<DataPath>,
        depValidate: Set<DataPath>,
        cascadeSeeds: Array<{
            readonly dataPath: DataPath;
            readonly schemaPath: SchemaPath;
            readonly facet: Facet;
        }>,
        effectQueue: Array<{
            readonly path: DataPath;
            readonly depth: number;
            readonly chain: readonly DataPath[];
        }>,
        tickId: number,
    ): void {
        const sourceNode = this._getEffectiveNodeForDataPath(sourceDp);
        if (!sourceNode || sourceNode.kind !== "field") return;
        const effects = (sourceNode.node as Field).effects;
        if (!effects || effects.length === 0) return;

        const maxDepth = this.limits.effectDepth ?? DEFAULT_LIMITS.effectDepth;
        const getRowCount = (arrPath: DataPath): number =>
            this.store.getRows(arrPath).length;
        const sourceScope = this._buildEvalScope(sourceDp, sourceNode);

        const recordEffectWrite = (
            targetDp: DataPath,
            before: unknown,
            after: unknown,
        ): void => {
            touchedFields.add(targetDp);
            for (const cp of this._clearNoticesForWrite(targetDp)) {
                touchedFields.add(cp);
            }
            if (!deepEqual(before, after)) {
                const targetSp = dataPathToSchemaPath(targetDp);
                const targetNode = this._getEffectiveNodeForDataPath(targetDp);
                if (targetNode?.kind === "array") {
                    this._reconcileArrayLifecycle(
                        targetDp,
                        targetSp,
                        (descDp, descSp) => {
                            cascadeSeeds.push({
                                dataPath: descDp,
                                schemaPath: descSp,
                                facet: "value",
                            });
                            touchedFields.add(descDp);
                        },
                        (emptySp) => {
                            cascadeSeeds.push({
                                dataPath: targetDp,
                                schemaPath: emptySp,
                                facet: "value",
                            });
                        },
                        (staleDp) => {
                            touchedFields.add(staleDp);
                        },
                    );
                }
                cascadeSeeds.push({
                    dataPath: targetDp,
                    schemaPath: targetSp,
                    facet: "value",
                });
                depValidate.add(targetDp);
                const nextDepth = depth + 1;
                const nextChain = [...chain, targetDp];
                if (nextDepth > maxDepth) {
                    const diag = createDiagnostic(
                        "E_EFFECT_DEPTH",
                        "runtime",
                        `Effect cascade exceeded limits.effectDepth (${String(maxDepth)}): ${nextChain.join(" -> ")}.`,
                        {
                            detail: {
                                limit: "effectDepth",
                                max: maxDepth,
                                chain: nextChain,
                            },
                        },
                    );
                    this._emitProbe({
                        type: "diagnostic",
                        tickId,
                        diagnostic: diag,
                    });
                } else {
                    effectQueue.push({
                        path: targetDp,
                        depth: nextDepth,
                        chain: nextChain,
                    });
                }
            }
        };

        const applyEffectSetValue = (
            targetDp: DataPath,
            nextVal: Json,
        ): void => {
            const targetNode = this._getEffectiveNodeForDataPath(targetDp);
            if (
                targetNode?.kind === "field" &&
                targetNode.facets.computed &&
                !(targetNode.node as Field).computed?.overridable
            ) {
                return;
            }
            const before = this.store.getValue(targetDp);
            this.store.setValue(targetDp, nextVal, "effect");
            const after = this.store.getValue(targetDp);
            recordEffectWrite(targetDp, before, after);
        };

        for (const effect of effects) {
            if ((effect.on ?? "change") !== trigger) continue;

            // Evaluate optional `when` guard in source node's scope.
            if (effect.when !== undefined) {
                if (effect.when === false) continue;
                if (effect.when !== true && isExpressionValue(effect.when)) {
                    let guardOk = false;
                    try {
                        guardOk = Boolean(
                            this._evalExpr(effect.when, sourceScope),
                        );
                    } catch {
                        guardOk = false;
                    }
                    if (!guardOk) continue;
                }
            }

            const targets = this._parentScope
                ? this._resolveSubtreeEffectTargets(
                      sourceDp,
                      sourceNode,
                      effect.target,
                      getRowCount,
                  )
                : resolveEffectTargets(
                      sourceDp,
                      sourceNode.scopeAncestors,
                      effect.target,
                      getRowCount,
                  );
            for (const targetDp of targets) {
                const targetNode = this._getEffectiveNodeForDataPath(targetDp);
                if (effect.action === "clear") {
                    const emptyVal =
                        targetNode?.kind === "field"
                            ? this._emptyValueForFieldType(targetNode.fieldType)
                            : targetNode?.kind === "array"
                              ? ([] as Json)
                              : null;
                    applyEffectSetValue(targetDp, emptyVal);
                } else if (effect.action === "set") {
                    let val: Json = null;
                    if (effect.value !== undefined) {
                        if (isExpressionValue(effect.value)) {
                            try {
                                val = this._evalExpr(effect.value, sourceScope);
                            } catch (err) {
                                const msg =
                                    err instanceof Error
                                        ? err.message
                                        : String(err);
                                this._emitProbe({
                                    type: "diagnostic",
                                    tickId,
                                    diagnostic: createDiagnostic(
                                        "W_FUNCTION_THREW",
                                        "runtime",
                                        `Effect value expression at '${sourceDp}' threw: ${msg}`,
                                    ),
                                });
                                continue;
                            }
                        } else {
                            val = cloneJson(effect.value);
                        }
                    }
                    applyEffectSetValue(targetDp, val);
                } else if (effect.action === "reset") {
                    let defaultVal: Json = null;
                    if (targetNode?.kind === "field") {
                        if (targetNode.facets.default) {
                            const targetScope = this._buildEvalScope(
                                targetDp,
                                targetNode,
                            );
                            try {
                                defaultVal =
                                    targetNode.facets.default(targetScope);
                            } catch {
                                defaultVal = this._emptyValueForFieldType(
                                    targetNode.fieldType,
                                );
                            }
                        } else if (
                            (targetNode.node as Field).defaultValue !==
                                undefined &&
                            !isExpressionValue(
                                (targetNode.node as Field).defaultValue,
                            )
                        ) {
                            defaultVal = cloneJson(
                                (targetNode.node as Field).defaultValue as Json,
                            );
                        } else {
                            defaultVal = this._emptyValueForFieldType(
                                targetNode.fieldType,
                            );
                        }
                    } else if (targetNode?.kind === "array") {
                        defaultVal = [];
                    }
                    applyEffectSetValue(targetDp, defaultVal);
                } else if (effect.action === "revert") {
                    const before = this.store.getValue(targetDp);
                    this.store.revert(targetDp);
                    const after = this.store.getValue(targetDp);
                    recordEffectWrite(targetDp, before, after);
                } else if (effect.action === "validate") {
                    const rk = this._toRowKeyPath(targetDp);
                    if (
                        this._validatedTrigger.has(rk) ||
                        this.store.isTouched(targetDp) ||
                        this._shouldValidateOnChange(targetDp)
                    ) {
                        this._runSyncForPath(targetDp, "change", tickId);
                        touchedFields.add(targetDp);
                    }
                } else if (effect.action.startsWith("x-")) {
                    const handler = this._effectHandlers.get(effect.action);
                    if (!handler) continue;
                    let evaluatedVal: Json | undefined;
                    if (effect.value !== undefined) {
                        if (isExpressionValue(effect.value)) {
                            try {
                                evaluatedVal = this._evalExpr(
                                    effect.value,
                                    sourceScope,
                                );
                            } catch {
                                continue;
                            }
                        } else {
                            evaluatedVal = cloneJson(effect.value);
                        }
                    }
                    const api: EffectHandlerApi = {
                        setValue: (p, v) =>
                            applyEffectSetValue(asDataPath(p), v),
                        clear: (p) => {
                            const cp = asDataPath(p);
                            const cn = this._getEffectiveNodeForDataPath(cp);
                            const ev =
                                cn?.kind === "field"
                                    ? this._emptyValueForFieldType(cn.fieldType)
                                    : cn?.kind === "array"
                                      ? ([] as Json)
                                      : null;
                            applyEffectSetValue(cp, ev);
                        },
                        validate: (p) => {
                            const vp = asDataPath(p);
                            this._runSyncForPath(vp, "change", tickId);
                            touchedFields.add(vp);
                        },
                        get: (p) => this.store.getValue(asDataPath(p)) as Json,
                    };
                    try {
                        handler(
                            {
                                target: targetDp,
                                ...(evaluatedVal !== undefined
                                    ? { value: evaluatedVal }
                                    : {}),
                                source: sourceDp,
                                effect,
                            },
                            api,
                        );
                    } catch (err) {
                        const msg =
                            err instanceof Error ? err.message : String(err);
                        this._emitProbe({
                            type: "diagnostic",
                            tickId,
                            diagnostic: createDiagnostic(
                                "W_FUNCTION_THREW",
                                "runtime",
                                `Effect handler '${effect.action}' at '${sourceDp}' threw: ${msg}`,
                            ),
                        });
                    }
                }
            }
        }
    }

    // ─── Field-Type Pending & Snapshot Hooks (08 §2.1) ────────────────

    private _scanPendingFields(): {
        readonly busy: readonly DataPath[];
        readonly failed: readonly DataPath[];
    } {
        const busy: DataPath[] = [];
        const failed: DataPath[] = [];
        const getRowCount = (arrPath: DataPath): number =>
            this.store.getRows(arrPath).length;
        for (const sp of this.graph.nodeOrder) {
            const baseNode = this.graph.getNode(sp);
            if (!baseNode || baseNode.kind !== "field") continue;
            for (const dp of expandSchemaPath(sp, [], getRowCount)) {
                const node = this._getEffectiveNodeForDataPath(dp);
                if (!node || node.kind !== "field" || !node.fieldType) continue;
                const ft = this._fieldTypes.get(node.fieldType);
                if (!ft?.pending) continue;
                const flags = this._getFlags(dp, node);
                if (!flags.visible) continue;
                const val = this.store.getValue(dp);
                const state: FieldPendingState = ft.pending(val);
                if (state === "busy") busy.push(dp);
                else if (state === "failed") failed.push(dp);
            }
        }
        return { busy, failed };
    }

    private _awaitPendingFields(
        signal: AbortSignalLike,
        targetFilter?: (dp: DataPath) => boolean,
    ): Promise<void> {
        const hasBusy = (): boolean => {
            const busy = this._scanPendingFields().busy;
            return targetFilter ? busy.some(targetFilter) : busy.length > 0;
        };
        if (!hasBusy() || signal.aborted) {
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
            const cleanup = (): void => {
                this._pendingFieldWaiters.delete(check);
                signal.removeEventListener?.("abort", onAbort);
            };
            const onAbort = (): void => {
                cleanup();
                resolve();
            };
            const check = (): void => {
                if (this._disposed || signal.aborted || !hasBusy()) {
                    cleanup();
                    resolve();
                }
            };
            this._pendingFieldWaiters.add(check);
            signal.addEventListener?.("abort", onAbort);
        });
    }

    private _wakePendingFieldWaiters(): void {
        if (this._pendingFieldWaiters.size === 0) return;
        for (const fn of Array.from(this._pendingFieldWaiters)) {
            fn();
        }
    }

    private _applyFieldTypeSnapshots(
        layer: Record<string, Json>,
    ): Record<string, Json> {
        let hasToSnapshot = false;
        for (const ft of this._fieldTypes.values()) {
            if (ft.toSnapshot) {
                hasToSnapshot = true;
                break;
            }
        }
        if (!hasToSnapshot) return layer;

        const cloned = cloneJson(layer) as Record<string, Json>;
        const getRowCount = (arrPath: DataPath): number => {
            const val = this._readFromLayer(cloned, arrPath);
            return Array.isArray(val) ? val.length : 0;
        };
        for (const sp of this.graph.nodeOrder) {
            const baseNode = this.graph.getNode(sp);
            if (!baseNode || baseNode.kind !== "field") continue;
            for (const dp of expandSchemaPath(sp, [], getRowCount)) {
                const node = this._getEffectiveNodeForDataPath(dp);
                if (!node || node.kind !== "field" || !node.fieldType) continue;
                const ft = this._fieldTypes.get(node.fieldType);
                if (!ft?.toSnapshot) continue;
                const existing = this._readFromLayer(cloned, dp);
                if (existing === undefined) continue;
                const next = ft.toSnapshot(existing);
                const segs = parseDataPath(dp);
                let cur: unknown = cloned;
                for (let i = 0; i < segs.length - 1; i++) {
                    const seg = segs[i]!;
                    if (cur === null || typeof cur !== "object") {
                        cur = undefined;
                        break;
                    }
                    cur = Array.isArray(cur)
                        ? cur[seg as number]
                        : (cur as Record<string, unknown>)[seg as string];
                }
                if (cur !== null && typeof cur === "object") {
                    const leaf = segs[segs.length - 1]!;
                    if (next === undefined) {
                        if (!Array.isArray(cur)) {
                            delete (cur as Record<string, unknown>)[
                                leaf as string
                            ];
                        }
                    } else if (Array.isArray(cur)) {
                        cur[leaf as number] = next;
                    } else {
                        (cur as Record<string, unknown>)[leaf as string] = next;
                    }
                }
            }
        }
        return cloned;
    }

    private _shouldValidateOnChange(dp: DataPath): boolean {
        const mode = this._submitted
            ? this._validationConfig.revalidate
            : this._validationConfig.mode;
        if (mode === "change") return true;
        if (mode === "touched") {
            return this.store.isTouched(dp);
        }
        return false;
    }

    private _validateOnBlur(dp: DataPath): void {
        const mode = this._submitted
            ? this._validationConfig.revalidate
            : this._validationConfig.mode;
        if (mode === "submit") {
            return;
        }
        this._runSyncForPath(dp, "blur");
    }

    private _runSyncForPath(
        dp: DataPath,
        passTrigger: ValidationTrigger | "validate",
        tickId?: number,
    ): void {
        const node = this._getEffectiveNodeForDataPath(dp);
        if (!node || !node.isDataNode) return;
        const sp = node.schemaPath;

        const rk = this._toRowKeyPath(dp);
        const flags = this._getFlags(dp, node);
        const skipHidden = !flags.visible && !node.policies.validateHidden;
        const skipDisabled = flags.disabled && !node.policies.validateDisabled;
        const isContainer = node.kind === "group" || node.kind === "array";
        const source: "sync" | "group" = isContainer ? "group" : "sync";

        if (skipHidden || skipDisabled) {
            this._notices.setSource(rk, source, []);
            if (node.kind === "field") {
                this._asyncValidation.abortForField(rk, dp);
            }
            if (isContainer) {
                this._replaceGroupChildNotices(rk, new Map());
            }
            return;
        }

        const scope = this._buildEvalScope(dp, node);
        const value = this.store.getValue(dp) as Json;

        const fieldTypeReg =
            node.kind === "field" && node.fieldType
                ? this._fieldTypes.get(node.fieldType)
                : undefined;

        const res = runSyncValidation({
            node,
            dataPath: dp,
            value,
            required: flags.required,
            scope,
            passTrigger,
            bail: this._validationConfig.bail ?? true,
            validators: this._validators,
            regexEngine: this._regexEngine,
            regexCache: this._regexCache,
            regexLengthLimit:
                this.limits.regexLength ?? DEFAULT_LIMITS.regexLength,
            regexInputLengthLimit:
                this.limits.regexInputLength ?? DEFAULT_LIMITS.regexInputLength,
            ...(this._textResolver ? { textResolver: this._textResolver } : {}),
            textLookup: this._createTextLookup(),
            textFormat: this._getActiveTextFormat(),
            locale: this._locale,
            pluginMessages: this._pluginMessages,
            ...(fieldTypeReg?.isEmpty ? { isEmpty: fieldTypeReg.isEmpty } : {}),
            getValue: (ref) => this._readByPathRef(dp, node, ref),
            getOptions: () => {
                if (node.kind !== "field") return undefined;
                const opts = (
                    node.node as Field & { readonly options?: unknown }
                ).options;
                if (!normalizeOptionsSource(opts)) return undefined;
                return this._options.getItems(dp, node);
            },
            checkInOptions: (val) =>
                this._options.checkInOptions(dp, node, val),
            onDiagnostic: (diag) =>
                this._emitProbe({
                    type: "diagnostic",
                    ...(tickId !== undefined ? { tickId } : {}),
                    diagnostic: diag,
                }),
            severityBase: (sev) => this._severities.base(sev),
        });

        this._notices.setSource(rk, source, res.notices);
        if (node.kind === "field") {
            const hasSyncErr = res.notices.some(
                (n) => this._severities.base(n.severity) === "error",
            );
            if (hasSyncErr) {
                this._asyncValidation.abortForField(rk, dp);
            } else {
                this._asyncValidation.triggerField(
                    dp,
                    node,
                    passTrigger,
                    passTrigger === "submit" ? { immediate: true } : undefined,
                );
            }
        }
        if (isContainer) {
            const nextChildMap = new Map<RowKeyPath, Notice[]>();
            for (const child of res.childNotices) {
                const targetDp = this._resolveChildRef(
                    dp,
                    node,
                    child.targetRef,
                );
                if (targetDp !== null) {
                    const childRk = this._toRowKeyPath(targetDp);
                    let list = nextChildMap.get(childRk);
                    if (!list) {
                        list = [];
                        nextChildMap.set(childRk, list);
                    }
                    list.push(child.notice);
                }
            }
            this._replaceGroupChildNotices(rk, nextChildMap);
        }
        const prevTrigger = this._validatedTrigger.get(rk);
        const rank = (t: ValidationTrigger | "validate"): number =>
            t === "change" ? 0 : t === "blur" ? 1 : 2;
        if (
            prevTrigger === undefined ||
            rank(passTrigger) >= rank(prevTrigger)
        ) {
            this._validatedTrigger.set(rk, passTrigger);
        }

        this._emitProbe({
            type: "validation:run",
            ...(tickId !== undefined ? { tickId } : {}),
            schemaPath: sp,
            dataPath: dp,
            noticeCount: res.notices.length,
        });
    }

    private _replaceGroupChildNotices(
        containerRk: RowKeyPath,
        nextMap: Map<RowKeyPath, Notice[]>,
    ): void {
        const prevMap = this._groupChildNotices.get(containerRk);
        const affected = new Set<RowKeyPath>();
        if (prevMap) {
            for (const childRk of prevMap.keys()) {
                affected.add(childRk);
            }
        }
        for (const childRk of nextMap.keys()) {
            affected.add(childRk);
        }
        if (nextMap.size === 0) {
            this._groupChildNotices.delete(containerRk);
        } else {
            this._groupChildNotices.set(containerRk, nextMap);
        }
        for (const childRk of affected) {
            const combined: Notice[] = [];
            for (const perContainer of this._groupChildNotices.values()) {
                const list = perContainer.get(childRk);
                if (list) {
                    for (const n of list) {
                        combined.push(n);
                    }
                }
            }
            this._notices.setSource(childRk, "group", combined);
            const targetDp = this._fromRowKeyPath(childRk);
            if (targetDp !== null) {
                this._invalidateNode(targetDp);
                this._notifyNode(targetDp);
            }
        }
    }

    // ─── Options & Reverse Fill Helpers ──────────────────────────────

    private _initializeAllOptions(): void {
        const getRowCount = (arrPath: DataPath): number =>
            this.store.getRows(arrPath).length;
        for (const sp of this.graph.nodeOrder) {
            const node = this.graph.getNode(sp);
            if (!node || node.kind !== "field") continue;
            for (const dp of expandSchemaPath(sp, [], getRowCount)) {
                this._options.initializeField(dp, node);
            }
        }
    }

    private _writeCascadeEffect(dp: DataPath, value: Json): void {
        if (this._disposed) return;
        const prev = this.store.getValue(dp);
        this.store.setValue(dp, value, "effect");
        if (prev === this.store.getValue(dp)) return;
        this._afterDataWrite(dp, "effect");
    }

    private _runReverseFillBatch(
        dp: DataPath,
        node: CompiledNode,
        value: unknown,
        origin: WriteOrigin,
        selectedOpt: ResolvedOption,
        effects: readonly Effect[],
    ): void {
        const selectingRk = this._toRowKeyPath(dp);
        const protectedPaths = new Set<RowKeyPath>([selectingRk]);
        const batchId = ++this._reverseFillBatchSeq;

        this.batch(() => {
            const prev = this.store.getValue(dp);
            this.store.setValue(dp, value, origin);
            const next = this.store.getValue(dp);
            if (origin === "user") {
                if (!isOptionDepEmpty(prev) && isOptionDepEmpty(next)) {
                    this._userCleared.add(selectingRk);
                } else if (!isOptionDepEmpty(next)) {
                    this._userCleared.delete(selectingRk);
                }
            }
            if (prev !== next) {
                this._afterDataWrite(dp, origin, batchId);
            }

            const baseScope = this._buildEvalScope(dp, node);
            const selectedMeta =
                selectedOpt.meta !== null &&
                typeof selectedOpt.meta === "object" &&
                !Array.isArray(selectedOpt.meta)
                    ? (selectedOpt.meta as Record<string, Json>)
                    : undefined;
            const selectedScope: EvalScope = {
                ...baseScope,
                selected: {
                    value: selectedOpt.value,
                    label: selectedOpt.label,
                    ...(selectedOpt.disabled ? { disabled: true } : {}),
                    ...(selectedMeta !== undefined
                        ? { meta: selectedMeta }
                        : {}),
                },
            };

            let wroteAny = false;
            const getRowCount = (arrPath: DataPath): number =>
                this.store.getRows(arrPath).length;
            for (const eff of effects) {
                if (eff.when !== undefined) {
                    const cond =
                        typeof eff.when === "boolean"
                            ? eff.when
                            : Boolean(
                                  this._evalExpr(
                                      eff.when as Expression,
                                      selectedScope,
                                  ),
                              );
                    if (!cond) continue;
                }
                const targetDps: readonly DataPath[] = this._parentScope
                    ? this._resolveSubtreeEffectTargets(
                          dp,
                          node,
                          eff.target,
                          getRowCount,
                      )
                    : (() => {
                          const single = this._resolveChildRef(
                              dp,
                              node,
                              eff.target,
                          );
                          return single === null ? [] : [single];
                      })();
                for (const targetDp of targetDps) {
                    const targetNode = this.graph.getNode(
                        dataPathToSchemaPath(targetDp),
                    );
                    let nextTargetVal: Json;
                    if (eff.action === "set") {
                        const rawVal = eff.value;
                        if (isExpressionValue(rawVal)) {
                            nextTargetVal = this._evalExpr(
                                rawVal as Expression,
                                selectedScope,
                            );
                        } else {
                            nextTargetVal = (rawVal ?? null) as Json;
                        }
                    } else if (eff.action === "clear") {
                        nextTargetVal = emptyValueForFieldType(
                            targetNode?.fieldType,
                        );
                    } else if (eff.action === "reset") {
                        const def = this.store.getLayerValue(
                            "default",
                            targetDp,
                        );
                        nextTargetVal =
                            def !== undefined
                                ? (def as Json)
                                : emptyValueForFieldType(targetNode?.fieldType);
                    } else if (eff.action === "revert") {
                        const baseline =
                            this.store.getRevertBaselineValue(targetDp);
                        nextTargetVal = baseline.present
                            ? (baseline.value as Json)
                            : emptyValueForFieldType(targetNode?.fieldType);
                    } else {
                        continue;
                    }

                    const targetPrev = this.store.getValue(targetDp);
                    this.store.setValue(targetDp, nextTargetVal, "effect");
                    protectedPaths.add(this._toRowKeyPath(targetDp));
                    if (targetPrev !== this.store.getValue(targetDp)) {
                        wroteAny = true;
                        this._afterDataWrite(targetDp, "effect", batchId);
                    }
                }
            }

            if (wroteAny) {
                this._pendingSuppressions.push({
                    batchId,
                    protectedPaths,
                });
            }
        });
    }

    // ─── Conditions & Flags ───────────────────────────────────────────

    private _evaluateAllConditions(): void {
        const getRowCount = (arrPath: DataPath): number =>
            this.store.getRows(arrPath).length;
        for (const sp of this.graph.nodeOrder) {
            const node = this.graph.getNode(sp);
            if (!node) continue;
            if (node.kind === "content") {
                this._evaluateNodeFlags(node, asDataPath(sp));
                continue;
            }
            const isBase = this._baseSchema.nodes.has(sp);
            for (const dp of expandSchemaPath(sp, [], getRowCount)) {
                const eff = isBase
                    ? node
                    : this._getEffectiveNodeForDataPath(dp);
                if (!eff) continue;
                this._evaluateNodeFlags(eff, dp);
            }
        }
    }

    private _getFlags(dp: DataPath, node: CompiledNode): NodeFlags {
        const cached = this._flags.get(dp);
        if (cached) return cached;
        return this._evaluateNodeFlags(node, dp);
    }

    private _evaluateNodeFlags(node: CompiledNode, dp: DataPath): NodeFlags {
        const scope = this._buildEvalScope(dp, node);
        const parentFlags = this._getParentFlags(dp, node);

        const rawCond = node.node as {
            readonly conditions?: {
                readonly visible?: unknown;
                readonly disabled?: unknown;
                readonly readOnly?: unknown;
                readonly required?: unknown;
            };
            readonly disabled?: boolean;
            readonly readOnly?: boolean;
            readonly required?: boolean;
        };

        const evalBool = (
            facet: Facet,
            staticCond: unknown,
            fallback: boolean,
            failClosedValue: boolean,
        ): boolean => {
            const fn = node.facets[facet];
            if (fn) {
                try {
                    return Boolean(fn(scope));
                } catch (err) {
                    this._emitProbe({
                        type: "diagnostic",
                        diagnostic: createDiagnostic(
                            "W_FUNCTION_THREW",
                            "runtime",
                            `Facet '${facet}' at '${dp}' threw: ${err instanceof Error ? err.message : "unknown"}`,
                            {
                                location: {
                                    pointer: node.pointer,
                                    schemaPath: node.schemaPath,
                                },
                            },
                        ),
                    });
                    return failClosedValue;
                }
            }
            if (typeof staticCond === "boolean") {
                return staticCond;
            }
            return fallback;
        };

        const ownVisible = evalBool(
            "visible",
            rawCond.conditions?.visible,
            true,
            true,
        );
        const ownDisabled = evalBool(
            "disabled",
            rawCond.conditions?.disabled ?? rawCond.disabled,
            false,
            false,
        );
        const ownReadOnly = evalBool(
            "read-only",
            rawCond.conditions?.readOnly ?? rawCond.readOnly,
            false,
            false,
        );
        const ownRequired = evalBool(
            "required",
            rawCond.conditions?.required ?? rawCond.required,
            false,
            true, // Fail closed on required (05 §4).
        );

        const whenEmpty = this._options.getWhenEmptyFlags(dp, node);

        const isNonOverridableComputed =
            node.kind === "field" &&
            node.facets.computed !== undefined &&
            !(node.node as Field).computed?.overridable;

        const flags: NodeFlags = {
            visible: parentFlags.visible && ownVisible && !whenEmpty.hide,
            disabled: parentFlags.disabled || ownDisabled || whenEmpty.disable,
            readOnly:
                parentFlags.readOnly || ownReadOnly || isNonOverridableComputed,
            required: ownRequired,
        };
        this._flags.set(dp, flags);
        return flags;
    }

    private _getParentFlags(dp: DataPath, node: CompiledNode): NodeFlags {
        if (!node.parent) {
            return {
                visible: true,
                disabled: false,
                readOnly: false,
                required: false,
            };
        }
        const parentNode = this.graph.getNode(node.parent);
        if (!parentNode) {
            return {
                visible: true,
                disabled: false,
                readOnly: false,
                required: false,
            };
        }
        const evalDp = this._resolveEvalDataPath(dp);
        const indices = extractArrayIndices(evalDp);
        let idx = 0;
        const parentDp = asDataPath(
            node.parent.replace(/\[\*\]/g, () => {
                const n = indices[idx++];
                return n !== undefined ? `[${String(n)}]` : "[0]";
            }),
        );
        return this._getFlags(parentDp, parentNode);
    }

    // ─── EvalScope & Path Helpers ─────────────────────────────────────

    private _resolveEvalDataPath(dp: DataPath): DataPath {
        const sep = dp.indexOf("::");
        if (sep === -1) return dp;
        const rkPrefix = dp.slice(0, sep) as RowKeyPath;
        return this._fromRowKeyPath(rkPrefix) ?? dp;
    }

    private _attachParentScopeSync(scope: {
        readonly parent: FormEngine;
        readonly arrayPath: DataPath;
        readonly rowKey: RowKey | null;
    }): void {
        const externalEdges = this.schema.externalEdges ?? [];
        const pathEdges = externalEdges.filter(
            (edge) => edge.from !== "$index",
        );
        const indexEdges = externalEdges.filter(
            (edge) => edge.from === "$index",
        );
        if (pathEdges.length === 0 && indexEdges.length === 0) return;

        const matchesSchemaPath = (
            changedSp: SchemaPath,
            depSp: SchemaPath,
        ): boolean => {
            if (changedSp === depSp || changedSp === "") return true;
            return (
                changedSp.startsWith(`${depSp}.`) ||
                changedSp.startsWith(`${depSp}[`) ||
                depSp.startsWith(`${changedSp}.`) ||
                depSp.startsWith(`${changedSp}[`)
            );
        };

        const resolveMountedRowIndex = (): number =>
            scope.rowKey !== null
                ? scope.parent.store
                      .array(scope.arrayPath)
                      .indexOf(scope.rowKey)
                : scope.parent.store.getRows(scope.arrayPath).length;

        let lastRowIndex = resolveMountedRowIndex();

        const queueTarget = (
            to: SchemaPath,
            toFacet: DirtyTarget["facet"],
            getRowCount: (arrPath: DataPath) => number,
        ): boolean => {
            let queued = false;
            const topoIndex = this.graph.getTopoIndex(to, toFacet);
            for (const localDp of expandSchemaPath(to, [], getRowCount)) {
                this._deferredTargets.push({
                    dataPath: localDp,
                    schemaPath: to,
                    facet: toFacet,
                    topoIndex,
                });
                if (toFacet === "validation") {
                    this._pendingValidatePaths.add(localDp);
                }
                queued = true;
            }
            return queued;
        };

        // Observe the immediate parent and every enclosing ancestor engine so
        // nested drafts receive updates translated into root-qualified paths.
        const ancestors: FormEngine[] = [];
        let cursor: FormEngine | undefined = scope.parent;
        while (cursor !== undefined) {
            ancestors.push(cursor);
            cursor = cursor._parentScope?.parent;
        }

        const translateToRootSchemaPath = (
            ancestor: FormEngine,
            localDp: DataPath,
        ): SchemaPath => {
            const localSp = dataPathToSchemaPath(localDp);
            const mount = ancestor.schema.subtreeMount;
            if (!mount) {
                return localSp;
            }
            if (
                localSp === "" ||
                (mount.scalarItemPath !== undefined &&
                    localSp === mount.scalarItemPath)
            ) {
                return mount.rowScope;
            }
            return joinSchemaPath(mount.rowScope, localSp);
        };

        for (const ancestor of ancestors) {
            const isImmediateParent = ancestor === scope.parent;
            const unsub = ancestor.store.addCommitHook({
                onAfterCommit: (entries) => {
                    if (this._disposed || entries.length === 0) return;
                    const getRowCount = (arrPath: DataPath): number =>
                        this.store.getRows(arrPath).length;
                    let queued = false;

                    if (pathEdges.length > 0) {
                        const changedSps: SchemaPath[] = [];
                        for (const entry of entries) {
                            changedSps.push(
                                translateToRootSchemaPath(ancestor, entry.path),
                            );
                        }
                        for (const edge of pathEdges) {
                            let hit = false;
                            for (const sp of changedSps) {
                                if (matchesSchemaPath(sp, edge.from)) {
                                    hit = true;
                                    break;
                                }
                            }
                            if (!hit) continue;
                            if (
                                queueTarget(edge.to, edge.toFacet, getRowCount)
                            ) {
                                queued = true;
                            }
                        }
                    }

                    if (isImmediateParent && indexEdges.length > 0) {
                        const nextRowIndex = resolveMountedRowIndex();
                        if (nextRowIndex !== lastRowIndex) {
                            lastRowIndex = nextRowIndex;
                            for (const edge of indexEdges) {
                                if (
                                    queueTarget(
                                        edge.to,
                                        edge.toFacet,
                                        getRowCount,
                                    )
                                ) {
                                    queued = true;
                                }
                            }
                        }
                    }

                    if (queued) {
                        this._flushIfNotBatched();
                    }
                },
            });
            this._disposeHooks.push(unsub);
        }
    }

    private _getOverlayState(): {
        readonly values: Json;
        readonly rowPrefix: DataPath;
    } {
        const localValues = this.store.getValue(ROOT_DATA_PATH) as Json;
        if (!this._parentScope) {
            return { values: localValues, rowPrefix: asDataPath("") };
        }
        const { parent, arrayPath, rowKey } = this._parentScope;
        const parentOverlay = parent._getOverlayState();
        const fullArrayPath = parentOverlay.rowPrefix
            ? asDataPath(`${parentOverlay.rowPrefix}.${arrayPath}`)
            : arrayPath;
        const liveIndex =
            rowKey !== null
                ? parent.store.array(arrayPath).indexOf(rowKey)
                : -1;
        const scalarItemPath = this.schema.subtreeMount?.scalarItemPath;
        const draftRow =
            scalarItemPath !== undefined &&
            localValues !== null &&
            typeof localValues === "object" &&
            !Array.isArray(localValues)
                ? ((localValues as Record<string, Json>)[scalarItemPath] ??
                  null)
                : localValues;
        const { values, resolvedIndex } = overlayArrayRow(
            parentOverlay.values,
            fullArrayPath,
            liveIndex >= 0 ? liveIndex : null,
            draftRow,
        );
        return {
            values,
            rowPrefix: asDataPath(`${fullArrayPath}[${String(resolvedIndex)}]`),
        };
    }

    private _resolveRootSubtreeMount(): {
        readonly parent: CompiledSchema;
        readonly mountPath: SchemaPath;
    } {
        const ps = this._parentScope!;
        const localMount = dataPathToSchemaPath(ps.arrayPath);
        if (ps.parent._parentScope) {
            const upper = ps.parent._resolveRootSubtreeMount();
            return {
                parent: upper.parent,
                mountPath: joinSchemaPath(
                    joinSchemaPath(upper.mountPath, "[*]"),
                    localMount,
                ),
            };
        }
        return {
            parent: ps.parent.schema,
            mountPath: localMount,
        };
    }

    private _getSubtreeEffectiveAncestors(
        node: CompiledNode,
    ): readonly SchemaPath[] {
        const mount = this.schema.subtreeMount;
        if (!this._parentScope || !mount) {
            return node.scopeAncestors;
        }
        const rootMount = this._resolveRootSubtreeMount();
        const parentNode = rootMount.parent.nodes.get(mount.mountPath);
        const baseAncestors: SchemaPath[] = parentNode
            ? [...parentNode.scopeAncestors, mount.rowScope]
            : [asDataPath("") as unknown as SchemaPath, mount.rowScope];
        if (node.scopeAncestors.length <= 1) {
            return baseAncestors;
        }
        return [
            ...baseAncestors,
            ...node.scopeAncestors
                .slice(1)
                .map((anc) => joinSchemaPath(mount.rowScope, anc)),
        ];
    }

    private _resolveSubtreeEffectTargets(
        sourceDp: DataPath,
        sourceNode: CompiledNode,
        targetRef: PathRef,
        getRowCount: (arrPath: DataPath) => number,
    ): readonly DataPath[] {
        const mount = this.schema.subtreeMount;
        if (!mount) {
            return resolveEffectTargets(
                sourceDp,
                sourceNode.scopeAncestors,
                targetRef,
                getRowCount,
            );
        }
        const parsed = parsePathRef(targetRef);
        if (!parsed.ok) return [];
        const ancestors = this._getSubtreeEffectiveAncestors(sourceNode);
        const resolved = resolvePathRef(parsed.parsed, ancestors, {
            mode: "write",
            allowWildcardWrite: true,
        });
        if (!resolved.ok || resolved.resolved.kind !== "node") {
            return [];
        }
        const sp = resolved.resolved.schemaPath;
        let localSp: SchemaPath | null = null;
        if (sp === mount.rowScope) {
            localSp = mount.scalarItemPath ?? null;
        } else if (sp.startsWith(`${mount.rowScope}.`)) {
            localSp = sp.slice(mount.rowScope.length + 1) as SchemaPath;
        }
        if (localSp === null || !this.schema.dataPaths.has(localSp)) {
            return [];
        }
        const isAbsoluteWildcard =
            targetRef.startsWith("/") && localSp.includes("[*]");
        let boundIndices: readonly number[];
        if (isAbsoluteWildcard) {
            boundIndices = [];
        } else {
            const shared = sharedWildcardPrefixCount(
                dataPathToSchemaPath(sourceDp),
                localSp,
            );
            boundIndices = extractArrayIndices(sourceDp).slice(0, shared);
        }
        return expandSchemaPath(localSp, boundIndices, getRowCount);
    }

    private _buildEvalScope(dp: DataPath, node: CompiledNode): EvalScope {
        const localEvalDp = this._resolveEvalDataPath(dp);
        let values: Json;
        let evalDp: DataPath;
        if (this._parentScope) {
            const overlay = this._getOverlayState();
            values = overlay.values;
            const scalarItemPath = this.schema.subtreeMount?.scalarItemPath;
            if (
                scalarItemPath !== undefined &&
                (localEvalDp as string) === (scalarItemPath as string)
            ) {
                evalDp = overlay.rowPrefix;
            } else if (localEvalDp === "") {
                evalDp = overlay.rowPrefix;
            } else {
                evalDp = asDataPath(`${overlay.rowPrefix}.${localEvalDp}`);
            }
        } else {
            values = this.store.getValue(ROOT_DATA_PATH) as Json;
            evalDp = localEvalDp;
        }
        const indices = extractArrayIndices(evalDp);
        let row: Json | undefined;
        let index: number | undefined;
        if (indices.length > 0) {
            const lastBracket = evalDp.lastIndexOf("[");
            const closeBracket = evalDp.indexOf("]", lastBracket);
            if (lastBracket !== -1 && closeBracket !== -1) {
                const rowPath = asDataPath(evalDp.slice(0, closeBracket + 1));
                row = readPathFromObject(values, rowPath);
                index = indices[indices.length - 1];
            }
        }
        let scopePath: DataPath;
        if (node.kind === "field") {
            if (evalDp.endsWith("]")) {
                scopePath = evalDp;
            } else {
                const dotIdx = evalDp.lastIndexOf(".");
                scopePath =
                    dotIdx > 0
                        ? asDataPath(evalDp.slice(0, dotIdx))
                        : asDataPath("");
            }
        } else if (!node.isDataNode) {
            const effectiveAncs = this._parentScope
                ? this._getSubtreeEffectiveAncestors(node)
                : node.scopeAncestors;
            const nearestScope = effectiveAncs[effectiveAncs.length - 1] ?? "";
            if (nearestScope === "") {
                scopePath = asDataPath("");
            } else {
                let idx = 0;
                const concrete = nearestScope.replace(/\[\*\]/g, () => {
                    const i = indices[idx++];
                    return `[${String(i ?? 0)}]`;
                });
                scopePath = asDataPath(concrete);
            }
        } else {
            scopePath = evalDp;
        }
        return {
            values,
            scopePath,
            ...(row !== undefined ? { row } : {}),
            ...(index !== undefined ? { index } : {}),
            context: this._context,
            meta: {
                dirty: (p) => this.store.isDirty(p),
                touched: (p) => this.store.isTouched(p),
                visible: (p) => {
                    const n = this.graph.getNode(dataPathToSchemaPath(p));
                    return n ? this._getFlags(p, n).visible : true;
                },
            },
        };
    }

    private _readByPathRef(
        currentDp: DataPath,
        node: CompiledNode,
        ref: PathRef,
    ): Json {
        if (this._parentScope) {
            const parsed = parsePathRef(ref);
            if (!parsed.ok) return undefined as unknown as Json;
            const ancestors = this._getSubtreeEffectiveAncestors(node);
            const resolved = resolvePathRef(parsed.parsed, ancestors);
            if (!resolved.ok || resolved.resolved.kind !== "node") {
                return undefined as unknown as Json;
            }
            const overlay = this._getOverlayState();
            const sp = resolved.resolved.schemaPath;
            if (
                parsed.parsed.kind === "absolute" &&
                parsed.parsed.hasWildcard
            ) {
                return readWildcardPathFromObject(overlay.values, sp);
            }
            const scalarItemPath = this.schema.subtreeMount?.scalarItemPath;
            const fullDp =
                scalarItemPath !== undefined &&
                (currentDp as string) === (scalarItemPath as string)
                    ? overlay.rowPrefix
                    : currentDp === ""
                      ? overlay.rowPrefix
                      : asDataPath(`${overlay.rowPrefix}.${currentDp}`);
            const indices = extractArrayIndices(fullDp);
            let idx = 0;
            const concrete = sp.replace(/\[\*\]/g, () => {
                const i = indices[idx++];
                return `[${String(i ?? 0)}]`;
            });
            return readPathFromObject(overlay.values, asDataPath(concrete));
        }
        const targetDp = this._resolveChildRef(currentDp, node, ref);
        if (targetDp === null) return undefined as unknown as Json;
        return this.store.getValue(targetDp) as Json;
    }

    private _resolveChildRef(
        currentDp: DataPath,
        node: CompiledNode,
        ref: PathRef,
    ): DataPath | null {
        const parsed = parsePathRef(ref);
        if (!parsed.ok) return null;
        const resolved = resolvePathRef(parsed.parsed, node.scopeAncestors);
        if (!resolved.ok || resolved.resolved.kind !== "node") {
            return null;
        }
        const sp = resolved.resolved.schemaPath;
        const indices = extractArrayIndices(currentDp);
        let idx = 0;
        const concrete = sp.replace(/\[\*\]/g, () => {
            const i = indices[idx++];
            return `[${String(i ?? 0)}]`;
        });
        return asDataPath(concrete);
    }

    private _toRowKeyPath(dp: DataPath): RowKeyPath {
        if (dp.indexOf("[") === -1) {
            return asRowKeyPath(dp);
        }
        let result = "";
        let cursor = 0;
        const re = /\[(\d+)\]/g;
        let match: RegExpExecArray | null;
        while ((match = re.exec(dp)) !== null) {
            const arrPrefix = dp.slice(0, match.index);
            const idx = Number(match[1]);
            const rows = this.store.getRows(asDataPath(arrPrefix));
            const key = rows[idx];
            result += dp.slice(cursor, match.index);
            result += key !== undefined ? `[${key}]` : match[0];
            cursor = match.index + match[0].length;
        }
        result += dp.slice(cursor);
        return asRowKeyPath(result);
    }

    private _fromRowKeyPath(rk: RowKeyPath): DataPath | null {
        if (rk.indexOf("[#") === -1) {
            return asDataPath(rk);
        }
        let result = "";
        let cursor = 0;
        const re = /\[(#[A-Za-z0-9_]+)\]/g;
        let match: RegExpExecArray | null;
        while ((match = re.exec(rk)) !== null) {
            const arrPrefix = result + rk.slice(cursor, match.index);
            const key = match[1] as RowKey;
            const rows = this.store.getRows(asDataPath(arrPrefix));
            const idx = rows.indexOf(key);
            if (idx === -1) {
                return null;
            }
            result = `${arrPrefix}[${String(idx)}]`;
            cursor = match.index + match[0].length;
        }
        result += rk.slice(cursor);
        return asDataPath(result);
    }

    private _isRowKeyEligible(rk: RowKeyPath): boolean {
        const dp = this._fromRowKeyPath(rk);
        if (dp === null) return false;
        const node = this.graph.getNode(dataPathToSchemaPath(dp));
        if (!node) return true;
        const flags = this._getFlags(dp, node);
        if (!flags.visible && !node.policies.validateHidden) return false;
        if (flags.disabled && !node.policies.validateDisabled) return false;
        return true;
    }

    private _getEffectiveNodeForDataPath(
        dp: DataPath,
    ): CompiledNode | undefined {
        if (dp === ROOT_DATA_PATH && this._subtreeRootGroupNode !== undefined) {
            return this._subtreeRootGroupNode;
        }
        const sp = dataPathToSchemaPath(dp);
        const baseNode = this._baseSchema.nodes.get(sp);
        if (baseNode) return baseNode;
        if (this._attachedSubSchemas.size === 0) return undefined;
        const rk = this._toRowKeyPath(dp);
        let best: CompiledNode | undefined;
        let bestLen = -1;
        for (const [attachKey, attached] of this._attachedSubSchemas) {
            const candidate = attached.nodes.get(sp);
            if (!candidate) continue;
            const prefix = attached.rowScopePrefix;
            if (
                prefix !== null &&
                rk !== prefix &&
                !rk.startsWith(`${prefix}.`) &&
                !rk.startsWith(`${prefix}[`)
            ) {
                continue;
            }
            if (attachKey.length > bestLen) {
                bestLen = attachKey.length;
                best = candidate;
            }
        }
        return best;
    }

    private _allConcreteDataPaths(): DataPath[] {
        const getRowCount = (arrPath: DataPath): number =>
            this.store.getRows(arrPath).length;
        const out: DataPath[] = [];
        if (this._subtreeRootGroupNode !== undefined) {
            out.push(ROOT_DATA_PATH);
        }
        for (const sp of this.graph.nodeOrder) {
            const node = this.graph.getNode(sp);
            if (!node || !node.isDataNode) continue;
            const isBase = this._baseSchema.nodes.has(sp);
            for (const dp of expandSchemaPath(sp, [], getRowCount)) {
                if (!isBase && !this._getEffectiveNodeForDataPath(dp)) {
                    continue;
                }
                out.push(dp);
            }
        }
        return out;
    }

    // ─── Snapshot Builders & Notifications ────────────────────────────

    private _evalExpr(expr: Expression, scope: EvalScope): Json {
        const cached = this._exprCache.get(expr);
        if (cached) {
            return cached(scope);
        }
        const evaluator = this._evaluators?.get(expr.lang);
        if (!evaluator) {
            return null;
        }
        const compiled = evaluator.compile(expr.expr);
        this._exprCache.set(expr, compiled);
        return compiled(scope);
    }

    private _getFieldState(dp: DataPath): FieldState {
        const cached = this._fieldSnapshots.get(dp);
        if (cached) return cached;

        const sp = dataPathToSchemaPath(dp);
        const node = this._getEffectiveNodeForDataPath(dp);
        const flags: NodeFlags = node
            ? this._getFlags(dp, node)
            : {
                  visible: true,
                  disabled: false,
                  readOnly: false,
                  required: false,
              };
        const rk = this._toRowKeyPath(dp);
        const summary = this._notices.getSummary(rk);
        const busy =
            (this._busyReporters.get(rk)?.size ?? 0) > 0 ||
            this._asyncValidation.isValidating(rk);
        const fNode =
            node?.kind === "field"
                ? (node.node as Field & { readonly options?: unknown })
                : undefined;
        const scope = node ? this._buildEvalScope(dp, node) : undefined;
        const resolvedOptions =
            fNode && node && normalizeOptionsSource(fNode.options)
                ? this._options.getItems(dp, node)
                : undefined;

        const state: FieldState = {
            path: dp,
            schemaPath: sp,
            testId: formatTestId(dp, this._testIds),
            value: this.store.getValue(dp) as Json,
            visible: flags.visible,
            disabled: flags.disabled,
            readOnly: flags.readOnly,
            required: flags.required,
            overridden: this.store.isOverridden(dp),
            dirty: this.store.isDirty(dp),
            touched: this.store.isTouched(dp),
            focused: this._focusedPath === dp,
            validating: busy,
            valid: summary.errors.length === 0,
            errors: summary.errors,
            feedback: summary.feedback,
            notices: summary.notices,
            severity: summary.severity,
            label: this._resolveText(fNode?.label, scope),
            description: this._resolveText(fNode?.description, scope),
            placeholder: this._resolveText(fNode?.placeholder, scope),
            ...(resolvedOptions !== undefined
                ? { options: resolvedOptions }
                : {}),
            conflict: this.store.getConflict(dp),
        };
        this._fieldSnapshots.set(dp, state);
        return state;
    }

    private _getContentState(
        compiled: CompiledNode<Content>,
        evalPath: DataPath = asDataPath(compiled.schemaPath),
    ): ContentState {
        const key = evalPath;
        const cached = this._contentSnapshots.get(key);
        if (cached) return cached;

        const flags = this._getFlags(evalPath, compiled);
        const scope = this._buildEvalScope(evalPath, compiled);
        const state: ContentState = {
            id: compiled.node.id,
            schemaPath: compiled.schemaPath,
            kind: "content",
            visible: flags.visible,
            label: this._resolveText(compiled.node.label, scope),
            description: this._resolveText(compiled.node.description, scope),
            ...(compiled.node.ui !== undefined ? { ui: compiled.node.ui } : {}),
        };
        this._contentSnapshots.set(key, state);
        return state;
    }

    private _getScopeState(dp: DataPath): ScopeState {
        const cached = this._scopeSnapshots.get(dp);
        if (cached) return cached;

        const sp = dataPathToSchemaPath(dp);
        const node = this.graph.getNode(sp);
        const flags: NodeFlags = node
            ? this._getFlags(dp, node)
            : {
                  visible: true,
                  disabled: false,
                  readOnly: false,
                  required: false,
              };
        const rk = this._toRowKeyPath(dp);
        const summary = this._notices.getSummary(rk);
        const state: ScopeState = {
            path: dp,
            schemaPath: sp,
            testId: formatTestId(dp, this._testIds),
            visible: flags.visible,
            disabled: flags.disabled,
            readOnly: flags.readOnly,
            valid: summary.errors.length === 0,
            errors: summary.errors,
            feedback: summary.feedback,
            notices: summary.notices,
            severity: summary.severity,
        };
        this._scopeSnapshots.set(dp, state);
        return state;
    }

    private _getArrayState(dp: DataPath): ArrayState {
        const cached = this._arraySnapshots.get(dp);
        if (cached) return cached;

        const sp = dataPathToSchemaPath(dp);
        const node = this.graph.getNode(sp);
        const flags: NodeFlags = node
            ? this._getFlags(dp, node)
            : {
                  visible: true,
                  disabled: false,
                  readOnly: false,
                  required: false,
              };
        const keys = this.store.getRows(dp);
        const rows: ArrayRowInfo[] = keys.map((key: RowKey, index: number) => ({
            index,
            key,
            path: asDataPath(`${dp}[${String(index)}]`),
        }));
        const rk = this._toRowKeyPath(dp);
        const summary = this._notices.getSummary(rk);
        const state: ArrayState = {
            path: dp,
            schemaPath: sp,
            testId: formatTestId(dp, this._testIds),
            rows,
            length: rows.length,
            visible: flags.visible,
            disabled: flags.disabled,
            readOnly: flags.readOnly,
            valid: summary.errors.length === 0,
            errors: summary.errors,
            feedback: summary.feedback,
            notices: summary.notices,
            severity: summary.severity,
        };
        this._arraySnapshots.set(dp, state);
        return state;
    }

    private _invalidateNode(dp: DataPath): void {
        this._fieldSnapshots.delete(dp);
        this._scopeSnapshots.delete(dp);
        this._arraySnapshots.delete(dp);
        this._formSnapshot = null;
    }

    private _notifyNode(dp: DataPath): void {
        this._notifyField(dp);
        this._notifyScope(dp);
        this._notifyArray(dp);
    }

    private _invalidateField(dp: DataPath): void {
        this._fieldSnapshots.delete(dp);
        this._formSnapshot = null;
    }

    private _invalidateScope(dp: DataPath): void {
        this._scopeSnapshots.delete(dp);
        this._formSnapshot = null;
    }

    private _invalidateArray(dp: DataPath): void {
        this._arraySnapshots.delete(dp);
        this._formSnapshot = null;
    }

    private _invalidateAll(): void {
        this._fieldSnapshots.clear();
        this._contentSnapshots.clear();
        this._scopeSnapshots.clear();
        this._arraySnapshots.clear();
        this._formSnapshot = null;
    }

    private _notifyField(dp: DataPath): void {
        const subs = this._fieldSubs.get(dp);
        if (subs) {
            for (const fn of Array.from(subs)) fn();
        }
    }

    private _notifyScope(dp: DataPath): void {
        const subs = this._scopeSubs.get(dp);
        if (subs) {
            for (const fn of Array.from(subs)) fn();
        }
    }

    private _notifyArray(dp: DataPath): void {
        const subs = this._arraySubs.get(dp);
        if (subs) {
            for (const fn of Array.from(subs)) fn();
        }
    }

    private _notifyForm(): void {
        this._formSnapshot = null;
        for (const fn of Array.from(this._reconcileListeners)) fn();
        for (const fn of Array.from(this._formSubs)) fn();
    }

    // ─── Hooks, Reveal & Disposal ─────────────────────────────────────

    /**
     * Installs host-level commit hooks on the underlying store.
     * Because plugins register their hooks during construction, host hooks
     * automatically run after plugin commit hooks.
     */
    use(hooks: CommitHooks): EngineUnsubscribe {
        return this.store.addCommitHook(hooks);
    }

    /**
     * Runs reveal hooks registered by plugins (e.g. step navigation) for `path`.
     */
    async reveal(path: DataPath | string): Promise<void> {
        if (this._disposed) return;
        const dp = asDataPath(path);
        for (const fn of Array.from(this._revealHooks)) {
            await fn(dp);
        }
    }

    /**
     * Runs submit hooks registered by plugins for `event`.
     */
    async runSubmitHooks(
        event: SubmitHookEvent,
        payload: SubmitHookPayload,
    ): Promise<SubmitHookResult> {
        const hooks = this._submitHooks[event];
        for (const fn of Array.from(hooks)) {
            const res = await fn(payload);
            if (res && res.stop) {
                return res;
            }
        }
        return undefined;
    }

    // ─── Phase 8: Async validation, load, submit, conflicts, dynamic groups, resume ───

    private _assertNotSubmitLocked(): void {
        if (this._submitLocked) {
            throw new EngineDiagnosticError(
                "E_SUBMIT_BUSY",
                "Cannot mutate form state while submission is in flight.",
            );
        }
    }

    private _isNodeEligible(dp: DataPath, node: CompiledNode): boolean {
        const flags = this._getFlags(dp, node);
        if (!flags.visible && !node.policies.validateHidden) return false;
        if (flags.disabled && !node.policies.validateDisabled) return false;
        return true;
    }

    private _createAbortController(): EngineAbortControllerLike {
        if (typeof engineRuntimeGlobals.AbortController === "function") {
            return new engineRuntimeGlobals.AbortController();
        }
        let aborted = false;
        const listeners = new Set<() => void>();
        const signal: AbortSignalLike = {
            get aborted() {
                return aborted;
            },
            addEventListener(_type: "abort", fn: () => void) {
                listeners.add(fn);
            },
            removeEventListener(_type: "abort", fn: () => void) {
                listeners.delete(fn);
            },
        };
        return {
            signal,
            abort() {
                if (aborted) return;
                aborted = true;
                for (const fn of Array.from(listeners)) fn();
            },
        };
    }

    awaitAsyncValidation(signal?: AbortSignalLike): Promise<void> {
        return this._asyncValidation.awaitPending(signal);
    }

    dynamicGroup(path: DataPath | string): DynamicGroupController {
        return this._dynamicGroups.getController(asDataPath(path));
    }

    // ─── Inbound Entity Loading & Reloading (09 §2) ───────────────────

    private _prepareInboundEntity(
        raw: Json,
        loadCfg: LoadConfig | undefined,
    ): Json {
        const reversed = applyReverseSerializeAs(raw, this.schema);
        let transformed = reversed;
        if (loadCfg?.transformerId) {
            const fn = this._inboundTransformers.get(loadCfg.transformerId);
            if (!fn) {
                const diag = createDiagnostic(
                    "E_UNKNOWN_REGISTRY_ID",
                    "runtime",
                    `Unknown inbound transformer '${loadCfg.transformerId}'.`,
                );
                this._diagnosticsMut.push(diag);
                this._emitProbe({ type: "diagnostic", diagnostic: diag });
            } else {
                transformed = fn(raw, reversed, {
                    context: this._context,
                    locale: this._locale,
                });
            }
        }
        const missingMode = loadCfg?.missing ?? "default";
        if (missingMode === "empty") {
            transformed = fillMissingEmptyValues(
                transformed,
                this.schema,
                (ft) => emptyValueForType(ft),
            );
        }
        return transformed;
    }

    private _resolveLoadEntityId(loadCfg: LoadConfig): Json {
        if (loadCfg.paramKey !== undefined) {
            return this._params[loadCfg.paramKey] ?? null;
        }
        return this._params["id"] ?? null;
    }

    private async _performInitialLoad(loadCfg: LoadConfig): Promise<void> {
        const sourceId = loadCfg.entitySourceId;
        const source = this._entitySources.get(sourceId);
        if (!source) {
            const diag = createDiagnostic(
                "E_UNKNOWN_REGISTRY_ID",
                "runtime",
                `Unknown entity source '${sourceId}'.`,
            );
            this._diagnosticsMut.push(diag);
            this._phase = "error";
            this._emitProbe({
                type: "load:error",
                sourceId,
                diagnostic: diag,
            });
            this._invalidateAll();
            this._notifyAll();
            throw new EngineDiagnosticError(diag.code, diag.message);
        }

        const gen = ++this._loadGen;
        const controller = this._createAbortController();
        this._loadAbort = controller;
        this._emitProbe({ type: "load:start", sourceId });

        try {
            const id = this._resolveLoadEntityId(loadCfg);
            const raw = await source(
                { id },
                {
                    signal: controller.signal,
                    context: this._context,
                    locale: this._locale,
                    formId: this._baseSchema.formId,
                },
            );
            if (
                this._disposed ||
                controller.signal.aborted ||
                gen !== this._loadGen
            ) {
                throw new EngineDiagnosticError(
                    "E_SUPERSEDED",
                    "Initial load was superseded.",
                );
            }
            this._loadAbort = null;
            const prepared = this._prepareInboundEntity(raw, loadCfg);
            const schemaBefore = this.schema;
            this._applyLoadedEntity(prepared, "replace");
            await this._dynamicGroups.awaitPending(controller.signal);
            if (
                this._disposed ||
                controller.signal.aborted ||
                gen !== this._loadGen
            ) {
                throw new EngineDiagnosticError(
                    "E_SUPERSEDED",
                    "Initial load was superseded.",
                );
            }
            if (this.schema !== schemaBefore) {
                const preparedAfter = this._prepareInboundEntity(raw, loadCfg);
                this._reapplyLoadedAfterDynamicSchema(preparedAfter, "replace");
            }
            this._phase = "ready";
            this._emitProbe({ type: "load:complete", sourceId });
            this._invalidateAll();
            this._notifyAll();
        } catch (err) {
            if (this._loadAbort === controller) {
                this._loadAbort = null;
            }
            if (
                err instanceof EngineDiagnosticError &&
                err.diagnostic.code === "E_SUPERSEDED"
            ) {
                throw err;
            }
            this._phase = "error";
            this._emitProbe({
                type: "load:error",
                sourceId,
                reason: err instanceof Error ? err.message : String(err),
            });
            this._invalidateAll();
            this._notifyAll();
            throw err;
        }
    }

    async reload(opts?: ReloadOptions): Promise<void> {
        if (this._disposed) return;
        this._assertNotSubmitLocked();

        const loadCfg = this.schema.schema.load;
        const policy: ReloadPolicy =
            opts?.policy ?? loadCfg?.reloadPolicy ?? "replace-unchanged";

        const gen = ++this._loadGen;
        if (this._loadAbort) {
            this._loadAbort.abort();
            this._loadAbort = null;
        }

        let raw: Json;
        if (opts?.entity !== undefined) {
            raw = opts.entity;
        } else {
            const sourceId = loadCfg?.entitySourceId;
            if (!sourceId) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_REGISTRY_ID",
                    "Cannot reload without an entity argument or schema.load.entitySourceId.",
                );
            }
            const source = this._entitySources.get(sourceId);
            if (!source) {
                throw new EngineDiagnosticError(
                    "E_UNKNOWN_REGISTRY_ID",
                    `Unknown entity source '${sourceId}'.`,
                );
            }
            const controller = this._createAbortController();
            this._loadAbort = controller;
            const onExternalAbort = (): void => controller.abort();
            opts?.signal?.addEventListener?.("abort", onExternalAbort);
            this._emitProbe({ type: "load:start", sourceId });
            try {
                raw = await source(
                    { id: this._resolveLoadEntityId(loadCfg) },
                    {
                        signal: controller.signal,
                        context: this._context,
                        locale: this._locale,
                        formId: this._baseSchema.formId,
                    },
                );
            } finally {
                opts?.signal?.removeEventListener?.("abort", onExternalAbort);
                if (this._loadAbort === controller) {
                    this._loadAbort = null;
                }
            }
            if (
                this._disposed ||
                controller.signal.aborted ||
                gen !== this._loadGen
            ) {
                throw new EngineDiagnosticError(
                    "E_SUPERSEDED",
                    "Reload was superseded or aborted.",
                );
            }
        }

        const prepared = this._prepareInboundEntity(raw, loadCfg);
        const schemaBefore = this.schema;
        this._applyLoadedEntity(prepared, policy);
        await this._dynamicGroups.awaitPending(opts?.signal);
        if (this._disposed || gen !== this._loadGen || opts?.signal?.aborted) {
            throw new EngineDiagnosticError(
                "E_SUPERSEDED",
                "Reload was superseded or aborted.",
            );
        }
        if (this.schema !== schemaBefore) {
            const preparedAfter = this._prepareInboundEntity(raw, loadCfg);
            this._reapplyLoadedAfterDynamicSchema(preparedAfter, policy);
        }
        this._asyncValidation.clearCache();
        this._phase = "ready";
        this._emitProbe({
            type: "load:complete",
            ...(loadCfg?.entitySourceId
                ? { sourceId: loadCfg.entitySourceId }
                : {}),
        });
        this._invalidateAll();
        this._options.notifyAll();
        this._notifyAll();
    }

    private _reapplyLoadedAfterDynamicSchema(
        preparedAfter: Json,
        policy: ReloadPolicy,
    ): void {
        if (policy !== "replace") {
            this._applyLoadedEntity(preparedAfter, policy);
            return;
        }
        // Preserve any user edits accepted while awaiting dynamic schemas so the
        // second apply for newly attached nodes never silently drops them.
        const snap = this.store.snapshot();
        const midLoadEdits: Array<{
            readonly path: DataPath;
            readonly value: Json;
        }> = [];
        for (const dp of snap.meta.dirty) {
            const val = this.store.getValue(dp);
            if (val !== undefined) {
                midLoadEdits.push({
                    path: dp,
                    value: cloneJson(val as Json),
                });
            }
        }
        this._applyLoadedEntity(preparedAfter, "replace");
        if (midLoadEdits.length > 0) {
            this.store.transact("user", () => {
                for (const { path, value } of midLoadEdits) {
                    this.store.setValue(path, value, "user");
                }
            });
            for (const { path } of midLoadEdits) {
                this._afterDataWrite(path, "user");
            }
        }
    }

    private _applyLoadedEntity(prepared: Json, policy: ReloadPolicy): void {
        const record =
            prepared !== null &&
            typeof prepared === "object" &&
            !Array.isArray(prepared)
                ? (prepared as Record<string, Json>)
                : {};

        if (policy === "replace") {
            this.store.load(record, { preserveCurrent: false });
            this._userCleared.clear();
            this._externalFormNotices = [];
            this._notices.clearAll();
            this._validatedTrigger.clear();
            this._options.resetAll();
            this._evaluateAllExpressionDefaultsAndComputeds();
            this._initializeAllOptions();
            this._flags.clear();
            this._evaluateAllConditions();
            this._dynamicGroups.checkDiscriminators();
            return;
        }

        // Capture prior baseline & dirty edits before replacing `loaded` layer.
        const snap = this.store.snapshot();
        const dirtyLeaves = Array.from(snap.meta.dirty);
        const prevBaselines = new Map<DataPath, Json>();
        const localValues = new Map<DataPath, Json>();
        for (const dp of dirtyLeaves) {
            prevBaselines.set(dp, this.store.getBaselineValue(dp) as Json);
            localValues.set(dp, this.store.getValue(dp) as Json);
        }

        // Under `replace-unchanged`, any leaf present in `current` whose value
        // still matches the prior baseline is not a local edit and must be
        // reverted so it does not shadow the newly loaded baseline.
        const unchangedCurrentPaths: DataPath[] = [];
        if (policy === "replace-unchanged") {
            const collectLeaves = (obj: unknown, prefix: string): void => {
                if (
                    obj === null ||
                    obj === undefined ||
                    typeof obj !== "object" ||
                    Array.isArray(obj)
                ) {
                    if (prefix !== "") {
                        const dp = asDataPath(prefix);
                        if (!snap.meta.dirty.has(dp)) {
                            unchangedCurrentPaths.push(dp);
                        }
                    }
                    return;
                }
                for (const key of Object.keys(obj)) {
                    const next = prefix === "" ? key : `${prefix}.${key}`;
                    collectLeaves((obj as Record<string, unknown>)[key], next);
                }
            };
            collectLeaves(snap.values.current, "");
        }

        this.store.load(record, { preserveCurrent: true });

        for (const dp of unchangedCurrentPaths) {
            this.store.revert(dp);
        }

        // Detect conflicts on dirty fields where the newly loaded value differs
        // from both the previous baseline and the local edit.
        for (const dp of dirtyLeaves) {
            const base = prevBaselines.get(dp) ?? null;
            const local = localValues.get(dp) ?? null;
            const external = this.store.getBaselineValue(dp) as Json;
            if (!deepEqual(external, base) && !deepEqual(external, local)) {
                const conflict: Conflict = {
                    path: dp,
                    base,
                    local,
                    external,
                };
                this.store.setConflict(dp, conflict, "load");
                this._emitProbe({
                    type: "conflict:detect",
                    dataPath: dp,
                    conflictCount: this.store.getConflictCount(),
                });
            } else if (deepEqual(external, local)) {
                this.store.clearConflict(dp, "load");
            }
        }

        this._evaluateAllExpressionDefaultsAndComputeds();
        this._flags.clear();
        this._evaluateAllConditions();
        this._dynamicGroups.checkDiscriminators();
    }

    // ─── Serialization (09 §3) ────────────────────────────────────────

    serialize(opts?: SerializeOptions): Payload {
        if (opts?.validate) {
            const res = this.validate();
            if (!res.valid) {
                throw new EngineDiagnosticError(
                    "E_INVALID",
                    "Form failed validation during serialize({ validate: true }).",
                );
            }
        }
        return this._serializeWithMeta(opts).payload as Payload;
    }

    private _serializeWithMeta(opts?: SerializeOptions): {
        readonly payload: Json;
        readonly serializedPaths: readonly DataPath[];
        readonly ackPaths: readonly DataPath[];
        readonly topologyArrays: ReadonlyArray<{
            readonly path: DataPath;
            readonly keys: readonly RowKey[];
        }>;
    } {
        const mode =
            opts?.mode ?? this.schema.schema.submission?.mode ?? "full";
        const root: Record<string, Json> = {};
        const serializedPaths: DataPath[] = [];
        const ackPaths: DataPath[] = [];
        const topologyArrays: Array<{
            readonly path: DataPath;
            readonly keys: readonly RowKey[];
        }> = [];

        const shouldIncludeField = (
            dp: DataPath,
            node: CompiledNode,
        ): boolean => {
            const flags = this._getFlags(dp, node);
            if (!flags.visible) {
                const policy = node.policies.whenHidden;
                if (policy === "exclude") return false;
            }
            if (flags.disabled) {
                const policy = node.policies.whenDisabled;
                if (policy === "exclude") return false;
            }
            return true;
        };

        const readSerializedValue = (
            dp: DataPath,
            node: CompiledNode,
        ): Json => {
            const rawVal = this.store.getValue(dp) as Json;
            return serializeAssetValue(node.fieldType, rawVal);
        };

        const allPaths = this._allConcreteDataPaths();
        const includedArrays = new Set<DataPath>();
        const primitiveArrays = new Set<DataPath>();
        const excludedArrays = new Set<DataPath>();

        // In patch mode, arrays are atomic: if an array is dirty, include the full array.
        for (const dp of allPaths) {
            const node = this._getEffectiveNodeForDataPath(dp);
            if (!node || !node.isDataNode) continue;

            if (node.kind === "array") {
                // Respect ancestor-array exclusion or primitive-array handling before
                // processing nested arrays inside that ancestor.
                let skipNestedArray = false;
                for (const arrPath of excludedArrays) {
                    if (dp.startsWith(`${arrPath}[`)) {
                        skipNestedArray = true;
                        break;
                    }
                }
                if (!skipNestedArray) {
                    for (const arrPath of primitiveArrays) {
                        if (dp.startsWith(`${arrPath}[`)) {
                            skipNestedArray = true;
                            break;
                        }
                    }
                }
                if (skipNestedArray) {
                    excludedArrays.add(dp);
                    continue;
                }

                let insideIncludedOuterArray = false;
                for (const arrPath of includedArrays) {
                    if (dp.startsWith(`${arrPath}[`)) {
                        insideIncludedOuterArray = true;
                        break;
                    }
                }

                if (!shouldIncludeField(dp, node)) {
                    excludedArrays.add(dp);
                    continue;
                }
                if (
                    mode === "patch" &&
                    !insideIncludedOuterArray &&
                    !this.store.isDirty(dp)
                ) {
                    excludedArrays.add(dp);
                    continue;
                }
                const val = this.store.getValue(dp) as Json;
                const wireSegs = dataPathToWireSegments(dp, this.schema, (p) =>
                    this._getEffectiveNodeForDataPath(p),
                );
                const hasObjectRowFields = allPaths.some((other) => {
                    if (!other.startsWith(`${dp}[`)) return false;
                    const otherNode = this._getEffectiveNodeForDataPath(other);
                    return (
                        otherNode?.kind === "field" ||
                        otherNode?.kind === "array"
                    );
                });
                if (
                    !Array.isArray(val) ||
                    val.length === 0 ||
                    !hasObjectRowFields
                ) {
                    setNestedValue(root, wireSegs, val);
                    primitiveArrays.add(dp);
                    ackPaths.push(dp);
                } else {
                    // Seed empty row objects so descendant field serialization
                    // applies `whenHidden`, `whenDisabled`, `serializeAs`, and
                    // asset stripping per cell while preserving array length.
                    setNestedValue(
                        root,
                        wireSegs,
                        val.map(() => ({})),
                    );
                }
                serializedPaths.push(dp);
                topologyArrays.push({
                    path: dp,
                    keys: [...this.store.getRows(dp)],
                });
                includedArrays.add(dp);
                continue;
            }

            if (node.kind !== "field") continue;

            // Check whether this field belongs to an excluded or primitive array.
            let skipField = false;
            let insideIncludedObjectArray = false;
            for (const arrPath of excludedArrays) {
                if (dp.startsWith(`${arrPath}[`)) {
                    skipField = true;
                    break;
                }
            }
            if (skipField) continue;
            for (const arrPath of primitiveArrays) {
                if (dp.startsWith(`${arrPath}[`)) {
                    skipField = true;
                    break;
                }
            }
            if (skipField) continue;
            for (const arrPath of includedArrays) {
                if (dp.startsWith(`${arrPath}[`)) {
                    insideIncludedObjectArray = true;
                    break;
                }
            }

            if (!shouldIncludeField(dp, node)) continue;
            if (
                mode === "patch" &&
                !insideIncludedObjectArray &&
                !this.store.isDirty(dp)
            ) {
                continue;
            }

            const value = readSerializedValue(dp, node);
            const wireSegs = dataPathToWireSegments(dp, this.schema, (p) =>
                this._getEffectiveNodeForDataPath(p),
            );
            setNestedValue(root, wireSegs, value);
            serializedPaths.push(dp);
            ackPaths.push(dp);
        }

        let payload: Json = root;
        const transformId = this.schema.schema.submission?.transformerId;
        if (transformId) {
            const fn = this._outboundTransformers.get(transformId);
            if (fn) {
                const confirmed = opts?.confirmed ?? [];
                payload = fn({ payload, mode, confirmed }) as Json;
            }
        }

        return { payload, serializedPaths, ackPaths, topologyArrays };
    }

    private _applyResponseEntity(
        prepared: Json,
        coveredPaths: readonly DataPath[],
    ): void {
        const isCovered = (dp: DataPath): boolean => {
            for (const cp of coveredPaths) {
                if (
                    dp === cp ||
                    dp.startsWith(`${cp}.`) ||
                    dp.startsWith(`${cp}[`)
                ) {
                    return true;
                }
            }
            return false;
        };

        const hasCoveredDescendant = (dp: DataPath): boolean => {
            if (isCovered(dp)) return true;
            for (const cp of coveredPaths) {
                if (cp.startsWith(`${dp}[`) || cp.startsWith(`${dp}.`)) {
                    return true;
                }
            }
            return false;
        };

        // Preserve local edits to uncovered/excluded paths so a server response
        // entity cannot silently discard unsent edits.
        const snap = this.store.snapshot();
        const uncoveredArrayEdits: Array<{
            readonly path: DataPath;
            readonly value: Json;
        }> = [];
        interface ArrayBoundaryHop {
            readonly localArrayPath: DataPath;
            readonly relSuffix: string;
            readonly localRow: Json | undefined;
            readonly localArray: Json | undefined;
            readonly baseArray: Json | undefined;
            readonly coveredKeys: readonly string[];
        }
        const formatSegments = (segs: readonly (string | number)[]): string => {
            let out = "";
            for (const seg of segs) {
                if (typeof seg === "number") {
                    out += `[${String(seg)}]`;
                } else {
                    out += out.length === 0 ? seg : `.${seg}`;
                }
            }
            return out;
        };
        const formatSuffix = (segs: readonly (string | number)[]): string => {
            let out = "";
            for (const seg of segs) {
                out += typeof seg === "number" ? `[${String(seg)}]` : `.${seg}`;
            }
            return out;
        };
        const uncoveredLeafEdits: Array<{
            readonly path: DataPath;
            readonly value: Json;
            readonly hops: readonly ArrayBoundaryHop[];
            readonly tailSuffix: string;
        }> = [];
        const coveredByUncoveredArray = new Set<DataPath>();

        const captureEditWithHops = (
            dp: DataPath,
            val: Json,
        ): {
            readonly path: DataPath;
            readonly value: Json;
            readonly hops: readonly ArrayBoundaryHop[];
            readonly tailSuffix: string;
        } => {
            const segments = parseDataPath(dp);
            const numericIndices: number[] = [];
            for (let i = 0; i < segments.length; i++) {
                if (typeof segments[i] === "number") {
                    numericIndices.push(i);
                }
            }
            if (numericIndices.length === 0) {
                return {
                    path: dp,
                    value: cloneJson(val),
                    hops: [],
                    tailSuffix: "",
                };
            }
            const hops: ArrayBoundaryHop[] = [];
            let prevBoundaryEnd = 0;
            for (let h = 0; h < numericIndices.length; h++) {
                const numIdx = numericIndices[h]!;
                const rowIndex = segments[numIdx] as number;
                const localArrayPath = asDataPath(
                    formatSegments(segments.slice(0, numIdx)),
                );
                const relSegs = segments.slice(prevBoundaryEnd, numIdx);
                const relSuffix =
                    h === 0 ? formatSegments(relSegs) : formatSuffix(relSegs);
                const localArr = this.store.getValue(localArrayPath);
                const baseArr = this.store.getBaselineValue(localArrayPath);
                const localRow =
                    Array.isArray(localArr) &&
                    Number.isInteger(rowIndex) &&
                    rowIndex >= 0 &&
                    rowIndex < localArr.length
                        ? cloneJson(localArr[rowIndex] as Json)
                        : undefined;
                const nextKey =
                    h + 1 < numericIndices.length &&
                    typeof segments[numIdx + 1] === "string"
                        ? (segments[numIdx + 1] as string)
                        : undefined;
                const coveredKeys: string[] = [];
                if (
                    localRow &&
                    typeof localRow === "object" &&
                    !Array.isArray(localRow)
                ) {
                    for (const k of Object.keys(localRow)) {
                        if (k === nextKey) continue;
                        const cellDp = asDataPath(
                            `${localArrayPath}[${String(rowIndex)}].${k}`,
                        );
                        if (hasCoveredDescendant(cellDp)) {
                            coveredKeys.push(k);
                        }
                    }
                }
                hops.push({
                    localArrayPath,
                    relSuffix,
                    localRow,
                    localArray: Array.isArray(localArr)
                        ? cloneJson(localArr as Json)
                        : undefined,
                    baseArray: Array.isArray(baseArr)
                        ? cloneJson(baseArr as Json)
                        : undefined,
                    coveredKeys,
                });
                prevBoundaryEnd = numIdx + 1;
            }
            const tailSuffix = formatSuffix(segments.slice(prevBoundaryEnd));
            return {
                path: dp,
                value: cloneJson(val),
                hops,
                tailSuffix,
            };
        };

        // Capture dirty uncovered arrays whole (handling removed rows cleanly)
        // before scanning remaining dirty leaves. Skip arrays that are covered
        // or have any covered descendant so server-canonicalized row values are
        // not overwritten; uncovered cells inside such arrays are preserved by
        // the dirty-leaf loop below. Nested uncovered arrays under a covered
        // parent array are resolved by parent row identity via `uncoveredLeafEdits`.
        for (const dp of this._allConcreteDataPaths()) {
            const node = this._getEffectiveNodeForDataPath(dp);
            if (!node || node.kind !== "array") continue;
            if (hasCoveredDescendant(dp) || !this.store.isDirty(dp)) continue;
            // Skip nested arrays whose ancestor array is already captured.
            let hasCapturedAncestor = false;
            for (const anc of coveredByUncoveredArray) {
                if (dp.startsWith(`${anc}[`)) {
                    hasCapturedAncestor = true;
                    break;
                }
            }
            if (hasCapturedAncestor) continue;
            const val = this.store.getValue(dp);
            if (val !== undefined) {
                if (dp.includes("[")) {
                    uncoveredLeafEdits.push(
                        captureEditWithHops(dp, val as Json),
                    );
                } else {
                    uncoveredArrayEdits.push({
                        path: dp,
                        value: cloneJson(val as Json),
                    });
                }
                coveredByUncoveredArray.add(dp);
            }
        }

        for (const dp of snap.meta.dirty) {
            if (hasCoveredDescendant(dp)) continue;
            let underCapturedArray = false;
            for (const anc of coveredByUncoveredArray) {
                if (dp === anc || dp.startsWith(`${anc}[`)) {
                    underCapturedArray = true;
                    break;
                }
            }
            if (underCapturedArray) continue;
            const val = this.store.getValue(dp);
            if (val === undefined) continue;
            uncoveredLeafEdits.push(captureEditWithHops(dp, val as Json));
        }

        this._applyLoadedEntity(prepared, "replace");

        const conflictedArrays = new Set<DataPath>();
        const isConflictedOrUnderConflicted = (arrPath: DataPath): boolean => {
            if (conflictedArrays.has(arrPath)) return true;
            for (const c of conflictedArrays) {
                if (arrPath.startsWith(`${c}[`)) return true;
            }
            return false;
        };
        const toReplay: Array<{
            readonly path: DataPath;
            readonly value: Json;
        }> = [...uncoveredArrayEdits];

        const recordArrayConflict = (
            arrPath: DataPath,
            baseVal: Json | undefined,
            localVal: Json,
            externalVal: Json,
        ): void => {
            const conflict: Conflict = {
                path: arrPath,
                base: baseVal ?? null,
                local: localVal,
                external: externalVal,
            };
            this.store.setConflict(arrPath, conflict, "load");
            this._emitProbe({
                type: "conflict:detect",
                dataPath: arrPath,
                conflictCount: this.store.getConflictCount(),
            });
        };

        const matchRowInArray = (
            serverArr: readonly unknown[],
            localRow: Json | undefined,
            coveredKeys: readonly string[],
            localArr?: readonly unknown[],
        ): number => {
            const localObj =
                typeof localRow === "object" &&
                localRow !== null &&
                !Array.isArray(localRow)
                    ? (localRow as Record<string, Json>)
                    : null;
            if (localObj === null) return -1;
            const localId = localObj.id;
            if (typeof localId === "string" || typeof localId === "number") {
                if (localArr) {
                    let localIdMatches = 0;
                    for (const row of localArr) {
                        if (
                            row &&
                            typeof row === "object" &&
                            !Array.isArray(row) &&
                            (row as Record<string, Json>).id === localId
                        ) {
                            localIdMatches++;
                        }
                    }
                    if (localIdMatches !== 1) return -1;
                }
                const idMatches: number[] = [];
                for (let i = 0; i < serverArr.length; i++) {
                    const row = serverArr[i];
                    if (
                        row &&
                        typeof row === "object" &&
                        !Array.isArray(row) &&
                        (row as Record<string, Json>).id === localId
                    ) {
                        idMatches.push(i);
                    }
                }
                // When the local row has an explicit `id`, do not fall back to
                // covered-field matching if that `id` is missing or ambiguous;
                // return -1 so the array is retained as a conflict instead.
                return idMatches.length === 1 ? idMatches[0]! : -1;
            }
            if (coveredKeys.length > 0) {
                if (localArr) {
                    let localKeyMatches = 0;
                    for (const row of localArr) {
                        if (
                            !row ||
                            typeof row !== "object" ||
                            Array.isArray(row)
                        ) {
                            continue;
                        }
                        const rec = row as Record<string, Json>;
                        if (
                            coveredKeys.every((k) =>
                                deepEqual(rec[k], localObj[k]),
                            )
                        ) {
                            localKeyMatches++;
                        }
                    }
                    if (localKeyMatches !== 1) return -1;
                }
                const keyMatches: number[] = [];
                for (let i = 0; i < serverArr.length; i++) {
                    const row = serverArr[i];
                    if (!row || typeof row !== "object" || Array.isArray(row)) {
                        continue;
                    }
                    const rec = row as Record<string, Json>;
                    if (
                        coveredKeys.every((k) => deepEqual(rec[k], localObj[k]))
                    ) {
                        keyMatches.push(i);
                    }
                }
                if (keyMatches.length === 1) {
                    return keyMatches[0]!;
                }
            }
            return -1;
        };

        for (const edit of uncoveredLeafEdits) {
            if (edit.hops.length === 0) {
                toReplay.push({ path: edit.path, value: edit.value });
                continue;
            }
            let resolvedPrefix = "";
            let resolvedAll = true;
            for (let h = 0; h < edit.hops.length; h++) {
                const hop = edit.hops[h]!;
                const arrPath = asDataPath(
                    h === 0
                        ? hop.localArrayPath
                        : `${resolvedPrefix}${hop.relSuffix}`,
                );
                if (isConflictedOrUnderConflicted(arrPath)) {
                    resolvedAll = false;
                    break;
                }
                const serverArr = this.store.getValue(arrPath);
                if (!Array.isArray(serverArr) || hop.localRow === undefined) {
                    if (hop.localArray !== undefined) {
                        conflictedArrays.add(arrPath);
                        recordArrayConflict(
                            arrPath,
                            hop.baseArray,
                            hop.localArray,
                            (serverArr as Json) ?? null,
                        );
                        toReplay.push({
                            path: arrPath,
                            value: hop.localArray,
                        });
                    }
                    resolvedAll = false;
                    break;
                }
                const matchedIdx = matchRowInArray(
                    serverArr,
                    hop.localRow,
                    hop.coveredKeys,
                    Array.isArray(hop.localArray) ? hop.localArray : undefined,
                );
                if (matchedIdx !== -1) {
                    resolvedPrefix = `${arrPath}[${String(matchedIdx)}]`;
                } else {
                    if (hop.localArray !== undefined) {
                        conflictedArrays.add(arrPath);
                        recordArrayConflict(
                            arrPath,
                            hop.baseArray,
                            hop.localArray,
                            cloneJson(serverArr as Json),
                        );
                        toReplay.push({
                            path: arrPath,
                            value: hop.localArray,
                        });
                    }
                    resolvedAll = false;
                    break;
                }
            }
            if (resolvedAll) {
                toReplay.push({
                    path: asDataPath(`${resolvedPrefix}${edit.tailSuffix}`),
                    value: edit.value,
                });
            }
        }

        if (toReplay.length > 0) {
            this.store.transact("user", () => {
                for (const { path, value } of toReplay) {
                    this.store.setValue(path, value, "user");
                }
            });
            this._evaluateAllExpressionDefaultsAndComputeds();
            this._evaluateAllConditions();
            this._dynamicGroups.checkDiscriminators();
        }
    }

    // ─── Submission, Cancellation & Reconciliation (09 §4) ────────────

    cancelSubmit(): void {
        if (this._submitAbort) {
            this._submitAbortReason = "cancelled";
            this._submitAbort.abort();
        }
    }

    async submit(opts?: SubmitOptions): Promise<SubmitResult<Payload>> {
        if (this._serverMode) {
            throw new EngineDiagnosticError(
                "E_SERVER_UNSUPPORTED",
                "submit() is not supported when server: true.",
            );
        }
        if (this._disposed) {
            return { status: "aborted", reason: "disposed" };
        }
        if (this._submitting) {
            return { status: "skipped", reason: "already-submitting" };
        }

        const subCfg: SubmissionConfig | undefined =
            this.schema.schema.submission;
        const mode = opts?.mode ?? subCfg?.mode ?? "full";
        const confirmed = opts?.confirmed ?? [];

        const abortCtrl = this._createAbortController();
        this._submitAbort = abortCtrl;
        this._submitAbortReason = null;
        // oxlint-disable-next-line typescript/no-redundant-type-constituents
        let timeoutHandle: EngineTimerHandle | null = null;
        const priorPhase = this._phase;
        let readySettled = priorPhase !== "loading";
        let readyFailed = false;

        const onExternalAbort = (): void => {
            if (this._submitAbortReason === null) {
                this._submitAbortReason = "cancelled";
            }
            abortCtrl.abort();
        };
        if (opts?.signal) {
            if (opts.signal.aborted) {
                onExternalAbort();
            } else {
                opts.signal.addEventListener?.("abort", onExternalAbort);
            }
        }
        const effectiveTimeoutMs =
            subCfg?.timeoutMs !== undefined &&
            Number.isFinite(subCfg.timeoutMs) &&
            subCfg.timeoutMs > 0
                ? subCfg.timeoutMs
                : 30_000;
        if (!this._serverMode && this._hasTimer) {
            timeoutHandle = this._platform.setTimeout(() => {
                this._submitAbortReason = "timeout";
                abortCtrl.abort();
            }, effectiveTimeoutMs);
        }

        const ABORT_SENTINEL = Symbol("submit-abort");
        const raceAbort = <T>(
            promise: Promise<T>,
        ): Promise<T | typeof ABORT_SENTINEL> => {
            if (abortCtrl.signal.aborted) {
                promise.then(
                    () => {},
                    () => {},
                );
                return Promise.resolve(ABORT_SENTINEL);
            }
            return new Promise<T | typeof ABORT_SENTINEL>((resolve, reject) => {
                let settled = false;
                const onAbort = (): void => {
                    if (settled) return;
                    settled = true;
                    resolve(ABORT_SENTINEL);
                };
                abortCtrl.signal.addEventListener?.("abort", onAbort);
                promise.then(
                    (val) => {
                        abortCtrl.signal.removeEventListener?.(
                            "abort",
                            onAbort,
                        );
                        if (settled) return;
                        settled = true;
                        resolve(val);
                    },
                    (err) => {
                        abortCtrl.signal.removeEventListener?.(
                            "abort",
                            onAbort,
                        );
                        if (settled) return;
                        settled = true;
                        reject(err);
                    },
                );
            });
        };

        this._submitting = true;
        this._submitLocked = true;
        this._awaitingPendingFields = true;
        this._pendingFieldWroteDuringSubmit = false;
        this._phase = "submitting";
        this._lastSubmitError = null;
        this._formSnapshot = null;
        this._notifyForm();
        this._emitProbe({
            type: "submit:start",
            ...(subCfg?.targetId ? { sourceId: subCfg.targetId } : {}),
        });

        let finalized = false;
        const finalize = (): void => {
            if (finalized) return;
            finalized = true;
            if (timeoutHandle !== null) {
                this._platform.clearTimeout(timeoutHandle);
                timeoutHandle = null;
            }
            if (opts?.signal) {
                opts.signal.removeEventListener?.("abort", onExternalAbort);
            }
            this._submitAbort = null;
            this._submitAbortReason = null;
            this._submitting = false;
            this._submitLocked = false;
            this._awaitingPendingFields = false;
            this._drainQueuedExternalOps();
            this._formSnapshot = null;
            this._notifyForm();
        };

        const dispatchHookIsolated = (
            hook: (
                p: SubmitHookPayload,
            ) => SubmitHookResult | void | Promise<SubmitHookResult | void>,
            payloadArg: SubmitHookPayload,
        ): void => {
            try {
                const res = hook(payloadArg);
                if (
                    res !== null &&
                    res !== undefined &&
                    typeof (res as PromiseLike<unknown>).then === "function"
                ) {
                    (res as PromiseLike<unknown>).then(undefined, (err) => {
                        this._emitProbe({
                            type: "diagnostic",
                            diagnostic: createDiagnostic(
                                "W_FUNCTION_THREW",
                                "runtime",
                                `Submit terminal hook rejected: ${err instanceof Error ? err.message : String(err)}`,
                            ),
                        });
                    });
                }
            } catch (err) {
                this._emitProbe({
                    type: "diagnostic",
                    diagnostic: createDiagnostic(
                        "W_FUNCTION_THREW",
                        "runtime",
                        `Submit terminal hook threw: ${err instanceof Error ? err.message : String(err)}`,
                    ),
                });
            }
        };

        const failWith = (
            result: SubmitResult<Payload>,
            failureHookPayload?: SubmitHookPayload,
        ): SubmitResult<Payload> => {
            if (result.status === "error") {
                this._lastSubmitError = result.error;
            }
            this._phase = !readySettled
                ? "loading"
                : readyFailed || priorPhase === "error"
                  ? "error"
                  : "ready";
            this._emitProbe({
                type: "submit:fail",
                reason: result.status,
                ...(subCfg?.targetId ? { sourceId: subCfg.targetId } : {}),
            });
            // Finalize and release the submit lock BEFORE firing terminal observers
            // so throwing/hanging hooks cannot corrupt result or leave form locked.
            finalize();
            if (failureHookPayload) {
                for (const hook of this._submitHooks.failure) {
                    dispatchHookIsolated(hook, failureHookPayload);
                }
            }
            if (this._onSubmitFailed) {
                try {
                    this._onSubmitFailed(result as SubmitResult);
                } catch (err) {
                    this._emitProbe({
                        type: "diagnostic",
                        diagnostic: createDiagnostic(
                            "W_FUNCTION_THREW",
                            "runtime",
                            `onSubmitFailed threw: ${err instanceof Error ? err.message : String(err)}`,
                        ),
                    });
                }
            }
            return result;
        };

        try {
            // 0. Wait for initial engine readiness (entity load & initial dynamic schemas).
            try {
                const readyRes = await raceAbort(this.ready);
                if (readyRes === ABORT_SENTINEL || abortCtrl.signal.aborted) {
                    return failWith({
                        status: "aborted",
                        reason: this._submitAbortReason ?? "cancelled",
                    });
                }
                readySettled = true;
            } catch (err) {
                readySettled = true;
                readyFailed = true;
                return failWith({ status: "error", error: err });
            }

            // 1. Wait for pending dynamic-group loads and check schema errors.
            const dgWait = await raceAbort(
                this._dynamicGroups.awaitPending(abortCtrl.signal),
            );
            if (dgWait === ABORT_SENTINEL || abortCtrl.signal.aborted) {
                return failWith({
                    status: "aborted",
                    reason: this._submitAbortReason ?? "cancelled",
                });
            }
            const dgErrors = this._dynamicGroups.getBlockingErrors();
            if (dgErrors.length > 0) {
                const notices: Array<Notice & { readonly path: DataPath }> =
                    dgErrors.map((e) => ({
                        path: e.path,
                        severity: "error",
                        source: "group",
                        rule: "schema",
                        message: e.diagnostic.message,
                        code: e.diagnostic.code,
                    }));
                return failWith({ status: "invalid", notices });
            }

            // 2. Run sync validation, trigger eligible async rules, and run component validators.
            let asyncEpoch = this._asyncValidation.getCacheEpoch();
            this._validateSyncForSubmit();
            const settleComponentValidation =
                async (): Promise<SubmitResult<Payload> | null> => {
                    let compSettled = false;
                    for (let attempt = 0; attempt < 5; attempt++) {
                        const compWait = await raceAbort(
                            this._runAsyncComponentValidators(abortCtrl.signal),
                        );
                        if (
                            compWait === ABORT_SENTINEL ||
                            abortCtrl.signal.aborted
                        ) {
                            return failWith({
                                status: "aborted",
                                reason: this._submitAbortReason ?? "cancelled",
                            });
                        }
                        if (!compWait) {
                            compSettled = true;
                            break;
                        }
                    }
                    if (!compSettled) {
                        return failWith({
                            status: "aborted",
                            reason: "cancelled",
                        });
                    }
                    return null;
                };
            const initialCompResult = await settleComponentValidation();
            if (initialCompResult !== null) {
                return initialCompResult;
            }

            // 3. Await pending option validity and handle async validation per `awaitAsync`.
            const optWait = await raceAbort(
                this._options.awaitPendingValidity(),
            );
            if (optWait === ABORT_SENTINEL || abortCtrl.signal.aborted) {
                return failWith({
                    status: "aborted",
                    reason: this._submitAbortReason ?? "cancelled",
                });
            }
            const settleAsyncValidation =
                async (): Promise<SubmitResult<Payload> | null> => {
                    if (subCfg?.awaitAsync === false) {
                        if (this._asyncValidation.hasPending()) {
                            return failWith({
                                status: "skipped",
                                reason: "validating",
                            });
                        }
                        return null;
                    }
                    // If `setContext()` / `clearCache()` invalidated in-flight async
                    // rules while we were awaiting them, re-run submit validation so
                    // submission never proceeds without a completed validation pass.
                    let asyncValidationSettled = false;
                    for (let attempt = 0; attempt < 5; attempt++) {
                        const asyncWait = await raceAbort(
                            this._asyncValidation.awaitPending(
                                abortCtrl.signal,
                            ),
                        );
                        if (
                            asyncWait === ABORT_SENTINEL ||
                            abortCtrl.signal.aborted
                        ) {
                            return failWith({
                                status: "aborted",
                                reason: this._submitAbortReason ?? "cancelled",
                            });
                        }
                        const nextEpoch = this._asyncValidation.getCacheEpoch();
                        if (nextEpoch === asyncEpoch) {
                            asyncValidationSettled = true;
                            break;
                        }
                        asyncEpoch = nextEpoch;
                        if (attempt < 4) {
                            this._validateSyncForSubmit();
                        }
                    }
                    if (!asyncValidationSettled) {
                        return failWith({
                            status: "aborted",
                            reason: "cancelled",
                        });
                    }
                    return null;
                };

            const initialAsyncResult = await settleAsyncValidation();
            if (initialAsyncResult !== null) {
                return initialAsyncResult;
            }

            // 3b. Field-type pending work gate (08 §2.1 — e.g. uploading/failed assets).
            if (this._fieldTypes.size > 0) {
                let pendingScan = this._scanPendingFields();
                let waitedOnPending = false;
                if (pendingScan.busy.length > 0) {
                    if (subCfg?.awaitAsync === false) {
                        this._awaitingPendingFields = false;
                        return failWith({
                            status: "skipped",
                            reason: "pending",
                        });
                    }
                    const waited = await raceAbort(
                        this._awaitPendingFields(abortCtrl.signal),
                    );
                    if (waited === ABORT_SENTINEL || abortCtrl.signal.aborted) {
                        this._awaitingPendingFields = false;
                        return failWith({
                            status: "aborted",
                            reason: this._submitAbortReason ?? "cancelled",
                        });
                    }
                    waitedOnPending = true;
                    pendingScan = this._scanPendingFields();
                }
                this._awaitingPendingFields = false;
                if (pendingScan.failed.length > 0) {
                    const allExisting = this.summary();
                    const failedNotices: Array<
                        Notice & { readonly path: DataPath }
                    > = pendingScan.failed.map((dp) => ({
                        path: dp,
                        severity: "error",
                        source: "sync",
                        rule: "asset",
                        message: "Upload failed.",
                        code: "E_ASSET_FAILED",
                    }));
                    return failWith({
                        status: "invalid",
                        notices: [...allExisting, ...failedNotices],
                    });
                }
                // Pending field completions (e.g. finished asset uploads) write
                // through `setValue()`, including completions that landed during
                // the initial async validation wait before the scan above. Now
                // that pending-field writes are disabled, re-run validation and
                // settle any triggered async rules before step 4.
                if (
                    waitedOnPending ||
                    this._pendingFieldWroteDuringSubmit ||
                    this._asyncValidation.hasPending()
                ) {
                    this._pendingFieldWroteDuringSubmit = false;
                    asyncEpoch = this._asyncValidation.getCacheEpoch();
                    this._validateSyncForSubmit();
                    const postPendingCompResult =
                        await settleComponentValidation();
                    if (postPendingCompResult !== null) {
                        return postPendingCompResult;
                    }
                    const postPendingAsyncResult =
                        await settleAsyncValidation();
                    if (postPendingAsyncResult !== null) {
                        return postPendingAsyncResult;
                    }
                }
            }
            this._awaitingPendingFields = false;
            this._pendingFieldWroteDuringSubmit = false;

            // 4. Re-check notices, unresolved conflicts, and confirmation gates.
            const metrics = this._notices.computeFormMetrics((rk) =>
                this._isRowKeyEligible(rk),
            );
            const allNotices = this.summary();
            if (metrics.counts.error > 0) {
                return failWith({ status: "invalid", notices: allNotices });
            }

            if (
                (subCfg?.conflicts ?? "block") === "block" &&
                this.store.getConflictCount() > 0
            ) {
                const conflictEntries = Object.values(
                    this.store.snapshot().meta.conflict,
                );
                const conflictNotices: Array<
                    Notice & { readonly path: DataPath }
                > = conflictEntries.map((c) => ({
                    path: c.path,
                    severity: "error",
                    source: "external",
                    rule: "conflict",
                    message: "Unresolved external conflict.",
                    code: "E_CONFLICT",
                }));
                return failWith({
                    status: "invalid",
                    notices: [...allNotices, ...conflictNotices],
                });
            }

            const unconfirmedGates: string[] = [];
            for (const [gate, state] of Object.entries(metrics.gates)) {
                if (state.count === 0) continue;
                if (state.policy === "block") {
                    return failWith({ status: "invalid", notices: allNotices });
                }
                if (
                    state.policy === "confirm" &&
                    !state.confirmed &&
                    !confirmed.includes(gate)
                ) {
                    unconfirmedGates.push(gate);
                }
            }
            if (unconfirmedGates.length > 0) {
                return failWith({
                    status: "confirm",
                    gates: unconfirmedGates,
                    notices: allNotices,
                });
            }

            // 5. Serialize payload (applying outbound transformer if configured).
            const {
                payload: rawPayload,
                serializedPaths,
                ackPaths,
                topologyArrays,
            } = this._serializeWithMeta({ mode, confirmed });
            let payload: Json = rawPayload;
            const transformId = subCfg?.transformerId;
            if (transformId) {
                const fn = this._outboundTransformers.get(transformId);
                if (fn) {
                    // Already called synchronously inside _serializeWithMeta; support async return too.
                    const awaited = await raceAbort(Promise.resolve(payload));
                    if (
                        awaited === ABORT_SENTINEL ||
                        abortCtrl.signal.aborted
                    ) {
                        return failWith({
                            status: "aborted",
                            reason: this._submitAbortReason ?? "cancelled",
                        });
                    }
                    payload = awaited;
                }
            }

            if (mode === "patch" && serializedPaths.length === 0) {
                this._phase = this._submitted ? "submitted" : "ready";
                finalize();
                return { status: "skipped", reason: "clean" };
            }

            // Capture submitted values for snapshot acknowledgement and reconciliation.
            const snapshotValues = ackPaths.map((p) => ({
                path: p,
                value: cloneJson(this.store.getValue(p) as Json),
            }));

            // 6. Run plugin `before` submit hooks.
            const hookPayload: SubmitHookPayload = {
                payload,
                mode,
            };
            for (const hook of this._submitHooks.before) {
                const hookRes = await raceAbort(
                    Promise.resolve(hook(hookPayload)),
                );
                if (hookRes === ABORT_SENTINEL || abortCtrl.signal.aborted) {
                    return failWith({
                        status: "aborted",
                        reason: this._submitAbortReason ?? "cancelled",
                    });
                }
                if (
                    hookRes &&
                    typeof hookRes === "object" &&
                    "stop" in hookRes &&
                    hookRes.stop === true
                ) {
                    return failWith(
                        {
                            status: "error",
                            error: hookRes.reason,
                        },
                        hookPayload,
                    );
                }
            }

            // 7. Invoke configured submit target (or complete locally if none configured).
            let response: SubmitTargetResult | undefined;
            let reconciliationId: string | undefined;
            const reconcileTargetId = (
                subCfg as { readonly reconcileTargetId?: string } | undefined
            )?.reconcileTargetId;
            if (subCfg?.targetId) {
                const target = this._submitTargets.get(subCfg.targetId);
                if (!target) {
                    const err = new EngineDiagnosticError(
                        "E_SUBMIT_TARGET",
                        `Unknown submit target '${subCfg.targetId}'.`,
                    );
                    return failWith(
                        { status: "error", error: err },
                        hookPayload,
                    );
                }

                if (reconcileTargetId) {
                    reconciliationId = `rec_${String(++this._reconcileSeq)}`;
                    this._pendingReconciliations.set(reconciliationId, {
                        serializedPaths,
                        ackPaths,
                        snapshotValues,
                        topologyArrays,
                        mode,
                    });
                }

                try {
                    const targetRes = await raceAbort(
                        Promise.resolve(
                            target(
                                { payload, mode, confirmed, serializedPaths },
                                {
                                    signal: abortCtrl.signal,
                                    context: this._context,
                                    locale: this._locale,
                                    formId: this._baseSchema.formId,
                                },
                            ),
                        ),
                    );
                    if (
                        targetRes === ABORT_SENTINEL ||
                        abortCtrl.signal.aborted
                    ) {
                        return failWith({
                            status: "aborted",
                            reason: this._submitAbortReason ?? "cancelled",
                            ...(reconciliationId !== undefined
                                ? { reconciliationId }
                                : {}),
                        });
                    }
                    response = targetRes ?? undefined;
                } catch (err) {
                    if (abortCtrl.signal.aborted) {
                        return failWith({
                            status: "aborted",
                            reason: this._submitAbortReason ?? "cancelled",
                            ...(reconciliationId !== undefined
                                ? { reconciliationId }
                                : {}),
                        });
                    }
                    return failWith(
                        {
                            status: "error",
                            error: err,
                            ...(reconciliationId !== undefined
                                ? { reconciliationId }
                                : {}),
                        },
                        hookPayload,
                    );
                }

                if (reconciliationId !== undefined) {
                    this._pendingReconciliations.delete(reconciliationId);
                }

                // Target returned structured validation errors.
                if (response?.errors && response.errors.length > 0) {
                    this.mapExternalErrors(response.errors);
                    return failWith(
                        {
                            status: "error",
                            error: response.errors,
                            notices: this.summary(),
                        },
                        hookPayload,
                    );
                }
            }

            // 8. Commit post-submit baseline updates.
            if (response?.entity !== undefined) {
                try {
                    const prepared = this._prepareInboundEntity(
                        response.entity,
                        this.schema.schema.load,
                    );
                    const covered = response.acknowledgedPaths ?? ackPaths;
                    this._applyResponseEntity(prepared, covered);
                } catch (err) {
                    // The submit target already accepted the save; emit a diagnostic
                    // and fall back to acknowledging the submitted snapshot rather than
                    // reporting an accepted save as a failed submission.
                    this._emitProbe({
                        type: "diagnostic",
                        diagnostic: createDiagnostic(
                            "W_FUNCTION_THREW",
                            "runtime",
                            `Post-submit response entity reconciliation failed: ${
                                err instanceof Error ? err.message : String(err)
                            }`,
                        ),
                    });
                    if (response.acknowledgedPaths !== undefined) {
                        if (response.acknowledgedPaths.length > 0) {
                            this.store.acknowledge(response.acknowledgedPaths);
                        }
                    } else if (
                        snapshotValues.length > 0 ||
                        topologyArrays.length > 0
                    ) {
                        this.store.acknowledgeSnapshot(
                            snapshotValues,
                            topologyArrays,
                        );
                    }
                }
            } else if (response?.acknowledgedPaths !== undefined) {
                if (response.acknowledgedPaths.length > 0) {
                    this.store.acknowledge(response.acknowledgedPaths);
                }
            } else if (snapshotValues.length > 0 || topologyArrays.length > 0) {
                this.store.acknowledgeSnapshot(snapshotValues, topologyArrays);
            }

            this._submitted = true;
            this._submitCount += 1;
            this._phase = "submitted";
            this._emitProbe({
                type: "submit:complete",
                ...(subCfg?.targetId ? { sourceId: subCfg.targetId } : {}),
            });
            // Finalize and unlock BEFORE dispatching terminal success observers.
            finalize();
            for (const hook of this._submitHooks.success) {
                dispatchHookIsolated(hook, hookPayload);
            }
            return {
                status: "ok",
                payload: payload as Payload,
                ...(response !== undefined ? { response } : {}),
            };
        } catch (err) {
            if (abortCtrl.signal.aborted) {
                return failWith({
                    status: "aborted",
                    reason: this._submitAbortReason ?? "cancelled",
                });
            }
            return failWith({ status: "error", error: err });
        } finally {
            finalize();
        }
    }

    async reconcileSubmit(
        reconciliationId: string,
        opts?: ReconcileSubmitOptions,
    ): Promise<SubmitReconciliation> {
        const subCfg = this.schema.schema.submission as
            | (SubmissionConfig & { readonly reconcileTargetId?: string })
            | undefined;
        const reconcileId = subCfg?.reconcileTargetId;
        if (!reconcileId) {
            throw new EngineDiagnosticError(
                "E_RECONCILE_UNAVAILABLE",
                "reconcileSubmit() requires schema.submission.reconcileTargetId.",
            );
        }
        const pending = this._pendingReconciliations.get(reconciliationId);
        if (!pending) {
            throw new EngineDiagnosticError(
                "E_RECONCILE_UNAVAILABLE",
                `Unknown or already settled reconciliationId '${reconciliationId}'.`,
            );
        }
        const source = this._entitySources.get(reconcileId);
        if (!source) {
            throw new EngineDiagnosticError(
                "E_RECONCILE_UNAVAILABLE",
                `Unknown reconcile source '${reconcileId}'.`,
            );
        }

        this._emitProbe({
            type: "reconcile:start",
            reconciliationId,
            sourceId: reconcileId,
        });
        const ctrl = this._createAbortController();
        const onAbort = (): void => ctrl.abort();
        opts?.signal?.addEventListener?.("abort", onAbort);
        try {
            const raw = (await source(
                { id: reconciliationId },
                {
                    signal: ctrl.signal,
                    context: this._context,
                    locale: this._locale,
                    formId: this._baseSchema.formId,
                },
            )) as unknown as SubmitReconciliation;
            if (raw.status === "confirmed") {
                this._pendingReconciliations.delete(reconciliationId);
                if (raw.entity !== undefined) {
                    const prepared = this._prepareInboundEntity(
                        raw.entity,
                        this.schema.schema.load,
                    );
                    this._applyResponseEntity(prepared, pending.ackPaths);
                } else if (
                    pending.snapshotValues.length > 0 ||
                    pending.topologyArrays.length > 0
                ) {
                    this.store.acknowledgeSnapshot(
                        pending.snapshotValues,
                        pending.topologyArrays,
                    );
                }
                this._submitted = true;
                this._submitCount += 1;
                this._phase = "submitted";
                this._invalidateAll();
                this._notifyAll();
            } else if (raw.status === "rejected") {
                this._pendingReconciliations.delete(reconciliationId);
                if (raw.errors && raw.errors.length > 0) {
                    this.mapExternalErrors(raw.errors);
                }
            }
            this._emitProbe({
                type: "reconcile:complete",
                reconciliationId,
                sourceId: reconcileId,
                reason: raw.status,
            });
            return raw;
        } finally {
            opts?.signal?.removeEventListener?.("abort", onAbort);
        }
    }

    // ─── External Errors & Conflicts (09 §4.5, §5) ────────────────────

    mapExternalErrors(errors: ExternalErrors): void {
        if (this._disposed) return;
        const mapped: Array<{
            readonly path?: DataPath;
            readonly message: string;
            readonly severity?: Severity;
            readonly code?: string;
            readonly subPath?: string;
            readonly _template?: Text;
            readonly _params?: Readonly<Record<string, Json>>;
        }> = [];

        for (const item of errors) {
            const resolvedText = this._resolveTextDetailed(item.message);
            const resolved = mapWirePathToDataPath(item.path, this.schema);
            const templateMeta = {
                ...(resolvedText.template !== undefined
                    ? { _template: resolvedText.template }
                    : {}),
                ...(resolvedText.params !== undefined
                    ? { _params: resolvedText.params }
                    : {}),
            };
            if (!resolved) {
                mapped.push({
                    message: resolvedText.text,
                    ...templateMeta,
                    ...(item.severity !== undefined
                        ? { severity: item.severity }
                        : {}),
                    ...(item.code !== undefined ? { code: item.code } : {}),
                });
            } else {
                mapped.push({
                    path: resolved.dataPath,
                    message: resolvedText.text,
                    ...templateMeta,
                    ...(item.severity !== undefined
                        ? { severity: item.severity }
                        : {}),
                    ...(item.code !== undefined ? { code: item.code } : {}),
                    ...(resolved.subPath !== undefined
                        ? { subPath: resolved.subPath }
                        : {}),
                });
            }
        }

        this.setExternalErrors(mapped);
    }

    applyExternal(
        changes: readonly ExternalChange[],
        opts?: ApplyExternalOptions,
    ): void {
        if (this._disposed || changes.length === 0) return;
        if (this._submitLocked) {
            this._queuedExternalOps.push(() =>
                this.applyExternal(changes, opts),
            );
            return;
        }

        const pathMode = opts?.paths ?? "wire";
        const touched = new Set<DataPath>();
        const effectiveValueChanged = new Set<DataPath>();

        this.store.transact("external", () => {
            for (const ch of changes) {
                let dp: DataPath | null = null;
                if (pathMode === "data") {
                    dp = asDataPath(ch.path);
                } else {
                    const resolved = mapWirePathToDataPath(
                        ch.path,
                        this.schema,
                    );
                    dp = resolved ? resolved.dataPath : asDataPath(ch.path);
                }
                if (!dp) continue;

                const externalVal: Json =
                    ch.op === "remove" ? null : (ch.value ?? null);
                const isDirty = this.store.isDirty(dp);
                const baseVal = this.store.getBaselineValue(dp) as Json;
                const localVal = this.store.getValue(dp) as Json;

                if (!isDirty) {
                    this.store.setValue(dp, externalVal, "external");
                    this.store.revert(dp);
                    this.store.clearConflict(dp, "external");
                    touched.add(dp);
                    if (!deepEqual(externalVal, localVal)) {
                        effectiveValueChanged.add(dp);
                    }
                } else if (deepEqual(externalVal, localVal)) {
                    this.store.setValue(dp, externalVal, "external");
                    this.store.revert(dp);
                    this.store.clearConflict(dp, "external");
                    touched.add(dp);
                } else if (deepEqual(externalVal, baseVal)) {
                    // External value matches existing baseline: no remote change,
                    // so keep the local edit without recording a conflict.
                    this.store.clearConflict(dp, "external");
                    touched.add(dp);
                } else {
                    // Dirty field with divergent external value: update loaded layer
                    // while preserving local edit in current layer, and record conflict.
                    this.store.setValue(dp, externalVal, "external");
                    const conflict: Conflict = {
                        path: dp,
                        base: baseVal,
                        local: localVal,
                        external: externalVal,
                    };
                    this.store.setConflict(dp, conflict, "external");
                    this._emitProbe({
                        type: "conflict:detect",
                        dataPath: dp,
                        conflictCount: this.store.getConflictCount(),
                    });
                    touched.add(dp);
                }
            }
        });

        for (const dp of effectiveValueChanged) {
            const sp = dataPathToSchemaPath(dp);
            // Seed dependency processing with `invalidate = false` so external
            // updates re-evaluate dependent conditions, options, validation, and
            // dynamic discriminators without triggering user-edit invalidation effects.
            this._addSeed(dp, sp, "value", false);
            this._pendingChangedPaths.add(dp);
            if (this._shouldValidateOnChange(dp)) {
                this._pendingValidatePaths.add(dp);
            } else {
                const node = this.graph.getNode(sp);
                if (node) {
                    this._asyncValidation.invalidateFieldForValueChange(
                        dp,
                        node,
                    );
                }
            }
        }
        if (effectiveValueChanged.size > 0) {
            this._flushIfNotBatched();
        }

        for (const dp of touched) {
            this._invalidateNode(dp);
        }
        this._formSnapshot = null;
        for (const dp of touched) {
            this._notifyNode(dp);
        }
        this._notifyForm();
    }

    resolveConflict(
        path: DataPath | string,
        choice: "local" | "external",
    ): void {
        if (this._disposed) return;
        this._assertNotSubmitLocked();
        const dp = asDataPath(path);
        const conflict = this.store.getConflict(dp);
        if (!conflict) return;

        if (choice === "external") {
            this.store.revert(dp);
            this.store.clearConflict(dp, "host");
            this._afterDataWrite(dp, "host");
        } else {
            this.store.clearConflict(dp, "host");
            this._invalidateNode(dp);
            this._notifyNode(dp);
            this._notifyForm();
        }
        this._emitProbe({
            type: "conflict:resolve",
            dataPath: dp,
            reason: choice,
            conflictCount: this.store.getConflictCount(),
        });
    }

    private _drainQueuedExternalOps(): void {
        if (this._queuedExternalOps.length === 0) return;
        const ops = this._queuedExternalOps.splice(0);
        for (const fn of ops) {
            fn();
        }
    }

    // ─── Dynamic Sub-form Grafting (08 §5) ────────────────────────────

    private _expandSchemaPath(sp: SchemaPath): DataPath[] {
        const idx = sp.indexOf("[*]");
        if (idx === -1) return [asDataPath(sp)];
        const arrSp = sp.slice(0, idx);
        const rest = sp.slice(idx + 3);
        const out: DataPath[] = [];
        const expand = (prefix: string, suffix: string): void => {
            const nextIdx = suffix.indexOf("[*]");
            const arrDp = asDataPath(prefix);
            const len = this.store.getRows(arrDp).length;
            for (let i = 0; i < len; i++) {
                if (nextIdx === -1) {
                    out.push(asDataPath(`${prefix}[${i}]${suffix}`));
                } else {
                    expand(
                        `${prefix}[${i}]${suffix.slice(0, nextIdx)}`,
                        suffix.slice(nextIdx + 3),
                    );
                }
            }
        };
        expand(arrSp, rest);
        return out;
    }

    private _graftSubSchema(
        groupSchemaPath: SchemaPath,
        subNodes: ReadonlyMap<SchemaPath, CompiledNode>,
        subEdges: readonly CompiledSchema["edges"][number][],
        childSchemaPaths: readonly SchemaPath[],
        defaultChildSchemaPaths?: readonly SchemaPath[],
        groupDataPath?: DataPath,
        groupRowKeyPath?: RowKeyPath,
        deferNotify = false,
    ): void {
        const seedDp = groupDataPath ?? asDataPath(groupSchemaPath);
        const attachKey = groupRowKeyPath ?? this._toRowKeyPath(seedDp);
        const lastBracketClose = attachKey.lastIndexOf("]");
        const rowScopePrefix =
            lastBracketClose !== -1
                ? attachKey.slice(0, lastBracketClose + 1)
                : null;
        if (subNodes.size === 0) {
            this._attachedSubSchemas.delete(attachKey);
        } else {
            this._attachedSubSchemas.set(attachKey, {
                groupSchemaPath,
                rowScopePrefix,
                nodes: subNodes,
                edges: subEdges,
                childSchemaPaths,
            });
        }

        // Rebuild composite CompiledSchema + RuntimeGraph from immutable base + attached sub-schemas.
        const mergedNodes = new Map<SchemaPath, CompiledNode>(
            this._baseSchema.nodes,
        );
        const mergedDataPaths = new Set<SchemaPath>(this._baseSchema.dataPaths);
        const mergedEdges = [...this._baseSchema.edges];

        // Accumulate children per groupSchemaPath so heterogeneous array rows
        // sharing a wildcard dynamic-group schemaPath merge without overwriting.
        const mergedGroupChildren = new Map<SchemaPath, Set<SchemaPath>>();
        for (const attached of this._attachedSubSchemas.values()) {
            let childSet = mergedGroupChildren.get(attached.groupSchemaPath);
            if (!childSet) {
                childSet = new Set<SchemaPath>();
                mergedGroupChildren.set(attached.groupSchemaPath, childSet);
            }
            for (const csp of attached.childSchemaPaths) {
                childSet.add(csp);
            }
            for (const [sp, n] of attached.nodes) {
                mergedNodes.set(sp, n);
                if (n.isDataNode) {
                    mergedDataPaths.add(sp);
                }
            }
            for (const e of attached.edges) {
                mergedEdges.push(e);
            }
        }
        for (const [gSp, childSet] of mergedGroupChildren) {
            const gNode = mergedNodes.get(gSp);
            if (gNode) {
                mergedNodes.set(gSp, {
                    ...gNode,
                    children: Array.from(childSet),
                });
            }
        }

        // Rebuild composite topological order so dynamic-schema facets participate.
        const topoVerts = new Set<string>(this._baseSchema.topoOrder);
        const topoAdj = new Map<string, Set<string>>();
        const topoDeg = new Map<string, number>();
        for (const e of mergedEdges) {
            const fromK = `${e.from}::${e.fromFacet}`;
            const toK = `${e.to}::${e.toFacet}`;
            topoVerts.add(fromK);
            topoVerts.add(toK);
        }
        for (const v of topoVerts) {
            topoAdj.set(v, new Set());
            topoDeg.set(v, 0);
        }
        for (const e of mergedEdges) {
            const fromK = `${e.from}::${e.fromFacet}`;
            const toK = `${e.to}::${e.toFacet}`;
            if (fromK === toK) continue;
            const outs = topoAdj.get(fromK)!;
            if (!outs.has(toK)) {
                outs.add(toK);
                topoDeg.set(toK, (topoDeg.get(toK) ?? 0) + 1);
            }
        }
        const topoQ: string[] = [];
        for (const [v, d] of topoDeg) {
            if (d === 0) topoQ.push(v);
        }
        const mergedTopo: string[] = [];
        for (let i = 0; i < topoQ.length; i++) {
            const v = topoQ[i]!;
            mergedTopo.push(v);
            for (const nxt of topoAdj.get(v) ?? []) {
                const nd = (topoDeg.get(nxt) ?? 0) - 1;
                topoDeg.set(nxt, nd);
                if (nd === 0) topoQ.push(nxt);
            }
        }
        if (mergedTopo.length < topoVerts.size) {
            const seen = new Set(mergedTopo);
            for (const v of topoVerts) {
                if (!seen.has(v)) mergedTopo.push(v);
            }
        }

        this.schema = {
            ...this._baseSchema,
            nodes: mergedNodes,
            dataPaths: mergedDataPaths,
            edges: mergedEdges,
            topoOrder: mergedTopo as CompiledSchema["topoOrder"],
        };
        this.graph = new RuntimeGraph(this.schema);

        // Re-index content nodes so dynamically grafted content nodes are
        // reachable via engine.content(...) and removed/replaced ones are pruned.
        const prevContentById = new Map(this._contentById);
        this._contentById.clear();
        // Index static base-schema content nodes first so grafted content with
        // a colliding bare authored ID can never hijack static ID lookups.
        for (const [sp, compiledNode] of this._baseSchema.nodes) {
            if (compiledNode.kind === "content") {
                const cNode = compiledNode as CompiledNode<Content>;
                this._contentById.set(cNode.node.id, cNode);
                this._contentById.set(sp, cNode);
            }
        }
        for (const [sp, compiledNode] of this.schema.nodes) {
            if (
                compiledNode.kind === "content" &&
                !this._baseSchema.nodes.has(sp)
            ) {
                const cNode = compiledNode as CompiledNode<Content>;
                this._contentById.set(sp, cNode);
                if (!this._contentById.has(cNode.node.id)) {
                    this._contentById.set(cNode.node.id, cNode);
                }
            }
        }
        for (const [cacheKey] of Array.from(
            this._contentControllers.entries(),
        )) {
            const isDirectKey =
                this._contentById.has(cacheKey) ||
                prevContentById.has(cacheKey);
            const sepIdx = isDirectKey ? -1 : cacheKey.indexOf("::");
            const lookupKey =
                sepIdx === -1 ? cacheKey : cacheKey.slice(sepIdx + 2);
            const nextNode = this._contentById.get(lookupKey);
            if (!nextNode || nextNode !== prevContentById.get(lookupKey)) {
                this._contentControllers.delete(cacheKey);
                this._contentSnapshots.delete(cacheKey);
            }
        }

        // Seed defaults BEFORE condition evaluation and subscriber notifications
        // so sibling conditions and observers see the initialized defaults.
        if (defaultChildSchemaPaths && defaultChildSchemaPaths.length > 0) {
            this.store.transact("default", () => {
                this._seedDynamicGroupDefaults(seedDp, defaultChildSchemaPaths);
            });
        }

        this._evaluateAllExpressionDefaultsAndComputeds();
        this._flags.clear();
        this._evaluateAllConditions();
        this._invalidateAll();
        if (!deferNotify) {
            this._notifyAll();
        }
    }

    private _applyDynamicGroupOrphanPolicy(
        groupDp: DataPath,
        policy: "discard" | "stash",
        oldKey: string | null,
        newKey: string | null,
        oldChildDps: readonly DataPath[],
    ): void {
        if (oldKey !== null && oldChildDps.length > 0) {
            if (policy === "stash") {
                const saved: Record<string, Json> = {};
                for (const cdp of oldChildDps) {
                    const val = this.store.getValue(cdp);
                    if (val !== undefined) {
                        saved[cdp] = val as Json;
                    }
                }
                const stashKey = `dg:${groupDp}:${oldKey}`;
                this.store.setStash(stashKey, saved, "host");
            }
            for (const cdp of oldChildDps) {
                this.store.deleteFromAllLayers(cdp, "host");
                const rk = this._toRowKeyPath(cdp);
                this._notices.deleteNode(rk);
                this._asyncValidation.abortForField(rk, cdp);
                this._validatedTrigger.delete(rk);
            }
        }

        if (policy === "stash" && newKey !== null) {
            const stashKey = `dg:${groupDp}:${newKey}`;
            const stash = this.store.snapshot().meta.stash;
            if (Object.hasOwn(stash, stashKey)) {
                const restored = stash[stashKey] as Record<string, Json>;
                if (restored && typeof restored === "object") {
                    for (const [cdp, val] of Object.entries(restored)) {
                        this.store.setValue(asDataPath(cdp), val, "host");
                    }
                }
                this.store.deleteStash(stashKey, "host");
            }
        }
    }

    private _seedDynamicGroupDefaults(
        groupDp: DataPath,
        childSchemaPaths: readonly SchemaPath[],
    ): void {
        const groupSp = dataPathToSchemaPath(groupDp);
        for (const sp of childSchemaPaths) {
            const node = this.schema.nodes.get(sp);
            if (!node || !node.isDataNode) continue;
            const dv = (node.node as { readonly defaultValue?: unknown })
                .defaultValue;
            if (dv !== undefined && !isExpressionValue(dv)) {
                const dp =
                    groupSp !== (groupDp as string) && sp.startsWith(groupSp)
                        ? asDataPath(`${groupDp}${sp.slice(groupSp.length)}`)
                        : asDataPath(sp);
                if (this.store.getValue(dp) === undefined) {
                    const firstBracket = dp.indexOf("[");
                    if (firstBracket !== -1) {
                        const arrPath = asDataPath(dp.slice(0, firstBracket));
                        if (
                            this.store.getLayerValue("current", arrPath) !==
                            undefined
                        ) {
                            this.store.setValue(dp, dv as Json, "host");
                        } else if (
                            this.store.getLayerValue("loaded", arrPath) !==
                            undefined
                        ) {
                            this.store.setValue(dp, dv as Json, "load");
                        } else {
                            this.store.setValue(dp, dv as Json, "default");
                        }
                    } else {
                        this.store.setValue(dp, dv as Json, "default");
                    }
                }
            }
        }
    }

    // ─── Localization & Text Formatting (10-localization.md) ──────────

    /** Current normalized BCP 47 locale tag. */
    get locale(): LocaleTag {
        return this._locale;
    }

    /**
     * Switches the active locale atomically (docs/design/10-localization.md §3.3).
     * Loads any missing bundles along the BCP 47 fallback chain from the schema's
     * `localeSourceId` (keeping the previous locale visible while loading), then
     * swaps the active locale in one tick without touching values, meta, validity,
     * confirmations, or history. Latest call wins when concurrent calls race.
     */
    async setLocale(locale: LocaleTag): Promise<void> {
        if (this._disposed) return;
        if (!isValidBcp47Tag(locale)) {
            const hint = locale.includes("_")
                ? ` Use '-' instead of '_' (e.g. '${locale.replace(/_/g, "-")}').`
                : "";
            throw new EngineDiagnosticError(
                "E_INVALID_LOCALE",
                `Invalid BCP 47 locale tag '${locale}'.${hint}`,
                { locale },
            );
        }
        const normalized = normalizeBcp47Tag(locale);
        await this._loadLocaleChain(normalized, false);
    }

    /**
     * Active text formatter following docs/design/10-localization.md §2.1:
     * 1. `opts.i18n.format`
     * 2. Custom `loadSchema` `textFormat` (non-core)
     * 3. Plugin `ctx.text.setFormat(f)` (e.g. `icu`)
     * 4. Core `{name}` formatter (`coreTextFormat`)
     */
    private _getActiveTextFormat(): TextFormat {
        if (this._i18nFormat !== undefined) return this._i18nFormat;
        if (
            this._compiledTextFormatIsCustom &&
            this._compiledTextFormat !== undefined
        ) {
            return this._compiledTextFormat;
        }
        if (this._textFormat !== undefined) return this._textFormat;
        return coreTextFormat;
    }

    /**
     * Interleaved per-locale lookup across the BCP 47 fallback chain (10 §3.1):
     * host `i18n.resolve(text, C)` → loaded `LocaleSource` bundle → inline
     * `schema.locales[C]`. Returns `{ template, matchedLocale }` or `undefined`.
     */
    private _createTextLookup(): TextBundleLookup {
        return (key, defaultText, params) => {
            if (!key) return undefined;
            const chain = getLocaleFallbackChain(
                this._locale,
                this._fallbackLocales,
            );
            const req = {
                key,
                default: defaultText,
                params,
            };
            for (const candidate of chain) {
                if (this._i18nResolve) {
                    const hit = this._i18nResolve(req, candidate);
                    if (hit !== undefined) {
                        return { template: hit, locale: candidate };
                    }
                }
                const loadedMap =
                    this._loadedLocaleBundles.get(candidate)?.translations;
                if (
                    loadedMap !== undefined &&
                    Object.prototype.hasOwnProperty.call(loadedMap, key)
                ) {
                    const loaded = loadedMap[key];
                    if (loaded !== undefined) {
                        return { template: loaded, locale: candidate };
                    }
                }
                const inlineMap =
                    this._inlineLocales.get(candidate)?.translations;
                if (
                    inlineMap !== undefined &&
                    Object.prototype.hasOwnProperty.call(inlineMap, key)
                ) {
                    const inline = inlineMap[key];
                    if (inline !== undefined) {
                        return { template: inline, locale: candidate };
                    }
                }
            }
            return undefined;
        };
    }

    private _resolveTextDetailed(
        text: Text | undefined,
        scope?: EvalScope,
    ): ReturnType<typeof resolveTextDetailed> {
        return resolveTextDetailed(text, {
            ...(scope ? { scope } : {}),
            ...(this._textResolver ? { resolver: this._textResolver } : {}),
            lookup: this._createTextLookup(),
            format: this._getActiveTextFormat(),
            locale: this._locale,
            evalExpr: (e, s) => this._evalExpr(e, s),
        });
    }

    private _resolveText(text: Text | undefined, scope?: EvalScope): string {
        return this._resolveTextDetailed(text, scope).text;
    }

    private _installRuntimeLocaleBundle(
        tag: LocaleTag,
        rawBundle: LocaleBundle,
    ): void {
        const fmt = this._getActiveTextFormat();
        const validTranslations: Record<string, string> = Object.create(
            null,
        ) as Record<string, string>;
        const translations = rawBundle.translations ?? {};

        for (const [key, msg] of Object.entries(translations)) {
            if (typeof msg !== "string") continue;
            try {
                validateTextMessage(fmt, msg);
                validTranslations[key] = msg;
            } catch (err) {
                const code =
                    err instanceof EngineDiagnosticError
                        ? err.diagnostic.code
                        : "E_INVALID_MESSAGE";
                const message =
                    err instanceof Error
                        ? err.message
                        : `Invalid message template for key '${key}' in locale '${tag}'.`;
                const diag = createDiagnostic(code, "runtime", message, {
                    detail: { locale: tag, key },
                });
                this._diagnosticsMut.push(diag);
                this._emitProbe({
                    type: "diagnostic",
                    locale: tag,
                    diagnostic: diag,
                });
                // Key is omitted so resolution falls through to inline / fallback / default.
            }
        }

        // Dev-mode warnings for missing / unused keys (10 §3.4; never errors).
        if (this._referencedTextKeys.size > 0) {
            const inlineTranslations =
                this._inlineLocales.get(tag)?.translations;
            for (const refKey of this._referencedTextKeys) {
                const hasLoaded = Object.prototype.hasOwnProperty.call(
                    validTranslations,
                    refKey,
                );
                const hasInline =
                    inlineTranslations !== undefined &&
                    Object.prototype.hasOwnProperty.call(
                        inlineTranslations,
                        refKey,
                    );
                if (!hasLoaded && !hasInline) {
                    const diag = createDiagnostic(
                        "W_MISSING_TRANSLATION",
                        "runtime",
                        `Locale bundle '${tag}' is missing translation for referenced key '${refKey}'.`,
                        { detail: { locale: tag, key: refKey } },
                    );
                    this._diagnosticsMut.push(diag);
                    this._emitProbe({
                        type: "diagnostic",
                        locale: tag,
                        diagnostic: diag,
                    });
                }
            }
            for (const key of Object.keys(validTranslations)) {
                if (!this._referencedTextKeys.has(key)) {
                    const diag = createDiagnostic(
                        "W_UNUSED_TRANSLATION",
                        "runtime",
                        `Locale bundle '${tag}' defines unused translation key '${key}'.`,
                        { detail: { locale: tag, key } },
                    );
                    this._diagnosticsMut.push(diag);
                    this._emitProbe({
                        type: "diagnostic",
                        locale: tag,
                        diagnostic: diag,
                    });
                }
            }
        }

        this._loadedLocaleBundles.set(tag, {
            translations: validTranslations,
        });
    }

    private async _loadLocaleChain(
        targetLocale: LocaleTag,
        isInitial: boolean,
    ): Promise<void> {
        const gen = ++this._localeGen;
        if (this._localeAbort) {
            this._localeAbort.abort();
            this._localeAbort = null;
        }
        if (this._localeCancelWaiter) {
            const wake = this._localeCancelWaiter;
            this._localeCancelWaiter = null;
            wake();
        }

        const sourceId = this.schema.schema.localeSourceId;
        const source = sourceId ? this._localeSources.get(sourceId) : undefined;
        const chain = getLocaleFallbackChain(
            targetLocale,
            this._fallbackLocales,
        );
        const missing =
            source !== undefined
                ? chain.filter((tag) => !this._loadedLocaleBundles.has(tag))
                : [];

        let hadError = false;
        if (source !== undefined && missing.length > 0) {
            const abort = this._createAbortController();
            this._localeAbort = abort;
            this._localeStatus = "loading";

            let resolveCancel!: () => void;
            const cancelPromise = new Promise<null>((resolve) => {
                resolveCancel = () => resolve(null);
            });
            this._localeCancelWaiter = resolveCancel;

            if (!isInitial) {
                this._formSnapshot = null;
                this._notifyForm();
            }

            if (
                this._disposed ||
                gen !== this._localeGen ||
                abort.signal.aborted
            ) {
                if (this._localeCancelWaiter === resolveCancel) {
                    this._localeCancelWaiter = null;
                }
                return;
            }

            const fetchPromise = Promise.all(
                missing.map(async (tag) => {
                    try {
                        const bundle = await source(
                            { locale: tag },
                            {
                                signal: abort.signal,
                                formId: this._baseSchema.formId,
                                locale: tag,
                                context: this._context,
                            },
                        );
                        return { tag, bundle, error: undefined };
                    } catch (error) {
                        return { tag, bundle: undefined, error };
                    }
                }),
            );

            const results = await Promise.race([fetchPromise, cancelPromise]);
            if (this._localeCancelWaiter === resolveCancel) {
                this._localeCancelWaiter = null;
            }

            if (
                results === null ||
                this._disposed ||
                gen !== this._localeGen ||
                abort.signal.aborted
            ) {
                return;
            }
            this._localeAbort = null;

            for (const res of results) {
                if (res.error !== undefined) {
                    hadError = true;
                    const reason =
                        res.error instanceof Error
                            ? res.error.message
                            : typeof res.error === "string"
                              ? res.error
                              : "Locale source failed";
                    this._emitProbe({
                        type: "locale:error",
                        locale: res.tag,
                        ...(sourceId ? { sourceId } : {}),
                        reason,
                    });
                } else if (res.bundle !== undefined && res.bundle !== null) {
                    this._installRuntimeLocaleBundle(res.tag, res.bundle);
                    this._emitProbe({
                        type: "locale:load",
                        locale: res.tag,
                        ...(sourceId ? { sourceId } : {}),
                    });
                }
            }
        }

        if (this._disposed || gen !== this._localeGen) return;

        const changed = this._locale !== targetLocale;
        this._locale = targetLocale;
        this._localeStatus = hadError ? "error" : "ready";

        if (changed || !isInitial) {
            this._emitProbe({
                type: "locale:change",
                locale: targetLocale,
            });
        }

        // Re-resolve stored notices & option labels in place without touching
        // values, meta, validity, confirmations, or history (10 §3.3).
        const lookup = this._createTextLookup();
        const fmt = this._getActiveTextFormat();
        const activeLocale = this._locale;
        const reResolve = (
            rawText: Text,
            resolvedParams?: Readonly<Record<string, Json>>,
        ): string => {
            if (typeof rawText === "string") {
                return resolveTextDetailed(rawText, {
                    ...(this._textResolver
                        ? { resolver: this._textResolver }
                        : {}),
                    ...(resolvedParams ? { params: resolvedParams } : {}),
                    lookup,
                    format: fmt,
                    locale: activeLocale,
                }).text;
            }
            const merged = resolvedParams
                ? { ...rawText, params: resolvedParams }
                : rawText;
            return resolveTextDetailed(merged, {
                ...(this._textResolver ? { resolver: this._textResolver } : {}),
                lookup,
                format: fmt,
                locale: activeLocale,
            }).text;
        };

        this._notices.reResolveMessages(reResolve);
        if (this._externalFormNotices.length > 0) {
            this._externalFormNotices = reResolveNoticeList(
                this._externalFormNotices,
                reResolve,
            );
        }
        for (const [ownerKey, list] of this._pluginFormNotices) {
            const next = reResolveNoticeList(list, reResolve);
            if (next !== list) {
                this._pluginFormNotices.set(ownerKey, next);
            }
        }
        for (const perContainer of this._groupChildNotices.values()) {
            for (const [childRk, list] of perContainer) {
                const next = reResolveNoticeList(list, reResolve);
                if (next !== list) {
                    perContainer.set(childRk, [...next]);
                }
            }
        }
        this._asyncValidation.reResolveMessages(reResolve);

        // Prepare every option entry and invalidate all snapshots before
        // notifying any subscriber so callbacks observe a consistent locale.
        this._options.prepareLocaleChange();
        this._invalidateAll();
        this._options.notifyLocaleChange();
        this._notifyAll();
    }

    // ─── Export & Resume State (09 §7) ────────────────────────────────

    exportState(opts?: ExportStateOptions): EngineState {
        const snap = this.store.snapshot();
        const subMode = opts?.subSchemas ?? "inline";
        const subSchemas = this._dynamicGroups.exportSubSchemas(subMode);

        const pluginStates: Record<string, Json> = {};
        for (const [name, instance] of this._pluginInstances) {
            if (instance.exportState) {
                const exported = instance.exportState();
                if (exported !== undefined) {
                    pluginStates[name] = exported;
                }
            }
        }

        return {
            formatVersion: 1,
            schemaId: this._baseSchema.formId,
            schemaVersion: this._baseSchema.schemaVersion,
            schemaHash: this._schemaHash,
            revision: snap.revision,
            layers: {
                default: this._applyFieldTypeSnapshots(
                    snap.values.default as Record<string, Json>,
                ),
                loaded: this._applyFieldTypeSnapshots(
                    snap.values.loaded as Record<string, Json>,
                ),
                current: this._applyFieldTypeSnapshots(
                    snap.values.current as Record<string, Json>,
                ),
                ...(Object.keys(snap.meta.acknowledged).length > 0
                    ? {
                          acknowledged: this._applyFieldTypeSnapshots(
                              snap.meta.acknowledged as Record<string, Json>,
                          ),
                      }
                    : {}),
            },
            meta: {
                touched: Array.from(snap.meta.touched),
                overridden: Array.from(snap.meta.overridden),
                stash: snap.meta.stash as Record<string, Json>,
                conflict: snap.meta.conflict as Record<DataPath, Conflict>,
                rows: snap.meta.rows as Record<DataPath, readonly RowKey[]>,
                baselineRows: snap.meta.baselineRows as Record<
                    DataPath,
                    BaselineRowKeys
                >,
                loadedBaselineRows:
                    this.store.getLoadedBaselineRows() as Record<
                        DataPath,
                        BaselineRowKeys
                    >,
                ...(Object.keys(snap.meta.defaultCells).length > 0
                    ? {
                          defaultCells: snap.meta.defaultCells as Record<
                              string,
                              Json
                          >,
                      }
                    : {}),
            },
            ...(Object.keys(subSchemas).length > 0 ? { subSchemas } : {}),
            ...(Object.keys(pluginStates).length > 0
                ? { plugins: pluginStates }
                : {}),
            locale: this._locale,
            ...(this._loadedLocaleBundles.size > 0
                ? {
                      localeBundles: Object.fromEntries(
                          this._loadedLocaleBundles.entries(),
                      ),
                  }
                : {}),
        };
    }

    private _applyResumeState(state: EngineState): void {
        if (
            state.formatVersion !== 1 ||
            state.schemaId !== this._baseSchema.formId ||
            state.schemaVersion !== this._baseSchema.schemaVersion
        ) {
            throw new EngineDiagnosticError(
                "E_RESUME_MISMATCH",
                `Resume state mismatch: expected ${this._baseSchema.formId}@${this._baseSchema.schemaVersion} (v1), got ${state.schemaId}@${state.schemaVersion} (v${String(state.formatVersion)}).`,
            );
        }

        if (state.schemaHash !== this._schemaHash) {
            const diag = createDiagnostic(
                "W_RESUME_SCHEMA_CHANGED",
                "runtime",
                `Resumed state schemaHash (${state.schemaHash}) differs from current schema (${this._schemaHash}).`,
            );
            this._diagnosticsMut.push(diag);
            this._emitProbe({ type: "diagnostic", diagnostic: diag });
        }

        this.store.installResumeState({
            defaultLayer: state.layers.default,
            loadedLayer: state.layers.loaded,
            currentLayer: state.layers.current,
            ...(state.layers.acknowledged
                ? { acknowledged: state.layers.acknowledged }
                : {}),
            touched: state.meta.touched,
            overridden: state.meta.overridden,
            stash: state.meta.stash,
            conflict: state.meta.conflict,
            rows: state.meta.rows,
            baselineRows: state.meta.baselineRows,
            ...(state.meta.loadedBaselineRows
                ? { loadedBaselineRows: state.meta.loadedBaselineRows }
                : {}),
            ...(state.meta.defaultCells
                ? { defaultCells: state.meta.defaultCells }
                : {}),
            revision: state.revision,
        });

        if (state.subSchemas) {
            this._dynamicGroups.resumeSubSchemas(state.subSchemas);
        }

        if (state.plugins) {
            for (const [name, pState] of Object.entries(state.plugins)) {
                const instance = this._pluginInstances.get(name);
                if (!instance) {
                    const diag = createDiagnostic(
                        "W_RESUME_PLUGIN_UNKNOWN",
                        "runtime",
                        `Resume state contains data for unknown plugin '${name}'.`,
                    );
                    this._diagnosticsMut.push(diag);
                    this._emitProbe({ type: "diagnostic", diagnostic: diag });
                    continue;
                }
                instance.resumeState?.(pState);
            }
        }

        this._asyncValidation.markAllUnvalidated();
        this._evaluateAllExpressionDefaultsAndComputeds();
        this._flags.clear();
        this._evaluateAllConditions();
        this._invalidateAll();
    }

    /**
     * Tears down plugins, controller extensions, plugin-owned notices, and
     * all subscriptions. Idempotent.
     */
    dispose(): void {
        if (this._disposed) return;
        this._disposed = true;
        this._wakePendingFieldWaiters();
        if (this._loadAbort) {
            this._loadAbort.abort();
            this._loadAbort = null;
        }
        if (this._localeAbort) {
            this._localeAbort.abort();
            this._localeAbort = null;
        }
        if (this._localeCancelWaiter) {
            const wake = this._localeCancelWaiter;
            this._localeCancelWaiter = null;
            wake();
        }
        if (this._submitAbort) {
            this._submitAbortReason = "disposed";
            this._submitAbort.abort();
            this._submitAbort = null;
        }
        this._options.dispose();
        this._asyncValidation.dispose();
        this._dynamicGroups.dispose();
        const errors: unknown[] = [];
        for (const fn of this._disposeHooks.splice(0)) {
            try {
                fn();
            } catch (err) {
                errors.push(err);
            }
        }
        for (const disposers of this._extensionDisposers.values()) {
            for (const fn of disposers) {
                try {
                    fn();
                } catch (err) {
                    errors.push(err);
                }
            }
        }
        this._extensionDisposers.clear();
        this._rowExtensions.clear();
        this._elements.clear();
        if (this._pluginFormNotices.size > 0) {
            this._pluginFormNotices.clear();
            this._syncFormNotices();
            this._formSnapshot = null;
        }
        this._controllerExtensions.length = 0;
        this._registeredPluginSlices.clear();
        this._fieldSubs.clear();
        this._contentSubs.clear();
        this._scopeSubs.clear();
        this._arraySubs.clear();
        this._formSubs.clear();
        this._fieldControllers.clear();
        this._contentControllers.clear();
        this._scopeControllers.clear();
        this._arrayControllers.clear();
        if (errors.length === 1) {
            throw errors[0];
        }
        if (errors.length > 1) {
            throw new AggregateError(
                errors,
                "Multiple errors occurred during FormEngine.dispose().",
            );
        }
    }

    /**
     * Explicit Resource Management (`using engine = createFormEngine(...)`).
     * Attached conditionally on `FormEngine.prototype` when `Symbol.dispose`
     * exists at runtime; delegates to `this.dispose()`.
     */
    declare [DISPOSE_SYMBOL]: () => void;

    get [INTERNAL_ENGINE](): EngineInternals {
        // oxlint-disable-next-line typescript/no-this-alias
        const engine = this;
        return {
            store: this.store,
            get schema(): CompiledSchema {
                return engine.schema;
            },
            formId: this._baseSchema.formId,
            version: this._baseSchema.schemaVersion,
            schemaHash: this._schemaHash,
            fieldTypes: this._fieldTypes,
            now: () => this._platform.now(),
            scheduleMicrotask: (fn) => {
                void Promise.resolve().then(fn);
            },
            isSubmitting: () => this._submitting,
            isDisposed: () => this._disposed,
            getLoadGen: () => this._loadGen,
            bumpLoadGen: () => ++this._loadGen,
            getEffectiveNodeForDataPath: (dp) =>
                this._getEffectiveNodeForDataPath(dp),
            getFlags: (dp, node) => this._getFlags(dp, node),
            getAllConcreteDataPaths: () => this._allConcreteDataPaths(),
            getOptionDeps: () => {
                const deps: Record<DataPath, Json> = {};
                const allPaths = this._allConcreteDataPaths();
                for (const dp of allPaths) {
                    const node = this._getEffectiveNodeForDataPath(dp);
                    if (!node || node.kind !== "field") continue;
                    const optCfg = (node.node as { readonly options?: unknown })
                        .options;
                    if (!optCfg) continue;
                    const depValues: Record<string, Json> = {};
                    let hasDep = false;
                    const dpIndices: string[] = [];
                    const idxRe = /\[(\d+)\]/g;
                    let match: RegExpExecArray | null = idxRe.exec(dp);
                    while (match !== null) {
                        dpIndices.push(match[1]!);
                        match = idxRe.exec(dp);
                    }
                    for (const edge of this.schema.edges) {
                        if (
                            edge.to !== node.schemaPath ||
                            edge.toFacet !== "options"
                        ) {
                            continue;
                        }
                        let resolved = edge.from as string;
                        let cursor = 0;
                        let unresolved = false;
                        resolved = resolved.replace(/\[\*\]/g, () => {
                            const concreteIdx = dpIndices[cursor++];
                            if (concreteIdx === undefined) {
                                unresolved = true;
                                return "[*]";
                            }
                            return `[${concreteIdx}]`;
                        });
                        if (unresolved) continue;
                        if (resolved === "$context") {
                            depValues[resolved] =
                                this._context as unknown as Json;
                        } else if (resolved.startsWith("$context.")) {
                            let cur: unknown = this._context;
                            for (const seg of resolved
                                .slice("$context.".length)
                                .split(".")) {
                                if (
                                    cur !== null &&
                                    typeof cur === "object" &&
                                    !Array.isArray(cur)
                                ) {
                                    cur = (cur as Record<string, unknown>)[seg];
                                } else {
                                    cur = undefined;
                                    break;
                                }
                            }
                            depValues[resolved] = cur as Json;
                        } else {
                            const depPath = asDataPath(resolved);
                            depValues[resolved] = this.store.getValue(
                                depPath,
                            ) as Json;
                        }
                        hasDep = true;
                    }
                    if (hasDep) {
                        deps[dp] = depValues;
                    }
                }
                return deps;
            },
            stageDynamicGroups: (readStagedValue, stagedRows) =>
                this._dynamicGroups.stageForRestore(
                    (dp, node) => {
                        const raw = node.node as {
                            readonly discriminator?: PathRef;
                        };
                        if (!raw.discriminator) return null;
                        const targetDp = this._resolveChildRef(
                            dp,
                            node,
                            raw.discriminator,
                        );
                        if (targetDp !== null) {
                            const staged = readStagedValue(targetDp);
                            if (staged !== undefined) return staged;
                        }
                        return this._readByPathRef(dp, node, raw.discriminator);
                    },
                    (sp) => {
                        const parts = (sp as string).split("[*]");
                        if (parts.length === 1) return [asDataPath(sp)];
                        let prefixes: string[] = [parts[0]!];
                        for (let i = 1; i < parts.length; i++) {
                            const suffix = parts[i]!;
                            const next: string[] = [];
                            for (const prefix of prefixes) {
                                const arrDp = asDataPath(prefix);
                                const stagedArr = readStagedValue(arrDp);
                                const len = Array.isArray(stagedArr)
                                    ? stagedArr.length
                                    : this.store.getRows(arrDp).length;
                                for (let idx = 0; idx < len; idx++) {
                                    next.push(`${prefix}[${idx}]${suffix}`);
                                }
                            }
                            prefixes = next;
                            if (prefixes.length === 0) break;
                        }
                        return prefixes.map((p) => asDataPath(p));
                    },
                    stagedRows
                        ? (dp) => {
                              if (!dp.includes("[")) {
                                  return this._toRowKeyPath(dp);
                              }
                              const segRe = /\[(\d+)\]/g;
                              let out = "";
                              let last = 0;
                              let match = segRe.exec(dp);
                              while (match !== null) {
                                  const arrPrefix = dp.slice(
                                      0,
                                      match.index,
                                  ) as DataPath;
                                  const idx = Number(match[1]);
                                  const rows =
                                      stagedRows[arrPrefix] ??
                                      this.store.getRows(arrPrefix);
                                  const rk = rows[idx];
                                  out += dp.slice(last, match.index);
                                  out += `[${rk ?? match[1]}]`;
                                  last = match.index + match[0].length;
                                  match = segRe.exec(dp);
                              }
                              out += dp.slice(last);
                              return out as RowKeyPath;
                          }
                        : undefined,
                ),
            reconcileAfterRestore: (savedOptionDeps) => {
                this._evaluateAllExpressionDefaultsAndComputeds();
                this._flags.clear();
                this._evaluateAllConditions();
                this._dynamicGroups.checkDiscriminators();
                this._fieldSnapshots.clear();
                this._scopeSnapshots.clear();
                this._arraySnapshots.clear();
                this._formSnapshot = null;
                const currentDeps = this[INTERNAL_ENGINE].getOptionDeps();
                for (const [dpStr, cur] of Object.entries(currentDeps)) {
                    const dp = dpStr as DataPath;
                    const node = this._getEffectiveNodeForDataPath(dp);
                    if (!node || node.kind !== "field") continue;
                    const shouldInvalidate =
                        savedOptionDeps !== undefined &&
                        dpStr in savedOptionDeps &&
                        JSON.stringify(savedOptionDeps[dp]) !==
                            JSON.stringify(cur);
                    this._options.onDependencyChange(dp, node, {
                        invalidate: shouldInvalidate,
                        suppression: null,
                    });
                }
                this._options.notifyAll();
                const concretePaths = this._allConcreteDataPaths();
                this._notices.clearAll();
                for (const dp of concretePaths) {
                    const node = this._getEffectiveNodeForDataPath(dp);
                    if (node) {
                        this._asyncValidation.invalidateFieldForValueChange(
                            dp,
                            node,
                        );
                    }
                    this._runSyncForPath(dp, "validate");
                    this._runSyncComponentValidators(dp);
                }
                this._fieldSnapshots.clear();
                this._scopeSnapshots.clear();
                this._arraySnapshots.clear();
                this._formSnapshot = null;
                this._notifyAll();
            },
            validateStepSubtree: async (stepPrefix, opts) => {
                const isUnderStep =
                    typeof stepPrefix === "function"
                        ? stepPrefix
                        : (dp: DataPath): boolean =>
                              dp === stepPrefix ||
                              dp.startsWith(`${stepPrefix}.`) ||
                              dp.startsWith(`${stepPrefix}[`);
                return this.validateSubtree(isUnderStep, opts);
            },
            getFieldDebugSnapshot: (dp) => {
                const node = this._getEffectiveNodeForDataPath(dp);
                if (!node) return null;
                const flags = this._flags.get(dp) ?? this._getFlags(dp, node);
                const rk = this._toRowKeyPath(dp);
                const notices = this._notices.getSummary(rk).notices;
                const val = this.store.getValue(dp);
                const baseline = this.store.getBaselineValue(dp);
                const dirty = this.store.isDirty(dp);
                const touched = this.store.isTouched(dp);
                const hasConflict = this.store.getConflict(dp) !== null;
                const validating = this._asyncValidation.isValidating(rk);
                const ft = node.fieldType
                    ? this._fieldTypes.get(node.fieldType)
                    : undefined;
                const pending = ft?.pending
                    ? ft.pending(val) === "busy"
                    : false;
                const options = this._options.peekState(rk);
                return {
                    path: dp,
                    schemaPath: node.schemaPath,
                    kind: node.kind,
                    ...(node.fieldType !== undefined
                        ? { fieldType: node.fieldType }
                        : {}),
                    visible: flags.visible,
                    enabled: !flags.disabled,
                    readonly: flags.readOnly,
                    required: flags.required,
                    dirty,
                    touched,
                    validating,
                    pending,
                    hasConflict,
                    value: val,
                    baseline,
                    notices,
                    options,
                };
            },
            getFormDebugSnapshot: () => {
                const metrics = this._notices.computeFormMetrics((rk) =>
                    this._isRowKeyEligible(rk),
                );
                const noticeCounts: Record<string, number> = {
                    error: metrics.counts.error,
                    warning: metrics.counts.warning,
                    info: metrics.counts.info,
                    ...metrics.counts.custom,
                };
                return {
                    formId: this._baseSchema.formId,
                    version: this._baseSchema.schemaVersion,
                    schemaHash: this._schemaHash,
                    revision: this.store.snapshot().revision,
                    dirty: this.store.isDirty(),
                    valid: metrics.counts.error === 0,
                    submitting: this._submitting,
                    disposed: this._disposed,
                    locale: this._locale,
                    noticeCounts,
                    conflictCount: this.store.getConflictCount(),
                    plugins: Object.keys(this.plugins),
                };
            },
            getContextSnapshot: () => ({ ...this._context }),
            emitDiagnostic: (diag) => {
                this._diagnosticsMut.push(diag);
                this._emitProbe({ type: "diagnostic", diagnostic: diag });
            },
            onReconcile: (fn) => {
                this._reconcileListeners.add(fn);
                return () => {
                    this._reconcileListeners.delete(fn);
                };
            },
            onDynamicGroupGraft: (fn) => {
                this._dynamicGroupGraftListeners.add(fn);
                return () => {
                    this._dynamicGroupGraftListeners.delete(fn);
                };
            },
        };
    }

    private _notifyAll(): void {
        for (const subs of this._fieldSubs.values()) {
            for (const fn of Array.from(subs)) fn();
        }
        for (const subs of this._contentSubs.values()) {
            for (const fn of Array.from(subs)) fn();
        }
        for (const subs of this._scopeSubs.values()) {
            for (const fn of Array.from(subs)) fn();
        }
        for (const subs of this._arraySubs.values()) {
            for (const fn of Array.from(subs)) fn();
        }
        this._notifyForm();
    }
}

// Guard prototype attachment so runtimes without `Symbol.dispose` do not
// define a stray `"undefined"` method on `FormEngine.prototype`.
if (typeof Symbol.dispose === "symbol") {
    Object.defineProperty(FormEngine.prototype, Symbol.dispose, {
        value(this: FormEngine): void {
            this.dispose();
        },
        writable: true,
        configurable: true,
    });
}

export function createFormEngine<
    const R extends AnyRegistry,
    C = unknown,
    const O extends PluginOptionsOf<R> | undefined = [
        RequiredPluginNames<R>,
    ] extends [never]
        ? undefined
        : PluginOptionsOf<R>,
>(
    options: CreateFormEngineOptions<R, C, O> & {
        readonly registry: R;
    } & ([RequiredPluginNames<R>] extends [never]
            ? Record<never, never>
            : { readonly plugins: O & PluginOptionsOf<R> }),
): FormEngineWith<R, ValuesOf<C>, O, PayloadOf<C>, PatchPayloadOf<C>>;
export function createFormEngine<C = unknown>(
    options: CreateFormEngineOptions<EngineRegistry, C>,
): FormEngine<
    ValuesOf<C>,
    PathsOf<ValuesOf<C>>,
    PayloadOf<C>,
    PatchPayloadOf<C>
>;
export function createFormEngine(options: CreateFormEngineOptions): FormEngine {
    return new FormEngine(options);
}

export { DEFAULT_LIMITS };
