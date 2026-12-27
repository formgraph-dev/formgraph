import type { Field, Json } from "@formgraph/schema";

export type DateInputType = "date" | "time" | "datetime-local";

/**
 * Resolves the HTML `<input type>` for a temporal `Field` node, prioritizing
 * explicit `node.granularity` before falling back to `node.ui.variant`.
 */
export function resolveDateInputType(node: Field): DateInputType {
    const granularity = (node as { readonly granularity?: string }).granularity;
    const variant = (node.ui as { readonly variant?: string } | undefined)
        ?.variant;
    if (granularity === "date-time") return "datetime-local";
    if (granularity === "time") return "time";
    if (granularity === "date") return "date";
    if (variant === "datetime" || variant === "date-time") {
        return "datetime-local";
    }
    if (variant === "time") return "time";
    return "date";
}

function getDateFieldTimezone(node: Field): string | undefined {
    const tz = (node as { readonly timezone?: string }).timezone;
    return typeof tz === "string" && tz.length > 0 ? tz : undefined;
}

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

function pad4(n: number): string {
    return String(n).padStart(4, "0");
}

function formatOffsetMinutes(offsetMinutes: number): string {
    const sign = offsetMinutes >= 0 ? "+" : "-";
    const abs = Math.abs(offsetMinutes);
    const hours = Math.floor(abs / 60);
    const mins = abs % 60;
    return `${sign}${pad2(hours)}:${pad2(mins)}`;
}

interface WallClockParts {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour: number;
    readonly minute: number;
    readonly second: number;
    readonly fraction?: string | undefined;
}

function parseWallClockString(raw: string): WallClockParts | null {
    const match =
        /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/.exec(
            raw,
        );
    if (!match) return null;
    return {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4]),
        minute: Number(match[5]),
        second: match[6] !== undefined ? Number(match[6]) : 0,
        fraction: match[7],
    };
}

function formatWallClockForInput(
    parts: WallClockParts,
    includeSeconds: boolean,
): string {
    const base = `${pad4(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
    if (parts.fraction && parts.fraction.length > 0) {
        return `${base}:${pad2(parts.second)}.${parts.fraction}`;
    }
    return includeSeconds ? `${base}:${pad2(parts.second)}` : base;
}

function wallClockEquals(a: WallClockParts, b: WallClockParts): boolean {
    return (
        a.year === b.year &&
        a.month === b.month &&
        a.day === b.day &&
        a.hour === b.hour &&
        a.minute === b.minute &&
        a.second === b.second
    );
}

function getWallClockInZone(
    epochMs: number,
    timeZone: string,
): WallClockParts | null {
    try {
        const dtf = new Intl.DateTimeFormat("en-US", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
        });
        const map: Record<string, number> = {};
        for (const p of dtf.formatToParts(new Date(epochMs))) {
            if (p.type !== "literal") {
                map[p.type] = Number(p.value);
            }
        }
        const hour = map["hour"] === 24 ? 0 : (map["hour"] ?? 0);
        return {
            year: map["year"] ?? 0,
            month: map["month"] ?? 1,
            day: map["day"] ?? 1,
            hour,
            minute: map["minute"] ?? 0,
            second: map["second"] ?? 0,
        };
    } catch {
        return null;
    }
}

function getOffsetMinutesInZone(
    epochMs: number,
    timeZone: string,
): number | null {
    const parts = getWallClockInZone(epochMs, timeZone);
    if (!parts) return null;
    const asUtcMs = Date.UTC(
        parts.year,
        parts.month - 1,
        parts.day,
        parts.hour,
        parts.minute,
        parts.second,
    );
    const truncatedEpochMs = Math.floor(epochMs / 1000) * 1000;
    return Math.round((asUtcMs - truncatedEpochMs) / 60_000);
}

/**
 * Formats a stored temporal value for an HTML `<input>` element.
 *
 * For `granularity: "date-time"` with `timezone: "utc"` or an IANA zone,
 * converts the offset-bearing stored instant to the configured zone's
 * wall-clock `YYYY-MM-DDTHH:mm(:ss)` string accepted by `<input type="datetime-local">`.
 */
export function formatDateInputValue(
    value: string | null | undefined,
    node: Field,
): string {
    if (!value) return "";
    if (resolveDateInputType(node) !== "datetime-local") return value;
    const tz = getDateFieldTimezone(node);
    if (!tz || tz === "local") return value;

    // Only convert strings that carry an explicit UTC or numeric offset;
    // bare wall-clock strings must not be reinterpreted in the host timezone.
    if (!/(?:[Zz]|[+-]\d{2}:\d{2})$/.test(value)) {
        return value;
    }

    const epochMs = Date.parse(value);
    if (!Number.isFinite(epochMs)) {
        return value.replace(/(?:[Zz]|[+-]\d{2}:\d{2})$/, "");
    }

    const fracMatch = /\.(\d+)(?=[Zz]|[+-]\d{2}:\d{2}$)/.exec(value);
    const rawFraction = fracMatch?.[1]?.slice(0, 3);
    const fraction =
        rawFraction && !/^0+$/.test(rawFraction) ? rawFraction : undefined;

    if (tz === "utc") {
        const d = new Date(epochMs);
        const parts: WallClockParts = {
            year: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            day: d.getUTCDate(),
            hour: d.getUTCHours(),
            minute: d.getUTCMinutes(),
            second: d.getUTCSeconds(),
            fraction,
        };
        return formatWallClockForInput(parts, parts.second !== 0);
    }

    const parts = getWallClockInZone(epochMs, tz);
    if (!parts) return value.replace(/(?:[Zz]|[+-]\d{2}:\d{2})$/, "");
    return formatWallClockForInput({ ...parts, fraction }, parts.second !== 0);
}

/**
 * Converts a raw HTML `<input>` temporal value to the canonical stored string.
 *
 * For `granularity: "date-time"` with `timezone: "utc"` or an IANA zone,
 * attaches the configured zone's offset (`Z` or `±HH:MM`) to the wall-clock
 * value from `<input type="datetime-local">`.
 *
 * Returns `null` when the wall-clock time does not exist in the configured
 * IANA timezone (e.g. inside a DST spring-forward gap).
 */
export function parseDateInputValue(raw: string, node: Field): string | null {
    if (resolveDateInputType(node) !== "datetime-local") return raw;
    const tz = getDateFieldTimezone(node);
    if (!tz || tz === "local") return raw;

    const parts = parseWallClockString(raw);
    if (!parts) return raw;

    const frac = parts.fraction ? `.${parts.fraction}` : "";
    const base = `${pad4(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}${frac}`;
    if (tz === "utc") {
        return `${base}Z`;
    }

    // Two-pass fixed-point resolution handles DST transitions cleanly.
    const naiveUtcMs = Date.UTC(
        parts.year,
        parts.month - 1,
        parts.day,
        parts.hour,
        parts.minute,
        parts.second,
    );
    const offset1 = getOffsetMinutesInZone(naiveUtcMs, tz);
    if (offset1 === null) return raw;
    const candidateMs = naiveUtcMs - offset1 * 60_000;
    const offset2 = getOffsetMinutesInZone(candidateMs, tz) ?? offset1;
    const resolvedMs = naiveUtcMs - offset2 * 60_000;
    const roundTripped = getWallClockInZone(resolvedMs, tz);
    if (!roundTripped || !wallClockEquals(roundTripped, parts)) {
        // Nonexistent local wall-clock time (e.g. DST spring-forward gap).
        return null;
    }
    return `${base}${formatOffsetMinutes(offset2)}`;
}

/**
 * Sentinel DOM `<option value>` for the empty/placeholder option in `<select>`
 * so an option whose real value is `""` never collides with clearing the field.
 */
export const CLEAR_OPTION_TOKEN = "__fg_clear__";

/**
 * Encodes a field's selected value into an unambiguous `<select>` DOM token.
 */
export function encodeSelectOptionToken(
    value: Json | undefined,
    options: readonly { readonly value: Json }[],
): string {
    const idx = options.findIndex((opt) => Object.is(value, opt.value));
    return idx >= 0 ? String(idx) : CLEAR_OPTION_TOKEN;
}

/**
 * Decodes a `<select>` DOM token back to its typed option value or
 * `null` when the placeholder/clear option is selected.
 */
export function decodeSelectOptionToken(
    token: string,
    options: readonly { readonly value: Json }[],
):
    | { readonly matched: true; readonly value: Json | null }
    | { readonly matched: false } {
    if (token === CLEAR_OPTION_TOKEN) {
        return { matched: true, value: null };
    }
    if (!/^(?:0|[1-9]\d*)$/.test(token)) {
        return { matched: false };
    }
    const idx = Number(token);
    if (idx < options.length) {
        const opt = options[idx];
        if (opt) {
            return { matched: true, value: opt.value };
        }
    }
    return { matched: false };
}
