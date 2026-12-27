// Shared internal utilities for @formgraph/schema.

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function escapePointerSegment(segment: string): string {
    return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function joinPointer(base: string, segment: string | number): string {
    return `${base}/${escapePointerSegment(String(segment))}`;
}
