import type { DataPath, RowKeyPath } from "@formgraph/schema";

export interface Platform {
    now(): number;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    nextFrame(fn: () => void): void;
    readonly dev: boolean;
}

export interface FocusDriver {
    focus(el: unknown): boolean | Promise<boolean>;
}

export interface FieldIds {
    readonly input: string;
    readonly label: string;
    readonly description: string;
    readonly feedback: string;
}

export interface TestIdsOptions {
    readonly prefix?: string;
    readonly format?: (path: DataPath) => string;
}

type RuntimeGlobals = {
    setTimeout?: (fn: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
    requestAnimationFrame?: (fn: () => void) => unknown;
    __DEV__?: unknown;
    process?: { env?: { NODE_ENV?: unknown } };
};

function detectDefaultDev(): boolean {
    try {
        const g = globalThis as unknown as RuntimeGlobals;
        if (g.__DEV__ === true) return true;
        const proc = (g as Record<string, unknown>)["process"] as
            | { env?: Record<string, unknown> }
            | undefined;
        const env = proc?.["env"];
        if (env && env["NODE_ENV"] === "development") return true;
    } catch {
        // Unknown environment defaults to production (docs/design/11 §6).
    }
    return false;
}

export function resolvePlatform(overrides?: Partial<Platform>): Platform {
    const g = globalThis as unknown as RuntimeGlobals;
    const setTimeoutFn = overrides?.setTimeout
        ? overrides.setTimeout.bind(overrides)
        : (fn: () => void, ms: number): unknown => {
              if (typeof g.setTimeout === "function") {
                  return g.setTimeout(fn, ms);
              }
              fn();
              return 0;
          };
    const clearTimeoutFn = overrides?.clearTimeout
        ? overrides.clearTimeout.bind(overrides)
        : (handle: unknown): void => {
              if (typeof g.clearTimeout === "function") {
                  g.clearTimeout(handle);
              }
          };
    const nextFrameFn = overrides?.nextFrame
        ? overrides.nextFrame.bind(overrides)
        : (fn: () => void): void => {
              if (typeof g.requestAnimationFrame === "function") {
                  g.requestAnimationFrame(fn);
                  return;
              }
              setTimeoutFn(fn, 0);
          };
    const nowFn = overrides?.now
        ? overrides.now.bind(overrides)
        : (): number => Date.now();
    const dev = overrides?.dev ?? detectDefaultDev();

    return {
        now: nowFn,
        setTimeout: setTimeoutFn,
        clearTimeout: clearTimeoutFn,
        nextFrame: nextFrameFn,
        dev,
    };
}

function escapeIdSegment(segment: string): string {
    let out = "";
    for (let i = 0; i < segment.length; i++) {
        const cp = segment.codePointAt(i)!;
        if (cp > 0xffff) {
            i += 1;
        }
        // ASCII alphanumeric passes through unchanged (11 §8).
        if (
            (cp >= 0x30 && cp <= 0x39) ||
            (cp >= 0x41 && cp <= 0x5a) ||
            (cp >= 0x61 && cp <= 0x7a)
        ) {
            out += String.fromCodePoint(cp);
        } else if (cp === 0x5f) {
            out += "__";
        } else {
            // Encode as UTF-8 bytes, each prefixed with `_` and two lowercase hex digits.
            if (cp < 0x80) {
                out += `_${cp.toString(16).padStart(2, "0")}`;
            } else if (cp < 0x800) {
                const b1 = 0xc0 | (cp >> 6);
                const b2 = 0x80 | (cp & 0x3f);
                out += `_${b1.toString(16).padStart(2, "0")}_${b2.toString(16).padStart(2, "0")}`;
            } else if (cp < 0x10000) {
                const b1 = 0xe0 | (cp >> 12);
                const b2 = 0x80 | ((cp >> 6) & 0x3f);
                const b3 = 0x80 | (cp & 0x3f);
                out += `_${b1.toString(16).padStart(2, "0")}_${b2.toString(16).padStart(2, "0")}_${b3.toString(16).padStart(2, "0")}`;
            } else {
                const b1 = 0xf0 | (cp >> 18);
                const b2 = 0x80 | ((cp >> 12) & 0x3f);
                const b3 = 0x80 | ((cp >> 6) & 0x3f);
                const b4 = 0x80 | (cp & 0x3f);
                out += `_${b1.toString(16).padStart(2, "0")}_${b2.toString(16).padStart(2, "0")}_${b3.toString(16).padStart(2, "0")}_${b4.toString(16).padStart(2, "0")}`;
            }
        }
    }
    return out;
}

/**
 * Collision-free row-key-path encoding for DOM/native accessibility IDs
 * (docs/design/11-rendering-and-adapters.md §8).
 */
export function encodeFieldIds(
    rowKeyPath: RowKeyPath | string,
    idPrefix?: string,
): FieldIds {
    const raw = rowKeyPath.startsWith("/") ? rowKeyPath.slice(1) : rowKeyPath;
    const parts: string[] = [];
    if (idPrefix && idPrefix.length > 0) {
        parts.push(escapeIdSegment(idPrefix));
    }
    // Parse dot/slash-separated segments and `[#kN]` row-key brackets.
    const tokenRe = /\[([^\]]+)\]|([^./[\]]+)/g;
    let match = tokenRe.exec(raw);
    while (match !== null) {
        if (match[1] !== undefined) {
            const rk = match[1].startsWith("#") ? match[1].slice(1) : match[1];
            parts.push(`_r${escapeIdSegment(rk)}`);
        } else if (match[2] !== undefined) {
            parts.push(escapeIdSegment(match[2]));
        }
        match = tokenRe.exec(raw);
    }
    const base = parts.join("-");
    return {
        input: base,
        label: `${base}-label`,
        description: `${base}-desc`,
        feedback: `${base}-feedback`,
    };
}

/**
 * Default index-based testId formatter (docs/design/11-rendering-and-adapters.md §8.1).
 * Converts bracketed array indexes into dot segments: `addresses[2].city` → `addresses.2.city`,
 * optionally prefixed with `${prefix}:`.
 */
export function formatTestId(
    path: DataPath | string,
    opts?: TestIdsOptions | false,
): string {
    if (opts === false) return "";
    const normalized = (path.startsWith("/") ? path.slice(1) : path)
        .replace(/\[(\d+)\]/g, ".$1")
        .replace(/\//g, ".")
        .replace(/^\.+/, "");
    if (opts?.format) {
        return opts.format(path as DataPath);
    }
    const prefix = opts?.prefix;
    if (prefix && prefix.length > 0) {
        return normalized.length > 0 ? `${prefix}:${normalized}` : prefix;
    }
    return normalized;
}
