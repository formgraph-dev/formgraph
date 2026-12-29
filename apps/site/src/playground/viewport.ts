import type { LayoutBreakpoint } from "@formgraph/schema";

export type ViewportBreakpointId = "auto" | LayoutBreakpoint;

export interface ViewportBreakpoint {
    readonly id: ViewportBreakpointId;
    readonly label: string;
    readonly shortLabel: string;
    readonly width: number | null;
}

export const VIEWPORT_BREAKPOINTS: readonly ViewportBreakpoint[] = [
    { id: "auto", label: "Auto (Fill)", shortLabel: "Auto", width: null },
    { id: "xs", label: "Mobile · 375px", shortLabel: "XS", width: 375 },
    { id: "sm", label: "Small · 640px", shortLabel: "SM", width: 640 },
    { id: "md", label: "Tablet · 768px", shortLabel: "MD", width: 768 },
    { id: "lg", label: "Desktop · 1024px", shortLabel: "LG", width: 1024 },
    { id: "xl", label: "Wide · 1280px", shortLabel: "XL", width: 1280 },
];

export const ZOOM_PRESETS: readonly number[] = [0.5, 0.75, 0.85, 1, 1.25, 1.5];

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;

export const MIN_VIEWPORT_WIDTH = 320;
export const MAX_VIEWPORT_WIDTH = 1920;

export function clampViewportWidth(value: number): number {
    if (!Number.isFinite(value)) return MIN_VIEWPORT_WIDTH;
    return Math.round(
        Math.min(MAX_VIEWPORT_WIDTH, Math.max(MIN_VIEWPORT_WIDTH, value)),
    );
}

export function clampZoom(value: number): number {
    if (!Number.isFinite(value)) return 1;
    return (
        Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 100) / 100
    );
}

export function getViewportBreakpoint(
    id: ViewportBreakpointId,
): ViewportBreakpoint {
    return (
        VIEWPORT_BREAKPOINTS.find((bp) => bp.id === id) ??
        VIEWPORT_BREAKPOINTS[0]!
    );
}

export function resolveLogicalWidth(
    breakpointId: ViewportBreakpointId,
    availableViewportWidth: number,
    horizontalPadding = 48,
): number {
    const bp = getViewportBreakpoint(breakpointId);
    if (bp.width !== null) return bp.width;
    return Math.max(
        320,
        Math.floor(availableViewportWidth - horizontalPadding),
    );
}

export function computeFitZoom(
    availableViewportWidth: number,
    logicalWidth: number,
    horizontalPadding = 48,
): number {
    if (logicalWidth <= 0) return 1;
    const usableWidth = Math.max(
        240,
        availableViewportWidth - horizontalPadding,
    );
    if (usableWidth >= logicalWidth) return 1;
    return clampZoom(usableWidth / logicalWidth);
}

export function computeFitToScreenZoom(
    availableViewportWidth: number,
    availableViewportHeight: number,
    logicalWidth: number,
    contentHeight: number,
    padding = 48,
): number {
    if (logicalWidth <= 0 || contentHeight <= 0) return 1;
    const usableWidth = Math.max(240, availableViewportWidth - padding);
    const usableHeight = Math.max(200, availableViewportHeight - padding);
    const scaleX = usableWidth / logicalWidth;
    const scaleY = usableHeight / contentHeight;
    return clampZoom(Math.min(1, scaleX, scaleY));
}

export function resolveActiveLayoutBreakpoint(
    logicalWidth: number,
): LayoutBreakpoint {
    if (logicalWidth >= 1280) return "xl";
    if (logicalWidth >= 1024) return "lg";
    if (logicalWidth >= 768) return "md";
    if (logicalWidth >= 640) return "sm";
    return "xs";
}
