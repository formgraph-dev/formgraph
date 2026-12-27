import type {
    FallbackRendererProps,
    FieldRendererProps,
} from "@formgraph/svelte";
import type { Component } from "svelte";

import BuiltInFallbackSvelte from "./BuiltInFallback.svelte";
import DiagnosticFallbackSvelte from "./DiagnosticFallback.svelte";
import ReadOnlyFallbackSvelte from "./ReadOnlyFallback.svelte";

export const BuiltInFallback: Component<FallbackRendererProps> =
    BuiltInFallbackSvelte;
export const DiagnosticFallback: Component<FieldRendererProps> =
    DiagnosticFallbackSvelte;
export const ReadOnlyFallback: Component<FieldRendererProps> =
    ReadOnlyFallbackSvelte;
