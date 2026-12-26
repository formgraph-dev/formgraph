import type { Platform } from "@formgraph/engine/core";

export interface TestClockOptions {
    /** Initial virtual timestamp returned by `now()`. Defaults to `0`. */
    readonly startTime?: number;
    /** Virtual frame duration in ms used when `advance()` flushes frames. Defaults to `16`. */
    readonly frameMs?: number;
}

interface ScheduledTimer {
    readonly id: number;
    readonly dueAt: number;
    readonly seq: number;
    readonly fn: () => void;
    cancelled: boolean;
}

/**
 * Deterministic, controllable `Platform` implementation for tests (`11 §6`, `11 §9`).
 *
 * Replaces `now()`, `setTimeout()`, `clearTimeout()`, and `nextFrame()` so no real
 * timers run during engine tests. `advance(ms)` is async and flushes microtasks after
 * each timer it fires.
 */
export class TestClock implements Platform {
    readonly dev = true;

    #now: number;
    readonly #frameMs: number;
    #nextTimerId = 1;
    #nextSeq = 1;
    readonly #timers = new Map<number, ScheduledTimer>();
    #frames: Array<() => void> = [];
    #nextFrameAt: number | null = null;

    constructor(options?: TestClockOptions) {
        this.#now = options?.startTime ?? 0;
        this.#frameMs =
            options?.frameMs !== undefined && options.frameMs > 0
                ? options.frameMs
                : 16;
    }

    now(): number {
        return this.#now;
    }

    setTimeout(fn: () => void, ms: number): unknown {
        const delay = Number.isFinite(ms) && ms > 0 ? ms : 0;
        const id = this.#nextTimerId++;
        const entry: ScheduledTimer = {
            id,
            dueAt: this.#now + delay,
            seq: this.#nextSeq++,
            fn,
            cancelled: false,
        };
        this.#timers.set(id, entry);
        return id;
    }

    clearTimeout(id: unknown): void {
        if (typeof id !== "number") return;
        const entry = this.#timers.get(id);
        if (entry) {
            entry.cancelled = true;
            this.#timers.delete(id);
        }
    }

    nextFrame(fn: () => void): void {
        if (this.#frames.length === 0) {
            this.#nextFrameAt = this.#now + this.#frameMs;
        }
        this.#frames.push(fn);
    }

    /** Number of pending timers and queued frame callbacks. */
    pendingCount(): number {
        return this.#timers.size + this.#frames.length;
    }

    /** Number of pending `setTimeout` callbacks. */
    pendingTimers(): number {
        return this.#timers.size;
    }

    /** Number of queued `nextFrame` callbacks. */
    pendingFrames(): number {
        return this.#frames.length;
    }

    /** Flush pending microtasks (multiple rounds so chained promises settle). */
    async flushMicrotasks(rounds = 8): Promise<void> {
        for (let i = 0; i < rounds; i++) {
            await Promise.resolve();
        }
    }

    /** Run all currently queued `nextFrame` callbacks and flush microtasks. */
    async flushNextFrame(): Promise<void> {
        if (this.#frames.length === 0) {
            this.#nextFrameAt = null;
            await this.flushMicrotasks();
            return;
        }
        const batch = this.#frames.splice(0, this.#frames.length);
        this.#nextFrameAt = null;
        for (const fn of batch) {
            fn();
            await this.flushMicrotasks();
        }
    }

    /**
     * Advance virtual time by `ms` milliseconds, firing each due timer and frame
     * in chronological order and flushing microtasks after every callback.
     */
    async advance(ms: number): Promise<void> {
        const delta = Number.isFinite(ms) && ms > 0 ? ms : 0;
        const target = this.#now + delta;

        await this.flushMicrotasks();

        while (true) {
            const nextTimer = this.#peekNextTimer();
            const timerDue =
                nextTimer !== null && nextTimer.dueAt <= target
                    ? nextTimer.dueAt
                    : null;
            const frameDue =
                this.#frames.length > 0 &&
                this.#nextFrameAt !== null &&
                this.#nextFrameAt <= target
                    ? this.#nextFrameAt
                    : null;

            if (timerDue === null && frameDue === null) {
                break;
            }

            if (
                timerDue !== null &&
                (frameDue === null || timerDue <= frameDue)
            ) {
                const timer = nextTimer!;
                this.#timers.delete(timer.id);
                if (timer.cancelled) continue;
                this.#now = timer.dueAt;
                timer.fn();
                await this.flushMicrotasks();
            } else {
                this.#now = Math.max(this.#now, frameDue!);
                await this.flushNextFrame();
            }
        }

        this.#now = target;
        await this.flushMicrotasks();
    }

    /**
     * Run all pending timers and frames in chronological order until none remain.
     * Throws if `maxIterations` is exceeded (guards against infinite timer loops).
     */
    async runAll(maxIterations = 10_000): Promise<void> {
        await this.flushMicrotasks();
        let steps = 0;
        while (this.pendingCount() > 0) {
            if (++steps > maxIterations) {
                throw new Error(
                    `TestClock.runAll() exceeded ${String(maxIterations)} iterations; possible infinite timer loop.`,
                );
            }
            const nextTimer = this.#peekNextTimer();
            const frameDue =
                this.#frames.length > 0
                    ? (this.#nextFrameAt ?? this.#now + this.#frameMs)
                    : null;
            if (
                nextTimer !== null &&
                (frameDue === null || nextTimer.dueAt <= frameDue)
            ) {
                this.#timers.delete(nextTimer.id);
                if (nextTimer.cancelled) continue;
                if (nextTimer.dueAt > this.#now) {
                    this.#now = nextTimer.dueAt;
                }
                nextTimer.fn();
                await this.flushMicrotasks();
            } else if (frameDue !== null) {
                if (frameDue > this.#now) {
                    this.#now = frameDue;
                }
                await this.flushNextFrame();
            }
        }
        await this.flushMicrotasks();
    }

    /** Cancel all pending timers and discard queued frame callbacks. */
    clear(): void {
        for (const t of this.#timers.values()) {
            t.cancelled = true;
        }
        this.#timers.clear();
        this.#frames.length = 0;
        this.#nextFrameAt = null;
    }

    #peekNextTimer(): ScheduledTimer | null {
        let best: ScheduledTimer | null = null;
        for (const t of this.#timers.values()) {
            if (t.cancelled) continue;
            if (
                best === null ||
                t.dueAt < best.dueAt ||
                (t.dueAt === best.dueAt && t.seq < best.seq)
            ) {
                best = t;
            }
        }
        return best;
    }
}

export function createTestClock(options?: TestClockOptions): TestClock {
    return new TestClock(options);
}
