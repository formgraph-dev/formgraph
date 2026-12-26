import {
    createFormEngine,
    deepEqual,
    isRegistry,
    parseDataPath,
    type CreateFormEngineOptions,
    type EngineRegistry,
    type EngineState,
    type EntitySource,
    type ExportStateOptions,
    type FormEngine,
    type LocaleSource,
    type Notice,
    type OptionsProvider,
    type ProviderRegistration,
    type Registry,
    type SchemaSource,
    type SelectedResolver,
    type SelectedResolverRegistration,
    type Severity,
    type SubmitTarget,
    type SubmitTargetInput,
    type SubmitTargetResult,
    type ValidationSource,
    type ValidationSourceRegistration,
} from "@formgraph/engine/core";
import {
    asDataPath,
    validateSchemaInput,
    type CompiledSchema,
    type DataPath,
    type Diagnostic,
    type FormSchema,
    type FormSchemaInput,
    type Json,
    type PathsOf,
    type ValuesOf,
} from "@formgraph/schema";

import { createTestClock, TestClock, type TestClockOptions } from "./clock.js";
import {
    attachClockToFake,
    fakeSubmitTarget,
    isFakeSourceHeldPending,
    isFakeSourceWithPending,
    type FakeSource,
} from "./fakes.js";

// ─── Path Normalization ───────────────────────────────────────────────────────

/**
 * Normalize either dot-bracket (`"items[0].qty"`) or slash-style
 * (`"/items[0]/qty"`, `"/customer/email"`) paths into canonical `DataPath`.
 */
export function normalizeTestPath(path: string): DataPath {
    const trimmed = path.trim();
    if (trimmed === "" || trimmed === "/") {
        return asDataPath("");
    }
    if (!trimmed.startsWith("/")) {
        return asDataPath(trimmed);
    }
    const stripped = trimmed.slice(1);
    const parts = stripped.split("/").filter((s) => s.length > 0);
    let out = "";
    for (const part of parts) {
        if (/^\d+$/.test(part)) {
            out += `[${part}]`;
        } else if (out.length === 0) {
            out = part;
        } else {
            out += `.${part}`;
        }
    }
    return asDataPath(out);
}

// ─── Fixtures (11 §9) ─────────────────────────────────────────────────────────

export type FixtureInput =
    | FormSchema
    | FormSchemaInput
    | CompiledSchema
    | (() => FormSchema | FormSchemaInput | CompiledSchema);

export interface FixtureLoader {
    (name: string): FormSchema | CompiledSchema;
    register(name: string, schema: FixtureInput): void;
    has(name: string): boolean;
    names(): readonly string[];
}

function isCompiled(
    input: FormSchema | FormSchemaInput | CompiledSchema,
): input is CompiledSchema {
    return (
        typeof input === "object" &&
        input !== null &&
        "schema" in input &&
        "nodes" in input &&
        "topoOrder" in input
    );
}

/**
 * Create a fixture loader that validates raw contract fixtures via `validateSchemaInput`.
 */
export function createFixtureLoader(
    initial?: Readonly<Record<string, FixtureInput>>,
): FixtureLoader {
    const map = new Map<string, FixtureInput>(
        initial ? Object.entries(initial) : [],
    );

    const loader = ((name: string): FormSchema | CompiledSchema => {
        const entry = map.get(name);
        if (!entry) {
            const available = Array.from(map.keys()).sort().join(", ");
            throw new Error(
                `Unknown test fixture '${name}'.${available ? ` Available: ${available}` : ""}`,
            );
        }
        const raw = typeof entry === "function" ? entry() : entry;
        if (isCompiled(raw)) {
            return raw;
        }
        const res = validateSchemaInput(raw);
        const errors = res.diagnostics.filter((d: Diagnostic) =>
            d.code.startsWith("E_"),
        );
        if (errors.length > 0 || !res.sanitized) {
            const summary = errors
                .map((d: Diagnostic) => `${d.code}: ${d.message}`)
                .join("; ");
            throw new Error(
                `Fixture '${name}' failed schema validation: ${summary}`,
            );
        }
        return res.sanitized as FormSchema;
    }) as FixtureLoader;

    loader.register = (name: string, schema: FixtureInput): void => {
        map.set(name, schema);
    };
    loader.has = (name: string): boolean => map.has(name);
    loader.names = (): readonly string[] => Array.from(map.keys());

    return loader;
}

// ─── Feedback Matcher ─────────────────────────────────────────────────────────

export interface ExpectedFeedbackItem {
    readonly code?: string;
    readonly rule?: string;
    readonly severity?: Severity;
    readonly message?: string | RegExp;
    readonly source?: Notice["source"];
}

function matchesFeedback(
    actual: Notice,
    expected: ExpectedFeedbackItem,
): boolean {
    if (expected.code !== undefined && actual.code !== expected.code) {
        return false;
    }
    if (expected.rule !== undefined && actual.rule !== expected.rule) {
        return false;
    }
    if (
        expected.severity !== undefined &&
        actual.severity !== expected.severity
    ) {
        return false;
    }
    if (expected.source !== undefined && actual.source !== expected.source) {
        return false;
    }
    if (expected.message !== undefined) {
        if (expected.message instanceof RegExp) {
            const prevLastIndex = expected.message.lastIndex;
            expected.message.lastIndex = 0;
            const matched = expected.message.test(actual.message);
            expected.message.lastIndex = prevLastIndex;
            if (!matched) return false;
        } else if (actual.message !== expected.message) {
            return false;
        }
    }
    return true;
}

// ─── Test Engine Harness (11 §9) ──────────────────────────────────────────────

type MapOrRecord<T> = ReadonlyMap<string, T> | Readonly<Record<string, T>>;

/**
 * Convenience registry shape accepted by `createTestEngine`: accepts either a
 * full `Registry` (from `createRegistry()`), an `EngineRegistry`, or plain
 * record maps for sources/providers/targets (`11 §9`).
 */
export interface TestRegistryRecord extends Omit<
    EngineRegistry,
    | "providers"
    | "selectedResolvers"
    | "sources"
    | "schemaSources"
    | "entitySources"
    | "localeSources"
    | "submitTargets"
> {
    readonly providers?: MapOrRecord<OptionsProvider | ProviderRegistration>;
    readonly selectedResolvers?: MapOrRecord<
        SelectedResolver | SelectedResolverRegistration
    >;
    readonly sources?: MapOrRecord<
        ValidationSource | ValidationSourceRegistration
    >;
    /** Alias for `sources` (async validation sources). */
    readonly validationSources?: MapOrRecord<
        ValidationSource | ValidationSourceRegistration
    >;
    readonly schemaSources?: MapOrRecord<SchemaSource>;
    readonly entitySources?: MapOrRecord<EntitySource>;
    readonly localeSources?: MapOrRecord<LocaleSource>;
    readonly submitTargets?: MapOrRecord<SubmitTarget>;
}

// biome-ignore lint/suspicious/noExplicitAny: generic Registry accepts any entries
type AnyRegistryLike = Registry<any>;

export type TestRegistryInput =
    | AnyRegistryLike
    | EngineRegistry
    | TestRegistryRecord;

export interface CreateTestEngineOptions<
    S extends FormSchema | FormSchemaInput | CompiledSchema =
        | FormSchema
        | FormSchemaInput
        | CompiledSchema,
> extends Omit<CreateFormEngineOptions, "schema" | "platform" | "registry"> {
    readonly schema: S;
    readonly registry?: TestRegistryInput;
    /** Optional pre-configured `TestClock`; a fresh clock is created by default. */
    readonly clock?: TestClock;
    /** Options for the default `TestClock` when `clock` is not provided. */
    readonly clockOptions?: TestClockOptions;
}

export interface SettleOptions {
    /** Maximum settle rounds before throwing. Defaults to `200`. */
    readonly maxRounds?: number;
}

export interface TestEngineHarness<V = Json, Paths extends string = string> {
    readonly engine: FormEngine<V, Paths>;
    readonly clock: TestClock;
    readonly ready: Promise<void>;
    /** Recorded submit calls captured by the default (or registered) fake submit target. */
    readonly submitted: readonly SubmitTargetInput[];
    /** The auto-registered recording `fakeSubmitTarget`, or `null` if the test registered its own. */
    readonly defaultSubmitTarget:
        | (FakeSource<SubmitTargetInput, SubmitTargetResult | void> &
              SubmitTarget)
        | null;
    /**
     * Write leaf field values as a user (`onFocus` -> `onChange` -> `onBlur`).
     * Throws with a hint to `insert()` / `append()` if a path targets a missing array row.
     */
    fill(values: Readonly<Record<string, Json>>): TestEngineHarness<V, Paths>;
    /** Run until no tick, timer, frame, or attached fake call is pending. */
    settle(options?: SettleOptions): Promise<void>;
    /** Assert a field's visible `feedback` list matches the expected items (chainable). */
    expectFeedback(
        path: string,
        expected: readonly ExpectedFeedbackItem[],
    ): TestEngineHarness<V, Paths>;
    /** Assert a field's current value deep-equals `expected` (chainable). */
    expectValue(path: string, expected: Json): TestEngineHarness<V, Paths>;
    /** Capture a deep snapshot of current form values (`engine.getValues()`). */
    snapshot(): V;
    /** Export serializable engine state for draft / SSR round-trip tests. */
    exportState(options?: ExportStateOptions): EngineState;
    /** Dispose the underlying engine and clear the test clock. */
    dispose(): void;
}

function toMap<T>(
    input: MapOrRecord<T> | undefined,
): Map<string, T> | undefined {
    if (input === undefined) return undefined;
    if (input instanceof Map) {
        return new Map(input.entries());
    }
    return new Map(Object.entries(input));
}

function normalizeTestRegistry(
    reg: TestRegistryInput | undefined,
    targetId: string | undefined,
): {
    readonly registry: AnyRegistryLike | EngineRegistry | undefined;
    readonly defaultSubmitTarget:
        | (FakeSource<SubmitTargetInput, SubmitTargetResult | void> &
              SubmitTarget)
        | null;
    readonly recordingSubmitTarget:
        | (FakeSource<SubmitTargetInput, SubmitTargetResult | void> &
              SubmitTarget)
        | null;
} {
    let defaultSubmitTarget:
        | (FakeSource<SubmitTargetInput, SubmitTargetResult | void> &
              SubmitTarget)
        | null = null;
    let recordingSubmitTarget:
        | (FakeSource<SubmitTargetInput, SubmitTargetResult | void> &
              SubmitTarget)
        | null = null;

    if (isRegistry(reg)) {
        let effectiveReg = reg;
        if (targetId !== undefined) {
            const existing = reg.submitTargets.get(targetId);
            if (!existing) {
                defaultSubmitTarget = fakeSubmitTarget();
                effectiveReg = reg.extend();
                effectiveReg.submitTargets.register(
                    targetId,
                    defaultSubmitTarget,
                );
                recordingSubmitTarget = defaultSubmitTarget;
            } else if ("calls" in existing) {
                recordingSubmitTarget = existing as FakeSource<
                    SubmitTargetInput,
                    SubmitTargetResult | void
                > &
                    SubmitTarget;
            }
        }
        return {
            registry: effectiveReg,
            defaultSubmitTarget,
            recordingSubmitTarget,
        };
    }

    const plain = (reg ?? {}) as TestRegistryRecord;
    const providers = toMap(plain.providers);
    const selectedResolvers = toMap(plain.selectedResolvers);
    const sourcesMap = new Map<
        string,
        ValidationSource | ValidationSourceRegistration
    >();
    const rawSources = toMap(plain.sources);
    if (rawSources) {
        for (const [k, v] of rawSources.entries()) sourcesMap.set(k, v);
    }
    const rawValSources = toMap(plain.validationSources);
    if (rawValSources) {
        for (const [k, v] of rawValSources.entries()) sourcesMap.set(k, v);
    }
    const schemaSources = toMap(plain.schemaSources);
    const entitySources = toMap(plain.entitySources);
    const localeSources = toMap(plain.localeSources);
    const submitTargets =
        toMap(plain.submitTargets) ?? new Map<string, SubmitTarget>();

    if (targetId !== undefined) {
        const existing = submitTargets.get(targetId);
        if (!existing) {
            defaultSubmitTarget = fakeSubmitTarget();
            submitTargets.set(targetId, defaultSubmitTarget);
            recordingSubmitTarget = defaultSubmitTarget;
        } else if ("calls" in existing) {
            recordingSubmitTarget = existing as FakeSource<
                SubmitTargetInput,
                SubmitTargetResult | void
            > &
                SubmitTarget;
        }
    }

    const {
        providers: _p,
        selectedResolvers: _sr,
        sources: _s,
        validationSources: _vs,
        schemaSources: _ss,
        entitySources: _es,
        localeSources: _ls,
        submitTargets: _st,
        ...rest
    } = plain;

    const normalized: EngineRegistry = {
        ...rest,
        ...(providers ? { providers } : {}),
        ...(selectedResolvers ? { selectedResolvers } : {}),
        ...(sourcesMap.size > 0 ? { sources: sourcesMap } : {}),
        ...(schemaSources ? { schemaSources } : {}),
        ...(entitySources ? { entitySources } : {}),
        ...(localeSources ? { localeSources } : {}),
        ...(submitTargets.size > 0 ? { submitTargets } : {}),
    };

    const hasAny = reg !== undefined || defaultSubmitTarget !== null;

    return {
        registry: hasAny ? normalized : undefined,
        defaultSubmitTarget,
        recordingSubmitTarget,
    };
}

interface PendingAssetStoreLike {
    hasPending(): boolean;
}

function isPendingAssetStore(
    candidate: unknown,
): candidate is PendingAssetStoreLike {
    return (
        typeof candidate === "object" &&
        candidate !== null &&
        typeof (candidate as { hasPending?: unknown }).hasPending === "function"
    );
}

function collectRegistryFakes(
    reg: AnyRegistryLike | EngineRegistry | undefined,
    clock: TestClock,
): { fakes: unknown[]; assetStores: PendingAssetStoreLike[] } {
    const fakes: unknown[] = [];
    const assetStores: PendingAssetStoreLike[] = [];
    if (!reg) return { fakes, assetStores };

    const inspect = (fn: unknown): void => {
        if (attachClockToFake(fn, clock)) {
            fakes.push(fn);
        }
    };

    const inspectAssetStore = (store: unknown): void => {
        if (isPendingAssetStore(store)) {
            assetStores.push(store);
        }
    };

    if (isRegistry(reg)) {
        for (const [, entry] of reg.providers.entries()) inspect(entry.fn);
        for (const [, entry] of reg.selectedResolvers.entries())
            inspect(typeof entry === "function" ? entry : entry.fn);
        for (const [, fn] of reg.entitySources.entries()) inspect(fn);
        for (const [, fn] of reg.schemaSources.entries()) inspect(fn);
        for (const [, entry] of reg.sources.entries())
            inspect(typeof entry === "function" ? entry : entry.fn);
        for (const [, fn] of reg.localeSources.entries()) inspect(fn);
        for (const [, fn] of reg.submitTargets.entries()) inspect(fn);
        const regAssetStores = (
            reg as unknown as {
                assetStores?: ReadonlyMap<string, unknown>;
            }
        ).assetStores;
        if (regAssetStores) {
            for (const [, store] of regAssetStores.entries()) {
                inspectAssetStore(store);
            }
        }
    } else {
        const plain = reg;
        if (plain.providers) {
            for (const entry of plain.providers.values()) {
                inspect(typeof entry === "function" ? entry : entry.fn);
            }
        }
        if (plain.selectedResolvers) {
            for (const entry of plain.selectedResolvers.values()) {
                inspect(typeof entry === "function" ? entry : entry.fn);
            }
        }
        if (plain.entitySources) {
            for (const fn of plain.entitySources.values()) inspect(fn);
        }
        if (plain.schemaSources) {
            for (const fn of plain.schemaSources.values()) inspect(fn);
        }
        if (plain.sources) {
            for (const entry of plain.sources.values()) {
                inspect(typeof entry === "function" ? entry : entry.fn);
            }
        }
        if (plain.localeSources) {
            for (const fn of plain.localeSources.values()) inspect(fn);
        }
        if (plain.submitTargets) {
            for (const fn of plain.submitTargets.values()) inspect(fn);
        }
        const plainAssetStores = (
            plain as unknown as {
                assetStores?: ReadonlyMap<string, unknown>;
            }
        ).assetStores;
        if (plainAssetStores) {
            for (const store of plainAssetStores.values()) {
                inspectAssetStore(store);
            }
        }
    }

    return { fakes, assetStores };
}

function cloneSnapshotValue<T>(value: T): T {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => cloneSnapshotValue(item)) as unknown as T;
    }
    if (typeof structuredClone === "function") {
        try {
            return structuredClone(value);
        } catch {
            // Fall back to recursive plain-object copy below.
        }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = cloneSnapshotValue(v);
    }
    return out as T;
}

function getSchemaSubmissionTargetId(
    schema: FormSchema | FormSchemaInput | CompiledSchema,
): string | undefined {
    const raw = isCompiled(schema) ? schema.schema : schema;
    const sub = (
        raw as { readonly submission?: { readonly targetId?: string } }
    ).submission;
    return sub?.targetId;
}

/**
 * Create a headless test engine harness (`docs/design/11-rendering-and-adapters.md` §9).
 *
 * Installs a controllable `TestClock`, attaches it to any `fakeSource` in the registry,
 * and auto-registers a recording `fakeSubmitTarget` under the schema's `targetId` unless
 * the test already registered one.
 */
export function createTestEngine<
    S extends FormSchema | FormSchemaInput | CompiledSchema =
        | FormSchema
        | FormSchemaInput
        | CompiledSchema,
>(
    options: CreateTestEngineOptions<S>,
): TestEngineHarness<
    S extends FormSchema ? ValuesOf<S> : Json,
    S extends FormSchema ? PathsOf<S> : string
> {
    const clock = options.clock ?? createTestClock(options.clockOptions);
    const targetId = getSchemaSubmissionTargetId(options.schema);

    const {
        registry: effectiveRegistry,
        defaultSubmitTarget,
        recordingSubmitTarget,
    } = normalizeTestRegistry(options.registry, targetId);

    const { fakes: trackedFakes, assetStores: trackedAssetStores } =
        collectRegistryFakes(effectiveRegistry, clock);

    const {
        clock: _clock,
        clockOptions: _clockOptions,
        registry: _reg,
        ...engineOpts
    } = options;
    const engine = createFormEngine({
        ...engineOpts,
        platform: clock,
        ...(effectiveRegistry !== undefined
            ? { registry: effectiveRegistry as EngineRegistry }
            : {}),
    } as CreateFormEngineOptions<EngineRegistry>);

    const validateLeafPath = (dp: DataPath): void => {
        const segments = parseDataPath(dp);
        let prefix = "";
        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i]!;
            if (typeof seg === "number") {
                const arrPath = asDataPath(prefix);
                const arrState = engine.array(arrPath).get();
                if (seg < 0 || seg >= arrState.length) {
                    throw new Error(
                        `fill() cannot write '${dp}': row ${String(seg)} does not exist in array '${arrPath}' (length ${String(arrState.length)}). Call engine.array('${arrPath}').insert() or .append() first.`,
                    );
                }
                prefix = `${prefix}[${String(seg)}]`;
            } else {
                prefix = prefix.length === 0 ? seg : `${prefix}.${seg}`;
            }
        }

        const fieldState = engine.field(dp).get();
        const compiled = engine.graph.getNode(fieldState.schemaPath);
        if (!compiled) {
            throw new Error(
                `fill() cannot write '${dp}': no node exists at schema path '${fieldState.schemaPath}'.`,
            );
        }
        if (compiled.kind !== "field") {
            throw new Error(
                `fill() writes leaf fields only, but '${dp}' resolves to a '${compiled.kind}' node.`,
            );
        }
    };

    type VOut = S extends FormSchema ? ValuesOf<S> : Json;
    type POut = S extends FormSchema ? PathsOf<S> : string;

    const harness: TestEngineHarness<VOut, POut> = {
        engine: engine as unknown as FormEngine<VOut, POut>,
        clock,
        get ready(): Promise<void> {
            return engine.ready;
        },
        get submitted(): readonly SubmitTargetInput[] {
            if (!recordingSubmitTarget) return [];
            return recordingSubmitTarget.calls.map((c) => c.input);
        },
        defaultSubmitTarget,
        fill(values: Readonly<Record<string, Json>>) {
            for (const [rawPath, value] of Object.entries(values)) {
                const dp = normalizeTestPath(rawPath);
                validateLeafPath(dp);
                const ctrl = engine.field(dp);
                ctrl.handlers.onFocus();
                ctrl.handlers.onChange(value);
                ctrl.handlers.onBlur();
            }
            return harness;
        },
        async settle(settleOpts?: SettleOptions): Promise<void> {
            const maxRounds = settleOpts?.maxRounds ?? 200;
            for (let round = 0; round < maxRounds; round++) {
                await clock.runAll();
                await clock.flushMicrotasks();
                const formState = engine.getFormState();
                const anyFakePending = trackedFakes.some((f) =>
                    isFakeSourceWithPending(f),
                );
                const anyFakeHeld = trackedFakes.some((f) =>
                    isFakeSourceHeldPending(f),
                );
                const anyAssetPending = trackedAssetStores.some((s) =>
                    s.hasPending(),
                );
                if (
                    clock.pendingCount() === 0 &&
                    !formState.validating &&
                    formState.phase !== "loading" &&
                    !anyFakePending &&
                    !anyAssetPending
                ) {
                    return;
                }
                if (clock.pendingCount() === 0 && anyFakeHeld) {
                    throw new Error(
                        "settle() cannot complete: one or more fakeSource calls are held in pending() mode. Resolve or reject them before calling settle().",
                    );
                }
                if (clock.pendingCount() === 0 && anyAssetPending) {
                    throw new Error(
                        "settle() cannot complete: one or more fakeAssetStore uploads are still pending. Resolve, fail, or abort them before calling settle().",
                    );
                }
            }
            throw new Error(
                `settle() did not converge after ${String(maxRounds)} rounds.`,
            );
        },
        expectFeedback(
            path: string,
            expected: readonly ExpectedFeedbackItem[],
        ) {
            const dp = normalizeTestPath(path);
            const actual = engine.field(dp).get().feedback;
            if (actual.length !== expected.length) {
                throw new Error(
                    `expectFeedback('${dp}'): expected ${String(expected.length)} feedback notice(s), got ${String(actual.length)}.\nExpected: ${JSON.stringify(expected)}\nActual:   ${JSON.stringify(actual)}`,
                );
            }
            for (let i = 0; i < expected.length; i++) {
                if (!matchesFeedback(actual[i]!, expected[i]!)) {
                    throw new Error(
                        `expectFeedback('${dp}')[${String(i)}] mismatch.\nExpected: ${JSON.stringify(expected[i])}\nActual:   ${JSON.stringify(actual[i])}`,
                    );
                }
            }
            return harness;
        },
        expectValue(path: string, expected: Json) {
            const dp = normalizeTestPath(path);
            const actual = engine.field(dp).get().value;
            if (!deepEqual(actual, expected)) {
                throw new Error(
                    `expectValue('${dp}'): expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`,
                );
            }
            return harness;
        },
        snapshot() {
            return cloneSnapshotValue(engine.getValues()) as VOut;
        },
        exportState(exportOpts?: ExportStateOptions): EngineState {
            return engine.exportState(exportOpts);
        },
        dispose(): void {
            engine.dispose();
            clock.clear();
        },
    };

    return harness;
}
