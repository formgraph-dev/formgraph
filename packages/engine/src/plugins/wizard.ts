import {
    asDataPath,
    type DataPath,
    type Json,
    type SchemaPath,
} from "@formgraph/schema";

import { INTERNAL_ENGINE, type EngineInternals } from "../internal-bridge.js";
import type { Notice } from "../notices.js";
import { definePlugin, type PluginFactory } from "../plugins.js";
import { trackRead, type Readable } from "../readable.js";

function dataPathToSchemaPath(dp: DataPath): SchemaPath {
    return dp.replace(/\[\d+\]/g, "[]") as SchemaPath;
}

// ---------------------------------------------------------------------------
// Types (docs/design/11-ui-and-components.md §5, 18-api-reference.md §5)
// ---------------------------------------------------------------------------

export interface StepInfo {
    readonly id: string;
    readonly path: DataPath;
    readonly index: number;
    readonly visible: boolean;
    readonly visited: boolean;
    readonly active: boolean;
    readonly label?: string;
}

export interface WizardNextResult {
    readonly ok: boolean;
    readonly reason?: "invalid" | "pending" | "confirm-required" | "last-step";
    readonly step: number;
    readonly notices?: readonly (Notice & { readonly path: DataPath })[];
}

export interface WizardController {
    readonly steps: Readable<readonly StepInfo[]>;
    readonly current: Readable<number>;
    readonly canNext: Readable<boolean>;
    readonly canPrev: Readable<boolean>;
    next(opts?: { readonly confirm?: boolean }): Promise<WizardNextResult>;
    prev(): boolean;
    goTo(step: number | DataPath): boolean;
}

export type WizardMembers = {
    wizard(): WizardController;
};

interface StepDescriptor {
    readonly id: string;
    readonly path: DataPath;
    readonly label?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createSignal<T>(
    getValue: () => T,
    equals: (a: T, b: T) => boolean = Object.is,
): {
    readonly readable: Readable<T>;
    notify(): void;
} {
    const subs = new Set<() => void>();
    let lastNotified = getValue();
    let cached = lastNotified;
    const readable: Readable<T> = {
        get: () => {
            trackRead(readable);
            const fresh = getValue();
            if (!equals(cached, fresh)) {
                cached = fresh;
            }
            return cached;
        },
        subscribe: (listener) => {
            subs.add(listener);
            return () => {
                subs.delete(listener);
            };
        },
    };
    return {
        readable,
        notify: () => {
            const fresh = getValue();
            if (equals(lastNotified, fresh)) return;
            if (!equals(cached, fresh)) {
                cached = fresh;
            }
            lastNotified = cached;
            for (const fn of Array.from(subs)) {
                fn();
            }
        },
    };
}

function stepsEqual(a: readonly StepInfo[], b: readonly StepInfo[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const x = a[i]!;
        const y = b[i]!;
        if (
            x.id !== y.id ||
            x.path !== y.path ||
            x.index !== y.index ||
            x.visible !== y.visible ||
            x.visited !== y.visited ||
            x.active !== y.active ||
            x.label !== y.label
        ) {
            return false;
        }
    }
    return true;
}

// ---------------------------------------------------------------------------
// Plugin factory
// ---------------------------------------------------------------------------

export const wizard: PluginFactory<
    "wizard",
    void,
    WizardMembers,
    Record<never, never>,
    WizardMembers
> = definePlugin<"wizard", void, WizardMembers, Record<never, never>, true>(
    "wizard",
    {
        privileged: true,
        setup(ctx) {
            const internals = (
                ctx.engine as unknown as {
                    readonly [INTERNAL_ENGINE]: EngineInternals;
                }
            )[INTERNAL_ENGINE];

            // Discover all `group` nodes with `step: true` in document order
            // and precompute their structural descendant schemaPaths (so steps
            // with `dataScope: false` still own their child fields).
            const allSteps: StepDescriptor[] = [];
            const stepDescendants = new Map<DataPath, Set<SchemaPath>>();
            for (const node of internals.schema.nodes.values()) {
                if (node.kind !== "group") continue;
                const raw = node.node as {
                    readonly step?: boolean;
                    readonly label?: unknown;
                    readonly ui?: {
                        readonly title?: unknown;
                        readonly label?: unknown;
                    };
                };
                if (raw.step !== true) continue;
                const dp = asDataPath(node.schemaPath);
                const rawLabel = raw.label ?? raw.ui?.title ?? raw.ui?.label;
                const label =
                    typeof rawLabel === "string" ? rawLabel : undefined;
                allSteps.push({
                    id: node.schemaPath,
                    path: dp,
                    ...(label !== undefined ? { label } : {}),
                });
                const desc = new Set<SchemaPath>();
                const stack: SchemaPath[] = [...node.children];
                while (stack.length > 0) {
                    const sp = stack.pop()!;
                    if (desc.has(sp)) continue;
                    desc.add(sp);
                    const child = internals.schema.nodes.get(sp);
                    if (child) {
                        for (const c of child.children) {
                            stack.push(c);
                        }
                    }
                }
                stepDescendants.set(dp, desc);
            }

            const isPathInStep = (
                step: StepDescriptor,
                dp: DataPath,
            ): boolean => {
                if (
                    dp === step.path ||
                    dp.startsWith(`${step.path}.`) ||
                    dp.startsWith(`${step.path}[`)
                ) {
                    return true;
                }
                const desc = stepDescendants.get(step.path);
                if (!desc || desc.size === 0) return false;
                const sp = dataPathToSchemaPath(dp);
                if (desc.has(sp)) return true;
                for (const d of desc) {
                    if (sp.startsWith(`${d}.`) || sp.startsWith(`${d}[`)) {
                        return true;
                    }
                }
                return false;
            };

            const visited = new Set<DataPath>();
            let currentPath: DataPath | null = null;
            let navGen = 0;

            const isStepVisible = (step: StepDescriptor): boolean => {
                const node =
                    internals.getEffectiveNodeForDataPath(step.path) ??
                    internals.schema.nodes.get(step.id as SchemaPath);
                if (!node) return false;
                return internals.getFlags(step.path, node).visible;
            };

            const getVisibleSteps = (): StepDescriptor[] =>
                allSteps.filter(isStepVisible);

            const syncCurrentToVisible = (): void => {
                const visible = getVisibleSteps();
                if (visible.length === 0) {
                    if (currentPath !== null) {
                        currentPath = null;
                        navGen += 1;
                    }
                    return;
                }
                if (
                    currentPath !== null &&
                    visible.some((s) => s.path === currentPath)
                ) {
                    visited.add(currentPath);
                    return;
                }
                // Current step became hidden or unset: pick nearest visible step.
                if (currentPath !== null) {
                    const prevDocIdx = allSteps.findIndex(
                        (s) => s.path === currentPath,
                    );
                    const nextVisible = allSteps
                        .slice(prevDocIdx + 1)
                        .find(isStepVisible);
                    const chosen =
                        nextVisible ??
                        [...allSteps.slice(0, prevDocIdx)]
                            .reverse()
                            .find(isStepVisible) ??
                        visible[0]!;
                    currentPath = chosen.path;
                    navGen += 1;
                    visited.add(currentPath);
                } else {
                    currentPath = visible[0]!.path;
                    navGen += 1;
                    visited.add(currentPath);
                }
            };

            syncCurrentToVisible();

            const getCurrentIndex = (): number => {
                const visible = getVisibleSteps();
                if (visible.length === 0 || currentPath === null) return -1;
                const idx = visible.findIndex((s) => s.path === currentPath);
                return idx >= 0 ? idx : 0;
            };

            const buildStepInfos = (): readonly StepInfo[] => {
                const visible = getVisibleSteps();
                return visible.map((s, idx) => ({
                    id: s.id,
                    path: s.path,
                    index: idx,
                    visible: true,
                    visited: visited.has(s.path),
                    active: s.path === currentPath,
                    ...(s.label !== undefined ? { label: s.label } : {}),
                }));
            };

            const stepsSignal = createSignal(buildStepInfos, stepsEqual);
            const currentSignal = createSignal(getCurrentIndex);
            const canNextSignal = createSignal(() => {
                const visible = getVisibleSteps();
                const idx = getCurrentIndex();
                return idx >= 0 && idx < visible.length - 1;
            });
            const canPrevSignal = createSignal(() => getCurrentIndex() > 0);

            const notifyAll = (): void => {
                syncCurrentToVisible();
                stepsSignal.notify();
                currentSignal.notify();
                canNextSignal.notify();
                canPrevSignal.notify();
            };

            // Recompute step visibility after engine condition reconciliation
            // (covers data writes, setContext, reset, restore, etc.).
            ctx.onDispose(
                internals.onReconcile(() => {
                    notifyAll();
                }),
            );

            // Wire `onReveal` so `controller.focus()` switches to the step containing `path`.
            ctx.onReveal((targetPath) => {
                const visible = getVisibleSteps();
                const owner = visible.find((s) => isPathInStep(s, targetPath));
                if (owner && owner.path !== currentPath) {
                    currentPath = owner.path;
                    navGen += 1;
                    visited.add(owner.path);
                    notifyAll();
                }
            });

            const controller: WizardController = {
                steps: stepsSignal.readable,
                current: currentSignal.readable,
                canNext: canNextSignal.readable,
                canPrev: canPrevSignal.readable,
                async next(opts): Promise<WizardNextResult> {
                    syncCurrentToVisible();
                    const visible = getVisibleSteps();
                    const idx = getCurrentIndex();
                    if (idx < 0 || idx >= visible.length - 1) {
                        return {
                            ok: false,
                            reason: "last-step",
                            step: idx,
                        };
                    }
                    const activeStep = visible[idx]!;
                    const myGen = ++navGen;
                    const validation = await internals.validateStepSubtree(
                        (dp) => isPathInStep(activeStep, dp),
                        opts,
                    );
                    if (navGen !== myGen || currentPath !== activeStep.path) {
                        return {
                            ok: false,
                            reason: "invalid",
                            step: getCurrentIndex(),
                            notices: validation.notices,
                        };
                    }
                    if (!validation.valid) {
                        return {
                            ok: false,
                            reason: validation.reason ?? "invalid",
                            step: idx,
                            notices: validation.notices,
                        };
                    }
                    // Re-evaluate visible steps in case async rules/effects changed visibility.
                    const updatedVisible = getVisibleSteps();
                    const updatedIdx = updatedVisible.findIndex(
                        (s) => s.path === activeStep.path,
                    );
                    const nextStep =
                        updatedVisible[
                            (updatedIdx >= 0 ? updatedIdx : idx) + 1
                        ];
                    if (!nextStep) {
                        notifyAll();
                        return {
                            ok: false,
                            reason: "last-step",
                            step: getCurrentIndex(),
                        };
                    }
                    currentPath = nextStep.path;
                    navGen += 1;
                    visited.add(nextStep.path);
                    notifyAll();
                    return {
                        ok: true,
                        step: getCurrentIndex(),
                        notices: validation.notices,
                    };
                },
                prev(): boolean {
                    syncCurrentToVisible();
                    const visible = getVisibleSteps();
                    const idx = getCurrentIndex();
                    if (idx <= 0) return false;
                    const prevStep = visible[idx - 1]!;
                    currentPath = prevStep.path;
                    navGen += 1;
                    visited.add(prevStep.path);
                    notifyAll();
                    return true;
                },
                goTo(step: number | DataPath): boolean {
                    syncCurrentToVisible();
                    const visible = getVisibleSteps();
                    let target: StepDescriptor | undefined;
                    if (typeof step === "number") {
                        if (
                            !Number.isInteger(step) ||
                            step < 0 ||
                            step >= visible.length
                        ) {
                            return false;
                        }
                        target = visible[step];
                    } else {
                        target = visible.find(
                            (s) => s.path === step || s.id === step,
                        );
                    }
                    if (!target) return false;
                    currentPath = target.path;
                    navGen += 1;
                    visited.add(target.path);
                    notifyAll();
                    return true;
                },
            };

            return {
                methods: {
                    wizard: () => controller,
                },
                exportState(): Json {
                    return {
                        current: currentPath,
                        visited: Array.from(visited),
                    };
                },
                resumeState(state: Json): void {
                    if (
                        state === null ||
                        typeof state !== "object" ||
                        Array.isArray(state)
                    ) {
                        internals.emitDiagnostic({
                            code: "W_RESUME_PLUGIN_UNKNOWN",
                            phase: "runtime",
                            message:
                                "Invalid wizard plugin resume state; ignoring.",
                        });
                        return;
                    }
                    const rec = state as Record<string, unknown>;
                    const nextVisited = Array.isArray(rec.visited)
                        ? rec.visited.filter(
                              (v): v is DataPath =>
                                  typeof v === "string" &&
                                  allSteps.some((s) => s.path === v),
                          )
                        : [];
                    const nextCurrent =
                        typeof rec.current === "string" &&
                        allSteps.some((s) => s.path === rec.current)
                            ? (rec.current as DataPath)
                            : null;

                    if (
                        rec.current !== null &&
                        rec.current !== undefined &&
                        nextCurrent === null
                    ) {
                        internals.emitDiagnostic({
                            code: "W_RESUME_PLUGIN_UNKNOWN",
                            phase: "runtime",
                            message: `Wizard resume state referenced unknown step '${String(rec.current)}'; falling back to default step.`,
                        });
                    }

                    visited.clear();
                    for (const p of nextVisited) {
                        visited.add(p);
                    }
                    currentPath = nextCurrent;
                    notifyAll();
                },
            };
        },
    },
);
