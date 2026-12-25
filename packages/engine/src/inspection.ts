import type { DataPath } from "@formgraph/contract";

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
    | "load";

export interface CoreProbeEvent {
    readonly type: CoreProbeEventType;
    readonly revision: number;
    readonly version: number;
    readonly origin: WriteOrigin;
    readonly entryCount: number;
    readonly entries?: readonly CommitEntry[];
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
    readonly #sinks = new Set<ProbeSink>();
    #active = false;

    get active(): boolean {
        return this.#active;
    }

    hasActiveProbes(): boolean {
        return this.#active;
    }

    attachProbe(sink: ProbeSink): () => void {
        this.#sinks.add(sink);
        this.#active = true;
        let attached = true;
        return () => {
            if (!attached) {
                return;
            }
            attached = false;
            this.#sinks.delete(sink);
            this.#active = this.#sinks.size > 0;
        };
    }

    /**
     * Emits a probe event only when at least one sink is attached.
     * Callers MUST guard construction of the payload with `if (host.active)`
     * so the disabled path performs zero allocations.
     */
    emit(event: CoreProbeEvent): void {
        if (!this.#active) {
            return;
        }
        for (const sink of Array.from(this.#sinks)) {
            if (!this.#sinks.has(sink)) {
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
