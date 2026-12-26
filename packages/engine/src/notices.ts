// Severity registry, notices model, and confirmation gates (docs/design/06 §5, §7).

import type {
    DataPath,
    Json,
    PathRef,
    RowKeyPath,
    Text,
} from "@formgraph/schema";

import { EngineDiagnosticError } from "./origins.js";

export interface AbortSignalLike {
    readonly aborted: boolean;
    addEventListener?(type: "abort", listener: () => void): void;
    removeEventListener?(type: "abort", listener: () => void): void;
}

export type CoreSeverity = "error" | "warning" | "info";
export type Severity = CoreSeverity | `x-${string}`;

export type NoticeSource =
    | "sync"
    | "async"
    | "external"
    | "group"
    | "input"
    | "component"
    | "plugin";

export interface Notice {
    readonly source: NoticeSource;
    readonly rule: string;
    readonly code?: string;
    readonly message: string;
    readonly severity: Severity;
    readonly subPath?: string;
}

export interface NoticeInput {
    readonly message: Text;
    readonly severity?: Severity;
    readonly path?: PathRef;
    readonly subPath?: string;
    readonly code?: string;
}

export type ComponentNotice = Omit<NoticeInput, "path">;

export type ComponentValidate = (ctx: {
    readonly trigger: "submit" | "next" | "validate";
    readonly signal: AbortSignalLike;
}) => ComponentNotice[] | null | Promise<ComponentNotice[] | null>;

export type GatePolicy = "allow" | "confirm" | "block";

export interface GateState {
    readonly policy: GatePolicy;
    readonly count: number;
    readonly confirmed: boolean;
}

export interface GateStop {
    readonly gate: string;
    readonly policy: "confirm" | "block";
    readonly notices: ReadonlyArray<Notice & { readonly path: DataPath }>;
}

export interface SeverityConfig {
    readonly extends: CoreSeverity;
    readonly rank?: number;
    readonly gate?: string;
}

export interface NoticeCounts {
    readonly error: number;
    readonly warning: number;
    readonly info: number;
    readonly custom: Readonly<Record<string, number>>;
}

interface SeverityEntry {
    readonly base: CoreSeverity;
    readonly rank: number;
    readonly gate?: string;
}

const BASE_WEIGHT: Readonly<Record<CoreSeverity, number>> = {
    error: 3,
    warning: 2,
    info: 1,
};

export class SeverityRegistry {
    private readonly _entries = new Map<string, SeverityEntry>([
        ["error", { base: "error", rank: 0 }],
        ["warning", { base: "warning", rank: 0, gate: "warnings" }],
        ["info", { base: "info", rank: 0 }],
    ]);

    register(name: string, config: SeverityConfig): void {
        if (!name.startsWith("x-") || name.length <= 2) {
            throw new EngineDiagnosticError(
                "E_SEVERITY_NAME",
                `Custom severity '${name}' must start with 'x-'.`,
            );
        }
        if (config.gate !== undefined && config.extends !== "warning") {
            throw new EngineDiagnosticError(
                "E_SEVERITY_GATE",
                `Severity '${name}' extends '${config.extends}'; 'gate' is only allowed on warning-based severities.`,
            );
        }
        this._entries.set(name, {
            base: config.extends,
            rank: config.rank ?? 0,
            ...(config.extends === "warning"
                ? { gate: config.gate ?? "warnings" }
                : {}),
        });
    }

    has(severity: string): boolean {
        return this._entries.has(severity);
    }

    names(): Set<string> {
        return new Set(this._entries.keys());
    }

    base(severity: Severity): CoreSeverity {
        return this._entries.get(severity)?.base ?? "error";
    }

    gateOf(severity: Severity): string | undefined {
        return this._entries.get(severity)?.gate;
    }

    /**
     * Positive if `a` is stronger than `b`, negative if weaker, 0 if equal.
     */
    compare(a: Severity, b: Severity): number {
        const ea = this._entries.get(a) ?? { base: "error", rank: 0 };
        const eb = this._entries.get(b) ?? { base: "error", rank: 0 };
        const diff = BASE_WEIGHT[ea.base] - BASE_WEIGHT[eb.base];
        if (diff !== 0) {
            return diff;
        }
        return ea.rank - eb.rank;
    }

    customEntries(): Array<readonly [string, SeverityConfig]> {
        const out: Array<readonly [string, SeverityConfig]> = [];
        for (const [k, v] of this._entries) {
            if (k.startsWith("x-")) {
                out.push([
                    k,
                    {
                        extends: v.base,
                        rank: v.rank,
                        ...(v.gate !== undefined ? { gate: v.gate } : {}),
                    },
                ]);
            }
        }
        return out;
    }

    clone(): SeverityRegistry {
        const copy = new SeverityRegistry();
        for (const [k, v] of this._entries) {
            if (k.startsWith("x-")) {
                copy._entries.set(k, v);
            }
        }
        return copy;
    }
}

export interface NoticeConfirmationMeta {
    readonly template?: Text;
    readonly params?: Readonly<Record<string, Json>>;
}

const noticeConfirmationMeta = new WeakMap<Notice, NoticeConfirmationMeta>();

export function attachNoticeConfirmationMeta(
    notice: Notice,
    meta: NoticeConfirmationMeta,
): void {
    noticeConfirmationMeta.set(notice, meta);
}

function canonicalizeValue(value: unknown): unknown {
    if (value === null || typeof value !== "object") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map(canonicalizeValue);
    }
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = canonicalizeValue((value as Record<string, unknown>)[k]);
    }
    return sorted;
}

function noticeFingerprint(key: RowKeyPath, notice: Notice): string {
    const meta = noticeConfirmationMeta.get(notice);
    return JSON.stringify([
        key,
        notice.source,
        notice.rule,
        notice.code ?? "",
        notice.subPath ?? "",
        notice.severity,
        notice.message,
        meta?.template !== undefined ? canonicalizeValue(meta.template) : null,
        meta?.params !== undefined ? canonicalizeValue(meta.params) : null,
    ]);
}

export interface NodeNoticeBucket {
    sync: readonly Notice[];
    async: readonly Notice[];
    external: readonly Notice[];
    group: readonly Notice[];
    input: readonly Notice[];
    component: Map<string, readonly Notice[]>;
    plugin: Map<string, readonly Notice[]>;
}

function createBucket(): NodeNoticeBucket {
    return {
        sync: [],
        async: [],
        external: [],
        group: [],
        input: [],
        component: new Map(),
        plugin: new Map(),
    };
}

function flattenBucket(
    bucket: NodeNoticeBucket | undefined,
): readonly Notice[] {
    if (!bucket) {
        return [];
    }
    const out: Notice[] = [];
    for (const n of bucket.input) out.push(n);
    for (const n of bucket.sync) out.push(n);
    for (const n of bucket.group) out.push(n);
    for (const n of bucket.async) out.push(n);
    for (const n of bucket.external) out.push(n);
    for (const list of bucket.component.values()) {
        for (const n of list) out.push(n);
    }
    for (const list of bucket.plugin.values()) {
        for (const n of list) out.push(n);
    }
    return out;
}

export interface FieldNoticeSummary {
    readonly notices: readonly Notice[];
    readonly feedback: readonly Notice[];
    readonly errors: readonly Notice[];
    readonly severity: Severity | null;
}

const EMPTY_SUMMARY: FieldNoticeSummary = {
    notices: [],
    feedback: [],
    errors: [],
    severity: null,
};

export function reResolveNoticeList(
    list: readonly Notice[],
    resolve: (
        template: Text,
        params?: Readonly<Record<string, Json>>,
    ) => string,
): readonly Notice[] {
    let changed = false;
    const next = list.map((notice) => {
        const meta = noticeConfirmationMeta.get(notice);
        if (!meta || meta.template === undefined) {
            return notice;
        }
        const message = resolve(meta.template, meta.params);
        if (message === notice.message) {
            return notice;
        }
        changed = true;
        const updated: Notice = { ...notice, message };
        noticeConfirmationMeta.set(updated, meta);
        return updated;
    });
    return changed ? next : list;
}

export class NoticeStore {
    private readonly _buckets = new Map<RowKeyPath, NodeNoticeBucket>();
    private readonly _summaries = new Map<RowKeyPath, FieldNoticeSummary>();
    private readonly _severities: SeverityRegistry;
    private readonly _gatePolicies: Readonly<Record<string, GatePolicy>>;
    private readonly _confirmations = new Map<string, ReadonlySet<string>>();
    private _formNotices: readonly Notice[] = [];

    constructor(
        severities: SeverityRegistry,
        gatePolicies?: Readonly<Record<string, GatePolicy>>,
    ) {
        this._severities = severities;
        this._gatePolicies = {
            warnings: "allow",
            ...(gatePolicies ?? {}),
        };
    }

    private _getOrCreate(key: RowKeyPath): NodeNoticeBucket {
        let bucket = this._buckets.get(key);
        if (!bucket) {
            bucket = createBucket();
            this._buckets.set(key, bucket);
        }
        return bucket;
    }

    private _recomputeSummary(key: RowKeyPath): void {
        const bucket = this._buckets.get(key);
        const all = flattenBucket(bucket);
        if (all.length === 0) {
            this._buckets.delete(key);
            this._summaries.delete(key);
            return;
        }
        let strongest: Severity = all[0]!.severity;
        const errors: Notice[] = [];
        for (const n of all) {
            if (this._severities.compare(n.severity, strongest) > 0) {
                strongest = n.severity;
            }
            if (this._severities.base(n.severity) === "error") {
                errors.push(n);
            }
        }
        const feedback = all.filter(
            (n) => this._severities.compare(n.severity, strongest) === 0,
        );
        this._summaries.set(key, {
            notices: all,
            feedback,
            errors,
            severity: strongest,
        });
    }

    setSource(
        key: RowKeyPath,
        source: "sync" | "async" | "external" | "group" | "input",
        notices: readonly Notice[],
    ): boolean {
        const existing = this._buckets.get(key);
        if (!existing && notices.length === 0) {
            return false;
        }
        const bucket = this._getOrCreate(key);
        bucket[source] = notices;
        this._recomputeSummary(key);
        return true;
    }

    setComponent(
        key: RowKeyPath,
        reporter: string,
        notices: readonly Notice[] | null,
    ): boolean {
        const existing = this._buckets.get(key);
        if (!existing && (!notices || notices.length === 0)) {
            return false;
        }
        const bucket = this._getOrCreate(key);
        if (!notices || notices.length === 0) {
            if (!bucket.component.delete(reporter)) {
                return false;
            }
        } else {
            bucket.component.set(reporter, notices);
        }
        this._recomputeSummary(key);
        return true;
    }

    setPlugin(
        key: RowKeyPath,
        pluginName: string,
        notices: readonly Notice[] | null,
    ): boolean {
        const existing = this._buckets.get(key);
        if (!existing && (!notices || notices.length === 0)) {
            return false;
        }
        const bucket = this._getOrCreate(key);
        if (!notices || notices.length === 0) {
            if (!bucket.plugin.delete(pluginName)) {
                return false;
            }
        } else {
            bucket.plugin.set(pluginName, notices);
        }
        this._recomputeSummary(key);
        return true;
    }

    setFormNotices(notices: readonly Notice[]): void {
        this._formNotices = notices;
    }

    getFormNotices(): readonly Notice[] {
        return this._formNotices;
    }

    getSummary(key: RowKeyPath): FieldNoticeSummary {
        return this._summaries.get(key) ?? EMPTY_SUMMARY;
    }

    deleteNode(key: RowKeyPath): void {
        this._buckets.delete(key);
        this._summaries.delete(key);
    }

    clearExternalMatching(predicate: (key: RowKeyPath) => boolean): boolean {
        let changed = false;
        for (const [key, bucket] of Array.from(this._buckets.entries())) {
            if (bucket.external.length > 0 && predicate(key)) {
                bucket.external = [];
                this._recomputeSummary(key);
                changed = true;
            }
        }
        return changed;
    }

    clearAll(): void {
        this._buckets.clear();
        this._summaries.clear();
        this._formNotices = [];
        this._confirmations.clear();
    }

    clearConfirmations(): void {
        this._confirmations.clear();
    }

    gatePolicy(gate: string): GatePolicy {
        if (Object.prototype.hasOwnProperty.call(this._gatePolicies, gate)) {
            return this._gatePolicies[gate]!;
        }
        return gate === "warnings" ? "allow" : "confirm";
    }

    private _currentGateFingerprints(
        gate: string,
        isEligible: (key: RowKeyPath) => boolean,
    ): Set<string> {
        const set = new Set<string>();
        for (const [key, summary] of this._summaries) {
            if (!isEligible(key)) {
                continue;
            }
            for (const n of summary.notices) {
                if (this._severities.gateOf(n.severity) === gate) {
                    set.add(noticeFingerprint(key, n));
                }
            }
        }
        const formKey = "" as RowKeyPath;
        for (const n of this._formNotices) {
            if (this._severities.gateOf(n.severity) === gate) {
                set.add(noticeFingerprint(formKey, n));
            }
        }
        return set;
    }

    confirm(gate: string, isEligible: (key: RowKeyPath) => boolean): void {
        this._confirmations.set(
            gate,
            this._currentGateFingerprints(gate, isEligible),
        );
    }

    unconfirm(gate: string): void {
        this._confirmations.delete(gate);
    }

    /**
     * Re-resolves stored notice messages in place on locale change without
     * re-running validation or altering validity, confirmations, or metadata
     * (docs/design/10-localization.md §3.4).
     */
    reResolveMessages(
        resolve: (
            template: Text,
            params?: Readonly<Record<string, Json>>,
        ) => string,
    ): boolean {
        const updateList = (list: readonly Notice[]): readonly Notice[] =>
            reResolveNoticeList(list, resolve);

        let anyChanged = false;
        const nextForm = updateList(this._formNotices);
        if (nextForm !== this._formNotices) {
            this._formNotices = nextForm;
            anyChanged = true;
        }

        for (const [key, bucket] of this._buckets) {
            let bucketChanged = false;
            const nextInput = updateList(bucket.input);
            if (nextInput !== bucket.input) {
                bucket.input = nextInput;
                bucketChanged = true;
            }
            const nextSync = updateList(bucket.sync);
            if (nextSync !== bucket.sync) {
                bucket.sync = nextSync;
                bucketChanged = true;
            }
            const nextGroup = updateList(bucket.group);
            if (nextGroup !== bucket.group) {
                bucket.group = nextGroup;
                bucketChanged = true;
            }
            const nextAsync = updateList(bucket.async);
            if (nextAsync !== bucket.async) {
                bucket.async = nextAsync;
                bucketChanged = true;
            }
            const nextExternal = updateList(bucket.external);
            if (nextExternal !== bucket.external) {
                bucket.external = nextExternal;
                bucketChanged = true;
            }
            for (const [rep, list] of bucket.component) {
                const nextList = updateList(list);
                if (nextList !== list) {
                    bucket.component.set(rep, nextList);
                    bucketChanged = true;
                }
            }
            for (const [k, list] of bucket.plugin) {
                const nextList = updateList(list);
                if (nextList !== list) {
                    bucket.plugin.set(k, nextList);
                    bucketChanged = true;
                }
            }
            if (bucketChanged) {
                this._recomputeSummary(key);
                anyChanged = true;
            }
        }
        return anyChanged;
    }

    isGateConfirmed(
        gate: string,
        isEligible: (key: RowKeyPath) => boolean,
    ): boolean {
        const snapshot = this._confirmations.get(gate);
        if (!snapshot) {
            return false;
        }
        const current = this._currentGateFingerprints(gate, isEligible);
        if (current.size === 0) {
            return true;
        }
        for (const fp of current) {
            if (!snapshot.has(fp)) {
                return false;
            }
        }
        return true;
    }

    computeFormMetrics(isEligible: (key: RowKeyPath) => boolean): {
        readonly counts: NoticeCounts;
        readonly severity: Severity | null;
        readonly gates: Readonly<Record<string, GateState>>;
    } {
        let error = 0;
        let warning = 0;
        let info = 0;
        const custom: Record<string, number> = {};
        let strongest: Severity | null = null;
        const gateCounts = new Map<string, number>();

        const record = (n: Notice): void => {
            const base = this._severities.base(n.severity);
            if (base === "error") error++;
            else if (base === "warning") warning++;
            else info++;

            if (n.severity.startsWith("x-")) {
                custom[n.severity] = (custom[n.severity] ?? 0) + 1;
            }
            if (
                strongest === null ||
                this._severities.compare(n.severity, strongest) > 0
            ) {
                strongest = n.severity;
            }
            const gate = this._severities.gateOf(n.severity);
            if (gate !== undefined) {
                gateCounts.set(gate, (gateCounts.get(gate) ?? 0) + 1);
            }
        };

        for (const n of this._formNotices) {
            record(n);
        }
        for (const [key, summary] of this._summaries) {
            if (!isEligible(key)) {
                continue;
            }
            for (const n of summary.notices) {
                record(n);
            }
        }

        const gates: Record<string, GateState> = Object.create(null) as Record<
            string,
            GateState
        >;
        for (const gate of new Set([
            ...Object.keys(this._gatePolicies),
            ...gateCounts.keys(),
        ])) {
            const count = gateCounts.get(gate) ?? 0;
            gates[gate] = {
                policy: this.gatePolicy(gate),
                count,
                confirmed: count > 0 && this.isGateConfirmed(gate, isEligible),
            };
        }

        return {
            counts: { error, warning, info, custom },
            severity: strongest,
            gates,
        };
    }

    entries(): IterableIterator<[RowKeyPath, FieldNoticeSummary]> {
        return this._summaries.entries();
    }
}
