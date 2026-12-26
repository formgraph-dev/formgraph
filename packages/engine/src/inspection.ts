import type {
    DataPath,
    Diagnostic,
    Facet,
    SchemaPath,
} from "@formgraph/schema";

import type { WriteOrigin } from "./origins.js";

export type SliceName =
    | "values.default"
    | "values.loaded"
    | "values.current"
    | "meta.touched"
    | "meta.dirty"
    | "meta.focused"
    | "meta.overridden"
    | "meta.acknowledged"
    | "meta.computedBaseline"
    | "meta.rows"
    | "meta.baselineRows"
    | "meta.stash"
    | "meta.conflict"
    | "derived"
    | "async"
    | "plugins";

export interface CommitEntry {
    readonly slice: SliceName;
    readonly path: DataPath;
    readonly prev: unknown;
    readonly next: unknown;
    readonly origin: WriteOrigin;
}

export type CoreProbeEventType =
    | "commit"
    | "rollback"
    | "abort"
    | "reset"
    | "load"
    | "tick:start"
    | "tick:end"
    | "facet:eval"
    | "validation:run"
    | "diagnostic"
    | "async:start"
    | "async:complete"
    | "async:cancel"
    | "load:start"
    | "load:complete"
    | "load:error"
    | "submit:start"
    | "submit:complete"
    | "submit:fail"
    | "reconcile:start"
    | "reconcile:complete"
    | "conflict:detect"
    | "conflict:resolve"
    | "dynamic-group:load"
    | "dynamic-group:graft"
    | "dynamic-group:error"
    | "locale:change"
    | "locale:load"
    | "locale:error";

export interface CoreProbeEvent {
    readonly type: CoreProbeEventType;
    readonly revision: number;
    readonly version: number;
    readonly origin: WriteOrigin;
    readonly entryCount: number;
    readonly entries?: readonly CommitEntry[];
    readonly tickId?: number;
    readonly schemaPath?: SchemaPath;
    readonly dataPath?: DataPath;
    readonly facet?: Facet;
    readonly steps?: number;
    readonly staleCount?: number;
    readonly noticeCount?: number;
    readonly diagnostic?: Diagnostic;
    readonly sourceId?: string;
    readonly reason?: string;
    readonly phase?: string;
    readonly reconciliationId?: string;
    readonly conflictCount?: number;
    readonly locale?: string;
}

export type ProbeSink = (event: CoreProbeEvent) => void;

/**
 * Core observation boundary (docs/design/22-debugging-and-devtools.md §3, §6).
 * When no probe is attached, the hot path performs only a single boolean check
 * with zero event object allocation, value copying, or clock reads.
 */
export interface InspectionHost {
    attachProbe(sink: ProbeSink): () => void;
    hasActiveProbes(): boolean;
}

export class CoreInspectionHost implements InspectionHost {
    private readonly _sinks = new Set<ProbeSink>();
    private _active = false;

    get active(): boolean {
        return this._active;
    }

    hasActiveProbes(): boolean {
        return this._active;
    }

    attachProbe(sink: ProbeSink): () => void {
        this._sinks.add(sink);
        this._active = true;
        let attached = true;
        return () => {
            if (!attached) {
                return;
            }
            attached = false;
            this._sinks.delete(sink);
            this._active = this._sinks.size > 0;
        };
    }

    /**
     * Emits a probe event only when at least one sink is attached.
     * Callers MUST guard construction of the payload with `if (host.active)`
     * so the disabled path performs zero allocations.
     */
    emit(event: CoreProbeEvent): void {
        if (!this._active) {
            return;
        }
        for (const sink of Array.from(this._sinks)) {
            if (!this._sinks.has(sink)) {
                continue;
            }
            try {
                sink(event);
            } catch {
                // Faulty probes must never break runtime commits.
            }
        }
    }
}
